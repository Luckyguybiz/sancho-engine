// Voice over pauses and the low end of the bed, measured the way finish/audio/deep.py balance_x does (STFT 4096 every
// 100 ms with a Hann window; speech windows: the 300-3400 Hz band within 6 dB of its 70th percentile and more than 55%
// of the energy; pauses: that band below its 30th percentile). The mix level of the music is chosen by this number.
import { fft, hanning } from './fft.ts';
import { median, percentile } from './stats.ts';

const N_FFT = 4096, HOP = 4800;

export interface BandFrames { tot: Float64Array; sp: Float64Array; low: Float64Array; rms: Float64Array }

/** band levels per STFT frame of a mono signal at `rate` */
export function bandFrames(x: ArrayLike<number>, rate: number): BandFrames {
  const n = Math.max(0, Math.floor((x.length - N_FFT) / HOP));
  const win = hanning(N_FFT);
  const re = new Float64Array(N_FFT), im = new Float64Array(N_FFT);
  const tot = new Float64Array(n), sp = new Float64Array(n), low = new Float64Array(n), rms = new Float64Array(n);
  const df = rate / N_FFT;
  for (let f = 0; f < n; f++) {
    const o = f * HOP;
    for (let i = 0; i < N_FFT; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
    fft(re, im);
    let t = 0, s = 0, l = 0, all = 0;
    for (let k = 0; k <= N_FFT / 2; k++) {
      const P = re[k] * re[k] + im[k] * im[k], hz = k * df;
      all += P;
      if (hz >= 20 && hz < 20000) t += P;
      if (hz >= 300 && hz < 3400) s += P;
      if (hz >= 40 && hz < 160) l += P;
    }
    tot[f] = 10 * Math.log10(t + 1e-12); sp[f] = 10 * Math.log10(s + 1e-12); low[f] = 10 * Math.log10(l + 1e-12); rms[f] = 10 * Math.log10(all + 1e-12);
  }
  return { tot, sp, low, rms };
}

export interface Balance { voiceOverPauseDb: number; lowVsSpeechBandDb: number }

/** deep.balance_x on precomputed frames */
export function balanceOf(B: BandFrames): Balance {
  const p70 = percentile(B.sp, 70), p30 = percentile(B.sp, 30);
  const sRms: number[] = [], pRms: number[] = [], low: number[] = [], spS: number[] = [];
  for (let i = 0; i < B.sp.length; i++) {
    const speech = B.sp[i] > p70 - 6 && 10 ** ((B.sp[i] - B.tot[i]) / 10) > 0.55;
    if (speech) { sRms.push(B.rms[i]); low.push(B.low[i]); spS.push(B.sp[i]); }
    if (B.sp[i] < p30) pRms.push(B.rms[i]);
  }
  return { voiceOverPauseDb: median(sRms) - median(pRms), lowVsSpeechBandDb: median(low) - median(spS) };
}

export function balance(x: ArrayLike<number>, rate: number): Balance { return balanceOf(bandFrames(x, rate)); }

/** ffmpeg highpass=f=F (two poles, Q 0.707, RBJ cookbook), the only processing the voice gets */
export function highpass(x: Float32Array, rate: number, f = 80, Q = 0.707): Float32Array {
  const w0 = (2 * Math.PI * f) / rate, cw = Math.cos(w0), alpha = Math.sin(w0) / (2 * Q);
  const a0 = 1 + alpha;
  const b0 = (1 + cw) / 2 / a0, b1 = -(1 + cw) / a0, b2 = (1 + cw) / 2 / a0, a1 = (-2 * cw) / a0, a2 = (1 - alpha) / a0;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    y[i] = y0; x2 = x1; x1 = x0; y2 = y1; y1 = y0;
  }
  return y;
}
