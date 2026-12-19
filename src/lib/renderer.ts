import { ASPECT_MAP, CAMERA_MAP, STYLE_MAP, resolveCameraMove } from '../data/presets';
import type { CameraMoveId, CaptionStyle, Project, Scene, StylePreset, Timeline } from '../types';
import type { ClipDeck } from './clipDeck';
import {
  buildTimeline,
  clamp,
  mulberry32,
  speechDuration,
  truncate,
} from './utils';

const TRANSITION = 0.55;

export interface RenderOptions {
  images: Record<string, HTMLImageElement | undefined>;
  timeline?: Timeline;
  /** Decoded AI clips (image-to-video). Missing or unready clips fall back to stills. */
  clips?: ClipDeck;
  /** Draw a helper overlay for debugging (not used in exports). */
  debug?: boolean;
  /** Preview skips the fade-from-black at t=0 so the opening frame is visible. */
  preview?: boolean;
}

/* ----------------------------- text helpers ----------------------------- */

interface WordTiming {
  text: string;
  start: number;
  end: number;
}

interface CaptionChunk {
  words: WordTiming[];
  displayStart: number;
  displayEnd: number;
}

interface CaptionPlan {
  chunks: CaptionChunk[];
}

const captionPlanCache = new Map<string, CaptionPlan>();

