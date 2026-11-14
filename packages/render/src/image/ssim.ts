// SSIM (Wang et al. 2004) on luma: 11-tap Gaussian window, sigma 1.5, K1 0.01, K2 0.03. Also a per-block map so the
// report can say where two frames differ. Pure function of the pixels.

import type { Image } from '@sancho/assets/png';

export function luma(img: Image): Float32Array {
  const n = img.width * img.height, ch = img.channels, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.299 * img.data[i * ch] + 0.587 * img.data[i * ch + 1] + 0.114 * img.data[i * ch + 2];
  return out;
}

const KERNEL = (() => {
  const k = new Float32Array(11);
  let s = 0;
  for (let i = 0; i < 11; i++) { k[i] = Math.exp(-((i - 5) ** 2) / (2 * 1.5 * 1.5)); s += k[i]; }
  for (let i = 0; i < 11; i++) k[i] /= s;
  return k;
})();

function blur(src: Float32Array, w: number, h: number, tmp: Float32Array, out: Float32Array): void {
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -5; k <= 5; k++) { const xx = x + k < 0 ? 0 : x + k >= w ? w - 1 : x + k; s += src[row + xx] * KERNEL[k + 5]; }
      tmp[row + x] = s;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -5; k <= 5; k++) { const yy = y + k < 0 ? 0 : y + k >= h ? h - 1 : y + k; s += tmp[yy * w + x] * KERNEL[k + 5]; }
      out[y * w + x] = s;
    }
  }
}

export interface SsimResult { ssim: number; map: Float32Array; width: number; height: number }

export function ssim(a: Image, b: Image): SsimResult {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`SSIM: размеры ${a.width}x${a.height} и ${b.width}x${b.height}`);
  const w = a.width, h = a.height, n = w * h;
  const x = luma(a), y = luma(b);
  const xx = new Float32Array(n), yy = new Float32Array(n), xy = new Float32Array(n);
  for (let i = 0; i < n; i++) { xx[i] = x[i] * x[i]; yy[i] = y[i] * y[i]; xy[i] = x[i] * y[i]; }
  const tmp = new Float32Array(n);
  const mx = new Float32Array(n), my = new Float32Array(n), sxx = new Float32Array(n), syy = new Float32Array(n), sxy = new Float32Array(n);
  blur(x, w, h, tmp, mx); blur(y, w, h, tmp, my); blur(xx, w, h, tmp, sxx); blur(yy, w, h, tmp, syy); blur(xy, w, h, tmp, sxy);
  const C1 = (0.01 * 255) ** 2, C2 = (0.03 * 255) ** 2;
  const map = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const ux = mx[i], uy = my[i];
    const vx = sxx[i] - ux * ux, vy = syy[i] - uy * uy, cxy = sxy[i] - ux * uy;
    const s = ((2 * ux * uy + C1) * (2 * cxy + C2)) / ((ux * ux + uy * uy + C1) * (vx + vy + C2));
    map[i] = s;
    sum += s;
  }
  return { ssim: sum / n, map, width: w, height: h };
}

/** Mean SSIM inside a rectangle given as fractions of the frame (x0, y0, x1, y1). */
export function regionMean(r: SsimResult, x0: number, y0: number, x1: number, y1: number): number {
  const ax = Math.floor(x0 * r.width), bx = Math.ceil(x1 * r.width), ay = Math.floor(y0 * r.height), by = Math.ceil(y1 * r.height);
  let s = 0, n = 0;
  for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) { s += r.map[y * r.width + x]; n++; }
  return n ? s / n : 1;
}

/** Downscale by an integer factor (box filter), for SSIM at viewing size. */
export function downscale(img: Image, f: number): Image {
  const w = Math.floor(img.width / f), h = Math.floor(img.height / f), ch = img.channels;
  const out = new Uint8Array(w * h * ch);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < ch; c++) {
    let s = 0;
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += img.data[((y * f + j) * img.width + x * f + i) * ch + c];
    out[(y * w + x) * ch + c] = Math.round(s / (f * f));
  }
  return { width: w, height: h, channels: ch, data: out };
}

/** Separable Gaussian blur of an image (sigma in pixels, kernel of 3 sigma each side), edges clamped. */
export function blurImage(img: Image, sigma: number): Image {
  const r = Math.max(1, Math.ceil(sigma * 3)), k: number[] = [];
  for (let i = -r; i <= r; i++) k.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0), w = img.width, h = img.height, ch = img.channels;
  const tmp = new Float32Array(w * h * ch), out = new Uint8Array(w * h * ch);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < ch; c++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += k[i + r] * img.data[(y * w + Math.min(w - 1, Math.max(0, x + i))) * ch + c];
    tmp[(y * w + x) * ch + c] = s / sum;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < ch; c++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += k[i + r] * tmp[(Math.min(h - 1, Math.max(0, y + i)) * w + x) * ch + c];
    out[(y * w + x) * ch + c] = Math.round(s / sum);
  }
  return { width: w, height: h, channels: ch, data: out };
}

/** Acceptance of a render plan against Studio (coordinator, 14 November 2026): both frames down to 135 x 240 (1/8 of
 *  1080 x 1920), a light blur, SSIM of luma; at this size the phase of bricks and planks does not count, staging,
 *  light and silhouettes do. A plan passes at 0.90. */
export const ACCEPT_SSIM = 0.9;
export function acceptanceSsim(a: Image, b: Image): number {
  const f = Math.max(1, Math.round(a.width / 135));
  return ssim(blurImage(downscale(a, f), 0.8), blurImage(downscale(b, f), 0.8)).ssim;
}

/** Side by side with a gap; both images must have the same height. */
export function sideBySide(a: Image, b: Image, gap = 24, bg = 255): Image {
  const h = Math.max(a.height, b.height), w = a.width + gap + b.width;
  const out = new Uint8Array(w * h * 3).fill(bg);
  const put = (img: Image, ox: number) => {
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const s = (y * img.width + x) * img.channels, d = (y * w + ox + x) * 3;
      out[d] = img.data[s]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s + 2];
    }
  };
  put(a, 0); put(b, a.width + gap);
  return { width: w, height: h, channels: 3, data: out };
}

/** SSIM map as a heat image: white where equal, red where different. */
export function heat(r: SsimResult): Image {
  const out = new Uint8Array(r.width * r.height * 3);
  for (let i = 0; i < r.map.length; i++) {
    const d = Math.max(0, Math.min(1, 1 - r.map[i]));
    out[i * 3] = 255; out[i * 3 + 1] = Math.round(255 * (1 - d)); out[i * 3 + 2] = Math.round(255 * (1 - d));
  }
  return { width: r.width, height: r.height, channels: 3, data: out };
}
