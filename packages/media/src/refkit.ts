// Measurements of a finished video on own code (port of tools/refkit/refkit.py analyze, tools/shots/camjumps.py and the
// acceptance of tools/shots/shots.py cmd_accept): cuts, camera speed by phase correlation, motion in the frame after the
// camera, frozen stretches, detail, contrast, saturation; smooth camera without one-frame jumps; the acceptance next to
// Gneef in the corridors of requirement 1.2 (camera and motion measured with the caption band covered in both videos).
import { fft2, hanning } from './fft.ts';
import { streamFrames } from './frames.ts';
import { probe } from './probe.ts';
import { gradeRgb, type Lut3d } from './lut.ts';
import { mean, median, percentile, std } from './stats.ts';
import type { MediaTools } from './tools.ts';

export const MW = 108, MH = 192, DW = 216, DH = 384;
const r2 = (x: number) => Number(x.toFixed(2)), r1 = (x: number) => Number(x.toFixed(1)), r3 = (x: number) => Number(x.toFixed(3));

let WIN: Float64Array | null = null;
function win(): Float64Array {
  if (!WIN) { const a = hanning(MH), b = hanning(MW); WIN = new Float64Array(MH * MW); for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) WIN[y * MW + x] = a[y] * b[x]; }
  return WIN;
}

/** the windowed spectrum of a 108 x 192 grey frame (refkit phase_shift input) */
export function spectrum(f: ArrayLike<number>): { re: Float64Array; im: Float64Array } {
  const W = win(), n = MW * MH;
  let m = 0;
  for (let i = 0; i < n; i++) m += f[i];
  m /= n;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = (f[i] - m) * W[i];
  fft2(re, im, MH, MW);
  return { re, im };
}

/** refkit phase_shift: the global shift of b against a (grid pixels) and the confidence */
export function phaseShift(A: { re: Float64Array; im: Float64Array }, B: { re: Float64Array; im: Float64Array }): { dx: number; dy: number; c: number } {
  const n = MW * MH, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = A.re[i] * B.re[i] + A.im[i] * B.im[i], q = A.im[i] * B.re[i] - A.re[i] * B.im[i];
    const m = Math.hypot(r, q) + 1e-6;
    re[i] = r / m; im[i] = q / m;
  }
  fft2(re, im, MH, MW, true);
  let best = 0;
  for (let i = 1; i < n; i++) if (re[i] > re[best]) best = i;
  let y = Math.floor(best / MW), x = best % MW;
  if (y > MH / 2) y -= MH;
  if (x > MW / 2) x -= MW;
  return { dx: -x, dy: -y, c: re[best] };
}

/** phase correlation with the peak refined to a fraction of a pixel (a parabola through the peak and its neighbours) */
export function phaseShiftSub(A: { re: Float64Array; im: Float64Array }, B: { re: Float64Array; im: Float64Array }): { dx: number; dy: number; c: number } {
  const n = MW * MH, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = A.re[i] * B.re[i] + A.im[i] * B.im[i], q = A.im[i] * B.re[i] - A.re[i] * B.im[i];
    const m = Math.hypot(r, q) + 1e-6;
    re[i] = r / m; im[i] = q / m;
  }
  fft2(re, im, MH, MW, true);
  let best = 0;
  for (let i = 1; i < n; i++) if (re[i] > re[best]) best = i;
  const py = Math.floor(best / MW), px = best % MW;
  const at = (y: number, x: number) => re[((y + MH) % MH) * MW + ((x + MW) % MW)];
  const par = (l: number, c: number, r: number) => { const d = l - 2 * c + r; return d < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * d))) : 0; };
  let y = py + par(at(py - 1, px), at(py, px), at(py + 1, px)), x = px + par(at(py, px - 1), at(py, px), at(py, px + 1));
  if (y > MH / 2) y -= MH;
  if (x > MW / 2) x -= MW;
  return { dx: -x, dy: -y, c: re[best] };
}

/** refkit residual: motion inside the frame after removing the camera shift, % of brightness */
export function residual(a: Uint8Array, b: Uint8Array, dx: number, dy: number, w = MW, h = MH): number {
  const x0 = Math.max(0, dx), x1 = Math.min(w, w + dx), y0 = Math.max(0, dy), y1 = Math.min(h, h + dy);
  let s = 0, n = 0;
  if (x1 - x0 < Math.floor(w / 2) || y1 - y0 < Math.floor(h / 2)) {
    for (let i = 0; i < w * h; i++) s += Math.abs(a[i] - b[i]);
    return s / (w * h) / 2.55;
  }
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += Math.abs(a[(y - dy) * w + (x - dx)] - b[y * w + x]); n++; }
  return s / n / 2.55;
}

/** a light Gaussian blur (sigma 1 grid pixel) of a 108 x 192 frame: a sharp set downscaled to the grid aliases, and an
 *  aliased picture does not shift as a whole by a fraction of a pixel; blurred, it does (B4, coordinator 15 Nov) */
export function blurGrid(f: ArrayLike<number>, w = MW, h = MH): Float32Array {
  const k = [0.00443, 0.05400, 0.24197, 0.39894, 0.24197, 0.05400, 0.00443], r = 3, s = k.reduce((a, b) => a + b, 0);
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) v += f[y * w + Math.min(w - 1, Math.max(0, x + i))] * k[i + r];
    tmp[y * w + x] = v / s;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) v += tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x] * k[i + r];
    out[y * w + x] = v / s;
  }
  return out;
}

/**
 * The shift of b against a to a fraction of a pixel: phase correlation for the whole pixels, then the smallest
 * difference (bilinear) on a quarter-pixel grid around it with a parabola through the best and its neighbours.
 * a and b are blurred frames; rows [r0, r1) are compared (the caption band can be left out).
 */
export function subpixelShift(a: ArrayLike<number>, b: ArrayLike<number>, A: { re: Float64Array; im: Float64Array }, B: { re: Float64Array; im: Float64Array }, r0 = 0, r1 = MH, sc = 1): { dx: number; dy: number; c: number } {
  const p = phaseShiftSub(A, B);
  let bx = p.dx, by = p.dy, br = Infinity;
  for (const ddy of [-0.5, -0.25, 0, 0.25, 0.5]) for (const ddx of [-0.5, -0.25, 0, 0.25, 0.5]) {
    const r = zoneResidual(a, b, p.dx + ddx, p.dy + ddy, r0, r1, sc, MW, MH, 2);
    if (r < br) { br = r; bx = p.dx + ddx; by = p.dy + ddy; }
  }
  const par = (l: number, c: number, r: number) => { const d = l - 2 * c + r; return d > 1e-12 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * d))) : 0; };
  const R = (x: number, y: number) => zoneResidual(a, b, x, y, r0, r1, sc, MW, MH, 2);
  const q = 0.25, c0 = R(bx, by);
  const fx = par(R(bx - q, by), c0, R(bx + q, by)) * q, fy = par(R(bx, by - q), c0, R(bx, by + q)) * q;
  return { dx: bx + fx, dy: by + fy, c: p.c };
}

