import { CAMERA_MAP, resolveCameraMove } from '../data/presets';
import type {
  AspectRatio,
  CameraPresetId,
  ClipEngine,
  ProjectSettings,
  Scene,
  SceneClip,
  StyleId,
} from '../types';
import { blobToDataUrl, clamp, loadImage } from './utils';

/**
 * Real AI image-to-video clips, generated for free on public Hugging Face
 * ZeroGPU Spaces through their Gradio HTTP API. No backend of our own.
 *
 * Engines:
 *  - Wan 2.2 Fast  (zerogpu-aoti/wan2-2-fp8da-aoti-faster, mirror linoyts/wan2-2-i2v-rCM)
 *      Wan-AI/Wan2.2-I2V-A14B + Lightx2v Lightning LoRA, 16 fps, 480–832 px.
 *      `large` GPU, dynamic duration → the lightest quota per clip.
 *  - LTX-Video     (Lightricks/ltx-video-distilled)
 *      LTX-Video 13B 0.9.8 distilled, 30 fps, 768 px fixed side.
 *      `xlarge` GPU, fixed 60–75 s reservation → heavier on quota.
 *
 * ZeroGPU quota is shared across every ZeroGPU Space for the same account /
 * IP: 2 minutes per day anonymous, 5 minutes with a free Hugging Face account
 * (40 min for PRO), resetting 24 h after first GPU use. When the quota (or
 * the Space) is unavailable we throw a QuotaExceededError / Error and the app
 * falls back to camera-motion stills.
 */

export interface EngineDef {
  id: ClipEngine;
  label: string;
  model: string;
  bases: string[];
  fnIndex: number;
  fps: number;
  minDuration: number;
  maxDuration: number;
  /** Rough GPU-seconds reserved per clip on a `large` GPU. */
  quotaNote: string;
}

export const ENGINE_DEFS: Record<ClipEngine, EngineDef> = {
  wan: {
    id: 'wan',
    label: 'Wan 2.2 Fast',
    model: 'Wan 2.2 Fast',
    bases: [
      'https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space',
      'https://linoyts-wan2-2-i2v-rcm.hf.space',
    ],
    fnIndex: 0,
    fps: 16,
    minDuration: 0.5,
    maxDuration: 5,
    quotaNote: '~20–40 GPU-seconds per clip',
  },
  ltx: {
    id: 'ltx',
    label: 'LTX-Video',
    model: 'LTX-Video 13B',
    bases: ['https://lightricks-ltx-video-distilled.hf.space'],
    fnIndex: 5,
    fps: 30,
    minDuration: 0.5,
    maxDuration: 4,
    quotaNote: '~120 GPU-seconds per clip (xlarge)',
  },
};

export class QuotaExceededError extends Error {
  readonly code: 'quota' | 'runs' | 'auth';
  constructor(message: string, code: 'quota' | 'runs' | 'auth') {
    super(message);
    this.name = 'QuotaExceededError';
    this.code = code;
  }
}

export function isQuotaError(error: unknown): error is QuotaExceededError {
  return (
    error instanceof QuotaExceededError ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { name?: string }).name === 'QuotaExceededError')
  );
}

/** True when a scene's saved clip no longer matches its camera, style, aspect or length. */
export function isClipStale(
  scene: Pick<Scene, 'id' | 'camera' | 'clip'>,
  index: number,
  settings: Pick<ProjectSettings, 'cameraMove' | 'style' | 'aspect' | 'clipSeconds'>,
): boolean {
  const clip = scene.clip;
  if (!clip) return false;
  const camera = resolveCameraMove(scene, index, settings.cameraMove);
  if (clip.camera !== camera) return true;
  if (clip.style && clip.style !== settings.style) return true;
  if (clip.aspect && clip.aspect !== settings.aspect) return true;
  if (settings.clipSeconds > clip.duration + 0.35) return true;
  return false;
}

