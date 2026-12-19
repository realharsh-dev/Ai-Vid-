import type { KokoroTTS } from 'kokoro-js';
import { arrayBufferToBase64 } from './utils';

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

export interface ModelLoadProgress {
  percent: number;
  note: string;
}

export interface SpeechResult {
  dataUrl: string;
  duration: number;
  voice: string;
  sampleRate: number;
}

let instance: KokoroTTS | null = null;
let loadingPromise: Promise<KokoroTTS> | null = null;

interface TransformersProgress {
  status?: string;
  name?: string;
  file?: string;
  loaded?: number;
  total?: number;
  progress?: number;
}

/** Loads the open Kokoro-82M voice model once, entirely in the browser. */
export async function loadVoiceModel(
  onProgress?: (p: ModelLoadProgress) => void,
): Promise<KokoroTTS> {
  if (instance) {
    onProgress?.({ percent: 100, note: 'Voice model ready' });
    return instance;
  }
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    onProgress?.({ percent: 0, note: 'Waking up the local voice model…' });
    const { KokoroTTS: Kokoro } = await import('kokoro-js');
    const files = new Map<string, { loaded: number; total: number }>();
    let lastPercent = 0;

    const handleProgress = (info: TransformersProgress) => {
      const file = info.file ?? info.name ?? 'model';
      if (info.status === 'progress' && typeof info.total === 'number' && info.total > 0) {
        files.set(file, {
          loaded: typeof info.loaded === 'number' ? info.loaded : 0,
          total: info.total,
        });
      } else if (info.status === 'done' && files.has(file)) {
        const entry = files.get(file)!;
        entry.loaded = entry.total;
      } else if (info.status === 'ready') {
        lastPercent = Math.max(lastPercent, 99);
        onProgress?.({ percent: lastPercent, note: 'Preparing the voice engine…' });
        return;
      }
      // Only count the large weight files toward the progress bar.
      let loaded = 0;
      let total = 0;
      for (const entry of files.values()) {
        if (entry.total >= 500_000) {
          loaded += Math.min(entry.loaded, entry.total);
          total += entry.total;
        }
      }
      if (total > 0) {
        const percent = Math.min(99, Math.round((loaded / total) * 100));
        if (percent !== lastPercent) {
          lastPercent = percent;
          onProgress?.({
            percent,
            note: loaded >= total ? 'Starting the voice engine…' : `Downloading local voice model · ${percent}%`,
          });
        }
      }
    };

    const tts = await Kokoro.from_pretrained(MODEL_ID, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: handleProgress as never,
    });
    instance = tts;
    onProgress?.({ percent: 100, note: 'Voice model ready' });
    return tts;
  })();

  try {
    return await loadingPromise;
  } catch (error) {
    loadingPromise = null;
    instance = null;
    throw error;
  }
}

export function isVoiceModelLoaded(): boolean {
  return instance !== null;
}

function cleanForSpeech(text: string): string {
  return text
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/[*_#`>~]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Generates narration with the local Kokoro model and returns a WAV data URL. */
export async function generateSpeech(
  text: string,
  voice: string,
  onProgress?: (p: ModelLoadProgress) => void,
): Promise<SpeechResult> {
  const clean = cleanForSpeech(text);
  if (!clean) throw new Error('Nothing to narrate in this scene.');
  const tts = await loadVoiceModel(onProgress);
  if (!tts) throw new Error('Voice model is unavailable.');
  // Kokoro.js accepts 510 phoneme tokens; split very long lines defensively.
  const chunks = splitForTts(clean);
  if (chunks.length === 1) {
    const audio = await tts.generate(chunks[0], { voice: voice as never, speed: 1 });
    return packAudio(audio, voice);
  }
  const parts: Array<{ data: Float32Array; sampleRate: number }> = [];
  for (const chunk of chunks) {
    const audio = await tts.generate(chunk, { voice: voice as never, speed: 1 });
    parts.push({ data: audio.audio as Float32Array, sampleRate: audio.sampling_rate });
  }
  const merged = mergeAudio(parts);
  return packMerged(merged, voice);
}

function splitForTts(text: string): string[] {
  if (text.length <= 240) return [text];
  const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  const chunks: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if ((current + sentence).length > 240 && current) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  // If a single sentence is still very long, split on commas/spaces.
  return chunks.flatMap((chunk) => {
    if (chunk.length <= 300) return [chunk];
    const out: string[] = [];
    let rest = chunk;
    while (rest.length > 300) {
      let cut = rest.lastIndexOf(',', 280);
      if (cut < 120) cut = rest.lastIndexOf(' ', 280);
      if (cut < 80) cut = 280;
      out.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) out.push(rest);
    return out;
  });
}

function packAudio(
  audio: { audio: Float32Array; sampling_rate: number; toWav: () => ArrayBuffer },
  voice: string,
): SpeechResult {
  const wav = audio.toWav();
  const dataUrl = `data:audio/wav;base64,${arrayBufferToBase64(wav)}`;
  return {
    dataUrl,
    duration: audio.audio.length / audio.sampling_rate,
    voice,
    sampleRate: audio.sampling_rate,
  };
}

function mergeAudio(parts: Array<{ data: Float32Array; sampleRate: number }>): {
  data: Float32Array;
  sampleRate: number;
} {
  const sampleRate = parts[0].sampleRate;
  const pauseSamples = Math.round(sampleRate * 0.16);
  const total =
    parts.reduce((sum, p) => sum + p.data.length, 0) + pauseSamples * (parts.length - 1);
  const out = new Float32Array(total);
  let offset = 0;
  parts.forEach((part, i) => {
    out.set(part.data, offset);
    offset += part.data.length;
    if (i < parts.length - 1) {
      // tiny fade + pause between chunks
      const fade = Math.min(240, part.data.length);
      for (let k = 0; k < fade; k++) out[offset - fade + k] *= k / fade;
      offset += pauseSamples;
    }
  });
  return { data: out, sampleRate };
}

function packMerged(
  merged: { data: Float32Array; sampleRate: number },
  voice: string,
): SpeechResult {
  const wav = encodeWav(merged.data, merged.sampleRate);
  const dataUrl = `data:audio/wav;base64,${arrayBufferToBase64(wav)}`;
  return {
    dataUrl,
    duration: merged.data.length / merged.sampleRate,
    voice,
    sampleRate: merged.sampleRate,
  };
}

/** 16-bit mono WAV encoder. */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}
