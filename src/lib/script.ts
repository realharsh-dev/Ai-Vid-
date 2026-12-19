import { SCENE_COUNT_BY_DURATION, STYLE_MAP } from '../data/presets';
import type { AspectRatio, ScriptSource, StyleId } from '../types';
import { parseJsonLoose, sleep, truncate } from './utils';

export interface ScriptScene {
  narration: string;
  imagePrompt: string;
}

export interface ScriptResult {
  title: string;
  scenes: ScriptScene[];
  source: ScriptSource;
}

export interface ScriptRequest {
  prompt: string;
  style: StyleId;
  aspect: AspectRatio;
  targetDuration: number;
  sceneCount: number;
}

const AGENT = 'FreeReel:1.0:github';

function buildSystemPrompt(req: ScriptRequest): string {
  const style = STYLE_MAP[req.style];
  return [
    'You are FreeReel\'s story director. You write tight, vivid scripts for short videos.',
    'Return ONLY valid JSON with this exact shape:',
    '{"title":"...","scenes":[{"narration":"...","imagePrompt":"..."}]}',
    'Rules:',
    `- Write exactly ${req.sceneCount} scenes that form one coherent mini-story: hook, build-up, payoff.`,
    `- The finished voiceover should last about ${req.targetDuration} seconds in total, so keep each narration to roughly 10 to 22 words.`,
    '- narration is spoken voiceover only: natural, conversational, no emojis, no hashtags, no stage directions, no narrator labels, no quotes around it.',
    '- imagePrompt is a rich visual description for an AI image generator: subject, action, setting, lighting, mood and camera framing. Never ask for text, captions, logos or watermarks in the image.',
    '- Each imagePrompt should show a different moment or angle while feeling visually consistent with the others.',
    `- Visual style for every image: ${style.name.toLowerCase()} — ${style.blurb}.`,
    `- Aspect ratio is ${req.aspect}.`,
    '- Do not include markdown, code fences, comments or anything outside the JSON object.',
  ].join('\n');
}

function buildUserPrompt(req: ScriptRequest): string {
  return `Video idea: ${req.prompt}\nScene count: ${req.sceneCount}\nTarget length: ${req.targetDuration} seconds\nVisual style: ${STYLE_MAP[req.style].name}`;
}

function titleFromPrompt(prompt: string, style: StyleId): string {
  const stop = new Set([
    'a', 'an', 'the', 'of', 'about', 'on', 'in', 'to', 'for', 'and', 'or', 'with', 'that', 'this',
    'make', 'create', 'generate', 'video', 'short', 'clip', 'reel', 'me', 'please', 'cinematic',
    'journey', 'into', 'explainer', 'story',
  ]);
  const words = prompt
    .replace(/[^\w\s'-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const picked = words.filter((w) => !stop.has(w.toLowerCase())).slice(0, 4);
  const base = (picked.length ? picked : words.slice(0, 4)).join(' ');
  if (!base) return `${STYLE_MAP[style].name} Story`;
  return base
    .split(' ')
    .map((w) => (w.length > 3 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
    .replace(/\b\w/, (c) => c.toUpperCase())
    .slice(0, 48);
}

function cleanNarration(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/^(narrator|voiceover|vo|narration)\s*:\s*/i, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
}

function cleanImagePrompt(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, 600);
}

function normalizeScript(raw: unknown, req: ScriptRequest): ScriptResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawScenes = Array.isArray(obj.scenes)
    ? obj.scenes
    : Array.isArray(obj.shots)
      ? obj.shots
      : Array.isArray(obj.storyboard)
        ? obj.storyboard
        : null;
  if (!rawScenes) return null;
  const scenes: ScriptScene[] = [];
  for (const item of rawScenes.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const narration = cleanNarration(s.narration ?? s.voiceover ?? s.text ?? s.line);
    if (!narration) continue;
    const imagePrompt = cleanImagePrompt(
      s.imagePrompt ?? s.image_prompt ?? s.visual ?? s.visualPrompt ?? s.prompt ?? s.image,
    );
    scenes.push({ narration, imagePrompt: imagePrompt || narration });
  }
  if (scenes.length < 2) return null;
  // Respect the requested scene count if the model overshot.
  const trimmed = scenes.slice(0, req.sceneCount);
  const title =
    (typeof obj.title === 'string' && obj.title.replace(/\s+/g, ' ').trim().slice(0, 64)) ||
    titleFromPrompt(req.prompt, req.style);
  return { title, scenes: trimmed, source: 'offline' };
}

function extractContent(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const p = payload as Record<string, unknown>;
  if (typeof p.content === 'string') return p.content;
  const choices = p.choices as Array<Record<string, unknown>> | undefined;
  const message = choices?.[0]?.message as Record<string, unknown> | undefined;
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : (part as { text?: string })?.text ?? ''))
      .join('');
  }
  if (typeof choices?.[0]?.text === 'string') return String(choices[0].text);
  return '';
}

