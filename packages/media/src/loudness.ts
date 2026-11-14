// EBU R128 / ITU-R BS.1770-4 on own code: K-weighting, gated integrated loudness (LUFS), loudness range and true peak
// (4x oversampling with the polyphase filter of BS.1770-4 Annex 2). Pure: samples in, numbers out.
import type { Pcm } from './audio.ts';

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

/** the two K-weighting stages for a sample rate (libebur128 formulas; at 48 kHz they give the BS.1770 table) */
export function kWeighting(rate: number): [Biquad, Biquad] {
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / rate);
  const Vh = 10 ** (G / 20), Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf: Biquad = { b0: (Vh + (Vb * K) / Q + K * K) / a0, b1: (2 * (K * K - Vh)) / a0, b2: (Vh - (Vb * K) / Q + K * K) / a0, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + K / Q + K * K;
  const hp: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  return [shelf, hp];
}

export function biquad(x: ArrayLike<number>, f: Biquad, out = new Float64Array(x.length)): Float64Array {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = f.b0 * x0 + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    out[i] = y0; x2 = x1; x1 = x0; y2 = y1; y1 = y0;
  }
  return out;
}

/** mean square of the K-weighted signal in 400 ms blocks every 100 ms, summed over channels (weights 1 for L and R) */
function blockPowers(p: Pcm, blockS: number, stepS: number): Float64Array {
  const [s1, s2] = kWeighting(p.rate);
  const n = p.ch[0].length;
  const B = Math.round(blockS * p.rate), S = Math.round(stepS * p.rate);
  const nb = n >= B ? Math.floor((n - B) / S) + 1 : 0;
  const pw = new Float64Array(nb);
  for (const c of p.ch) {
    const y = biquad(biquad(c, s1), s2);
    // prefix sums of squares per step for exact block sums
    const steps = Math.ceil(n / S);
    const ss = new Float64Array(steps + 1);
    for (let k = 0; k < steps; k++) {
      let s = 0;
      for (let i = k * S, e = Math.min(n, (k + 1) * S); i < e; i++) s += y[i] * y[i];
      ss[k + 1] = ss[k] + s;
    }
    const per = B / S;
    if (Number.isInteger(per)) for (let j = 0; j < nb; j++) pw[j] += (ss[j + per] - ss[j]) / B;
    else for (let j = 0; j < nb; j++) { let s = 0; for (let i = j * S; i < j * S + B; i++) s += y[i] * y[i]; pw[j] += s / B; }
  }
  return pw;
}

const lufs = (ms: number) => -0.691 + 10 * Math.log10(ms);

/** integrated loudness, LUFS (absolute gate -70, relative gate -10 LU); -Infinity for silence */
export function integratedLoudness(p: Pcm): number {
  const pw = blockPowers(p, 0.4, 0.1);
  const abs = Array.from(pw).filter((z) => lufs(z) > -70);
  if (!abs.length) return -Infinity;
  const rel = lufs(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const g = abs.filter((z) => lufs(z) > rel);
  return lufs(g.reduce((a, b) => a + b, 0) / g.length);
}

/** loudness range, LU (EBU Tech 3342: 3 s blocks, gates -70 and -20, 10th to 95th percentile) */
export function loudnessRange(p: Pcm): number {
  const pw = Array.from(blockPowers(p, 3, 0.1)).filter((z) => lufs(z) > -70);
  if (pw.length < 2) return 0;
  const rel = lufs(pw.reduce((a, b) => a + b, 0) / pw.length) - 20;
  const l = pw.map(lufs).filter((v) => v > rel).sort((a, b) => a - b);
  const q = (f: number) => { const pos = (l.length - 1) * f; const lo = Math.floor(pos); return l[lo] + (l[Math.ceil(pos)] - l[lo]) * (pos - lo); };
  return q(0.95) - q(0.1);
}

// BS.1770-4 Annex 2, 48 taps in four phases of 12
const TP_PHASES = [
  [0.0017089843750, 0.0109863281250, -0.0196533203125, 0.0332031250000, -0.0594482421875, 0.1373291015625, 0.9721679687500, -0.1022949218750, 0.0476074218750, -0.0266113281250, 0.0148925781250, -0.0083007812500],
  [-0.0291748046875, 0.0292968750000, -0.0517578125000, 0.0891113281250, -0.1665039062500, 0.4650878906250, 0.7797851562500, -0.2003173828125, 0.1015625000000, -0.0582275390625, 0.0330810546875, -0.0189208984375],
  [-0.0189208984375, 0.0330810546875, -0.0582275390625, 0.1015625000000, -0.2003173828125, 0.7797851562500, 0.4650878906250, -0.1665039062500, 0.0891113281250, -0.0517578125000, 0.0292968750000, -0.0291748046875],
  [-0.0083007812500, 0.0148925781250, -0.0266113281250, 0.0476074218750, -0.1022949218750, 0.9721679687500, 0.1373291015625, -0.0594482421875, 0.0332031250000, -0.0196533203125, 0.0109863281250, 0.0017089843750],
];

/**
 * |x| upsampled 4x, the largest of the four phases per input sample; envelope[i] covers the interval that the filter
 * output reaches at input i (the filter delay is about 6 samples and is removed, so the peak sits where the sample is).
 */
export function truePeakEnvelope(x: ArrayLike<number>): Float32Array {
  const n = x.length, D = 6;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let m = Math.abs(x[i]);
    const j = i + D;
    for (let ph = 0; ph < 4; ph++) {
      const h = TP_PHASES[ph];
      let s = 0;
      for (let k = 0; k < 12; k++) { const idx = j - k; if (idx >= 0 && idx < n) s += h[k] * x[idx]; }
      const a = Math.abs(s);
      if (a > m) m = a;
    }
    out[i] = m;
  }
  return out;
}

/** true peak, dBTP, of all channels */
export function truePeak(p: Pcm): number {
  let m = 0;
  for (const c of p.ch) { const e = truePeakEnvelope(c); for (let i = 0; i < e.length; i++) if (e[i] > m) m = e[i]; }
  return 20 * Math.log10(m + 1e-12);
}

export function samplePeak(p: Pcm): number {
  let m = 0;
  for (const c of p.ch) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > m) m = a; }
  return 20 * Math.log10(m + 1e-12);
}

export interface Loudness { I: number; TP: number; LRA: number }
export function measureLoudness(p: Pcm): Loudness {
  return { I: integratedLoudness(p), TP: truePeak(p), LRA: loudnessRange(p) };
}
