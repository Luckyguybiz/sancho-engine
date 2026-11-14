// Grade fitting on own code (port of tools/finish/color/grade.py fit and lut): a small grade model on sRGB 0..1 (white
// balance, gamma, an S-curve on luma that keeps the colour ratios, saturation with vibrance, soft gamut limit), a search
// for the parameters that bring refkit saturation, contrast and median luma of our frames to a reference, and the 3D
// LUT (.cube) that carries it. The LUT is then applied in one place, the finish encode (ADR 0006).
import { median, mean, std } from './stats.ts';
import { saturation } from './refkit.ts';
import type { Lut3d } from './lut.ts';

/** luma_gamma 1: the gamma acts on luma and scales the channels together, so no hue moves (grade.py: per channel, 0) */
export interface GradeParams { wb_r: number; wb_b: number; gamma: number; contrast: number; pivot: number; sat: number; vib_boost: number; black: number; luma_gamma?: number }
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
  const k = P.sat * (1 + (P.vib_boost - 1) * (1 - cl(s)));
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