/** Catmull-Rom (bicubic) sample of a w x h image at (x, y), edges clamped */
function cubicAt(img: ArrayLike<number>, x: number, y: number, w: number, h: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
  const wgt = (t: number) => { const t2 = t * t, t3 = t2 * t; return [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2]; };
  const wx = wgt(tx), wy = wgt(ty);
  let v = 0;
  for (let j = 0; j < 4; j++) {
    const yy = Math.min(h - 1, Math.max(0, y0 - 1 + j)), row = yy * w;
    let r = 0;
    for (let i = 0; i < 4; i++) r += img[row + Math.min(w - 1, Math.max(0, x0 - 1 + i))] * wx[i];
    v += r * wy[j];
  }
  return v;
}

/**
 * The difference left after a camera (shift and zoom of b against a), % of brightness, in rows [r0, r1): b sampled
 * bicubically at the point that the camera maps each pixel of a to. The final number of the scene and of refkit's motion
 * (a bilinear sample of a sharp set read a pure pan of 10 %/s as motion 0.6; bicubic does not).
 */
export function cameraResidual(a: ArrayLike<number>, b: ArrayLike<number>, dx: number, dy: number, ln: number, r0 = 0, r1 = MH, w = MW, h = MH): number {
  const sc = Math.exp(ln), cx = (w - 1) / 2, cy = (h - 1) / 2;
  let sum = 0, n = 0;
  for (let y = r0; y < r1; y++) for (let x = 0; x < w; x++) {
    // pixel (x, y) of b, brought back to a's size, sits at (x - dx, y - dy) of a: compare b at its own coordinates
    const ax = x - dx, ay = y - dy;
    if (ax < 1 || ay < 1 || ax > w - 2 || ay > h - 2) continue;
    const bx = cx + (x - cx) * sc, by = cy + (y - cy) * sc;
    if (bx < 1 || by < 1 || bx > w - 2 || by > h - 2) continue;
    sum += Math.abs(cubicAt(b, bx, by, w, h) - cubicAt(a, ax, ay, w, h)); n++;
  }
  return n ? sum / n / 2.55 : NaN;
}

/**
 * The camera between two blurred frames: zoom (ln of the scale of b over a) and shift to a fraction of a pixel. A zoom
 * blurs the correlation peak, so the zoom is searched first (seeded by the correlation shift and by no shift), the shift
 * is then found again on b brought back to a's size, and the zoom refined at that shift by a parabola.
 */
export function cameraBetween(a: ArrayLike<number>, b: ArrayLike<number>, A: { re: Float64Array; im: Float64Array }, B: { re: Float64Array; im: Float64Array }, r0 = 0, r1 = MH, maxLn = 0.1, priors: [number, number][] = []): { dx: number; dy: number; ln: number; c: number } {
  // a repeating set (rows of windows) gives the correlation a false peak a few pixels off: the camera of the last
  // frames is offered as well, and the shift with the smaller difference wins
  let p = subpixelShift(a, b, A, B, r0, r1);
  for (const [x, y] of priors) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const q = refineShift(a, b, x, y, r0, r1);
    if (zoneResidual(a, b, q.dx, q.dy, r0, r1, 1, MW, MH, 2) < zoneResidual(a, b, p.dx, p.dy, r0, r1, 1, MW, MH, 2)) p = { ...q, c: p.c };
  }
  const steps = 4, lns: number[] = [];
  for (let k = -steps; k <= steps; k++) lns.push((k / steps) * maxLn);
  let best = { r: zoneResidual(a, b, p.dx, p.dy, r0, r1, 1, MW, MH, 2), ln: 0, dx: p.dx, dy: p.dy };
  for (const ln of lns) {
    const sc = Math.exp(ln), bz = unzoom(b, sc);
    for (const [sx, sy] of [[p.dx, p.dy], [0, 0]]) for (const ddy of [-0.5, 0, 0.5]) for (const ddx of [-0.5, 0, 0.5]) {
      const r = zoneResidual(a, bz, sx + ddx, sy + ddy, r0, r1, sc, MW, MH, 2);
      if (r < best.r) best = { r, ln, dx: sx + ddx, dy: sy + ddy };
    }
  }
  // the shift refined around the best point by the smallest difference (a correlation on b brought back to a's size
  // is fooled by the border the zoom pulls in), then the zoom refined at that shift, then the shift once more
  let h = maxLn / steps / 2;
  let ln = best.ln, q = refineShift(a, unzoom(b, Math.exp(ln)), best.dx, best.dy, r0, r1, Math.exp(ln));
  const R = (l: number) => { const s2 = Math.exp(l); return zoneResidual(a, unzoom(b, s2), q.dx, q.dy, r0, r1, s2, MW, MH, 2); };
  // two parabola steps around the best scale, the second at half the step
  for (let it = 0; it < 2; it++, h /= 2) {
    const f0 = R(ln - h), f1 = R(ln), f2 = R(ln + h), d = f0 - 2 * f1 + f2;
    ln += d > 1e-12 ? Math.max(-1, Math.min(1, (f0 - f2) / (2 * d))) * h : 0;
  }
  if (Math.abs(ln) < 1e-4) ln = 0;
  q = refineShift(a, unzoom(b, Math.exp(ln)), q.dx, q.dy, r0, r1, Math.exp(ln));
  return { dx: q.dx, dy: q.dy, ln, c: p.c };
}

/** the shift near (x0, y0) with the smallest difference: a quarter-pixel grid a pixel either way, then a parabola */
export function refineShift(a: ArrayLike<number>, b: ArrayLike<number>, x0: number, y0: number, r0 = 0, r1 = MH, sc = 1): { dx: number; dy: number } {
  const R = (x: number, y: number) => zoneResidual(a, b, x, y, r0, r1, sc, MW, MH, 2);
  let bx = x0, by = y0, br = Infinity;
  for (const ddy of [-1, -0.5, 0, 0.5, 1]) for (const ddx of [-1, -0.5, 0, 0.5, 1]) {
    const r = R(x0 + ddx, y0 + ddy);
    if (r < br) { br = r; bx = x0 + ddx; by = y0 + ddy; }
  }
  const par = (l: number, c: number, r: number) => { const d = l - 2 * c + r; return d > 1e-12 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * d))) : 0; };
  // a parabola at half a pixel, then at a quarter around its result
  let cx = bx, cy = by;
  for (const q of [0.5, 0.25]) { const c0 = R(cx, cy); const nx = cx + par(R(cx - q, cy), c0, R(cx + q, cy)) * q, ny = cy + par(R(cx, cy - q), c0, R(cx, cy + q)) * q; cx = nx; cy = ny; }
  return { dx: cx, dy: cy };
}

/**
 * Per-frame camera and motion of a 108 x 192 grey stream (refkit, measured again 15 Nov). Per frame: the shift to a
 * fraction of a pixel (jumps are judged on it) and the motion left after it; over a baseline of a third of a second:
 * the shift and the zoom, so a slow pan or push-in reads its speed instead of rounding to nothing or to a whole pixel.
 */