function charWeight(word: string): number {
  const clean = word.replace(/[^A-Za-z0-9'’-]/g, '');
  const syllables = Math.max(1, (clean.match(/[aeiouyAEIOUY]+/g) || []).length);
  let w = 0.5 + syllables * 0.18 + (clean.length > 8 ? 0.1 : 0);
  if (/[.!?]$/.test(word)) w += 0.55;
  else if (/[,;:]$/.test(word)) w += 0.22;
  return w;
}

function buildCaptionPlan(scene: Scene, style: CaptionStyle): CaptionPlan {
  const speech = speechDuration(scene);
  const key = `${scene.narration}|${style}|${speech.toFixed(3)}`;
  const cached = captionPlanCache.get(key);
  if (cached) return cached;

  const rawWords = scene.narration.trim().split(/\s+/).filter(Boolean);
  if (!rawWords.length) {
    const empty: CaptionPlan = { chunks: [] };
    captionPlanCache.set(key, empty);
    return empty;
  }
  const weights = rawWords.map(charWeight);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const speechStart = 0.35;
  const timings: WordTiming[] = [];
  let acc = 0;
  rawWords.forEach((text, i) => {
    const start = speechStart + (acc / totalWeight) * speech;
    acc += weights[i];
    const end = speechStart + (acc / totalWeight) * speech;
    timings.push({ text, start, end });
  });

  const maxWords = style === 'bold' ? 4 : 8;
  const maxChars = style === 'bold' ? 26 : 52;
  const groups: WordTiming[][] = [];
  let current: WordTiming[] = [];
  let currentChars = 0;
  for (let i = 0; i < timings.length; i++) {
    const w = timings[i];
    const wouldExceed = current.length >= maxWords || currentChars + w.text.length + 1 > maxChars;
    if (current.length && wouldExceed) {
      groups.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(w);
    currentChars += w.text.length + 1;
    const endsSentence = /[.!?]$/.test(w.text);
    const endsClause = /[,;:]$/.test(w.text);
    const softBreak =
      (endsSentence && current.length >= 2) ||
      (style === 'clean' && endsClause && current.length >= 4) ||
      (style === 'bold' && endsClause && current.length >= 3);
    if (softBreak && i < timings.length - 1) {
      groups.push(current);
      current = [];
      currentChars = 0;
    }
  }
  if (current.length) groups.push(current);

  const lastEnd = speechStart + speech + 0.35;
  const chunks: CaptionChunk[] = groups.map((g, idx) => {
    const rawStart = g[0].start - 0.08;
    const rawEnd = g[g.length - 1].end + 0.28;
    const displayStart = Math.max(speechStart - 0.1, rawStart);
    const nextStart = idx < groups.length - 1 ? groups[idx + 1][0].start - 0.08 : lastEnd;
    const displayEnd = Math.min(Math.max(rawEnd, displayStart + 0.55), nextStart - 0.02, lastEnd);
    return { words: g, displayStart, displayEnd: Math.max(displayStart + 0.4, displayEnd) };
  });

  const plan: CaptionPlan = { chunks };
  if (captionPlanCache.size > 160) captionPlanCache.clear();
  captionPlanCache.set(key, plan);
  return plan;
}

function setFont(
  ctx: CanvasRenderingContext2D,
  weight: number,
  size: number,
  family: 'sora' | 'inter' | 'mono',
): void {
  const stack =
    family === 'sora'
      ? '"Sora Variable", "Sora", "Segoe UI", sans-serif'
      : family === 'mono'
        ? '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace'
        : '"Inter Variable", "Inter", "Segoe UI", sans-serif';
  ctx.font = `${weight} ${size}px ${stack}`;
}

interface MeasuredWord {
  text: string;
  width: number;
  timing: WordTiming;
}

function layoutLines(
  ctx: CanvasRenderingContext2D,
  words: WordTiming[],
  maxWidth: number,
  transform: (s: string) => string,
  spaceWidth: number,
): { lines: MeasuredWord[][]; widths: number[] } {
  const lines: MeasuredWord[][] = [];
  const widths: number[] = [];
  let line: MeasuredWord[] = [];
  let lineWidth = 0;
  for (const w of words) {
    const display = transform(w.text);
    const width = ctx.measureText(display).width;
    const extra = line.length ? spaceWidth + width : width;
    if (line.length && lineWidth + extra > maxWidth) {
      lines.push(line);
      widths.push(lineWidth);
      line = [];
      lineWidth = 0;
    }
    lineWidth += line.length ? spaceWidth + width : width;
    line.push({ text: display, width, timing: w });
  }
  if (line.length) {
    lines.push(line);
    widths.push(lineWidth);
  }
  return { lines, widths };
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/* ----------------------------- scene visuals ---------------------------- */

function drawPlaceholder(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  style: StylePreset,
  localTime: number,
  index: number,
): void {
  const [c0, c1, c2, c3, c4] = style.palette;
  const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
  g.addColorStop(0, c0);
  g.addColorStop(0.55, c1);
  g.addColorStop(1, '#05060b');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const blobs: Array<[string, number, number, number]> = [
    [c2, 0.3 + 0.1 * Math.sin(localTime * 0.4 + index), 0.36, 0.46],
    [c4, 0.72 + 0.08 * Math.cos(localTime * 0.33 + index * 2), 0.5, 0.4],
    [c3, 0.56, 0.22 + 0.06 * Math.sin(localTime * 0.25), 0.26],
  ];
  for (const [color, x, y, spread] of blobs) {
    const r = Math.max(W, H) * spread * 0.7;
    const rad = ctx.createRadialGradient(x * W, y * H, 0, x * W, y * H, r);
    rad.addColorStop(0, hexAlpha(color, 0.55));
    rad.addColorStop(1, hexAlpha(color, 0));
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
  // Abstract horizon
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += W / 48) {
    const u = x / W;
    const y = H * 0.7 + Math.sin(u * 7 + index) * H * 0.045 + Math.sin(u * 15 + index * 3) * H * 0.02;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fillStyle = 'rgba(4,5,10,0.72)';
  ctx.fill();
}

function hexAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface DrawSceneParams {
  ctx: CanvasRenderingContext2D;
  W: number;
  H: number;
  scene: Scene;
  style: StylePreset;
  localTime: number;
  duration: number;
  index: number;
  image?: HTMLImageElement;
  accent: string;
  motion: number;
  alpha: number;
  cameraMove: CameraMoveId;
  clips?: ClipDeck;
}

function drawSceneBackground(params: DrawSceneParams): void {
  const {
    ctx,
    W,
    H,
    scene,
    style,
    localTime,
    duration,
    index,
    image,
    accent,
    motion,
    alpha,
    cameraMove,
    clips,
  } = params;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#04050a';
  ctx.fillRect(0, 0, W, H);

  // 1) Real AI image-to-video clip, when one is loaded and a frame is ready.
  let drewClip = false;
  if (clips && scene.clip) {
    drewClip = clips.drawClip(ctx, W, H, scene, localTime, duration, alpha, style);
    ctx.globalAlpha = alpha;
  }

  if (!drewClip) {
    const ease = clamp(localTime / Math.max(0.001, duration), 0, 1);
    const m = 0.4 + clamp(motion, 0, 1) * 0.95;

    if (image && image.naturalWidth > 0 && image.naturalHeight > 0) {
      const iw = image.naturalWidth;
      const ih = image.naturalHeight;
      // Free-tier Pollinations renders carry a small footer in the bottom-right;
      // frame the shot above it so the video itself stays clean.
      const isPollinations = scene.imageSource === 'ai' && scene.imageModel !== 'Dreamshaper';
      const inset = isPollinations
        ? { l: 0.012, r: 0.012, t: 0.01, b: 0.076 }
        : { l: 0.004, r: 0.004, t: 0.004, b: 0.004 };
      const sx = iw * inset.l;
      const sy = ih * inset.t;
      const sw = iw * (1 - inset.l - inset.r);
      const sh = ih * (1 - inset.t - inset.b);

      // Camera-motion preset for stills — also the automatic fallback when no
      // AI clip is available (quota used up, Space busy, or AI video is off).
      const cam = CAMERA_MAP[resolveCameraMove(scene, index, cameraMove)];
      let pe: number;
      if (cam.ease === 'in-out') pe = ease * ease * (3 - 2 * ease);
      else if (cam.ease === 'out') pe = 1 - Math.pow(1 - ease, 3);
      else pe = ease * ease * (3 - 2 * ease) * 0.35 + ease * 0.65;

      const zoomA = 1 + (cam.zoomFrom - 1) * m;
      const zoomB = 1 + (cam.zoomTo - 1) * m;
      const zoom = Math.max(1.012, zoomA + (zoomB - zoomA) * pe);
      let panX = (cam.panXFrom + (cam.panXTo - cam.panXFrom) * pe) * m;
      let panY = (cam.panYFrom + (cam.panYTo - cam.panYFrom) * pe) * m;
      if (cam.shake) {
        const s = cam.shake * m;
        const t = localTime;
        panX +=
          s *
          (Math.sin(t * 2.1 + index * 1.3) * 0.55 +
            Math.sin(t * 5.3 + 0.7) * 0.3 +
            Math.sin(t * 9.7 + index) * 0.15);
        panY +=
          s *
          (Math.cos(t * 1.7 + index * 0.9) * 0.55 +
            Math.cos(t * 4.4 + 1.1) * 0.3 +
            Math.sin(t * 8.3 + index * 2) * 0.15);
      }
      // Never pan past the zoom's slack, so the frame is always covered.
      const slack = ((zoom - 1) / (2 * zoom)) * 0.94;
      panX = clamp(panX, -slack, slack);
      panY = clamp(panY, -slack, slack);

      const cover = Math.max(W / sw, H / sh);
      const dw = sw * cover * zoom;
      const dh = sh * cover * zoom;
      const dx = W / 2 + panX * W - dw / 2;
      const dy = H / 2 + panY * H - dh / 2;

      ctx.save();
      try {
        ctx.filter = style.filter;
      } catch {
        // Canvas filter is unsupported in a few older browsers; ignore.
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.globalAlpha = alpha;
      ctx.drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh);
      ctx.restore();
    } else {
      drawPlaceholder(ctx, W, H, style, localTime, index);
    }
  }

  // Style colour wash
  const [c0, c1, c2, c3, c4] = style.palette;
  ctx.save();
  ctx.globalCompositeOperation = style.washMode;
  const wash = ctx.createLinearGradient(0, 0, W, H);
  wash.addColorStop(0, hexAlpha(c0, 0.62));
  wash.addColorStop(0.55, hexAlpha(c2, 0.24));
  wash.addColorStop(1, hexAlpha(c4, 0.38));
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // Drifting light leak
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const lx = W * (0.18 + 0.64 * (0.5 + 0.5 * Math.sin(localTime * 0.22 + index * 1.7)));
  const ly = H * (0.16 + 0.2 * Math.cos(localTime * 0.17 + index));
  const leakR = Math.max(W, H) * 0.5;
  const leak = ctx.createRadialGradient(lx, ly, 0, lx, ly, leakR);
  leak.addColorStop(0, hexAlpha(c3, 0.26 * (0.6 + 0.4 * Math.sin(localTime * 0.3 + 1))));
  leak.addColorStop(0.5, hexAlpha(accent, 0.08));
  leak.addColorStop(1, hexAlpha(accent, 0));
  ctx.fillStyle = leak;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // Top & bottom cinematic shading for text readability
  const topShade = ctx.createLinearGradient(0, 0, 0, H * 0.3);
  topShade.addColorStop(0, 'rgba(3,4,9,0.55)');
  topShade.addColorStop(1, 'rgba(3,4,9,0)');
  ctx.fillStyle = topShade;
  ctx.fillRect(0, 0, W, H * 0.3);

  const bottomShade = ctx.createLinearGradient(0, H * 0.58, 0, H);
  bottomShade.addColorStop(0, 'rgba(3,4,9,0)');
  bottomShade.addColorStop(0.6, 'rgba(3,4,9,0.44)');
  bottomShade.addColorStop(1, 'rgba(3,4,9,0.82)');
  ctx.fillStyle = bottomShade;
  ctx.fillRect(0, H * 0.58, W, H * 0.42);

  // Vignette
  const vig = ctx.createRadialGradient(
    W / 2,
    H * 0.48,
    Math.min(W, H) * 0.32,
    W / 2,
    H * 0.5,
    Math.max(W, H) * 0.72,
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, `rgba(0,0,0,${style.vignette})`);
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);

  ctx.restore();
}

/* ------------------------------- overlays ------------------------------- */

let grainTile: HTMLCanvasElement | null = null;

function getGrainTile(): HTMLCanvasElement {
  if (grainTile) return grainTile;
  const c = document.createElement('canvas');
  c.width = 220;
  c.height = 220;
  const g = c.getContext('2d');
  if (g) {
    const img = g.createImageData(c.width, c.height);
    const rnd = mulberry32(9871);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.floor(rnd() * 255);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 70;
    }
    g.putImageData(img, 0, 0);
  }
  grainTile = c;
  return c;
}

function drawGrain(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  amount: number,
  localTime: number,
  frameIndex: number,
): void {
  if (amount <= 0.001) return;
  const tile = getGrainTile();
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = clamp(amount * 2.1, 0, 0.22);
  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern) {
    const ox = (frameIndex * 37) % 220;
    const oy = (frameIndex * 53) % 220;
    ctx.translate(-ox, -oy);
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, W + 220, H + 220);
  }
  ctx.restore();
}

function drawProgressBar(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  fraction: number,
  accent: string,
): void {
  const h = Math.max(3, Math.round(H * 0.0055));
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(0, 0, W, h);
  const grad = ctx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, accent);
  grad.addColorStop(1, '#ffffff');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W * clamp(fraction, 0, 1), h);
  ctx.restore();
}