/** Which engines to try, in order, for a project setting. */
export function engineOrder(setting: ProjectSettings['videoEngine']): ClipEngine[] {
  return setting === 'auto' ? ['wan', 'ltx'] : [setting];
}

/* --------------------------- shared quota block --------------------------- */

let quotaBlock: { at: number; message: string } | null = null;

export function getQuotaBlock(): { at: number; message: string } | null {
  return quotaBlock;
}

export function setQuotaBlock(message: string): void {
  quotaBlock = { at: Date.now(), message };
}

export function clearQuotaBlock(): void {
  quotaBlock = null;
}

/* ------------------------------- HF token -------------------------------- */

const TOKEN_KEY = 'freereel-hf-token';

export function loadHfToken(): string {
  try {
    return window.localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveHfToken(token: string): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Private mode or blocked storage — the token still works for this session.
  }
}

/* ------------------------------ error helpers ----------------------------- */

function classifyError(text: string, httpStatus: number): Error {
  const raw = (text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/exceeded your zero.?gpu quota|zero.?gpu quota|exceeded your (zero.?gpu |gpu )?quota|quota.*left/i.test(raw)) {
    return new QuotaExceededError(
      'Daily free GPU quota reached. ZeroGPU resets 24 hours after first GPU use — add a free Hugging Face token in Settings for 5 minutes a day, or let FreeReel animate stills with cinematic camera motion.',
      'quota',
    );
  }
  if (/runs limit|too many (zero.?gpu )?runs|exceeded your.*runs/i.test(raw)) {
    return new QuotaExceededError(
      'Free GPU runs limit reached for now. ZeroGPU resets 24 hours after first GPU use — add a free Hugging Face token in Settings for more runs, or let FreeReel animate stills with cinematic camera motion.',
      'runs',
    );
  }
  if (/authenticate with a hugging face token|sign in with (a )?hugging face|hf_token/i.test(raw)) {
    return new QuotaExceededError(
      'This free GPU needs a Hugging Face sign-in. Add a free read token in Settings to unlock your 5-minute daily quota.',
      'auth',
    );
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return new Error(
      'The free video Space refused the request — if you added a Hugging Face token, check that it is valid.',
    );
  }
  if (httpStatus === 429) {
    return new Error('The free video Space is rate-limiting requests right now.');
  }
  if (raw) {
    const clean = raw.replace(/^gradio error:\s*/i, '');
    return new Error(clean.length > 220 ? `${clean.slice(0, 217)}…` : clean);
  }
  return new Error(`The free video Space answered with HTTP ${httpStatus}.`);
}

/* ------------------------------ dimensions -------------------------------- */

export function engineDims(engine: ClipEngine, aspect: AspectRatio): { width: number; height: number } {
  if (engine === 'ltx') {
    if (aspect === '9:16') return { width: 448, height: 768 };
    if (aspect === '1:1') return { width: 640, height: 640 };
    return { width: 768, height: 448 };
  }
  if (aspect === '9:16') return { width: 480, height: 832 };
  if (aspect === '1:1') return { width: 640, height: 640 };
  return { width: 832, height: 480 };
}

/* ------------------------------ image prep -------------------------------- */

export interface PreparedImage {
  blob: Blob;
  width: number;
  height: number;
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the scene image.'))),
        'image/jpeg',
        quality,
      );
    } else {
      reject(new Error('This browser cannot encode images.'));
    }
  });
}

/**
 * Crops the free Pollinations footer off (so it never ends up inside the
 * generated clip), then cover-fits the scene image to the exact engine
 * resolution. The video Space then resizes it by a factor of 1: no extra crop.
 */