function parseRetryAfter(header: string | null, body: string): number {
  const fromHeader = Number(header);
  if (Number.isFinite(fromHeader) && fromHeader > 0) return fromHeader;
  const m = body.match(/retry after (\d+)\s*s/i);
  if (m) return Number(m[1]);
  const m2 = body.match(/"retry_after"\s*:\s*(\d+)/i);
  if (m2) return Number(m2[1]);
  return 8;
}

async function tryPollinations(
  req: ScriptRequest,
  notes: (note: string) => void,
  signal?: AbortSignal,
): Promise<ScriptResult | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    let res: Response;
    try {
      res = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai-fast',
          messages: [
            { role: 'system', content: buildSystemPrompt(req) },
            { role: 'user', content: buildUserPrompt(req) },
          ],
          temperature: 0.8,
        }),
        signal,
      });
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error;
      return null;
    }

    if (res.ok) {
      let payload: unknown = null;
      try {
        const text = await res.text();
        payload = parseJsonLoose<unknown>(text) ?? { content: text };
      } catch {
        payload = null;
      }
      const content = extractContent(payload);
      const raw = parseJsonLoose<unknown>(content);
      const normalized = normalizeScript(raw, req);
      if (normalized) return { ...normalized, source: 'pollinations' };
      return null;
    }

    const body = await res.text().catch(() => '');
    let wait = parseRetryAfter(res.headers.get('retry-after'), body);
    if (res.status === 402 || /FREE_LIMIT|retry after/i.test(body)) {
      wait = Math.min(wait, 48);
      if (attempt === 0 && wait <= 48) {
        notes(`Free AI writer is cooling down — retrying in ${Math.ceil(wait)}s`);
        const until = Date.now() + (wait + 2) * 1000;
        while (Date.now() < until) {
          await sleep(Math.min(1000, until - Date.now()), signal);
          const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
          if (left > 0) notes(`Free AI writer is cooling down — retrying in ${left}s`);
        }
        continue;
      }
    }
    return null;
  }
  return null;
}

