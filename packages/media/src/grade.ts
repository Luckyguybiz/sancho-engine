// Grade fitting on own code (port of tools/finish/color/grade.py fit and lut): a small grade model on sRGB 0..1 (white
// balance, gamma, an S-curve on luma that keeps the colour ratios, saturation with vibrance, soft gamut limit), a search
// for the parameters that bring refkit saturation, contrast and median luma of our frames to a reference, and the 3D
// LUT (.cube) that carries it. The LUT is then applied in one place, the finish encode (ADR 0006).
import { median, mean, std } from './stats.ts';
import { saturation } from './refkit.ts';
import type { Lut3d } from './lut.ts';

/** luma_gamma 1: the gamma acts on luma and scales the channels together, so no hue moves (grade.py: per channel, 0) */
/** blue_mute, red_mute: extra desaturation of strongly saturated blue (around 220 degrees) and red-orange (around 15
 *  degrees), growing with the colour's own saturation; a mix towards luma, so the hue stays (coordinator 15 Nov: the
 *  hook is the brightest part, sky and orange-red heroes; yellow skin and green keep their saturation) */
export interface GradeParams { wb_r: number; wb_b: number; gamma: number; contrast: number; pivot: number; sat: number; vib_boost: number; black: number; luma_gamma?: number; blue_mute?: number; red_mute?: number }
export const GRADE_DEFAULT: GradeParams = { wb_r: 1, wb_b: 1, gamma: 1, contrast: 0, pivot: 0.45, sat: 1, vib_boost: 1.25, black: 0 };

/** the S-curve of grade.py: logistic around pivot with strength k, 0 -> 0 and 1 -> 1; k < 0 mirrors it */
export function scurve(x: number, k: number, p: number): number {
  if (Math.abs(k) < 1e-6) return x;
  if (k < 0) return Math.min(1, Math.max(0, x - (scurve(x, -k, p) - x)));
  const f = (v: number) => 1 / (1 + Math.exp(-k * 8 * (v - p)));
  const a = f(0), b = f(1);
  return (f(x) - a) / (b - a);
}

/** one colour through the grade model (grade.py apply_np), rgb 0..1 in and out */
export function gradeColor(r: number, g: number, b: number, P: GradeParams, out: Float64Array = new Float64Array(3)): Float64Array {
  const cl = (v: number) => Math.min(1, Math.max(0, v));
  let c0 = cl(cl(r) * P.wb_r), c1 = cl(g), c2 = cl(cl(b) * P.wb_b);
  if (P.black) { c0 = cl((c0 - P.black) / (1 - P.black)); c1 = cl((c1 - P.black) / (1 - P.black)); c2 = cl((c2 - P.black) / (1 - P.black)); }
  if (P.luma_gamma) {
    const y0 = 0.299 * c0 + 0.587 * c1 + 0.114 * c2, k = y0 > 1e-4 ? y0 ** P.gamma / y0 : 1;
    c0 *= k; c1 *= k; c2 *= k;
  } else { c0 **= P.gamma; c1 **= P.gamma; c2 **= P.gamma; }
  const y = 0.299 * c0 + 0.587 * c1 + 0.114 * c2;
  const y2 = scurve(y, P.contrast, P.pivot);
  const ratio = y > 1e-4 ? y2 / Math.max(y, 1e-4) : 1;
  c0 *= ratio; c1 *= ratio; c2 *= ratio;
  const mx = Math.max(c0, c1, c2), mn = Math.min(c0, c1, c2);
  const s = mx > 1e-4 ? (mx - mn) / Math.max(mx, 1e-4) : 0;
  let k = P.sat * (1 + (P.vib_boost - 1) * (1 - cl(s)));
  if (P.blue_mute || P.red_mute) {
    const d = mx - mn;
    if (d > 1e-6) {
      let h = mx === c0 ? ((c1 - c2) / d) % 6 : mx === c1 ? (c2 - c0) / d + 2 : (c0 - c1) / d + 4;
      h = (h * 60 + 360) % 360;
      const near = (a: number, sd: number) => { const x = Math.abs(((h - a + 540) % 360) - 180); return Math.exp(-(x * x) / (2 * sd * sd)); };
      const m = (P.blue_mute ?? 0) * near(220, 25) + (P.red_mute ?? 0) * near(15, 12);
      k *= 1 - Math.min(0.9, m * cl(s) * cl(s));
    }
  }
  c0 = y2 + (c0 - y2) * k; c1 = y2 + (c1 - y2) * k; c2 = y2 + (c2 - y2) * k;
  const over = Math.max(c0, c1, c2);
  if (over > 1) { const t = cl((1 - y2) / Math.max(over - y2, 1e-4)); c0 = y2 + (c0 - y2) * t; c1 = y2 + (c1 - y2) * t; c2 = y2 + (c2 - y2) * t; }
  const under = Math.min(c0, c1, c2);
  if (under < 0) { const t = cl(y2 / Math.max(y2 - under, 1e-4)); c0 = y2 + (c0 - y2) * t; c1 = y2 + (c1 - y2) * t; c2 = y2 + (c2 - y2) * t; }
  out[0] = cl(c0); out[1] = cl(c1); out[2] = cl(c2);
  return out;
}