export class MotionTrack {
  raw: number[] = [0]; hist: number[] = [0]; dx: number[] = [0]; dy: number[] = [0]; conf: number[] = [0]; res: number[] = [0];
  /** baseline (K frames back) shift in grid pixels and ln of the zoom, at the frame that ends it; NaN before K frames */
  bdx: number[] = [NaN]; bdy: number[] = [NaN]; bzoom: number[] = [NaN];
  readonly K: number;
  private ring: { f: Uint8Array; b: Float32Array; S: { re: Float64Array; im: Float64Array }; h: Float64Array }[] = [];
  constructor(fps = 30) { this.K = Math.max(1, Math.round(fps / 3)); }
  push(f: Uint8Array): void {
    const n = MW * MH;
    const h = new Float64Array(32);
    for (let i = 0; i < n; i++) h[Math.min(31, Math.floor((f[i] * 32) / 255))]++;
    for (let k = 0; k < 32; k++) h[k] /= n;
    const b = blurGrid(f), S = spectrum(b);
    const prev = this.ring[this.ring.length - 1];
    if (prev) {
      let d = 0, hd = 0;
      for (let i = 0; i < n; i++) d += Math.abs(f[i] - prev.f[i]);
      for (let k = 0; k < 32; k++) hd += Math.abs(h[k] - prev.h[k]);
      const lastB = this.bdx.length > 1 ? [this.bdx[this.bdx.length - 1] / this.K, this.bdy[this.bdy.length - 1] / this.K] as [number, number] : [NaN, NaN] as [number, number];
      const p = cameraBetween(prev.b, b, prev.S, S, 0, MH, 0.06, [[this.dx[this.dx.length - 1], this.dy[this.dy.length - 1]], lastB]);
      this.raw.push(d / n / 255); this.hist.push(hd / 2);
      this.dx.push(p.dx); this.dy.push(p.dy); this.conf.push(p.c);
      this.res.push(cameraResidual(prev.b, b, p.dx, p.dy, p.ln));
      if (this.ring.length >= this.K) {
        const base = this.ring[this.ring.length - this.K];
        // offered: the per-frame shifts of the window summed (jumps included: the window holds them)
        let sx = 0, sy = 0;
        for (let j = this.dx.length - this.K; j < this.dx.length; j++) { sx += this.dx[j]; sy += this.dy[j]; }
        const q = cameraBetween(base.b, b, base.S, S, 0, MH, 0.1, [[sx, sy], [this.bdx[this.bdx.length - 1], this.bdy[this.bdy.length - 1]]]);
        this.bdx.push(q.dx); this.bdy.push(q.dy); this.bzoom.push(q.ln);
      } else { this.bdx.push(NaN); this.bdy.push(NaN); this.bzoom.push(NaN); }
    }
    this.ring.push({ f: Uint8Array.from(f), b, S, h });
    if (this.ring.length > this.K + 1) this.ring.shift();
  }
  get n(): number { return this.raw.length; }
}

/** the frames of the camera jumps (jumpRuns) */
export function jumpFrames(m: MotionTrack): boolean[] {
  return jumpRuns(m).frames;
}

/**
 * Jumps of the camera: a run of up to three frames each moved 4 grid pixels or more, the frames around it moved less
 * than half the run's largest step. One frame is a jump or a punch; two or three are a shake on a word (app 15 Nov: a
 * shake read as cuts). A longer run is a fast pan. count is the number of runs, frames marks every frame of a run.
 */
export function jumpRuns(m: MotionTrack): { frames: boolean[]; count: number } {
  const n = m.n, px = m.dx.map((x, i) => (i === 0 ? 0 : Math.hypot(x, m.dy[i])));
  const frames = new Array(n).fill(false);
  let count = 0;
  for (let s = 1; s < n; ) {
    if (!(px[s] >= 4)) { s++; continue; }
    let e = s;
    while (e + 1 < n && px[e + 1] >= 4) e++;
    const top = Math.max(...px.slice(s, e + 1)), out = [s - 1, e + 1].filter((j) => j > 0 && j < n).map((j) => px[j]);
    if (e - s < 3 && out.length > 0 && Math.max(...out) < top / 2) { for (let j = s; j <= e; j++) frames[j] = true; count++; }
    s = e + 1;
  }
  return { frames, count };
}

/**
 * Camera speed per frame, %/s: the baseline shift without the jumps inside it (pan, % of width a second) and the
 * baseline zoom (% of size a second), together as their hypotenuse; 0 on a window that crosses a cut.
 */
export function cameraPerFrame(m: MotionTrack, fps: number, cuts: number[]): { pan: number[]; zoom: number[]; cam: number[] } {
  const n = m.n, K = m.K, jump = jumpFrames(m), cutSet = new Set(cuts.slice(1));
  const pan = new Array(n).fill(0), zoom = new Array(n).fill(0), cam = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    // the window ending at i (or, before K frames, the one starting at K)
    const e = Math.max(i, Math.min(n - 1, K));
    if (!Number.isFinite(m.bdx[e])) continue;
    let crosses = false, jx = 0, jy = 0, nj = 0;
    for (let j = e - K + 1; j <= e; j++) { if (cutSet.has(j)) crosses = true; if (jump[j]) { jx += m.dx[j]; jy += m.dy[j]; nj++; } }
    if (crosses) continue;
    pan[i] = ((Math.hypot(m.bdx[e] - jx, m.bdy[e] - jy) / Math.max(1, K - nj)) / MW) * 100 * fps;
    zoom[i] = nj ? 0 : (Math.exp((Math.abs(m.bzoom[e]) * fps) / K) - 1) * 100;
    cam[i] = Math.hypot(pan[i], zoom[i]);
  }
  return { pan, zoom, cam };
}

/** refkit cut rule: a jump against the neighbours with a change of the brightness distribution */
export function findCuts(raw: number[], hist: number[], after?: number[]): number[] {
  const n = raw.length, cuts = [0];
  for (let i = 1; i < n; i++) {
    const med = median(raw.slice(Math.max(1, i - 15), Math.min(n, i + 16)));
    if (!(((raw[i] > Math.max(0.05, 4 * med) && hist[i] > 0.12) || hist[i] > 0.35 || raw[i] > 0.2) && i - cuts[cuts.length - 1] >= 4)) continue;
    // a cut changes what is in the frame; a camera shake or jump of a few pixels on a word moves the same picture, and
    // the camera explains it: what is left after the camera is a fraction of the raw change (app 15 Nov: 5 of 7 extra
    // cuts of v11 were shakes). after[i]: % of brightness left after the camera, raw[i] a share of 255
    if (after && Number.isFinite(after[i]) && after[i] < 0.35 * raw[i] * 100) continue;
    cuts.push(i);
  }
  return cuts;
}

export interface Shot { n: number; start: number; end: number; dur: number; camera_moving_share: number; camera_speed: number; camera_dir: string; motion_mean: number; motion_peak: number; frozen_share: number; detail: number; contrast: number; saturation: number }
export interface Summary { label: string; start: number; dur: number; fps: number; size: string; shots: number; shot_len_mean: number; shot_len_median: number; cuts_per_min: number; camera_moving_share: number; camera_speed: number; motion_mean: number; motion_peak: number; frozen_share: number; detail: number; contrast: number; saturation: number }
export interface Analysis { summary: Summary; shots: Shot[]; curves: { t: number[]; camera: number[]; motion: number[]; cuts: number[] } }