function drawTitleOverlay(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  project: Project,
  localTime: number,
  accent: string,
): void {
  const START = 0.35;
  const END = 3.05;
  if (localTime < START || localTime > END) return;
  const fadeIn = clamp((localTime - START) / 0.55, 0, 1);
  const fadeOut = clamp((END - localTime) / 0.45, 0, 1);
  const vis = Math.min(fadeIn, fadeOut);
  if (vis <= 0) return;
  const easeOut = 1 - Math.pow(1 - fadeIn, 3);
  const style = STYLE_MAP[project.settings.style];
  const aspect = project.settings.aspect;
  const base = Math.min(W, H);

  const titleFont = Math.round(
    aspect === '9:16' ? base * 0.092 : aspect === '1:1' ? base * 0.07 : base * 0.082,
  );
  const titleSize = clamp(titleFont, 38, 76);
  const eyebrowSize = clamp(Math.round(base * 0.022), 13, 20);
  const maxWidth = W * (aspect === '1:1' ? 0.8 : 0.78);
  const centerX = W / 2;
  const topY = H * (aspect === '9:16' ? 0.185 : aspect === '1:1' ? 0.2 : 0.2);

  // Soft dark backdrop behind the title
  const shade = ctx.createLinearGradient(0, 0, 0, topY + titleSize * 4);
  shade.addColorStop(0, `rgba(3,4,9,${0.5 * vis})`);
  shade.addColorStop(0.7, `rgba(3,4,9,${0.22 * vis})`);
  shade.addColorStop(1, 'rgba(3,4,9,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, topY + titleSize * 4);

  ctx.save();
  ctx.globalAlpha = vis;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Eyebrow
  setFont(ctx, 600, eyebrowSize, 'mono');
  const eyebrow = `A ${style.name.toUpperCase()} SHORT`;
  const ebWidth = ctx.measureText(eyebrow).width;
  const ebY = topY - titleSize * 1.15 - (1 - easeOut) * 10;
  ctx.fillStyle = accent;
  // small line before eyebrow
  const lineW = Math.min(46, ebWidth * 0.3);
  ctx.fillRect(centerX - ebWidth / 2 - lineW - 14, ebY, lineW, 2);
  ctx.fillRect(centerX + ebWidth / 2 + 14, ebY, lineW, 2);
  ctx.fillText(eyebrow, centerX, ebY);

  // Title (wrapped, max 2-3 lines)
  setFont(ctx, 700, titleSize, 'sora');
  const words = project.title.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  const finalLines = lines.slice(0, 3);
  const lineHeight = titleSize * 1.12;
  const startY = topY - (1 - easeOut) * 18;
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 4;
  finalLines.forEach((text, i) => {
    const display = i === finalLines.length - 1 && lines.length <= 2 && text.length < 18 ? text : text;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(display, centerX, startY + i * lineHeight);
  });
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.restore();
}

function drawCaptions(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  captionStyle: CaptionStyle,
  localTime: number,
  accent: string,
  aspect: Project['settings']['aspect'],
): void {
  const plan = buildCaptionPlan(scene, captionStyle);
  if (!plan.chunks.length) return;
  const chunk = plan.chunks.find((c) => localTime >= c.displayStart && localTime <= c.displayEnd);
  if (!chunk) return;

  const base = Math.min(W, H);
  const bold = captionStyle === 'bold';
  const fontSize = bold
    ? clamp(Math.round(base * (aspect === '9:16' ? 0.066 : aspect === '1:1' ? 0.056 : 0.058)), 32, 56)
    : clamp(Math.round(base * (aspect === '9:16' ? 0.052 : aspect === '1:1' ? 0.046 : 0.046)), 26, 44);
  const spaceWidth = fontSize * (bold ? 0.3 : 0.27);
  const maxWidth = W * (aspect === '9:16' ? 0.84 : aspect === '1:1' ? 0.8 : 0.78);
  const lineHeight = fontSize * (bold ? 1.24 : 1.34);

  setFont(ctx, bold ? 800 : 600, fontSize, bold ? 'sora' : 'inter');
  const transform = bold ? (s: string) => s.toUpperCase() : (s: string) => s;
  const { lines, widths } = layoutLines(ctx, chunk.words, maxWidth, transform, spaceWidth);
  if (!lines.length) return;

  // Animation in/out
  const inT = clamp((localTime - chunk.displayStart) / 0.2, 0, 1);
  const outT = clamp((chunk.displayEnd - localTime) / 0.14, 0, 1);
  const alpha = Math.min(1, inT * 1.15) * Math.min(1, outT * 1.1);
  const rise = (1 - (1 - Math.pow(1 - inT, 3))) * fontSize * 0.28;

  const bottomMargin = H * (aspect === '9:16' ? 0.185 : aspect === '16:9' ? 0.115 : 0.13);
  const blockHeight = lines.length * lineHeight;
  const firstLineCenterY = H - bottomMargin - blockHeight + lineHeight / 2 + rise;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  if (bold) {
    // Backdrop pill behind the caption
    const maxLineW = Math.max(...widths);
    const padX = Math.max(18, fontSize * 0.48);
    const padY = Math.max(11, fontSize * 0.32);
    const boxW = maxLineW + padX * 2;
    const boxH = blockHeight + padY * 1.5;
    const boxX = (W - boxW) / 2;
    const boxY = H - bottomMargin - boxH + rise + (blockHeight - boxH) / 2 + padY * 0.18;
    ctx.fillStyle = 'rgba(6, 7, 14, 0.62)';
    roundRect(ctx, boxX, boxY, boxW, boxH, Math.max(14, fontSize * 0.34));
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  lines.forEach((line, li) => {
    const y = firstLineCenterY + li * lineHeight;
    let x = (W - widths[li]) / 2;
    for (const word of line) {
      const active = localTime >= word.timing.start - 0.02 && localTime <= word.timing.end + 0.06;
      if (bold) {
        if (active) {
          ctx.save();
          ctx.shadowColor = accent;
          ctx.shadowBlur = fontSize * 0.45;
          ctx.fillStyle = accent;
          ctx.fillText(word.text, x, y);
          ctx.restore();
        } else {
          ctx.fillStyle = '#ffffff';
          ctx.fillText(word.text, x, y);
        }
      } else {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = active ? accent : '#ffffff';
        ctx.fillText(word.text, x, y);
        ctx.restore();
      }
      x += word.width + spaceWidth;
    }
  });

  ctx.restore();
}

/* -------------------------------- frame -------------------------------- */

function drawSceneFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  project: Project,
  scene: Scene,
  localTime: number,
  duration: number,
  index: number,
  image: HTMLImageElement | undefined,
  alpha: number,
  frameIndex: number,
  timeline: Timeline,
  absoluteTime: number,
  clips: ClipDeck | undefined,
): void {
  const { settings } = project;
  const style = STYLE_MAP[settings.style];
  drawSceneBackground({
    ctx,
    W,
    H,
    scene,
    style,
    localTime,
    duration,
    index,
    image,
    accent: settings.accent,
    motion: settings.motion,
    alpha,
    cameraMove: settings.cameraMove,
    clips,
  });
  // Overlays are drawn at full opacity once the crossfade resolves. During a
  // crossfade, fade the incoming scene's overlays in with it.
  const overlayAlpha = alpha;
  if (overlayAlpha < 0.999) {
    ctx.save();
    ctx.globalAlpha = overlayAlpha;
  }
  drawGrain(ctx, W, H, style.grain, localTime, frameIndex + index * 19);
  if (index === 0) {
    drawTitleOverlay(ctx, W, H, project, localTime, settings.accent);
  }
  if (settings.captions) {
    drawCaptions(ctx, W, H, scene, settings.captionStyle, localTime, settings.accent, settings.aspect);
  }
  if (overlayAlpha < 0.999) ctx.restore();
  void timeline;
  void absoluteTime;
}

/**
 * The single source of truth for every frame — used for the live preview and
 * for the recorded export.
 */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: Project,
  time: number,
  options: RenderOptions,
): void {
  const timeline = options.timeline ?? buildTimeline(project.scenes);
  const W = width;
  const H = height;
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#04050a';
  ctx.fillRect(0, 0, W, H);

  if (!timeline.scenes.length) {
    ctx.restore();
    return;
  }
  const t = clamp(time, 0, timeline.total);
  const frameIndex = Math.floor(t * 30);
  let item = timeline.scenes[timeline.scenes.length - 1];
  for (const candidate of timeline.scenes) {
    if (t >= candidate.start && t < candidate.end) {
      item = candidate;
      break;
    }
  }
  const localTime = t - item.start;
  const image = options.images[item.scene.id];
  const clips = options.clips;

  if (localTime < TRANSITION && item.index > 0) {
    const prev = timeline.scenes[item.index - 1];
    const prevLocal = prev.duration + localTime;
    // Draw outgoing scene near its end, then fade in the incoming scene.
    drawSceneFrame(
      ctx, W, H, project, prev.scene, prevLocal, prev.duration, prev.index,
      options.images[prev.scene.id], 1, frameIndex, timeline, t, clips,
    );
    const a = clamp(localTime / TRANSITION, 0, 1);
    const eased = a * a * (3 - 2 * a);
    drawSceneFrame(
      ctx, W, H, project, item.scene, localTime, item.duration, item.index,
      image, eased, frameIndex, timeline, t, clips,
    );
  } else {
    drawSceneFrame(
      ctx, W, H, project, item.scene, localTime, item.duration, item.index,
      image, 1, frameIndex, timeline, t, clips,
    );
  }

  // Global film grain to bind transitions together
  drawGrain(ctx, W, H, 0.022, localTime, frameIndex);

  // Accent top progress bar
  drawProgressBar(ctx, W, H, timeline.total ? t / timeline.total : 0, project.settings.accent);

  // Fade from black at the very start and to black at the end
  const fadeIn = options.preview ? 0 : 1 - clamp(t / 0.45, 0, 1);
  const fadeOut = clamp((t - (timeline.total - 0.6)) / 0.6, 0, 1);
  const black = Math.max(fadeIn, fadeOut);
  if (black > 0.001) {
    ctx.fillStyle = `rgba(0,0,0,${black})`;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

export function frameDimensions(project: Project): { width: number; height: number } {
  const a = ASPECT_MAP[project.settings.aspect];
  return { width: a.width, height: a.height };
}

export function titleForFile(project: Project): string {
  return truncate(project.title || 'freereel-video', 48);
}
