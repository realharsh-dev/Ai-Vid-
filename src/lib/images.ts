import { ASPECT_MAP, STYLE_MAP } from '../data/presets';
import type { AspectRatio, StyleId } from '../types';
import { generateProceduralArt } from './procedural';
import { blobToDataUrl, hashString, sleep, truncate } from './utils';

const AGENT = 'FreeReel:1.0:github';

/** Shared across scenes so free-tier requests are nicely spaced out. */
let nextFreeImageAt = 0;
/** Circuit breaker: skip the free image tier for a while after repeated failures. */
let consecutiveFailures = 0;
let skipPollinationsUntil = 0;

export function getImageGate(): number {
  return nextFreeImageAt;
}

export function resetImageGate(): void {
  nextFreeImageAt = 0;
  consecutiveFailures = 0;
  skipPollinationsUntil = 0;
}

export interface GeneratedVisual {
  dataUrl: string;
  source: 'ai' | 'fallback';
  model: string;
  note?: string;
}

export interface ImageProgress {
  /** Epoch ms when the next request window opens. */
  waitUntil?: number;
  note?: string;
}

interface SceneImageOptions {
  prompt: string;
  aspect: AspectRatio;
  style: StyleId;
  seed: number;
  signal?: AbortSignal;
  onProgress?: (progress: ImageProgress) => void;
  /** Skip the slow network providers (used for offline tests). */
  offlineOnly?: boolean;
}

function linkAbort(signal: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener('abort', onAbort, { once: true });
  const timer = window.setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

export function buildImagePrompt(userPrompt: string, styleId: StyleId, aspect: AspectRatio): string {
  const style = STYLE_MAP[styleId];
  const framing =
    aspect === '9:16'
      ? 'vertical 9:16 composition, strong central subject'
      : aspect === '1:1'
        ? 'balanced square composition, centered subject'
        : 'wide 16:9 cinematic composition';
  const clean = userPrompt
    .replace(/\b(no|without)\s+(text|caption|captions|watermark|watermarks|logo|logos)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return truncate(`${clean}, ${framing}, ${style.promptSuffix}`, 780);
}

function retrySeconds(header: string | null, body: string, fallback = 12): number {
  const fromHeader = Number(header);
  if (Number.isFinite(fromHeader) && fromHeader > 0) return fromHeader;
  const m = body.match(/retry after\s*(\d+)\s*s/i);
  if (m) return Number(m[1]);
  return fallback;
}

async function waitForGate(
  signal: AbortSignal | undefined,
  onProgress?: (progress: ImageProgress) => void,
): Promise<void> {
  const until = nextFreeImageAt;
  if (until <= Date.now()) return;
  onProgress?.({ waitUntil: until, note: 'Waiting for the free image window…' });
  while (Date.now() < until) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    await sleep(Math.min(500, Math.max(0, until - Date.now())), signal);
  }
}

async function pollinationsImage(
  fullPrompt: string,
  aspect: AspectRatio,
  seed: number,
  signal: AbortSignal | undefined,
  onProgress?: (progress: ImageProgress) => void,
): Promise<string | null> {
  const { width, height } = ASPECT_MAP[aspect];
  const url =
    `https://image.pollinations.ai/prompt/${encodeURIComponent(fullPrompt)}` +
    `?width=${width}&height=${height}&seed=${seed}&model=sana&nologo=true&enhance=false&private=true`;

  let attempts = 0;
  const startedAt = Date.now();
  while (attempts < 6) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    await waitForGate(signal, onProgress);
    attempts++;
    const requestStart = Date.now();
    // Reserve the next 45 s window from the moment this request leaves.
    nextFreeImageAt = requestStart + 45_000;
    const linked = linkAbort(signal, 70_000);
    let res: Response;
    try {
      onProgress?.({ waitUntil: 0, note: 'Painting your scene with free AI…' });
      res = await fetch(url, { signal: linked.signal, cache: 'no-store' });
    } catch (error) {
      linked.cleanup();
      if (signal?.aborted || (error as Error)?.name === 'AbortError') {
        throw new DOMException('Aborted', 'AbortError');
      }
      // Network error: back off a little and try again.
      nextFreeImageAt = Date.now() + 5_000;
      if (attempts >= 3) return null;
      await sleep(2500, signal);
      continue;
    }
    linked.cleanup();
    const contentType = res.headers.get('content-type') ?? '';
    if (res.ok && contentType.startsWith('image/')) {
      const blob = await res.blob();
      if (blob.size < 1000) return null;
      // Keep the 45 s spacing measured from request start.
      nextFreeImageAt = requestStart + 46_000;
      consecutiveFailures = 0;
      return blobToDataUrl(blob);
    }

    const body = await res.text().catch(() => '');
    if (res.status === 402 || res.status === 429 || res.status === 503 || res.status === 502 || res.status === 504) {
      const wait = Math.min(65, Math.max(6, retrySeconds(res.headers.get('retry-after'), body, 12)));
      nextFreeImageAt = Date.now() + (wait + 2.2) * 1000;
      onProgress?.({
        waitUntil: nextFreeImageAt,
        note:
          res.status === 503
            ? 'Free image servers are busy — holding your place in line…'
            : 'Free image window recharging — next scene is queued…',
      });
      // 503 → 402 → success is the normal free-tier dance. Keep going.
      if (attempts < 6) continue;
      return null;
    }
    // Unexpected status (blocked, bad request, etc.) — let the fallback handle it.
    if (Date.now() - startedAt < 10_000) return null;
    return null;
  }
  return null;
}