function camDir(dx: number[], dy: number[]): string {
  if (!dx.length) return '-';
  const sx = dx.reduce((a, b) => a + b, 0), sy = dy.reduce((a, b) => a + b, 0);
  if (Math.hypot(sx, sy) < 3) return 'стоит';
  if (Math.abs(sx) > Math.abs(sy) * 1.5) return sx > 0 ? 'панорама вправо' : 'панорама влево';
  if (Math.abs(sy) > Math.abs(sx) * 1.5) return sy > 0 ? 'вниз' : 'вверх';
  return 'диагональ';
}

/** detail (share of strong edges) and contrast of a 216 x 384 grey frame; saturation of a 54 x 96 RGB frame */
export function detailContrast(d: Uint8Array, w = DW, h = DH): { detail: number; contrast: number } {
  let edges = 0;
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const gx = Math.abs(d[y * w + x + 1] - d[y * w + x]), gy = Math.abs(d[(y + 1) * w + x] - d[y * w + x]);
    if (Math.hypot(gx, gy) > 18) edges++;
  }
  return { detail: (edges / ((w - 1) * (h - 1))) * 100, contrast: std(d) / 2.55 };
}
export function saturation(rgb: Uint8Array): number {
  let s = 0;
  const n = rgb.length / 3;
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    s += mx > 0 ? (mx - mn) / Math.max(mx, 1) : 0;
  }
  return (s / n) * 100;
}

/** refkit analyze on per-frame values (pure) */
export function summarize(m: MotionTrack, fps: number, look: { detail: number[]; contrast: number[]; sat: number[] }, o: { start?: number; label?: string; size?: string } = {}): Analysis {
  const n = m.n, start = o.start ?? 0;
  const cuts = findCuts(m.raw, m.hist, m.res);
  const res = [...m.res], conf = [...m.conf], cdx = [...m.dx], cdy = [...m.dy];
  for (const c of cuts.slice(1)) { res[c] = 0; conf[c] = 0; cdx[c] = 0; cdy[c] = 0; }
  // camera per frame over a third of a second, to a fraction of a pixel, with the zoom; jumps and cuts left out
  const cam = cameraPerFrame(m, fps, cuts).cam;
  void conf;
  const dstep = fps / Math.max(1, Math.floor(fps / 5));
  const bounds = [...cuts, n];
  const shots: Shot[] = [];
  const at = (arr: number[], a: number, b: number) => (b <= arr.length && b > a ? mean(arr.slice(a, b)) : arr[arr.length - 1]);
  for (let k = 0; k < cuts.length; k++) {
    const a = bounds[k], b = bounds[k + 1];
    const segR = b - a > 1 ? res.slice(a + 1, b) : res.slice(a, b), segC = b - a > 1 ? cam.slice(a + 1, b) : cam.slice(a, b);
    let frozen = 0, cur = 0;
    for (let i = 0; i < segR.length; i++) { cur = segR[i] < 0.35 && segC[i] < 1.0 ? cur + 1 : 0; if (cur >= 10) frozen += cur > 10 ? 1 : 10; }
    const da = Math.trunc(a / dstep), db = Math.max(Math.trunc(a / dstep) + 1, Math.trunc(b / dstep));
    shots.push({
      n: k + 1, start: r3(start + a / fps), end: r3(start + b / fps), dur: r3((b - a) / fps),
      camera_moving_share: r2(segC.length ? segC.filter((v) => v > 2).length / segC.length : 0),
      camera_speed: r2(segC.length ? mean(segC) : 0), camera_dir: camDir(cdx.slice(a + 1, b), cdy.slice(a + 1, b)),
      motion_mean: r2(segR.length ? mean(segR) : 0), motion_peak: r2(segR.length ? percentile(segR, 95) : 0),
      frozen_share: r2(Math.min(1, frozen / Math.max(1, segR.length))),
      detail: r1(at(look.detail, da, db)), contrast: r1(at(look.contrast, da, db)), saturation: r1(at(look.sat, da, db)),
    });
  }
  const durs = shots.map((s) => s.dur);
  const totD = durs.reduce((x, y) => x + y, 0);
  const summary: Summary = {
    label: o.label ?? '', start, dur: r3(n / fps), fps, size: o.size ?? '', shots: shots.length,
    shot_len_mean: r2(mean(durs)), shot_len_median: r2(median(durs)), cuts_per_min: r1(((cuts.length - 1) / (n / fps)) * 60),
    camera_moving_share: r2(cam.slice(1).filter((v) => v > 2).length / Math.max(1, n - 1)),
    camera_speed: r2(mean(cam.slice(1))), motion_mean: r2(mean(res.slice(1))), motion_peak: r2(percentile(res.slice(1), 95)),
    frozen_share: r2(shots.reduce((s, x) => s + x.frozen_share * x.dur, 0) / (totD || 1)),
    detail: r1(mean(look.detail)), contrast: r1(mean(look.contrast)), saturation: r1(mean(look.sat)),
  };
  return { summary, shots, curves: { t: Array.from({ length: n }, (_, i) => r3(start + i / fps)), camera: cam.map(r2), motion: res.map(r3), cuts: cuts.slice(1).map((c) => r3(start + c / fps)) } };
}

/** camjumps.py, measured again (15 Nov): the camera split into smooth movement (pan and zoom over a third of a second,
 *  to a fraction of a pixel) and one-frame jumps (soft cuts and punch-ins on words) */
export function camJumps(m: MotionTrack, fps: number, durS: number): { smooth: number; pan: number; zoom: number; all: number; jumps: number; jumps_per_min: number } {
  const cuts = findCuts(m.raw, m.hist, m.res), c = cameraPerFrame(m, fps, cuts);
  const px = m.dx.map((x, i) => (i === 0 ? 0 : Math.hypot(x, m.dy[i])));
  const nj = jumpRuns(m).count;
  return { smooth: r2(mean(c.cam.slice(1))), pan: r2(mean(c.pan.slice(1))), zoom: r2(mean(c.zoom.slice(1))), all: r2((mean(px.slice(1)) * 100 * fps) / MW), jumps: nj, jumps_per_min: r1((nj / durS) * 60) };
}

/** the caption band both styles put their words in (y 0.62-0.78), covered the same way in both videos */
export const CAPTION_BAND = 'drawbox=x=0:y=ih*0.62:w=iw:h=ih*0.16:color=gray:t=fill';

export interface AnalyzeOptions { start?: number; dur?: number; fps?: number; label?: string; mask?: boolean; look?: boolean }

