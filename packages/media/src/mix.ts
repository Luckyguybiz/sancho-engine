// Mix and master (port of finish/audio/master.py, preset refs by the 26 reference videos): the voice only gets a high-pass
// at 80 Hz and is never sped up or stretched; one music track from the first frame, looped to the length; catalog sounds
// on their frames; the music level is searched so that "voice over pauses" matches the preset (8.8 dB) but never above
// +3 LU over the voice; then gain to the target loudness and a true-peak limiter under the ceiling, checked by own
// EBU R128 meter. The length is exactly the picture's frames (3.7).
import type { Pcm } from './audio.ts';
import { fit } from './audio.ts';
import { balanceOf, bandFrames, highpass } from './balance.ts';
import { integratedLoudness, truePeak, loudnessRange } from './loudness.ts';
import { limit } from './limiter.ts';
import type { PlacedSfx } from './sfx.ts';

export interface MixPreset { I: number; tp: number; voiceOverPauseDb: number }
export const PRESETS: Record<'refs' | 'gneef' | 'playit', MixPreset> = {
  refs: { I: -15.1, tp: -1.1, voiceOverPauseDb: 8.8 },
  gneef: { I: -16.8, tp: -1.2, voiceOverPauseDb: 8.6 },
  playit: { I: -10.9, tp: -0.5, voiceOverPauseDb: 11.1 },
};

export interface MixInput {
  voice: Float32Array;            // mono, the clip already cut from the voice track
  music: Pcm;                     // the music already looped to the length (music.ts), at the mix rate
  sfx?: { bed: Float32Array[]; placed: PlacedSfx[] };
  samples: number;                // exact length: frames / fps * rate
  rate: number;
  preset?: MixPreset;
  musicMaxLu?: number;            // music over voice ceiling, LU (+3)
}

export interface MixReport {
  seconds: number; samples: number;
  voiceI: number; musicIsrc: number; musicUnderVoiceLu: number; musicGainDb: number; musicCapped: boolean;
  balance: { voiceOverPauseDb: number; lowVsSpeechBandDb: number };
  premaster: { I: number; TP: number };
  master: { I: number; TP: number; LRA: number };
  limiterMinGainDb: number; iterations: number;
  musicFirst05sDb: number; mixFirst05sDb: number;
  target: MixPreset; sfx: PlacedSfx[]; pass: boolean;
}

const dbRms = (x: ArrayLike<number>, n: number) => { let s = 0; for (let i = 0; i < n; i++) s += x[i] * x[i]; return 20 * Math.log10(Math.sqrt(s / Math.max(1, n)) + 1e-9); };

export function master(inp: MixInput): { out: Pcm; report: MixReport } {
  const P = inp.preset ?? PRESETS.refs, N = inp.samples, rate = inp.rate;
  if (inp.music.rate !== rate) throw new Error(`музыка ${inp.music.rate} Гц, микс ${rate} Гц`);
  const v = highpass(fit(inp.voice, N), rate, 80);
  const mc = inp.music.ch.length === 1 ? [inp.music.ch[0], inp.music.ch[0]] : inp.music.ch;
  if (mc[0].length < N) throw new Error(`музыка ${mc[0].length} отсчётов, ролик ${N}: фон не должен обрываться (C7)`);
  const m: Pcm = { rate, ch: mc.map((c) => c.subarray(0, N)) };
  const sfx = inp.sfx?.bed ?? [new Float32Array(N), new Float32Array(N)];
  const vv: Pcm = { rate, ch: [v, v] };
  const vI = integratedLoudness(vv), mI = integratedLoudness(m);
  if (!Number.isFinite(vI)) throw new Error('голос: тишина');
  if (!Number.isFinite(mI)) throw new Error('музыка: тишина');
  const mono = new Float32Array(N);
  const vop = (off: number) => {
    const g = 10 ** ((vI + off - mI) / 20);
    for (let i = 0; i < N; i++) mono[i] = (2 * v[i] + g * (m.ch[0][i] + m.ch[1][i]) + sfx[0][i] + sfx[1][i]) / 2;
    return balanceOf(bandFrames(mono, rate)).voiceOverPauseDb;
  };
  let lo = -30, hi = inp.musicMaxLu ?? 3;
  for (let k = 0; k < 9; k++) { const mid = (lo + hi) / 2; if (vop(mid) > P.voiceOverPauseDb) lo = mid; else hi = mid; }
  const off = (lo + hi) / 2;
  const mg = 10 ** ((vI + off - mI) / 20);
  const mix: Pcm = { rate, ch: [0, 1].map((c) => { const y = new Float32Array(N); for (let i = 0; i < N; i++) y[i] = v[i] + mg * m.ch[c][i] + sfx[c][i]; return y; }) };
  for (let i = 0; i < N; i++) mono[i] = (mix.ch[0][i] + mix.ch[1][i]) / 2;
  const bal = balanceOf(bandFrames(mono, rate));
  const pre = { I: integratedLoudness(mix), TP: truePeak(mix) };
  const ceiling = P.tp - 0.4;
  let gain = P.I - pre.I;
  let y: Pcm = mix, minG = 0, it = 0, I = 0, TP = 0;
  for (it = 1; it <= 6; it++) {
    const g = 10 ** (gain / 20);
    const scaled: Pcm = { rate, ch: mix.ch.map((c) => { const z = new Float32Array(N); for (let i = 0; i < N; i++) z[i] = c[i] * g; return z; }) };
    const r = limit(scaled, { ceilingDb: ceiling - (it > 2 ? 0.3 : 0), attackMs: 3, releaseMs: 60 });
    y = r.out; minG = r.minGainDb;
    I = integratedLoudness(y); TP = truePeak(y);
    if (Math.abs(I - P.I) <= 0.3 && TP <= P.tp) break;
    gain += P.I - I;
  }
  const head = Math.min(N, rate >> 1);
  const report: MixReport = {
    seconds: N / rate, samples: N, voiceI: +vI.toFixed(2), musicIsrc: +mI.toFixed(2), musicUnderVoiceLu: +off.toFixed(2),
    musicGainDb: +(20 * Math.log10(mg)).toFixed(2),
    musicCapped: off > (inp.musicMaxLu ?? 3) - 0.1 && bal.voiceOverPauseDb > P.voiceOverPauseDb + 0.5,
    balance: { voiceOverPauseDb: +bal.voiceOverPauseDb.toFixed(1), lowVsSpeechBandDb: +bal.lowVsSpeechBandDb.toFixed(1) },
    premaster: { I: +pre.I.toFixed(2), TP: +pre.TP.toFixed(2) },
    master: { I: +I.toFixed(2), TP: +TP.toFixed(2), LRA: +loudnessRange(y).toFixed(1) },
    limiterMinGainDb: +minG.toFixed(2), iterations: it,
    musicFirst05sDb: +(dbRms(m.ch[0], head) + 20 * Math.log10(mg) + gain).toFixed(1),
    mixFirst05sDb: +dbRms(y.ch[0], head).toFixed(1),
    target: P, sfx: inp.sfx?.placed ?? [], pass: false,
  };
  report.pass = Math.abs(I - P.I) <= 0.5 && TP <= P.tp && report.musicFirst05sDb > -45;
  return { out: y, report };
}
