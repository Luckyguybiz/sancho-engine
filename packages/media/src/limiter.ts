// True-peak limiter on own code: the gain each sample needs so that the oversampled peak stays under the ceiling, a
// moving minimum over the attack on both sides, a moving average over the attack (a smooth ramp that still reaches the
// needed gain at the peak) and an exponential release. Offline, so the look-ahead costs no delay. Linked channels.
import type { Pcm } from './audio.ts';
import { truePeakEnvelope } from './loudness.ts';

/** moving minimum of x over [i - r, i + r] (monotonic queue) */
export function movingMin(x: Float64Array, r: number): Float64Array {
  const n = x.length, out = new Float64Array(n);
  const q = new Int32Array(n);
  let h = 0, t = 0, next = 0;
  for (let i = 0; i < n; i++) {
    const hi = Math.min(n - 1, i + r);
    while (next <= hi) { while (t > h && x[q[t - 1]] >= x[next]) t--; q[t++] = next++; }
    while (q[h] < i - r) h++;
    out[i] = x[q[h]];
  }
  return out;
}

/** centred moving average of x over 2r + 1 samples (edges use what exists) */
export function movingAverage(x: Float64Array, r: number): Float64Array {
  const n = x.length, out = new Float64Array(n);
  const ps = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) ps[i + 1] = ps[i] + x[i];
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - r), b = Math.min(n, i + r + 1); out[i] = (ps[b] - ps[a]) / (b - a); }
  return out;
}

export interface LimiterOptions { ceilingDb: number; attackMs?: number; releaseMs?: number }

/** the limited signal (a new Pcm) and the deepest gain reduction in dB */
export function limit(p: Pcm, o: LimiterOptions): { out: Pcm; minGainDb: number } {
  const n = p.ch[0].length;
  const ceil = 10 ** (o.ceilingDb / 20);
  const L = Math.max(1, Math.round(((o.attackMs ?? 3) / 1000) * p.rate));
  const rel = Math.exp(-1 / (((o.releaseMs ?? 60) / 1000) * p.rate));
  const need = new Float64Array(n).fill(1);
  for (const c of p.ch) {
    const e = truePeakEnvelope(c);
    for (let i = 0; i < n; i++) { const g = e[i] > ceil ? ceil / e[i] : 1; if (g < need[i]) need[i] = g; }
  }
  // the average of a minimum over [i-2L, i+2L] across [i-L, i+L] never exceeds need[i]
  const g = movingAverage(movingMin(need, 2 * L), L);
  let prev = 1, minG = 1;
  for (let i = 0; i < n; i++) {
    const up = 1 - (1 - prev) * rel; // release towards 1
    const v = Math.min(g[i], up);
    g[i] = v; prev = v;
    if (v < minG) minG = v;
  }
  const ch = p.ch.map((c) => { const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = c[i] * g[i]; return y; });
  return { out: { rate: p.rate, ch }, minGainDb: 20 * Math.log10(minG) };
}