/** refkit analyze of a file */
export async function analyzeVideo(tools: MediaTools, file: string, o: AnalyzeOptions = {}): Promise<Analysis & { motion: MotionTrack }> {
  const info = probe(tools, file, false);
  const fps = o.fps ?? (Math.round(info.fps) || 30);
  const start = o.start ?? 0, dur = o.dur ?? Math.max(0.1, info.durationS - start);
  const pre = o.mask ? CAPTION_BAND : undefined;
  const m = new MotionTrack(fps);
  await streamFrames(tools, file, { start, dur, fps, w: MW, h: MH, fmt: 'gray', pre }, (f) => m.push(f));
  if (m.n < 3) throw new Error(`${file}: слишком короткий отрезок`);
  const look = { detail: [] as number[], contrast: [] as number[], sat: [] as number[] };
  if (o.look !== false) {
    const lf = Math.max(1, Math.floor(fps / 5));
    await streamFrames(tools, file, { start, dur, fps: lf, w: DW, h: DH, fmt: 'gray', pre }, (f) => { const d = detailContrast(f); look.detail.push(d.detail); look.contrast.push(d.contrast); });
    await streamFrames(tools, file, { start, dur, fps: lf, w: 54, h: 96, fmt: 'rgb24', pre }, (f) => look.sat.push(saturation(f)));
  } else { look.detail.push(0); look.contrast.push(0); look.sat.push(0); }
  return { ...summarize(m, fps, look, { start, label: o.label, size: `${info.width}x${info.height}` }), motion: m };
}

// ---------------------------------------------------------------- acceptance next to the reference (1.2)

export const ACCEPT = { cameraMin: 0.8, cameraMax: 1.3, motionMin: 0.8, motionMax: 1.3, frozenPlus: 0.05, cutsTol: 0.2, colorTol: 0.15, jumpsMin: 60, jumpsMax: 90, emptyStd: 6.0, lufs: -15, lufsTol: 1 };

export interface AcceptCheck { key: string; name: string; ref: number; ours: number; rule: string; pass: boolean; severity?: 'error' | 'warning' } // a warning never fails the result
export interface AcceptResult { pass: boolean; checks: AcceptCheck[]; ref: Summary & Record<string, number>; ours: Summary & Record<string, number>; empty: [number, number][];
  /** heroes' motion without the camera (sceneMotion) of both, judged by the corridors of SCENE_RULES */
  scene?: { ref: SceneSummary; ours: SceneSummary } }

/** the numbers the corridors of 1.2 judge, from a finished video (accept) or from the camera path before a render */
export interface AcceptNumbers {
  camera_smooth: number; jumps_per_min: number; motion_mean: number; frozen_share: number; cuts_per_min: number;
  saturation: number; contrast: number; empty_s?: number; av_diff_s?: number;
}

/**
 * The corridors of requirement 1.2 on numbers (pure): ours against the reference, each check with its rule in Russian.
 * Only the numbers given are judged: a plan before its render has camera, jumps and cuts but no colour, so pass only
 * those (omit or set NaN the rest and they are left out).
 */
export function acceptChecks(a: Partial<AcceptNumbers>, b: Partial<AcceptNumbers>, o: { empty?: boolean; avDiff?: boolean; loudness?: number | null } = {}): { pass: boolean; checks: AcceptCheck[] } {
  const G = ACCEPT;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const has = (k: keyof AcceptNumbers) => Number.isFinite(a[k]) && Number.isFinite(b[k]);
  const checks: AcceptCheck[] = [];
  const add = (key: keyof AcceptNumbers, name: string, rule: string, pass: (x: number, y: number) => boolean) => { if (has(key)) checks.push({ key, name, ref: a[key]!, ours: b[key]!, rule, pass: pass(a[key]!, b[key]!) }); };
  add('camera_smooth', 'плавная камера, %/с (титры закрыты, без рывков)', `от ${pct(G.cameraMin)} до ${pct(G.cameraMax)}`, (x, y) => G.cameraMin * x <= y && y <= G.cameraMax * x);
  add('jumps_per_min', 'рывки и мягкие склейки в минуту', `от ${G.jumpsMin} до ${G.jumpsMax}`, (_, y) => G.jumpsMin <= y && y <= G.jumpsMax);
  add('motion_mean', 'движение в кадре (титры закрыты)', `не ниже ${pct(G.motionMin)}`, (x, y) => y >= G.motionMin * x);
  // above 130% is a note, not a refusal (app 14 Nov: the v3 draft flickered at 130%): refkit's motion keeps a zoom of
  // the camera in it, so the refusal for too much motion is the heroes' corridor without the camera (sceneChecks), and
  // the probe v19 the coordinator accepted at 164% does not fail after the fact
  if (has('motion_mean') && b.motion_mean! > G.motionMax * a.motion_mean!) checks.push({ key: 'motion_mean_max', name: 'движение в кадре выше образца (титры закрыты)', ref: a.motion_mean!, ours: b.motion_mean!, rule: `не выше ${pct(G.motionMax)}, замечание: отказ даёт коридор движения героев`, pass: false, severity: 'warning' });
  add('frozen_share', 'замерло, доля (титры закрыты)', 'не выше реф. + 5 п.', (x, y) => y <= x + G.frozenPlus);
  add('cuts_per_min', 'склеек в минуту', `в пределах ${pct(G.cutsTol)}`, (x, y) => Math.abs(y - x) <= G.cutsTol * x);
  add('saturation', 'насыщенность', `в пределах ${pct(G.colorTol)}`, (x, y) => Math.abs(y - x) <= G.colorTol * x);
  add('contrast', 'контраст', `в пределах ${pct(G.colorTol)}`, (x, y) => Math.abs(y - x) <= G.colorTol * x);
  if (o.empty && Number.isFinite(b.empty_s)) checks.push({ key: 'empty_s', name: 'пустой кадр (почти один цвет) от 0,5 с, с', ref: a.empty_s ?? 0, ours: b.empty_s!, rule: 'нет', pass: b.empty_s! === 0 });
  if (o.avDiff && Number.isFinite(b.av_diff_s)) checks.push({ key: 'av_diff_s', name: 'звук и картинка разной длины, с', ref: 0, ours: b.av_diff_s!, rule: 'не больше кадра', pass: b.av_diff_s! <= 1 / 30 + 0.001 });
  if (o.loudness !== undefined && o.loudness !== null) checks.push({ key: 'lufs', name: 'громкость, LUFS', ref: G.lufs, ours: o.loudness, rule: `около ${G.lufs} (±${G.lufsTol})`, pass: Math.abs(o.loudness - G.lufs) <= G.lufsTol });
  return { pass: checks.every((c) => c.pass || c.severity === 'warning'), checks };
}

/** grey std of the frame above the caption band, 4 a second (an empty, almost one-colour frame) */
async function flatness(tools: MediaTools, file: string, start: number, dur: number): Promise<number[]> {
  const st: number[] = [];
  await streamFrames(tools, file, { start, dur, fps: 4, w: 54, h: 58, fmt: 'gray', pre: `${CAPTION_BAND},crop=iw:ih*0.6:0:0` }, (f) => st.push(std(f)));
  return st;
}

/**
 * shots.py cmd_accept on own code: refkit of both on the same length; camera, motion and frozen with the caption band
 * covered; smooth camera and jumps at 30 fps; colour and cuts on the originals; empty frames; sound as long as picture.
 */
