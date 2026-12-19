import type { Project, Scene, Timeline, TimelineScene } from '../types';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function uid(prefix = ''): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}${rand}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
    function onAbort() {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Deterministic 32-bit hash for seeds and procedural art. */
export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function formatDurationPrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'freereel-video'
  );
}

export function truncate(input: string, max: number): string {
  if (input.length <= max) return input;
  return `${input.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Rough speech length for scenes that have not been voiced yet. */
export function estimateSpeechDuration(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 2.2;
  let units = 0;
  for (const raw of words) {
    const w = raw.replace(/[^A-Za-z0-9'’-]/g, '');
    const syllables = Math.max(1, (w.match(/[aeiouyAEIOUY]+/g) || []).length);
    units += 0.55 + syllables * 0.17 + (w.length > 8 ? 0.1 : 0);
    if (/[.!?]$/.test(raw)) units += 0.35;
    if (/[,;:]$/.test(raw)) units += 0.14;
  }
  return Math.max(1.5, units * 0.62 + 0.35);
}

/** Scene on-screen duration: narration + breathing room. */
export function sceneDuration(scene: Scene): number {
  const speech = scene.audioDuration
    ? scene.audioDuration
    : estimateSpeechDuration(scene.narration);
  return Math.max(3.7, speech + 0.95);
}

export function speechDuration(scene: Scene): number {
  return scene.audioDuration ?? estimateSpeechDuration(scene.narration);
}

export function buildTimeline(scenes: Scene[]): Timeline {
  let cursor = 0;
  const items: TimelineScene[] = scenes.map((scene, index) => {
    const duration = sceneDuration(scene);
    const speech = Math.min(speechDuration(scene), duration - 0.5);
    const item: TimelineScene = {
      scene,
      index,
      start: cursor,
      end: cursor + duration,
      duration,
      speechStart: 0.35,
      speechDuration: speech,
    };
    cursor += duration;
    return item;
  });
  return { scenes: items, total: cursor };
}

export function totalDuration(scenes: Scene[]): number {
  return scenes.reduce((sum, s) => sum + sceneDuration(s), 0);
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) throw new Error('Invalid data URL');
  const meta = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  if (meta.includes(';base64')) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }
  return new TextEncoder().encode(decodeURIComponent(body)).buffer;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Pulls a JSON object out of an LLM reply that may include code fences or chatter. */
export function parseJsonLoose<T>(text: string): T | null {
  if (!text) return null;
  const cleaned = text
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const candidates: string[] = [cleaned];
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(cleaned.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as T;
    } catch {
      // Remove trailing commas and smart quotes, then retry.
      try {
        const fixed = candidate
          .replace(/[\u201c\u201d]/g, '"')
          .replace(/,\s*([}\]])/g, '$1');
        return JSON.parse(fixed) as T;
      } catch {
        // keep trying
      }
    }
  }
  return null;
}

export function downloadUrl(url: string, filename: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image'));
    img.src = src;
  });
}

export function prettyModelName(model: string): string {
  if (/sana/i.test(model)) return 'Sana';
  if (/flux/i.test(model)) return 'FLUX';
  if (/dreamshaper/i.test(model)) return 'DreamShaper';
  return model;
}

export function makeEmptyProjectLike(project: Project): Project {
  return { ...project, scenes: project.scenes.map((s) => ({ ...s })) };
}

export function timeAgo(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