export function gradeFrame(rgb: Uint8Array, P: GradeParams): Uint8Array {
  const out = new Uint8Array(rgb.length), t = new Float64Array(3);
  for (let i = 0; i < rgb.length; i += 3) {
    gradeColor(rgb[i] / 255, rgb[i + 1] / 255, rgb[i + 2] / 255, P, t);
    out[i] = Math.round(t[0] * 255); out[i + 1] = Math.round(t[1] * 255); out[i + 2] = Math.round(t[2] * 255);
  }
  return out;
}

/** the 3D LUT of a grade (r fastest, as .cube) */
export function gradeLut(P: GradeParams, size = 33): Lut3d {
  const data = new Float32Array(size ** 3 * 3), t = new Float64Array(3);
  let o = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    gradeColor(r / (size - 1), g / (size - 1), b / (size - 1), P, t);
    data[o++] = t[0]; data[o++] = t[1]; data[o++] = t[2];
  }
  return { title: 'sancho media grade', size, min: [0, 0, 0], max: [1, 1, 1], data };
}

export function cubeText(L: Lut3d, title: string): string {
  const lines = [`TITLE "${title}"`, `LUT_3D_SIZE ${L.size}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1'];
  for (let i = 0; i < L.data.length; i += 3) lines.push(`${L.data[i].toFixed(6)} ${L.data[i + 1].toFixed(6)} ${L.data[i + 2].toFixed(6)}`);
  return lines.join('\n') + '\n';
}

/** frames for the look: refkit's 54 x 96 for saturation and a bigger one for contrast and median luma (BT.601) */
export interface LookSample { small: Uint8Array; big: Uint8Array }
export interface LookNumbers { saturation: number; contrast: number; luma_p50: number }

export function lookNumbers(frames: LookSample[], P: GradeParams | null): LookNumbers {
  const sats: number[] = [], cons: number[] = [], lums: number[] = [];
  for (const f of frames) {
    const sm = P ? gradeFrame(f.small, P) : f.small, bg = P ? gradeFrame(f.big, P) : f.big;
    sats.push(saturation(sm));
    const n = bg.length / 3, y = new Float64Array(n);
    for (let i = 0; i < n; i++) y[i] = 0.299 * bg[i * 3] + 0.587 * bg[i * 3 + 1] + 0.114 * bg[i * 3 + 2];
    cons.push(std(y) / 2.55); lums.push(median(y) / 2.55);
  }
  return { saturation: mean(sats), contrast: mean(cons), luma_p50: mean(lums) };
}

export interface FitResult { params: GradeParams; before: LookNumbers; after: LookNumbers; target: LookNumbers; error: number }

/**
 * grade.py fit: coordinate descent over saturation, contrast and gamma (white balance untouched: skin and sky keep their
 * hue) towards the target numbers; luma weighs half.
 */
export function fitGrade(frames: LookSample[], target: LookNumbers, o: { bounds?: Partial<Record<'sat' | 'contrast' | 'gamma', [number, number]>>; start?: Partial<GradeParams> } = {}): FitResult {
  const bounds = { sat: [0.6, 2.2], contrast: [-0.9, 0.8], gamma: [0.8, 1.2], ...(o.bounds ?? {}) } as Record<'sat' | 'contrast' | 'gamma', [number, number]>;
  let P: GradeParams = { ...GRADE_DEFAULT, ...(o.start ?? {}) };
  const err = (Q: GradeParams) => {
    const m = lookNumbers(frames, Q);
    return ((m.saturation - target.saturation) / target.saturation) ** 2 + ((m.contrast - target.contrast) / target.contrast) ** 2 + 0.5 * ((m.luma_p50 - target.luma_p50) / Math.max(target.luma_p50, 1)) ** 2;
  };
  let steps = { sat: 0.2, contrast: 0.2, gamma: 0.08 };
  let cur = err(P);
  for (let round = 0; round < 6; round++) {
    for (const k of ['sat', 'contrast', 'gamma'] as const) {
      let improved = true;
      while (improved) {
        improved = false;
        for (const sgn of [1, -1]) {
          const Q = { ...P, [k]: Math.min(bounds[k][1], Math.max(bounds[k][0], P[k] + sgn * steps[k])) };
          const e = err(Q);
          if (e < cur - 1e-6) { P = Q; cur = e; improved = true; break; }
        }
      }
    }
    steps = { sat: steps.sat / 2, contrast: steps.contrast / 2, gamma: steps.gamma / 2 };
  }
  return { params: P, before: lookNumbers(frames, null), after: lookNumbers(frames, P), target, error: cur };
}

/** mean hue (degrees) and saturation of the pixels a test picks (skin, sky), to show a grade does not shift them */
export function hueOf(rgb: Uint8Array, pick: (r: number, g: number, b: number) => boolean): { hue: number; sat: number; n: number } {
  let sx = 0, sy = 0, ss = 0, n = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i] / 255, g = rgb[i + 1] / 255, b = rgb[i + 2] / 255;
    if (!pick(r, g, b)) continue;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d < 1e-6) continue;
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    sx += Math.cos((h * Math.PI) / 180); sy += Math.sin((h * Math.PI) / 180); ss += d / mx; n++;
  }
  const hue = ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360;
  return { hue: n ? hue : NaN, sat: n ? ss / n : NaN, n };
}

/** a 64^3 table of the grade (8-bit in, 8-bit out) for fast fitting; nearest cell of the 6-bit grid */
export function gradeTable(P: GradeParams): Uint8Array {
  const t = new Uint8Array(64 * 64 * 64 * 3), o = new Float64Array(3);
  let i = 0;
  for (let r = 0; r < 64; r++) for (let g = 0; g < 64; g++) for (let b = 0; b < 64; b++) {
    gradeColor((r * 4 + 2) / 255, (g * 4 + 2) / 255, (b * 4 + 2) / 255, P, o);
    t[i++] = Math.round(o[0] * 255); t[i++] = Math.round(o[1] * 255); t[i++] = Math.round(o[2] * 255);
  }
  return t;
}

/** look numbers of frames through a grade table (fitting; the delivered numbers go through the .cube itself) */
export function lookNumbersTable(frames: LookSample[], T: Uint8Array | null): LookNumbers {
  const map = (f: Uint8Array) => {
    if (!T) return f;
    const out = new Uint8Array(f.length);
    for (let i = 0; i < f.length; i += 3) { const j = (((f[i] >> 2) * 64 + (f[i + 1] >> 2)) * 64 + (f[i + 2] >> 2)) * 3; out[i] = T[j]; out[i + 1] = T[j + 1]; out[i + 2] = T[j + 2]; }
    return out;
  };
  const sats: number[] = [], cons: number[] = [], lums: number[] = [];
  for (const f of frames) {
    sats.push(saturation(map(f.small)));
    const bg = map(f.big), n = bg.length / 3, y = new Float64Array(n);
    for (let i = 0; i < n; i++) y[i] = 0.299 * bg[i * 3] + 0.587 * bg[i * 3 + 1] + 0.114 * bg[i * 3 + 2];
    cons.push(std(y) / 2.55); lums.push(median(y) / 2.55);
  }
  return { saturation: mean(sats), contrast: mean(cons), luma_p50: mean(lums) };
}

/** coordinate descent over the named parameters inside their bounds, halving the steps each round */
export function descend(start: GradeParams, keys: { key: keyof GradeParams; lo: number; hi: number; step: number }[], err: (P: GradeParams) => number, rounds = 6): { params: GradeParams; error: number } {
  let P = { ...start }, cur = err(P);
  const steps = keys.map((k) => k.step);
  for (let r = 0; r < rounds; r++) {
    keys.forEach((k, i) => {
      let improved = true;
      while (improved) {
        improved = false;
        for (const sgn of [1, -1]) {
          const v = Math.min(k.hi, Math.max(k.lo, ((P[k.key] as number | undefined) ?? 0) + sgn * steps[i]));
          const Q = { ...P, [k.key]: v };
          const e = err(Q);
          if (e < cur - 1e-7) { P = Q; cur = e; improved = true; break; }
        }
      }
    });
    for (let i = 0; i < steps.length; i++) steps[i] /= 2;
  }
  return { params: P, error: cur };
}