export async function accept(tools: MediaTools, video: string, ref: string, o: { refStart?: number; dur?: number; loudness?: number | null; scene?: boolean } = {}): Promise<AcceptResult> {
  const info = probe(tools, video, false);
  const dur = o.dur ?? info.durationS, rs = o.refStart ?? 0;
  const A = await analyzeVideo(tools, ref, { start: rs, dur, label: 'Референс' });
  const B = await analyzeVideo(tools, video, { start: 0, dur, label: 'Мы' });
  const Am = await analyzeVideo(tools, ref, { start: rs, dur, mask: true, look: false });
  const Bm = await analyzeVideo(tools, video, { start: 0, dur, mask: true, look: false });
  const Aj = await analyzeVideo(tools, ref, { start: rs, dur, mask: true, look: false, fps: 30 });
  const Bj = await analyzeVideo(tools, video, { start: 0, dur, mask: true, look: false, fps: 30 });
  const a = { ...A.summary } as Summary & Record<string, number>, b = { ...B.summary } as Summary & Record<string, number>;
  for (const k of ['camera_speed', 'motion_mean', 'frozen_share'] as const) { a[k] = Am.summary[k]; b[k] = Bm.summary[k]; }
  const ja = camJumps(Aj.motion, 30, dur), jb = camJumps(Bj.motion, 30, dur);
  a.camera_smooth = ja.smooth; b.camera_smooth = jb.smooth; a.jumps_per_min = ja.jumps_per_min; b.jumps_per_min = jb.jumps_per_min;
  const checks = acceptChecks(a, b).checks;
  const fo = await flatness(tools, video, 0, dur), fr = await flatness(tools, ref, rs, dur);
  const empty: [number, number][] = [];
  let run: number[] = [];
  const flush = () => { if (run.length >= 2) empty.push([run[0] / 4, (run[run.length - 1] + 1) / 4]); run = []; };
  fo.forEach((v, i) => { if (v < ACCEPT.emptyStd) run.push(i); else flush(); });
  flush();
  a.empty_s = fr.filter((v) => v < ACCEPT.emptyStd).length / 4;
  b.empty_s = Number(empty.reduce((s, [x, y]) => s + y - x, 0).toFixed(2));
  a.av_diff_s = 0; b.av_diff_s = info.audioS === null ? 0 : Number(Math.abs(info.videoS - info.audioS).toFixed(3));
  checks.push(...acceptChecks(a, b, { empty: true, avDiff: true, loudness: o.loudness ?? null }).checks.slice(checks.length));
  // the heroes' motion without the camera: frozen and swaying heroes and a scene that never settles (SCENE_RULES)
  let scene: AcceptResult['scene'];
  if (o.scene !== false) {
    const sr = await sceneMotion(tools, ref, { start: rs, dur }), so = await sceneMotion(tools, video, { start: 0, dur });
    scene = { ref: sr.summary, ours: so.summary };
    checks.push(...sceneChecks(so.summary).checks);
  }
  return { pass: checks.every((c) => c.pass || c.severity === 'warning'), checks, ref: a, ours: b, empty, scene };
}

