import { ASPECT_MAP, STYLE_MAP } from '../data/presets';
import type { AspectRatio, StyleId } from '../types';
import { hashString, mulberry32 } from './utils';

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function mixHex(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const c = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `rgb(${c(r1, r2)}, ${c(g1, g2)}, ${c(b1, b2)})`;
}

/**
 * Creates a stylish, seeded, abstract landscape illustration with zero network
 * calls. Used when free image services are unreachable so a video can always
 * be finished.
 */
export function generateProceduralArt(
  prompt: string,
  styleId: StyleId,
  aspect: AspectRatio,
  seed = 1,
): string {
  const { width: W, height: H } = ASPECT_MAP[aspect];
  const style = STYLE_MAP[styleId];
  const [bgA, bgB, accentA, accentB, accentC] = style.palette;
  const rnd = mulberry32(hashString(`${prompt}|${styleId}|${seed}`));
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Base sky gradient
  const sky = ctx.createLinearGradient(0, 0, W * 0.25, H);
  sky.addColorStop(0, bgA);
  sky.addColorStop(0.55, bgB);
  sky.addColorStop(1, mixHex(bgA, '#000000', 0.35));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Soft colour aurora
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const blobs: Array<[string, number, number, number, number]> = [
    [accentC, 0.25 + rnd() * 0.5, 0.22 + rnd() * 0.25, 0.5 + rnd() * 0.3, 0.42],
    [accentA, 0.18 + rnd() * 0.65, 0.38 + rnd() * 0.22, 0.38 + rnd() * 0.25, 0.36],
    [accentB, 0.3 + rnd() * 0.4, 0.14 + rnd() * 0.35, 0.28 + rnd() * 0.22, 0.3],
  ];
  for (const [color, cx, cy, spread, alpha] of blobs) {
    const radius = Math.max(W, H) * spread * 0.7;
    const g = ctx.createRadialGradient(cx * W, cy * H, 0, cx * W, cy * H, radius);
    g.addColorStop(0, rgba(color, alpha));
    g.addColorStop(0.45, rgba(color, alpha * 0.45));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();

  // Sun / moon disc
  const sunX = W * (0.28 + rnd() * 0.44);
  const sunY = H * (0.26 + rnd() * 0.2);
  const sunR = Math.min(W, H) * (0.075 + rnd() * 0.05);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const halo = ctx.createRadialGradient(sunX, sunY, sunR * 0.3, sunX, sunY, sunR * 6);
  halo.addColorStop(0, rgba(accentB, 0.8));
  halo.addColorStop(0.25, rgba(accentA, 0.34));
  halo.addColorStop(1, rgba(accentA, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR * 6, 0, Math.PI * 2);
  ctx.fill();
  const disc = ctx.createLinearGradient(sunX, sunY - sunR, sunX, sunY + sunR);
  disc.addColorStop(0, '#ffffff');
  disc.addColorStop(0.55, accentB);
  disc.addColorStop(1, accentA);
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Stars / dust particles
  const starCount = 70 + Math.floor(rnd() * 50);
  for (let i = 0; i < starCount; i++) {
    const sx = rnd() * W;
    const sy = rnd() * H * 0.62;
    const sr = 0.6 + rnd() * 2.2;
    ctx.fillStyle = `rgba(255,255,255,${0.12 + rnd() * 0.55})`;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Layered horizon silhouettes (mountains / dunes / waves)
  const layers = 4;
  const horizon = H * (0.6 + rnd() * 0.08);
  for (let l = 0; l < layers; l++) {
    const depth = l / (layers - 1);
    const baseY = horizon + depth * H * 0.2;
    const amp = H * (0.13 - depth * 0.055) * (0.7 + rnd() * 0.6);
    const f1 = 0.8 + rnd() * 1.4;
    const f2 = 2.4 + rnd() * 3.6;
    const p1 = rnd() * Math.PI * 2;
    const p2 = rnd() * Math.PI * 2;
    const layerColor =
      l === layers - 1
        ? mixHex(bgA, '#020309', 0.72)
        : mixHex(bgB, bgA, 0.15 + depth * 0.65);
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += Math.max(4, W / 160)) {
      const u = x / W;
      const ridged =
        Math.sin(u * Math.PI * f1 + p1) * 0.55 +
        Math.sin(u * Math.PI * f2 + p2) * 0.25 +
        Math.sin(u * Math.PI * f2 * 1.9 + p1 * 2) * 0.12;
      const y = baseY - Math.abs(ridged) * amp - Math.sin(u * Math.PI * 1.2 + p2) * amp * 0.25;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, baseY - amp, 0, H);
    grad.addColorStop(0, layerColor);
    grad.addColorStop(1, mixHex(layerColor, '#000000', 0.45));
    ctx.fillStyle = grad;
    ctx.fill();
    // Rim light along the ridge
    ctx.strokeStyle = rgba(l === layers - 1 ? accentA : accentC, 0.16 + (1 - depth) * 0.22);
    ctx.lineWidth = Math.max(1.2, W * 0.0014);
    ctx.stroke();
  }

  // Light path reflection / haze near horizon
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const haze = ctx.createLinearGradient(0, horizon - H * 0.1, 0, H);
  haze.addColorStop(0, rgba(accentA, 0));
  haze.addColorStop(0.32, rgba(accentA, 0.22));
  haze.addColorStop(0.6, rgba(accentC, 0.08));
  haze.addColorStop(1, rgba(accentA, 0));
  ctx.fillStyle = haze;
  ctx.fillRect(0, horizon - H * 0.12, W, H);
  // Vertical glow under the sun
  const path = ctx.createLinearGradient(sunX, horizon, sunX, H);
  path.addColorStop(0, rgba(accentB, 0.38));
  path.addColorStop(1, rgba(accentB, 0));
  ctx.fillStyle = path;
  ctx.beginPath();
  ctx.moveTo(sunX - W * 0.04, horizon + H * 0.05);
  ctx.lineTo(sunX + W * 0.04, horizon + H * 0.05);
  ctx.lineTo(sunX + W * 0.18, H);
  ctx.lineTo(sunX - W * 0.18, H);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // A few drifting foreground particles for depth
  for (let i = 0; i < 22; i++) {
    const px = rnd() * W;
    const py = H * (0.45 + rnd() * 0.5);
    const pr = 1 + rnd() * 3.2;
    ctx.fillStyle = rgba(i % 3 === 0 ? accentB : accentC, 0.12 + rnd() * 0.25);
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Film grain
  const noise = document.createElement('canvas');
  noise.width = 160;
  noise.height = 90;
  const nctx = noise.getContext('2d');
  if (nctx) {
    const img = nctx.createImageData(noise.width, noise.height);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.floor(rnd() * 255);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 26;
    }
    nctx.putImageData(img, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = 0.55;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(noise, 0, 0, W, H);
    ctx.restore();
  }

  // Vignette
  const vignette = ctx.createRadialGradient(W / 2, H * 0.48, Math.min(W, H) * 0.25, W / 2, H * 0.5, Math.max(W, H) * 0.72);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, `rgba(0,0,0,${0.55 + rnd() * 0.15})`);
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);

  return canvas.toDataURL('image/jpeg', 0.9);
}
