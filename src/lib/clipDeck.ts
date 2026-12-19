import type { Project, Scene, StylePreset } from '../types';
import { clamp } from './utils';

/**
 * Plays real AI clips inside the canvas renderer.
 *
 * Every scene clip is short (2–4 s) while a narrated scene lasts 4–10 s, so a
 * "clip plan" stretches the clip with gentle slow motion (down to 0.5×) and,
 * only when the scene is much longer, replays it with a short crossfade.
 * Each scene owns two off-screen <video> elements: while pass k plays, pass
 * k + 1 is pre-rolled on the second element for the crossfade.
 *
 * The same class powers the live preview (kept in sync with the audio clock)
 * and the real-time MediaRecorder export.
 */

export const CLIP_XFADE = 0.65;
const MIN_RATE = 0.5;
const MAX_PASSES = 8;

export interface ClipPlan {
  /** Playback rate (1 = natural speed, 0.5 = half-speed slow motion). */
  rate: number;
  /** Number of times the clip plays (crossfaded) across the scene. */
  passes: number;
  /** Seconds one full pass takes at `rate`. */
  passDuration: number;
  /** Seconds between pass starts (passDuration − crossfade for passes > 1). */
  cycle: number;
  clipDuration: number;
}

export function planClip(duration: number, clipDuration: number): ClipPlan {
  const C = Math.max(0.4, clipDuration);
  const D = Math.max(0.4, duration);
  const F = CLIP_XFADE;
  let passes = 1;
  let rate = C / D;
  if (rate < MIN_RATE) {
    passes = 2;
    rate = (C * passes) / (D + (passes - 1) * F);
    while (rate < MIN_RATE && passes < MAX_PASSES) {
      passes++;
      rate = (C * passes) / (D + (passes - 1) * F);
    }
  }
  rate = clamp(rate, 0.3, 1.25);
  const passDuration = C / rate;
  const cycle = passes > 1 ? passDuration - F : passDuration;
  return { rate, passes, passDuration, cycle, clipDuration: C };
}

export interface PassSlice {
  pass: number;
  /** Seconds into this pass (real time). */
  passTime: number;
  /** Blend weight 0..1. */
  alpha: number;
}

/** Which pass(es) of the clip are visible at `localTime` seconds into a scene. */
export function clipSlices(localTime: number, duration: number, plan: ClipPlan): PassSlice[] {
  const t = Math.max(0, localTime);
  if (plan.passes <= 1) return [{ pass: 0, passTime: t, alpha: 1 }];
  const F = CLIP_XFADE;
  const { cycle, passes } = plan;
  const last = passes - 1;
  // Hold the final pass once the scene (including the outgoing transition) is over.
  const maxT = (last * cycle + plan.passDuration);
  const tc = Math.min(t, maxT);
  const k = Math.min(last, Math.max(0, Math.floor((tc + 1e-6) / cycle)));
  const inPass = tc - k * cycle;
  if (k === 0) return [{ pass: 0, passTime: inPass, alpha: 1 }];
  if (inPass < F) {
    const a = clamp(inPass / F, 0, 1);
    const smooth = a * a * (3 - 2 * a);
    return [
      { pass: k - 1, passTime: plan.passDuration - F + inPass, alpha: 1 - smooth },
      { pass: k, passTime: inPass, alpha: smooth },
    ];
  }
  return [{ pass: k, passTime: inPass, alpha: 1 }];
}

function drawVideoCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  W: number,
  H: number,
  alpha: number,
  style: StylePreset,
): void {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  const scale = Math.max(W / vw, H / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = (W - dw) / 2;
  const dy = (H - dh) / 2;
  ctx.save();
  ctx.globalAlpha = alpha;
  try {
    if (style.filter) ctx.filter = style.filter;
  } catch {
    // Canvas filters unsupported — draw unfiltered.
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, dx, dy, dw, dh);
  ctx.restore();
}

class SceneClipPlayer {
  readonly key: string;
  playing = false;
  private els: [HTMLVideoElement, HTMLVideoElement];
  private slotPass: [number, number] = [-1, -1];
  private slotPlay: [number, number] = [-1, -1];
  private pendingSeek: [number | null, number | null] = [null, null];
  private ready: [boolean, boolean] = [false, false];
  private errored: [boolean, boolean] = [false, false];
  private metaDuration = 0;
  private planKey = '';
  private plan: ClipPlan | null = null;
  private destroyed = false;
  private emitScheduled = false;
  private readonly onUpdate: () => void;

  constructor(
    container: HTMLElement,
    private readonly clipDuration: number,
    src: string,
    key: string,
    onUpdate: () => void,
  ) {
    this.key = key;
    this.onUpdate = onUpdate;
    const make = (slot: 0 | 1): HTMLVideoElement => {
      const video = document.createElement('video');
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.loop = false;
      video.controls = false;
      video.disablePictureInPicture = true;
      video.tabIndex = -1;
      video.setAttribute('playsinline', '');
      video.setAttribute('muted', '');
      video.setAttribute('aria-hidden', 'true');
      container.appendChild(video);

      video.addEventListener('loadedmetadata', () => {
        if (this.destroyed) return;
        if (!this.metaDuration && Number.isFinite(video.duration) && video.duration > 0.2) {
          this.metaDuration = video.duration;
          this.planKey = '';
        }
        const pending = this.pendingSeek[slot];
        if (pending !== null) {
          this.pendingSeek[slot] = null;
          try {
            video.currentTime = clamp(pending, 0, this.maxTime());
          } catch {
            // ignore
          }
        }
      });
      video.addEventListener('loadeddata', () => {
        if (this.destroyed) return;
        this.ready[slot] = true;
        this.emit();
      });
      video.addEventListener('canplay', () => {
        if (this.destroyed) return;
        this.ready[slot] = true;
        this.emit();
      });
      video.addEventListener('seeked', () => {
        if (this.destroyed) return;
        if (!this.playing) this.emit();
      });
      video.addEventListener('error', () => {
        if (this.destroyed) return;
        this.errored[slot] = true;
        this.ready[slot] = false;
        this.emit();
      });
      return video;
    };

    this.els = [make(0), make(1)];
    for (const el of this.els) {
      el.src = src;
      try {
        el.load();
      } catch {
        // ignore
      }
    }
  }

  private effectiveDuration(): number {
    if (this.metaDuration > 0.2) return this.metaDuration;
    return this.clipDuration > 0.2 ? this.clipDuration : 2;
  }

  private maxTime(): number {
    return Math.max(0, this.effectiveDuration() - 0.04);
  }

  private getPlan(duration: number): ClipPlan {
    const C = this.effectiveDuration();
    const key = `${duration.toFixed(3)}|${C.toFixed(3)}`;
    if (!this.plan || this.planKey !== key) {
      this.planKey = key;
      this.plan = planClip(duration, C);
    }
    return this.plan;
  }

  private emit(): void {
    if (this.emitScheduled || this.destroyed) return;
    this.emitScheduled = true;
    queueMicrotask(() => {
      this.emitScheduled = false;
      if (!this.destroyed) this.onUpdate();
    });
  }

  pauseAll(): void {
    for (const el of this.els) {
      if (!el.paused) {
        try {
          el.pause();
        } catch {
          // ignore
        }
      }
    }
    this.slotPlay = [-1, -1];
  }

  waitReady(signal?: AbortSignal, timeoutMs = 15_000): Promise<boolean> {
    const isReady = () =>
      this.els[0].readyState >= 2 || this.els[1].readyState >= 2;
    if (isReady()) return Promise.resolve(true);
    if (this.errored[0] && this.errored[1]) return Promise.resolve(false);
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        for (const el of this.els) {
          el.removeEventListener('loadeddata', check);
          el.removeEventListener('canplay', check);
          el.removeEventListener('loadedmetadata', check);
        }
        resolve(ok);
      };
      const check = () => {
        if (isReady()) finish(true);
        else if (this.errored[0] && this.errored[1]) finish(false);
      };
      const onAbort = () => finish(false);
      const timer = window.setTimeout(() => finish(false), timeoutMs);
      for (const el of this.els) {
        el.addEventListener('loadeddata', check);
        el.addEventListener('canplay', check);
        el.addEventListener('loadedmetadata', check);
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      check();
    });
  }

  private syncSlot(slot: 0 | 1, pass: number, expected: number, maxT: number, rate: number): void {
    const el = this.els[slot];
    const target = clamp(expected, 0, maxT);
    if (this.slotPass[slot] !== pass) {
      this.slotPass[slot] = pass;
      this.slotPlay[slot] = -1;
    }
    if (el.readyState < 1) {
      this.pendingSeek[slot] = target;
      return;
    }
    const seekTo = (t: number) => {
      try {
        el.currentTime = t;
      } catch {
        // ignore
      }
    };
    const startPlayback = (forceSeek: boolean) => {
      if (forceSeek || Math.abs(el.currentTime - target) > 0.06) seekTo(target);
      const speed = clamp(rate, 0.25, 4);
      try {
        el.defaultPlaybackRate = speed;
        el.playbackRate = speed;
      } catch {
        // ignore unsupported rates
      }
      const promise = el.play();
      if (promise && typeof promise.catch === 'function') promise.catch(() => undefined);
    };

    if (this.playing) {
      if (target >= maxT - 0.03) {
        // The pass has finished: hold the last frame.
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - target) > 0.05) seekTo(target);
        return;
      }
      if (this.slotPlay[slot] !== pass) {
        this.slotPlay[slot] = pass;
        // Only seek when the parked frame is not already the right one — a
        // needless seek drops the element to HAVE_METADATA for a few frames.
        startPlayback(Math.abs(el.currentTime - target) > 0.06 || el.ended);
        return;
      }
      if (el.paused) {
        // Ended early, blocked, or paused by the browser — restart in sync.
        startPlayback(el.ended || Math.abs(el.currentTime - target) > 0.22);
      } else if (Math.abs(el.currentTime - target) > 0.3) {
        seekTo(target);
      }
      return;
    }

    // Paused / scrubbing: park the element on the exact frame.
    this.slotPlay[slot] = -1;
    if (!el.paused) el.pause();
    if (Math.abs(el.currentTime - target) > 0.03) seekTo(target);
  }

  draw(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    localTime: number,
    duration: number,
    alpha: number,
    style: StylePreset,
  ): boolean {
    if (this.destroyed) return false;
    const plan = this.getPlan(duration);
    const slices = clipSlices(localTime, duration, plan);
    const maxT = this.maxTime();
    const active: [boolean, boolean] = [false, false];
    const draws: Array<{ slot: 0 | 1; alpha: number; ready: boolean }> = [];

    for (const slice of slices) {
      const slot = (slice.pass % 2) as 0 | 1;
      active[slot] = true;
      const expected = slice.passTime * plan.rate;
      this.syncSlot(slot, slice.pass, expected, maxT, plan.rate);
      const el = this.els[slot];
      const ready = el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0;
      draws.push({ slot, alpha: slice.alpha, ready });
    }

    for (const slot of [0, 1] as const) {
      if (!active[slot] && !this.els[slot].paused) {
        try {
          this.els[slot].pause();
        } catch {
          // ignore
        }
      }
    }

    const usable = draws.filter((d) => d.ready && d.alpha > 0.001);
    if (!usable.length) return false;
    const total = usable.reduce((sum, d) => sum + d.alpha, 0);
    // If one side of a crossfade is not ready yet, show the other at full strength.
    const norm = total < 0.999 ? 1 / total : 1;
    for (const d of usable) {
      drawVideoCover(ctx, this.els[d.slot], W, H, clamp(d.alpha * norm, 0, 1) * alpha, style);
    }
    return true;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const el of this.els) {
      try {
        el.pause();
      } catch {
        // ignore
      }
      el.removeAttribute('src');
      try {
        el.load();
      } catch {
        // ignore
      }
      el.remove();
    }
  }
}