/** the acceptance as a Russian markdown table */
export function acceptMarkdown(r: AcceptResult, title: string): string {
  const L = [`# Приёмка: ${title}`, '', '| Замер | Референс | Мы | Доля | Порог | Итог |', '|---|---|---|---|---|---|'];
  const sceneRef = (k: string) => (r.scene ? (r.scene.ref as unknown as Record<string, number>)[k] : undefined);
  for (const c of r.checks) {
    const ref = sceneRef(c.key) ?? c.ref;
    const verdict = c.pass ? 'да' : c.severity === 'warning' ? 'замечание' : 'НЕТ';
    L.push(`| ${c.name} | ${ref} | ${c.ours} | ${ref ? Math.round((c.ours / ref) * 100) : 0}% | ${c.rule} | ${verdict} |`);
  }
  L.push('', `Итог: ${r.pass ? 'пройдено' : 'не пройдено'}. План медиана ${r.ours.shot_len_median} с (образец ${r.ref.shot_len_median} с).`);
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------- the look under candidate grades

export interface LookStats { saturation: number; contrast: number; luma: number }

/** refkit saturation and contrast of RGB frames (contrast on BT.601 luma of the 216 x 384 frame, as refkit's grey) */
export function lookOf(small: Uint8Array[], big: Uint8Array[]): LookStats {
  const sat = small.map(saturation);
  const con: number[] = [], lum: number[] = [];
  for (const f of big) {
    const n = f.length / 3, y = new Float64Array(n);
    for (let i = 0; i < n; i++) y[i] = Math.round(0.299 * f[i * 3] + 0.587 * f[i * 3 + 1] + 0.114 * f[i * 3 + 2]);
    con.push(std(y) / 2.55); lum.push(mean(y));
  }
  return { saturation: r1(mean(sat)), contrast: r1(mean(con)), luma: r1(mean(lum)) };
}

/**
 * Saturation and contrast of a video as it is and under each LUT (applied on the CPU to the sampled frames), to choose
 * the grade that puts the look inside the reference corridor (1.2: within 15%).
 */
export async function lookUnderLuts(tools: MediaTools, file: string, luts: Record<string, Lut3d | null>, o: { start?: number; dur?: number; fps?: number } = {}): Promise<Record<string, LookStats>> {
  const fps = o.fps ?? 6;
  const small: Uint8Array[] = [], big: Uint8Array[] = [];
  await streamFrames(tools, file, { start: o.start, dur: o.dur, fps, w: 54, h: 96, fmt: 'rgb24' }, (f) => small.push(Uint8Array.from(f)));
  await streamFrames(tools, file, { start: o.start, dur: o.dur, fps, w: DW, h: DH, fmt: 'rgb24' }, (f) => big.push(Uint8Array.from(f)));
  const out: Record<string, LookStats> = {};
  for (const [name, L] of Object.entries(luts)) out[name] = L ? lookOf(small.map((f) => gradeRgb(L, f)), big.map((f) => gradeRgb(L, f))) : lookOf(small, big);
  return out;
}

// ---------------------------------------------------------------- scene motion without the camera (coordinator 14 Nov)
// The probe was not accepted for frozen heroes: refkit's motion_mean mixes a slow camera drift with the people. Here the
// camera is taken out first (global shift by phase correlation and zoom by a search over scales), then the difference
// of neighbouring frames is measured only in the zone above the caption band, where the heroes are. Per shot: how much
// of the time the hero is still and the longest still stretch; per video: the hook pace (shots in the first 10 s).

export const SCENE_ZONE: [number, number] = [0.14, 0.62]; // under the top interface, above the caption band
export const SCENE_SCALES = [0.95, 0.9625, 0.975, 0.9875, 1, 1.0125, 1.025, 1.0375, 1.05]; // coarse zooms between frames; refined by 0.625%
export const STILL_THR = 0.35; // % of brightness after the camera, as refkit's frozen frames

/** frame b scaled by s around the centre (bilinear), so that a zoom of s between a and b is undone */
export function unzoom(b: ArrayLike<number>, s: number, w = MW, h = MH): ArrayLike<number> {
  if (s === 1) return b;
  const out = new Float32Array(w * h), cx = (w - 1) / 2, cy = (h - 1) / 2;
  for (let y = 0; y < h; y++) {
    let sy = cy + (y - cy) * s;
    if (sy < 0) sy = 0; else if (sy > h - 1) sy = h - 1;
    const y0 = Math.min(h - 2, Math.floor(sy)), fy = sy - y0, r0 = y0 * w, r1 = r0 + w;
    for (let x = 0; x < w; x++) {
      let sx = cx + (x - cx) * s;
      if (sx < 0) sx = 0; else if (sx > w - 1) sx = w - 1;
      const x0 = Math.min(w - 2, Math.floor(sx)), fx = sx - x0;
      const top = b[r0 + x0] + (b[r0 + x0 + 1] - b[r0 + x0]) * fx, bot = b[r1 + x0] + (b[r1 + x0 + 1] - b[r1 + x0]) * fx;
      out[y * w + x] = top + (bot - top) * fy;
    }
  }
  return out;
}

/** mean |b - a shifted by (dx, dy)| in rows [r0, r1) of b, % of brightness; a fractional shift samples a bilinearly;
 *  the border a zoom or a shift leaves undefined is skipped */
export function zoneResidual(a: ArrayLike<number>, b: ArrayLike<number>, dx: number, dy: number, r0: number, r1: number, s = 1, w = MW, h = MH, step = 1): number {
  // the border a zoom pulls in from outside the frame, per axis
  const mx = s > 1 ? Math.ceil(((s - 1) * w) / 2) + 1 : 0, my = s > 1 ? Math.ceil(((s - 1) * h) / 2) + 1 : 0;
  const x0 = Math.max(0, Math.ceil(dx), mx), x1 = Math.min(w, Math.floor(w + dx) - 1, w - mx), y0 = Math.max(r0, Math.ceil(dy), my), y1 = Math.min(r1, Math.floor(h + dy) - 1, h - my);
  const ix = Math.floor(dx), iy = Math.floor(dy), fx = dx - ix, fy = dy - iy;
  let sum = 0, n = 0;
  for (let y = y0; y < y1; y += step) {
    const ya = y - iy - 1, w00 = fx * fy, w10 = (1 - fx) * fy, w01 = fx * (1 - fy), w11 = (1 - fx) * (1 - fy);
    for (let x = x0; x < x1; x += step) {
      const xa = x - ix - 1;
      // a at (x - dx, y - dy) = (xa + 1 - fx, ya + 1 - fy)
      const v = ya >= 0 && xa >= 0 && ya + 1 < h && xa + 1 < w
        ? a[ya * w + xa] * w00 + a[ya * w + xa + 1] * w10 + a[(ya + 1) * w + xa] * w01 + a[(ya + 1) * w + xa + 1] * w11
        : a[Math.min(h - 1, Math.max(0, Math.round(y - dy))) * w + Math.min(w - 1, Math.max(0, Math.round(x - dx)))];
      sum += Math.abs(b[y * w + x] - v); n++;
    }
  }
  return n ? sum / n / 2.55 : NaN;
}

export interface SceneFrame { scene: number; raw: number; dx: number; dy: number; s: number }

/** per-frame scene motion of a 108 x 192 grey stream with the camera (shift and zoom) taken out */
export class SceneTrack {
  frames: SceneFrame[] = [{ scene: NaN, raw: NaN, dx: 0, dy: 0, s: 1 }];
  rawFull: number[] = [0]; hist: number[] = [0];
  private prev: { f: Uint8Array; b: Float32Array; S: { re: Float64Array; im: Float64Array }; h: Float64Array } | null = null;
  private ring: { b: Float32Array; S: { re: Float64Array; im: Float64Array } }[] = [];
  private base: [number, number] = [NaN, NaN];
  readonly zone: [number, number];
  readonly K: number;
  constructor(zone: [number, number] = SCENE_ZONE, _coarse?: number[], fps = 30) { this.zone = zone; void _coarse; this.K = Math.max(2, Math.round(fps / 3)); }
  push(f: Uint8Array): void {
    const n = MW * MH, r0 = Math.round(this.zone[0] * MH), r1 = Math.round(this.zone[1] * MH);
    const h = new Float64Array(32);
    for (let i = 0; i < n; i++) h[Math.min(31, Math.floor((f[i] * 32) / 255))]++;
    for (let k = 0; k < 32; k++) h[k] /= n;
    const b = blurGrid(f), S = spectrum(b);
    if (this.prev) {
      const a = this.prev;
      let d = 0, hd = 0, raw = 0, rn = 0;
      for (let i = 0; i < n; i++) d += Math.abs(f[i] - a.f[i]);
      for (let k = 0; k < 32; k++) hd += Math.abs(h[k] - a.h[k]);
      for (let y = r0; y < r1; y++) for (let x = 0; x < MW; x++) { raw += Math.abs(f[y * MW + x] - a.f[y * MW + x]); rn++; }
      // the camera (shift to a fraction of a pixel and zoom) found on the zone, on blurred frames (B4, 15 Nov)
      const last = this.frames[this.frames.length - 1];
      // the camera over a third of a second, a frame's share of it offered next to the last frame's camera: a repeating
      // set does not fool a longer shift the way it fools a one-frame shift
      if (this.ring.length >= this.K) {
        const o = this.ring[this.ring.length - this.K];
        let sx = 0, sy = 0;
        for (let j = this.frames.length - this.K + 1; j < this.frames.length; j++) { sx += this.frames[j].dx; sy += this.frames[j].dy; }
        const q = cameraBetween(o.b, b, o.S, S, r0, r1, 0.1, [[sx + last.dx, sy + last.dy], [this.base[0] * this.K, this.base[1] * this.K]]);
        this.base = [q.dx / this.K, q.dy / this.K];
      }
      const c = cameraBetween(a.b, b, a.S, S, r0, r1, 0.06, [[last.dx, last.dy], this.base]);
      const scene = cameraResidual(a.b, b, c.dx, c.dy, c.ln, r0, r1);
      this.frames.push({ scene, raw: raw / rn, dx: c.dx, dy: c.dy, s: Math.exp(c.ln) }); this.rawFull.push(d / n / 255); this.hist.push(hd / 2);
    }
    this.prev = { f: Uint8Array.from(f), b, S, h };
    this.ring.push({ b, S });
    if (this.ring.length > this.K + 1) this.ring.shift();
  }
}

export interface SceneShot { n: number; start: number; end: number; dur: number; scene_median: number; still_share: number; longest_still_s: number }
export interface SceneSummary {
  fps: number; dur: number; zone: [number, number]; still_thr: number;
  scene_median: number; scene_p90: number; raw_median_levels: number; still_share: number; longest_still_s: number;
  still_shot_share: number; hook_cuts_10s: number; shots: number; shot_len_median: number;
  /** shots the plan has in the first 10 s, when its boundaries are given (a video alone cannot tell a punch-in from a cut) */
  hook_plan_shots_10s?: number;
}

/** scene motion per shot and per video (cut frames are left out: a cut is not motion) */
export function summarizeScene(t: SceneTrack, fps: number, o: { start?: number; stillThr?: number; cuts?: number[]; planShots?: number[] } = {}): { summary: SceneSummary; shots: SceneShot[]; curve: number[] } {
  const n = t.frames.length, thr = o.stillThr ?? STILL_THR, start = o.start ?? 0;
  // the zone's change left after the camera, against the zone's raw change (levels): a shake is not a cut
  const cuts = o.cuts ?? findCuts(t.rawFull, t.hist, t.frames.map((f, i) => (Number.isFinite(f.raw) && f.raw > 0 ? (f.scene / (f.raw / 2.55)) * t.rawFull[i] * 100 : NaN)));
  const cutSet = new Set(cuts);
  const bounds = [...cuts, n];
  const shots: SceneShot[] = [];
  const all: number[] = [], raws: number[] = [];
  let stillAll = 0, countAll = 0, longestAll = 0;
  for (let k = 0; k < cuts.length; k++) {
    const a = bounds[k], b = bounds[k + 1];
    const vals: number[] = [];
    let run = 0, longest = 0, still = 0;
    for (let i = a; i < b; i++) {
      const fr = t.frames[i];
      if (i === 0 || cutSet.has(i) || !Number.isFinite(fr.scene)) continue;
      vals.push(fr.scene); all.push(fr.scene); raws.push(fr.raw); // raw: mean |difference| in grey levels, no camera taken out
      if (fr.scene < thr) { still++; run++; longest = Math.max(longest, run); } else run = 0;
    }
    stillAll += still; countAll += vals.length; longestAll = Math.max(longestAll, longest);
    shots.push({ n: k + 1, start: r3(start + a / fps), end: r3(start + b / fps), dur: r3((b - a) / fps), scene_median: r2(vals.length ? median(vals) : 0), still_share: r2(vals.length ? still / vals.length : 0), longest_still_s: r2(longest / fps) });
  }
  const durs = shots.map((s) => s.dur);
  const summary: SceneSummary = {
    fps, dur: r3(n / fps), zone: t.zone, still_thr: thr,
    scene_median: r2(median(all)), scene_p90: r2(percentile(all, 90)), raw_median_levels: r2(median(raws)),
    still_share: r2(stillAll / Math.max(1, countAll)), longest_still_s: r2(longestAll / fps),
    still_shot_share: r2(shots.filter((s) => s.still_share >= 0.5).length / Math.max(1, shots.length)),
    hook_cuts_10s: shots.filter((s) => s.start - start < 10).length, shots: shots.length, shot_len_median: r2(median(durs)),
  };
  if (o.planShots) summary.hook_plan_shots_10s = o.planShots.filter((f) => f / fps < 10).length;
  return { summary, shots, curve: t.frames.map((f) => (Number.isFinite(f.scene) ? r2(f.scene) : 0)) };
}

/** scene motion of a file at 30 frames a second (the rate camjumps uses) */
export async function sceneMotion(tools: MediaTools, file: string, o: { start?: number; dur?: number; fps?: number; zone?: [number, number]; stillThr?: number } = {}): Promise<ReturnType<typeof summarizeScene>> {
  const fps = o.fps ?? 30;
  const t = new SceneTrack(o.zone ?? SCENE_ZONE, undefined, fps);
  await streamFrames(tools, file, { start: o.start, dur: o.dur, fps, w: MW, h: MH, fmt: 'gray' }, (f) => t.push(f));
  return summarizeScene(t, fps, { start: o.start ?? 0, stillThr: o.stillThr });
}

/**
 * Scene motion corridors, both sides (coordinator 14 Nov: a one-sided floor let the swaying Studio draft through, B5).
 * From the three Gneef videos of the channel style (IbGoMtWk6-0, 0qXh-DmUzYU, NY5Ma2qKmzM; first 18.8 s and first minute)
 * with a margin; SoyGelo 1klR6ZAp18c is quieter (median 0.36-0.60) and would let a frozen probe through, so it is
 * reported, not used. Frozen heroes fail the floor, a hero who never stops (continuous sway) fails the still floor.
 * The hook counts visible cuts in the first 10 s, punch-ins included, the same way for the reference and for us.
 */
export const SCENE_RULES = {
  median: [0.65, 1.25] as [number, number],      // Gneef 0.69-1.10
  p90: [2.0, 8.0] as [number, number],           // Gneef 2.02-7.25
  stillShare: [0.05, 0.35] as [number, number],  // Gneef 0.06-0.30
  longestStillS: [0.3, 2.5] as [number, number], // Gneef 0.43-2.07
  stillShotShareMax: 0.2,                        // Gneef 0.08-0.16
  hookCuts: [5, 14] as [number, number],         // all four 5-12
  hookCutsRef: 12,                               // IbGoMtWk6-0, the video Nikita named: fewer is a note, not a refusal
};

export function sceneChecks(s: SceneSummary, R = SCENE_RULES): { pass: boolean; checks: AcceptCheck[] } {
  const inR = (v: number, [lo, hi]: [number, number]) => v >= lo && v <= hi;
  const span = ([lo, hi]: [number, number]) => `от ${lo} до ${hi}`;
  const checks: AcceptCheck[] = [
    { key: 'scene_median', name: 'движение героев без камеры, медиана', ref: R.median[0], ours: s.scene_median, rule: `${span(R.median)} (Gneef 0,69-1,10)`, pass: inR(s.scene_median, R.median) },
    { key: 'scene_p90', name: 'события: движение героев, 90-й перцентиль', ref: R.p90[0], ours: s.scene_p90, rule: `${span(R.p90)} (Gneef 2,02-7,25)`, pass: inR(s.scene_p90, R.p90) },
    { key: 'still_share', name: 'доля времени, когда герой стоит', ref: R.stillShare[0], ours: s.still_share, rule: `${span(R.stillShare)} (Gneef 0,06-0,30; ноль это непрерывное качание)`, pass: inR(s.still_share, R.stillShare) },
    { key: 'longest_still_s', name: 'самый долгий неподвижный герой в плане, с', ref: R.longestStillS[1], ours: s.longest_still_s, rule: `${span(R.longestStillS)} (Gneef 0,43-2,07)`, pass: inR(s.longest_still_s, R.longestStillS) },
    { key: 'still_shot_share', name: 'доля планов, где герой стоит больше половины времени', ref: R.stillShotShareMax, ours: s.still_shot_share, rule: `не больше ${R.stillShotShareMax} (Gneef 0,08-0,16)`, pass: s.still_shot_share <= R.stillShotShareMax },
    { key: 'hook_cuts_10s', name: 'склеек и наездов за первые 10 с', ref: R.hookCuts[0], ours: s.hook_cuts_10s, rule: `${span(R.hookCuts)} (образцы 5-12)`, pass: inR(s.hook_cuts_10s, R.hookCuts) },
  ];
  if (s.hook_cuts_10s < R.hookCutsRef && inR(s.hook_cuts_10s, R.hookCuts)) checks.push({ key: 'hook_cuts_ref', name: 'склеек и наездов за первые 10 с против IbGoMtWk6-0', ref: R.hookCutsRef, ours: s.hook_cuts_10s, rule: `как у IbGoMtWk6-0 (${R.hookCutsRef}), замечание без отказа`, pass: false, severity: 'warning' });
  return { pass: checks.every((c) => c.pass || c.severity === 'warning'), checks };
}