export async function prepareClipImage(opts: {
  imageDataUrl: string;
  cropFooter: boolean;
  targetWidth: number;
  targetHeight: number;
}): Promise<PreparedImage> {
  const { imageDataUrl, cropFooter, targetWidth, targetHeight } = opts;
  const img = await loadImage(imageDataUrl);
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  if (!iw || !ih) throw new Error('Could not read the scene image.');

  // Same framing as the canvas renderer so clip and still match.
  const inset = cropFooter
    ? { l: 0.012, r: 0.012, t: 0.01, b: 0.076 }
    : { l: 0, r: 0, t: 0, b: 0 };
  const sx0 = iw * inset.l;
  const sy0 = ih * inset.t;
  const sw0 = iw * (1 - inset.l - inset.r);
  const sh0 = ih * (1 - inset.t - inset.b);

  const targetAspect = targetWidth / targetHeight;
  const srcAspect = sw0 / sh0;
  let cx = sx0;
  let cy = sy0;
  let cw = sw0;
  let ch = sh0;
  if (srcAspect > targetAspect) {
    cw = sh0 * targetAspect;
    cx = sx0 + (sw0 - cw) / 2;
  } else {
    ch = sw0 / targetAspect;
    cy = sy0 + (sh0 - ch) / 2;
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, cx, cy, cw, ch, 0, 0, targetWidth, targetHeight);
  const blob = await canvasToJpeg(canvas, 0.93);
  return { blob, width: targetWidth, height: targetHeight };
}

/* ------------------------------ motion prompt ----------------------------- */

const STYLE_MOTION: Record<StyleId, string> = {
  cinematic:
    'live-action cinematic realism, natural dynamic motion, subtle wind, drifting particles and shifting light, shallow depth of field, film-grade color',
  documentary:
    'realistic documentary footage, natural ambient motion in wind, water, foliage, clouds and people, true-to-life detail',
  anime:
    'smooth hand-drawn anime animation, lively hair, fabric and character movement, drifting clouds and sparkling light',
  cyberpunk:
    'neon cyberpunk motion, rain streaks, flickering holograms, drifting steam and shifting reflections',
  watercolor:
    'gentle storybook animation, softly drifting motion, flowing watercolor textures and shimmering light',
  clay: 'charming stop-motion claymation motion, subtle squash-and-stretch, tiny handmade details coming alive',
};