async function hordeImage(
  fullPrompt: string,
  aspect: AspectRatio,
  seed: number,
  signal: AbortSignal | undefined,
  deadlineMs = 32_000,
): Promise<string | null> {
  const { width, height } = ASPECT_MAP[aspect];
  const w = aspect === '1:1' ? 576 : aspect === '16:9' ? 576 : 320;
  const h = aspect === '1:1' ? 576 : aspect === '16:9' ? 320 : 576;
  let id: string | null = null;
  const linked = linkAbort(signal, 20_000);
  try {
    const res = await fetch('https://aihorde.net/api/v2/generate/async', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: '0000000000',
        'Client-Agent': AGENT,
      },
      body: JSON.stringify({
        prompt: fullPrompt,
        params: {
          width: w,
          height: h,
          steps: 22,
          cfg_scale: 6.5,
          sampler_name: 'k_euler',
          karras: true,
          n: 1,
          seed: seed > 0 && seed < 2_000_000_000 ? String(seed) : undefined,
        },
        models: ['Dreamshaper', 'Deliberate'],
        nsfw: false,
        censor_nsfw: true,
        r2: true,
        shared: false,
        slow_workers: true,
      }),
      signal: linked.signal,
    });
    linked.cleanup();
    if (res.status !== 202) return null;
    const data = (await res.json()) as { id?: string };
    id = data.id ?? null;
  } catch (error) {
    linked.cleanup();
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return null;
  }
  if (!id) return null;

  const deadline = Date.now() + deadlineMs;
  const jobId = id;
  try {
    while (Date.now() < deadline) {
      await sleep(2600, signal);
      const checkRes = await fetch(`https://aihorde.net/api/v2/generate/check/${jobId}`, {
        headers: { 'Client-Agent': AGENT },
        signal,
      });
      if (!checkRes.ok) continue;
      const check = (await checkRes.json()) as {
        done?: boolean;
        faulted?: boolean;
        queue_position?: number;
        wait_time?: number;
      };
      if (check.faulted) return null;
      if (check.done) {
        const statusRes = await fetch(`https://aihorde.net/api/v2/generate/status/${jobId}`, {
          headers: { 'Client-Agent': AGENT },
          signal,
        });
        if (!statusRes.ok) return null;
        const status = (await statusRes.json()) as {
          generations?: Array<{ img?: string }>;
        };
        const imgUrl = status.generations?.[0]?.img;
        if (!imgUrl) return null;
        const imgRes = await fetch(imgUrl, { signal });
        if (!imgRes.ok) return null;
        const blob = await imgRes.blob();
        return blobToDataUrl(blob);
      }
      // If the anonymous queue is clearly hopeless, stop early.
      if ((check.queue_position ?? 0) > 160 && (check.wait_time ?? 0) > 180) return null;
    }
    return null;
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return null;
  } finally {
    // Cancel unfinished jobs so the volunteer network isn't kept busy.
    fetch(`https://aihorde.net/api/v2/generate/status/${jobId}`, {
      method: 'DELETE',
      headers: { apikey: '0000000000', 'Client-Agent': AGENT },
    }).catch(() => undefined);
  }
}

/**
 * Free scene visual pipeline:
 *  1. Pollinations free image tier (FLUX-class "sana" model, no key needed)
 *  2. AI Horde volunteer network (embedded Stable Diffusion, no key needed)
 *  3. Local procedural illustration (instant, offline)
 */
export async function generateSceneVisual(opts: SceneImageOptions): Promise<GeneratedVisual> {
  const { prompt, aspect, style, seed, signal, onProgress, offlineOnly } = opts;
  const fullPrompt = buildImagePrompt(prompt, style, aspect);

  if (!offlineOnly) {
    const t0 = Date.now();
    const skipPrimary = Date.now() < skipPollinationsUntil;
    if (!skipPrimary) {
      try {
        const ai = await pollinationsImage(fullPrompt, aspect, seed, signal, onProgress);
        if (ai) {
          return { dataUrl: ai, source: 'ai', model: 'sana', note: 'Visual by Sana · free Pollinations tier' };
        }
      } catch (error) {
        if ((error as Error)?.name === 'AbortError') throw error;
      }
      // The free tier gave up after retries. Let the next scene try immediately,
      // and after two duds in a row stop hammering it for a couple of minutes.
      consecutiveFailures++;
      nextFreeImageAt = Math.min(nextFreeImageAt, Date.now());
      if (consecutiveFailures >= 2) {
        consecutiveFailures = 0;
        skipPollinationsUntil = Date.now() + 120_000;
      }
    }

    // If the free image tier failed quickly (blocked/down), try the volunteer network.
    if (skipPrimary || Date.now() - t0 < 25_000) {
      onProgress?.({ waitUntil: 0, note: 'Trying a volunteer image model…' });
      try {
        nextFreeImageAt = Math.max(nextFreeImageAt, Date.now() + 3_000);
        const horde = await hordeImage(fullPrompt, aspect, seed, signal);
        if (horde) {
          return {
            dataUrl: horde,
            source: 'ai',
            model: 'Dreamshaper',
            note: 'Visual by DreamShaper · AI Horde volunteers',
          };
        }
      } catch (error) {
        if ((error as Error)?.name === 'AbortError') throw error;
      }
    }
  }

  onProgress?.({ waitUntil: 0, note: 'Creating an on-device illustration instead…' });
  const fallbackSeed = hashString(`${prompt}|${style}|${seed}`);
  const dataUrl = generateProceduralArt(prompt, style, aspect, fallbackSeed);
  return {
    dataUrl,
    source: 'fallback',
    model: 'FreeReel procedural',
    note: 'Free visuals were busy, so FreeReel painted this scene on-device.',
  };
}
