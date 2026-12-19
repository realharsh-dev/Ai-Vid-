import fixWebmDuration from 'fix-webm-duration';
import type { ExportResult, Project } from '../types';
import { createLiveAudioContext, createMixChain, decodeDataUrl } from './audio';
import { ClipDeck } from './clipDeck';
import { renderMusic } from './music';
import { drawFrame, frameDimensions } from './renderer';
import { buildTimeline, hashString, sleep } from './utils';

export interface ExportProgress {
  elapsed: number;
  total: number;
  fraction: number;
  phase: string;
}

export interface ExportOptions {
  project: Project;
  canvas: HTMLCanvasElement;
  images: Record<string, HTMLImageElement | undefined>;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

function mimeCandidates(): string[] {
  const mp4 = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1.4d401f,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
  ];
  const webm = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm',
  ];
  // MP4 first for maximum compatibility with social platforms. Browsers
  // that support it (Chrome, Edge, Safari) will pick it up automatically.
  return [...mp4, ...webm].filter(
    (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
  );
}

function extensionFor(mime: string): 'webm' | 'mp4' {
  return mime.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
}

/**
 * Renders the finished video in real time: a canvas stream plus a WebAudio
 * mix (narration, synthesized score) are captured by MediaRecorder.
 */
export async function exportProject(opts: ExportOptions): Promise<ExportResult> {
  const { project, canvas, images, onProgress, signal } = opts;
  if (typeof MediaRecorder === 'undefined' || !('captureStream' in HTMLCanvasElement.prototype)) {
    throw new Error(
      'This browser cannot record video from a canvas. Please use the latest Chrome, Edge, Firefox or Safari.',
    );
  }
  const candidates = mimeCandidates();
  if (!candidates.length) {
    throw new Error('This browser does not support any recordable video format.');
  }

  let lastError: unknown = null;
  for (const mime of candidates) {
    try {
      const result = await renderWithMime(project, canvas, images, mime, onProgress, signal);
      if (result.blob.size > 20_000) return result;
      lastError = new Error('The recorder returned an empty file.');
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error;
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Video export failed.');
}

async function renderWithMime(
  project: Project,
  canvas: HTMLCanvasElement,
  images: Record<string, HTMLImageElement | undefined>,
  mime: string,
  onProgress: ExportOptions['onProgress'],
  signal: AbortSignal | undefined,
): Promise<ExportResult> {
  const { settings } = project;
  const timeline = buildTimeline(project.scenes);
  const total = timeline.total;
  const { width: W, height: H } = frameDimensions(project);
  canvas.width = W;
  canvas.height = H;
  const cctx = canvas.getContext('2d');
  if (!cctx) throw new Error('Canvas 2D is unavailable in this browser.');

  // Make sure fonts are resident before the first frame is drawn.
  if (document.fonts?.ready) {
    await document.fonts.ready.catch(() => undefined);
  }
  drawFrame(cctx, W, H, project, 0, { images, timeline });

  const ctx = createLiveAudioContext();
  await ctx.resume();
  const dest = ctx.createMediaStreamDestination();
  const mix = createMixChain(ctx, dest, settings);

  // Render the original score in an offline context while we set up.
  let musicBuffer: AudioBuffer | null = null;
  if (settings.music) {
    try {
      musicBuffer = await renderMusic(
        settings.musicMood,
        total + 0.15,
        ctx.sampleRate,
        hashString(project.title + settings.musicMood + project.id),
      );
    } catch {
      musicBuffer = null;
    }
  }

  // Decode narration voice clips.
  const voiceBuffers = new Map<string, AudioBuffer>();
  for (const item of timeline.scenes) {
    if (item.scene.audio) {
      try {
        voiceBuffers.set(item.scene.id, await decodeDataUrl(ctx, item.scene.audio));
      } catch {
        // A broken clip should not block the export; captions still carry the story.
      }
    }
  }

  // Decode fresh off-screen players for the AI clips (independent from preview).
  const clips = new ClipDeck();
  clips.sync(project);
  if (clips.size > 0) {
    onProgress?.({ elapsed: 0, total, fraction: 0, phase: 'Loading AI clips…' });
    await clips.prepare(signal, 20_000);
  }
  if (signal?.aborted) {
    clips.destroy();
    ctx.close().catch(() => undefined);
    throw new DOMException('Render cancelled', 'AbortError');
  }

  const videoTrack = canvas.captureStream(30).getVideoTracks()[0];
  const audioTrack = dest.stream.getAudioTracks()[0];
  const stream = new MediaStream();
  if (videoTrack) stream.addTrack(videoTrack);
  if (audioTrack) stream.addTrack(audioTrack);

  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: project.settings.aspect === '1:1' ? 4_800_000 : 5_600_000,
    audioBitsPerSecond: 160_000,
  });

  const chunks: BlobPart[] = [];
  const sources: AudioBufferSourceNode[] = [];
  let rafId = 0;
  let stopped = false;
  const preRoll = 0.16;

  const stopEverything = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(rafId);
    for (const src of sources) {
      try {
        src.stop();
      } catch {
        // already ended
      }
    }
    try {
      videoTrack?.stop();
    } catch {
      // ignore
    }
    try {
      audioTrack?.stop();
    } catch {
      // ignore
    }
    clips.destroy();
    ctx.close().catch(() => undefined);
  };

  return await new Promise<ExportResult>((resolve, reject) => {
    let settled = false;
    let recordStartedAt = 0;
    let mediaRecorderError: Error | null = null;

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // ignore
      }
      stopEverything();
      reject(error);
    };

    const onAbort = () => fail(new DOMException('Render cancelled', 'AbortError'));
    if (signal?.aborted) {
      fail(new DOMException('Render cancelled', 'AbortError'));
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = (event) => {
      const err = (event as unknown as { error?: DOMException }).error;
      mediaRecorderError = err ?? new Error('The video recorder encountered an error.');
    };
    recorder.onstop = async () => {
      signal?.removeEventListener('abort', onAbort);
      if (settled) return;
      const wallDuration = recordStartedAt ? (performance.now() - recordStartedAt) / 1000 : total;
      stopEverything();
      try {
        if (mediaRecorderError) throw mediaRecorderError;
        const rawMime = recorder.mimeType || mime;
        const extension = extensionFor(rawMime);
        let blob = new Blob(chunks, { type: rawMime });
        if (extension === 'webm') {
          try {
            blob = await fixWebmDuration(blob, Math.max(1000, Math.round(wallDuration * 1000)), {
              logger: false,
            });
          } catch {
            // Keep the original blob if duration patching fails.
          }
        }
        if (!blob.size) throw new Error('The recorder returned an empty file.');
        const url = URL.createObjectURL(blob);
        settled = true;
        resolve({
          blob,
          url,
          mime: rawMime,
          extension,
          duration: wallDuration,
          width: W,
          height: H,
          size: blob.size,
        });
      } catch (error) {
        settled = true;
        reject(error);
      }
    };

    const start = async () => {
      try {
        recorder.start(400);
        recordStartedAt = performance.now();
        // Give the recorder a beat to initialize, then anchor everything to
        // the audio clock so narration, music and frames stay in sync.
        await sleep(preRoll * 1000, signal);
        const startAt = ctx.currentTime + 0.08;

        for (const item of timeline.scenes) {
          const buf = voiceBuffers.get(item.scene.id);
          if (!buf) continue;
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(mix.voiceInput);
          src.start(startAt + item.start + item.speechStart);
          sources.push(src);
        }
        if (musicBuffer) {
          const musicSrc = ctx.createBufferSource();
          musicSrc.buffer = musicBuffer;
          musicSrc.connect(mix.musicInput);
          musicSrc.start(startAt);
          sources.push(musicSrc);
        }

        clips.setPlaying(true);
        const tick = () => {
          if (settled) return;
          const elapsed = Math.max(0, ctx.currentTime - startAt);
          const t = Math.min(elapsed, total);
          drawFrame(cctx, W, H, project, t, { images, timeline, clips });
          const phase =
            elapsed < 0.1
              ? 'Rolling…'
              : t >= total - 0.05
                ? 'Finishing up…'
                : 'Rendering in real time';
          onProgress?.({
            elapsed: t,
            total,
            fraction: total ? Math.min(1, t / total) : 1,
            phase,
          });
          if (elapsed >= total + 0.06) {
            drawFrame(cctx, W, H, project, total, { images, timeline, clips });
            try {
              if (recorder.state !== 'inactive') recorder.stop();
            } catch {
              // ignore
            }
            return;
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch (error) {
        fail(error);
      }
    };

    start().catch(fail);
  });
}