export function buildMotionPrompt(opts: {
  camera: CameraPresetId;
  scene: Pick<Scene, 'narration' | 'imagePrompt'>;
  style: StyleId;
  engine: ClipEngine;
}): string {
  const cam = CAMERA_MAP[opts.camera];
  const styleLine = STYLE_MOTION[opts.style];
  let hint = '';
  if (opts.engine === 'wan') {
    const source = (opts.scene.imagePrompt || opts.scene.narration || '').trim();
    const first = source.split(/(?<=[.!?])\s+/)[0] ?? source;
    hint = first.replace(/\s+/g, ' ').slice(0, 110).trim();
  }
  const parts = [cam.prompt, `${styleLine}.`];
  if (hint) parts.push(`Scene: ${hint}.`);
  parts.push('Smooth, coherent, high-detail motion.');
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

const NEGATIVE_PROMPTS: Record<ClipEngine, string> = {
  wan: 'blurry, low quality, distorted, static, text, watermark, logo, subtitles, deformed, jittery, extra limbs, warped background',
  ltx: 'worst quality, inconsistent motion, blurry, jittery, distorted, static, text, watermark, logo, subtitles',
};

/* ------------------------------- transport -------------------------------- */

function linkAbort(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener('abort', onAbort, { once: true });
  const timer = window.setTimeout(
    () => controller.abort(new DOMException('Timed out', 'TimeoutError')),
    timeoutMs,
  );
  return {
    signal: controller.signal,
    cleanup: () => {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

function authHeaders(token?: string | null): Record<string, string> {
  return token ? { 'X-HF-Authorization': `Bearer ${token}` } : {};
}

export interface ClipProgress {
  note: string;
  eta?: number;
}

interface CallSpaceOptions {
  dims: { width: number; height: number };
  duration: number;
  prompt: string;
  seed: number;
  signal?: AbortSignal;
  onProgress?: (progress: ClipProgress) => void;
  token?: string | null;
}

function buildPayload(engine: ClipEngine, filePath: string, fileName: string, opts: CallSpaceOptions): unknown[] {
  const fileData = { path: filePath, meta: { _type: 'gradio.FileData' }, orig_name: fileName };
  if (engine === 'wan') {
    // generate_video(input_image, prompt, steps, negative_prompt, duration_seconds,
    //               guidance_scale, guidance_scale_2, seed, randomize_seed)
    return [
      fileData,
      opts.prompt,
      4,
      NEGATIVE_PROMPTS.wan,
      opts.duration,
      1.0,
      1.0,
      opts.seed,
      false,
    ];
  }
  // image_to_video(prompt, negative_prompt, input_image_filepath, input_video_filepath,
  //                height, width, mode, duration, frames_to_use, seed, randomize_seed,
  //                guidance_scale, improve_texture)
  return [
    opts.prompt,
    NEGATIVE_PROMPTS.ltx,
    fileData,
    null,
    opts.dims.height,
    opts.dims.width,
    'image-to-video',
    opts.duration,
    9,
    opts.seed,
    false,
    1,
    true,
  ];
}

async function callSpace(
  base: string,
  engine: ClipEngine,
  filePath: string,
  fileName: string,
  opts: CallSpaceOptions,
): Promise<unknown[]> {
  const { signal, onProgress, token } = opts;
  const def = ENGINE_DEFS[engine];
  const auth = authHeaders(token);
  const sessionHash = Math.random().toString(36).slice(2, 13);
  const payload = buildPayload(engine, filePath, fileName, opts);

  /* 1 — join the queue */
  const joinLink = linkAbort(signal, 45_000);
  try {
    onProgress?.({ note: `Sending the scene to ${def.label}…` });
    const joinRes = await fetch(`${base}/gradio_api/queue/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify({
        data: payload,
        fn_index: def.fnIndex,
        session_hash: sessionHash,
        trigger_id: null,
      }),
      signal: joinLink.signal,
    });
    const joinText = await joinRes.text();
    if (!joinRes.ok) {
      throw classifyError(joinText || `The free video Space answered with HTTP ${joinRes.status}.`, joinRes.status);
    }
    try {
      const parsed = JSON.parse(joinText) as { detail?: string };
      if (parsed?.detail && /quota|limit|exceeded/i.test(parsed.detail)) {
        throw classifyError(parsed.detail, joinRes.status);
      }
    } catch (error) {
      if (error instanceof Error && (isQuotaError(error) || error.message.startsWith('Daily free'))) throw error;
      // plain text "join" acknowledgement — all good
    }
  } catch (error) {
    if (isQuotaError(error)) throw error;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if ((error as Error)?.name === 'AbortError') {
      throw new Error('The free video Space did not answer in time.');
    }
    throw error;
  } finally {
    joinLink.cleanup();
  }

  /* 2 — follow the SSE queue stream until the clip is ready */
  const streamLink = linkAbort(signal, 260_000);
  try {
    const sse = await fetch(
      `${base}/gradio_api/queue/data?session_hash=${encodeURIComponent(sessionHash)}`,
      {
        headers: { Accept: 'text/event-stream', ...auth },
        signal: streamLink.signal,
        cache: 'no-store',
      },
    );
    if (!sse.ok || !sse.body) {
      const text = await sse.text().catch(() => '');
      throw classifyError(text || `The free GPU queue failed (HTTP ${sse.status}).`, sse.status);
    }
    const reader = sse.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';
        for (const part of parts) {
          const line = part.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          const raw = line.slice(5).trim();
          if (!raw || raw === 'null') continue;
          let ev: Record<string, unknown>;
          try {
            ev = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            continue;
          }
          const tag = ev.msg;
          if (tag === 'estimation') {
            const rank = typeof ev.rank === 'number' ? ev.rank : 0;
            const eta = typeof ev.eta === 'number' ? ev.eta : undefined;
            const etaText = eta && eta > 1 ? ` · ~${Math.round(eta)}s` : '';
            onProgress?.({
              note: `Queued for a free GPU · ${rank > 0 ? `#${rank + 1} in line` : 'next up'}${etaText}`,
              eta,
            });
          } else if (tag === 'process_starts') {
            onProgress?.({ note: `GPU allocated — animating with ${def.label}…` });
          } else if (tag === 'progress') {
            const list = Array.isArray(ev.progress_data) ? (ev.progress_data as Array<Record<string, unknown>>) : [];
            const pd = list[0];
            const rawP = pd && typeof pd.progress === 'number' ? pd.progress : typeof ev.progress === 'number' ? ev.progress : null;
            if (rawP !== null) {
              const pct = Math.round(clamp(rawP, 0, 1) * 100);
              const desc = pd && typeof pd.desc === 'string' && pd.desc ? ` · ${pd.desc.replace(/^[^A-Za-z0-9]+/, '').slice(0, 32)}` : '';
              onProgress?.({ note: `${def.label} is animating your scene… ${pct}%${desc}` });
            }
          } else if (tag === 'process_completed') {
            reader.cancel().catch(() => undefined);
            const output = ev.output as { error?: unknown; data?: unknown } | null | undefined;
            if (ev.success === false || (output && output.error)) {
              const err = output?.error;
              const detail =
                typeof err === 'string'
                  ? err
                  : err
                    ? JSON.stringify(err)
                    : 'The free video Space reported an unknown error.';
              throw classifyError(detail, 200);
            }
            const data = output?.data ?? output;
            if (!Array.isArray(data)) {
              throw new Error('The free video Space returned an unexpected response.');
            }
            return data;
          } else if (tag === 'close') {
            throw new Error('The free GPU queue closed before the clip finished.');
          }
        }
      }
      throw new Error('The free GPU queue ended before the clip finished.');
    } finally {
      reader.cancel().catch(() => undefined);
    }
  } catch (error) {
    if (isQuotaError(error)) throw error;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if ((error as Error)?.name === 'AbortError') {
      throw new Error('The free GPU took too long — it may be busy. Try again later.');
    }
    throw error;
  } finally {
    streamLink.cleanup();
  }
}

/* ------------------------------ video probe ------------------------------- */

export interface VideoMeta {
  duration: number;
  width: number;
  height: number;
}

export function probeVideo(src: string): Promise<VideoMeta> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    let settled = false;
    let meta: VideoMeta | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        // ignore
      }
      if (ok && meta) resolve(meta);
      else reject(new Error('Could not read the video metadata.'));
    };
    const timer = window.setTimeout(() => finish(false), 15_000);
    video.onloadedmetadata = () => {
      const w = video.videoWidth;
      const h = video.videoHeight;
      const d = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      if (w > 0 && h > 0 && d > 0) {
        meta = { duration: d, width: w, height: h };
        finish(true);
      }
    };
    video.onerror = () => finish(false);
    video.src = src;
  });
}

/* ------------------------------ generate clip ----------------------------- */

export interface GenerateClipOptions {
  scene: Scene;
  index: number;
  settings: ProjectSettings;
  engine: ClipEngine;
  signal?: AbortSignal;
  onProgress?: (progress: ClipProgress) => void;
  /** Optional Hugging Face token (free account → 5 min of ZeroGPU per day). */
  token?: string | null;
}

/**
 * Turns one scene image into a real AI video clip.
 * Throws QuotaExceededError when the shared ZeroGPU quota is used up, an
 * AbortError when cancelled, or a plain Error when the Space(s) failed.
 */
export async function generateClip(opts: GenerateClipOptions): Promise<SceneClip> {
  const { scene, index, settings, engine, signal, onProgress, token } = opts;
  const def = ENGINE_DEFS[engine];
  if (!scene.image) throw new Error('This scene has no image to animate yet.');

  const camera = resolveCameraMove(scene, index, settings.cameraMove);
  const dims = engineDims(engine, settings.aspect);
  const duration = clamp(settings.clipSeconds, def.minDuration, def.maxDuration);
  const prompt = buildMotionPrompt({ camera, scene, style: settings.style, engine });
  const cropFooter = scene.imageSource === 'ai' && scene.imageModel !== 'Dreamshaper';

  onProgress?.({ note: 'Framing your scene for the video model…' });
  const prepared = await prepareClipImage({
    imageDataUrl: scene.image,
    cropFooter,
    targetWidth: dims.width,
    targetHeight: dims.height,
  });
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const fileName = `scene-${index + 1}.jpg`;
  const seed = Math.floor(Math.random() * 1_000_000_000) + 1;
  const auth = authHeaders(token);
  let lastError: unknown = null;

  for (let b = 0; b < def.bases.length; b++) {
    const base = def.bases[b];
    try {
      if (b > 0) onProgress?.({ note: 'Trying the backup Space for this clip…' });

      /* upload the prepared image */
      onProgress?.({ note: `Uploading your scene to ${def.label}…` });
      const upLink = linkAbort(signal, 40_000);
      let serverPath = '';
      try {
        const form = new FormData();
        form.append('files', prepared.blob, fileName);
        const upRes = await fetch(`${base}/gradio_api/upload`, {
          method: 'POST',
          body: form,
          headers: auth,
          signal: upLink.signal,
        });
        if (!upRes.ok) {
          const text = await upRes.text().catch(() => '');
          throw classifyError(text, upRes.status);
        }
        const json = (await upRes.json()) as unknown;
        serverPath = Array.isArray(json)
          ? String(json[0] ?? '')
          : typeof json === 'string'
            ? json
            : '';
        if (!serverPath) throw new Error('The free video Space did not accept the image upload.');
      } catch (error) {
        if (isQuotaError(error)) throw error;
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        if ((error as Error)?.name === 'AbortError') {
          throw new Error('Uploading to the free video Space timed out.');
        }
        throw error;
      } finally {
        upLink.cleanup();
      }

      /* queue + wait for the clip */
      const data = await callSpace(base, engine, serverPath, fileName, {
        dims,
        duration,
        prompt,
        seed,
        signal,
        onProgress,
        token,
      });

      const out = data[0] as { video?: { url?: string }; url?: string } | string | undefined;
      const rawUrl = typeof out === 'string' ? out : (out?.video?.url ?? out?.url);
      if (!rawUrl) throw new Error('The free video Space finished without returning a video file.');
      const videoUrl = /^https?:\/\//i.test(rawUrl)
        ? rawUrl
        : `${base}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;

      /* download the MP4 immediately (Space temp files are ephemeral) */
      onProgress?.({ note: 'Downloading your AI clip…' });
      const dlLink = linkAbort(signal, 60_000);
      let blob: Blob;
      try {
        const res = await fetch(videoUrl, { signal: dlLink.signal, headers: auth });
        if (!res.ok) throw new Error('The AI clip could not be downloaded from the Space.');
        blob = await res.blob();
      } catch (error) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        if ((error as Error)?.name === 'AbortError') throw new Error('Downloading the clip timed out.');
        throw error;
      } finally {
        dlLink.cleanup();
      }
      if (blob.size < 4000) throw new Error('The Space returned an empty clip.');
      const typed = blob.type.startsWith('video/') ? blob : new Blob([blob], { type: 'video/mp4' });
      const dataUrl = await blobToDataUrl(typed);
      let meta: VideoMeta | null = null;
      try {
        meta = await probeVideo(dataUrl);
      } catch {
        meta = null;
      }
      return {
        video: dataUrl,
        engine,
        model: def.model,
        prompt,
        camera,
        duration: meta?.duration ?? duration,
        width: meta?.width ?? dims.width,
        height: meta?.height ?? dims.height,
        fps: def.fps,
        createdAt: Date.now(),
        style: settings.style,
        aspect: settings.aspect,
      };
    } catch (error) {
      if (isQuotaError(error) || signal?.aborted || (error as Error)?.name === 'AbortError') throw error;
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('The free video Space is unavailable right now.');
}