export class ClipDeck {
  private players = new Map<string, SceneClipPlayer>();
  private container: HTMLDivElement | null = null;
  private playing = false;
  private destroyed = false;
  private readonly onUpdate?: () => void;

  constructor(onUpdate?: () => void) {
    this.onUpdate = onUpdate;
  }

  private ensureContainer(): HTMLDivElement {
    if (this.container) return this.container;
    const el = document.createElement('div');
    el.className = 'freereel-clip-deck';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText =
      'position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0.01;pointer-events:none;z-index:-1;';
    document.body.appendChild(el);
    this.container = el;
    return el;
  }

  private emitUpdate(): void {
    if (!this.destroyed) this.onUpdate?.();
  }

  /** Match the loaded clip players to the project's scenes. Cheap to call often. */
  sync(project: Project): void {
    if (this.destroyed) return;
    const wanted = new Map<string, { key: string; src: string; duration: number }>();
    if (project.settings.aiVideo) {
      for (const scene of project.scenes) {
        const clip = scene.clip;
        if (!clip?.video) continue;
        const key = `${clip.createdAt}|${clip.video.length}|${clip.video.slice(-32)}|${clip.duration}`;
        wanted.set(scene.id, { key, src: clip.video, duration: clip.duration });
      }
    }
    for (const [id, player] of [...this.players]) {
      const next = wanted.get(id);
      if (!next || next.key !== player.key) {
        player.destroy();
        this.players.delete(id);
      }
    }
    for (const [id, next] of wanted) {
      if (this.players.has(id)) continue;
      const player = new SceneClipPlayer(
        this.ensureContainer(),
        next.duration,
        next.src,
        next.key,
        () => this.emitUpdate(),
      );
      player.playing = this.playing;
      this.players.set(id, player);
    }
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    for (const player of this.players.values()) {
      player.playing = playing;
      if (!playing) player.pauseAll();
    }
  }

  hasClip(sceneId: string): boolean {
    return this.players.has(sceneId);
  }

  get size(): number {
    return this.players.size;
  }

  drawClip(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    scene: Scene,
    localTime: number,
    duration: number,
    alpha: number,
    style: StylePreset,
  ): boolean {
    const player = this.players.get(scene.id);
    if (!player) return false;
    return player.draw(ctx, W, H, localTime, duration, alpha, style);
  }

  /** Resolves once every clip has a decoded frame (or timed out / aborted). */
  async prepare(signal?: AbortSignal, timeoutMs = 15_000): Promise<void> {
    const list = [...this.players.values()];
    await Promise.all(list.map((player) => player.waitReady(signal, timeoutMs)));
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const player of this.players.values()) player.destroy();
    this.players.clear();
    this.container?.remove();
    this.container = null;
  }
}