async function tryHorde(
  req: ScriptRequest,
  notes: (note: string) => void,
  signal?: AbortSignal,
): Promise<ScriptResult | null> {
  const prompt = [
    '### Instruction:',
    buildSystemPrompt(req),
    '',
    buildUserPrompt(req),
    '',
    'Respond with the JSON object only.',
    '### Response:',
    '{"title":',
  ].join('\n');

  let id: string | null = null;
  try {
    const submit = await fetch('https://aihorde.net/api/v2/generate/text/async', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: '0000000000',
        'Client-Agent': AGENT,
      },
      body: JSON.stringify({
        prompt,
        params: {
          max_length: 720,
          max_context_length: 4096,
          temperature: 0.75,
          top_p: 0.9,
          rep_pen: 1.08,
          stop_sequence: ['### Instruction'],
        },
        models: ['koboldcpp/Llama-3.2-3B-Instruct'],
        trusted_workers: false,
        slow_workers: true,
      }),
      signal,
    });
    if (!submit.ok) return null;
    const data = (await submit.json()) as { id?: string };
    id = data.id ?? null;
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    return null;
  }
  if (!id) return null;

  notes('Trying a volunteer-run open model…');
  const deadline = Date.now() + 55_000;
  try {
    while (Date.now() < deadline) {
      await sleep(3000, signal);
      const checkRes = await fetch(`https://aihorde.net/api/v2/generate/text/status/${id}`, {
        headers: { 'Client-Agent': AGENT },
        signal,
      });
      if (!checkRes.ok) continue;
      const status = (await checkRes.json()) as {
        done?: boolean;
        faulted?: boolean;
        generations?: Array<{ text?: string }>;
      };
      if (status.faulted) break;
      if (status.done) {
        const text = status.generations?.[0]?.text ?? '';
        const prefixed = text.trimStart().startsWith('{') ? text : `{"title":${text}`;
        const raw = parseJsonLoose<unknown>(prefixed);
        const normalized = normalizeScript(raw, req);
        if (normalized) return { ...normalized, source: 'horde' };
        return null;
      }
    }
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
  } finally {
    // Be polite to the volunteer network and cancel jobs we no longer need.
    fetch(`https://aihorde.net/api/v2/generate/text/status/${id}`, {
      method: 'DELETE',
      headers: { apikey: '0000000000', 'Client-Agent': AGENT },
    }).catch(() => undefined);
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*  Offline storyboard engine — instant, deterministic, always works   */
/* ------------------------------------------------------------------ */

function extractTopic(prompt: string): string {
  let topic = prompt
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /^(please\s+)?(make|create|generate|produce|build|write)\s+(me\s+)?(a|an|the)?\s*([\w-]+\s+){0,3}?(video|reel|short|clip|film|explainer|documentary|story)\s+(about|on|of|for|showing|that shows)?\s*/i,
      '',
    )
    .replace(/^(a|an)\s+/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (topic.length < 3) topic = prompt.trim();
  // Shrink clause-heavy ideas into a clean noun phrase for captions.
  topic = topic.split(/[.;\n]/)[0].trim();
  if (topic.length > 92) topic = truncate(topic, 92).replace(/…$/, '');
  return topic;
}

const STORY_BANK: Record<'wonder' | 'explainer' | 'story', Array<{ n: string; v: string }>> = {
  wonder: [
    { n: "There's a side of {topic} that most people never stop to notice.", v: 'breathtaking wide establishing shot, sense of scale and wonder, golden hour light' },
    { n: 'Look a little closer, and the smallest details begin to tell a much bigger story.', v: 'intimate macro close-up, rich textures, soft directional light, shallow depth of field' },
    { n: 'Every piece fits together with surprising purpose, quiet beauty, and a little mystery.', v: 'dramatic mid-shot, sense of movement and discovery, atmospheric depth' },
    { n: "It's a reminder that the world is stranger, richer, and more connected than it first appears.", v: 'sweeping panoramic view, layered horizon, rich atmosphere, cinematic scale' },
    { n: 'The more you look, the more there is to find.', v: 'mysterious reveal, single beam of light cutting through the dark, deep shadows' },
    { n: "And once you've seen it, you can't quite look at it the same way again.", v: 'iconic closing image, warm afterglow, memorable silhouette, cinematic finale' },
  ],
  explainer: [
    { n: "Here's a question worth pausing for: what's really going on with {topic}?", v: 'curious opening composition, a single striking symbol of the subject, dramatic spotlight' },
    { n: 'It starts with one simple idea that quietly changes how you see everything else.', v: 'clear hero shot, clean uncluttered background, soft rim lighting, editorial style' },
    { n: 'The surprising part is how all the pieces connect, one small detail at a time.', v: 'dynamic split-layer composition, interconnected elements, depth and motion' },
    { n: 'Once you notice the pattern, you start seeing it almost everywhere.', v: 'wide detailed scene, repeating visual rhythm, golden light, sense of scale' },
    { n: 'That is the thing about {topic}: the better you understand it, the more fascinating it becomes.', v: 'rich cinematic tableau, storytelling focal point, warm cool color contrast' },
    { n: "So the next time it comes up, you'll know the real story behind it.", v: 'confident closing shot, beautiful lingering afterglow, strong focal point' },
  ],
  story: [
    { n: 'Every adventure begins with a single spark of curiosity.', v: 'hero establishing shot introducing the world, cinematic lighting, sense of possibility' },
    { n: 'But the road ahead is never quite as simple as it looks.', v: 'dramatic journey shot, winding path, gathering clouds, tension and scale' },
    { n: 'Just when hope starts to fade, something unexpected changes everything.', v: 'turning-point moment, glowing focal detail, dynamic lighting, emotional contrast' },
    { n: 'In the end, the smallest choice makes all the difference.', v: 'emotional close-up, soft rim light, decisive action, cinematic depth of field' },
    { n: 'And quietly, the world is never quite the same again.', v: 'beautiful wide aftermath, golden hour calm, transformed world, cinematic finale' },
    { n: 'Because every great journey starts with one brave step forward.', v: 'iconic final silhouette, warm horizon glow, lasting inspiring image' },
  ],
};

function pickCategory(prompt: string): 'wonder' | 'explainer' | 'story' {
  const p = prompt.toLowerCase();
  if (/\b(why|how|history|explain|explainer|science|secret|truth|facts|guide|what is|what if|story of|documentary)\b/.test(p)) {
    return 'explainer';
  }
  if (/\b(story|journey|adventure|travels|discovers|finds|robot|astronaut|dragon|hero|fox|girl|boy|robot|flower|save|quest)\b/.test(p)) {
    return 'story';
  }
  return 'wonder';
}

export function offlineScript(req: ScriptRequest): ScriptResult {
  const topic = extractTopic(req.prompt);
  const category = pickCategory(req.prompt);
  const bank = STORY_BANK[category];
  const count = Math.min(Math.max(req.sceneCount, 2), bank.length);
  const scenes: ScriptScene[] = bank.slice(0, count).map((tpl) => ({
    narration: tpl.n.replace(/\{topic\}/g, topic),
    imagePrompt: `${topic}, ${tpl.v}`,
  }));
  return { title: titleFromPrompt(req.prompt, req.style), scenes, source: 'offline' };
}

export function makeScriptRequest(
  prompt: string,
  style: StyleId,
  aspect: AspectRatio,
  targetDuration: number,
): ScriptRequest {
  return {
    prompt,
    style,
    aspect,
    targetDuration,
    sceneCount: SCENE_COUNT_BY_DURATION[targetDuration] ?? 4,
  };
}

/**
 * Free script pipeline:
 *  1. Pollinations free tier (fast, GPT-class open writer)
 *  2. AI Horde volunteer text model (open Llama)
 *  3. Local storyboard engine (instant, no network)
 */
export async function generateScript(
  req: ScriptRequest,
  notes: (note: string) => void = () => undefined,
  signal?: AbortSignal,
): Promise<ScriptResult> {
  notes('Writing your story with a free AI writer…');
  const primary = await tryPollinations(req, notes, signal);
  if (primary) return primary;

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const horde = await tryHorde(req, notes, signal);
  if (horde) return horde;

  notes('Free writers are busy — using the offline storyboard engine');
  const offline = offlineScript(req);
  return offline;
}
