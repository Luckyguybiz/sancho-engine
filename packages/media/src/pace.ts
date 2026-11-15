// Pauses of the assembled voice like the references (port of finish/voice-pace pace.py and measure.py): only pauses
// change; words are never cut or stretched (speed 1.0). A pause is shortened from the middle of its true silence (18 dB
// under speech, at least 40 ms from the words measured on the full 80-8000 Hz band) with a 10 ms crossfade, or lengthened
// by repeating its quietest 40 ms. The word map and catalog cues move with the edits. Gate 3.2 reads the result.
import type { GateFinding } from '@sancho/schema';
import { fft, hanning } from './fft.ts';
import { median, percentile } from './stats.ts';
import type { VoiceMap } from './voice.ts';

export const PACE_RULES_MS = {
  inner: [0, 65], comma: [30, 110], sentence: [40, 150], twist: [60, 150], before_last: [60, 150], max_silence: [0, 310],
} as const;
type Kind = 'inner' | 'comma' | 'sentence' | 'twist' | 'before_last';

const TWIST = /^\W*(but|then|until|except|suddenly|so|instead|actually|turns|and then|that's when|now|only|unless)\b/i;
const ENDS = /[.!?]\W*$/;

export interface PWord { word: string; start: number; end: number }

/** energy of a band in 25 ms windows every 10 ms of a 16 kHz signal, dB (measure.py envelope) */
export function envelope16(x: Float32Array, band: [number, number] = [300, 3400]): Float64Array {
  const SR = 16000, h = 160, w = 400;
  const n = Math.floor(x.length / h);
  const xp = new Float64Array(x.length + w / 2 + w);
  xp.set(x, w / 2);
  const win = hanning(w), re = new Float64Array(w), im = new Float64Array(w);
  const out = new Float64Array(n);
  const k0 = Math.ceil((band[0] * w) / SR), k1 = Math.floor((band[1] * w) / SR);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < w; k++) { re[k] = xp[i * h + k] * win[k]; im[k] = 0; }
    fft(re, im);
    let s = 0;
    for (let k = Math.max(0, k0); k <= Math.min(w / 2, k1); k++) s += re[k] * re[k] + im[k] * im[k];
    out[i] = 10 * Math.log10(s / w + 1e-12);
  }
  return out;
}

/** measure.py refine: the true pause between neighbouring words from the band envelope */
export function refine(words: PWord[], x16: Float32Array, dropDb = 14, band: [number, number] = [300, 3400]): PWord[] {
  const env = envelope16(x16, band), n = env.length;
  const out = words.map((w) => ({ ...w }));
  for (let k0 = 0; k0 + 1 < out.length; k0++) {
    const a = out[k0], b = out[k0 + 1], ob = words[k0 + 1];
    const ia = Math.trunc(words[k0].start * 100), ib = Math.min(n - 1, Math.trunc(ob.end * 100));
    if (ib - ia < 4) continue;
    const level = percentile(env.subarray(ia, ib + 1), 90);
    const voiced = Array.from(env.subarray(ia, ib + 1), (v) => v >= level - dropDb);
    const lim = Math.max(1, Math.trunc(Math.min(ob.start + 0.1, ob.end) * 100) - ia);
    let endA = -1;
    for (let k = 0; k < lim; k++) if (k + 2 < voiced.length && !voiced[k] && !voiced[k + 1] && !voiced[k + 2]) { endA = k; break; }
    if (endA < 0) continue;
    let m = endA;
    while (m + 1 < voiced.length && !(voiced[m] && voiced[m + 1])) m++;
    const s0 = (ia + endA) / 100, s1 = (ia + m) / 100;
    if (s1 < ob.start - 0.15 || s1 <= s0) continue;
    a.end = Math.max(a.start + 0.03, s0);
    b.start = Math.min(Math.max(a.end, s1), ob.end - 0.03);
  }
  return out;
}

/** the kind of pause after each word but the last (pace.py classify) */
export function classify(words: PWord[], lineOf: number[], twistLines: Set<number> = new Set()): Kind[] {
  const kinds: Kind[] = [];
  const last = lineOf[lineOf.length - 1];
  for (let i = 0; i + 1 < words.length; i++) {
    const newLine = lineOf[i + 1] !== lineOf[i];
    if (ENDS.test(words[i].word) || newLine) {
      const txt: string[] = [];
      for (let j = i + 1; j < words.length; j++) { txt.push(words[j].word); if (ENDS.test(words[j].word)) break; }
      const nl = lineOf[i + 1];
      if (nl === last && newLine) kinds.push('before_last');
      else if ((newLine && twistLines.has(nl)) || TWIST.test(txt.join(' '))) kinds.push('twist');
      else kinds.push('sentence');
    } else if (/[,;:]\W*$/.test(words[i].word) || /[\u2014-]$/.test(words[i].word)) kinds.push('comma');
    else kinds.push('inner');
  }
  return kinds;
}

export interface PaceEdit { i: number; kind: Kind; after: string; t: number; s0: number; s1: number; wasMs: number; targetMs: number; delta: number; applied: number } // applied: samples (+ added, - cut)

export interface PaceResult { voice: Float32Array; map: VoiceMap; edits: PaceEdit[]; remap: (t: number) => number; report: { n: number; totalMs: number; oldS: number; newS: number; byKind: Record<string, number> } }

/**
 * Pace a voice track. `x` 48 kHz mono, `x16` the same at 16 kHz (resampled by the caller), `map` its word map.
 * The words themselves are never touched: every edit sits inside true silence away from them.
 */
export function pace(x: Float32Array, x16: Float32Array, map: VoiceMap, o: { rules?: typeof PACE_RULES_MS; twistLines?: number[] } = {}): PaceResult {
  const SR = 48000, EDGE = Math.trunc(0.015 * SR), XF = Math.trunc(0.01 * SR);
  const R = o.rules ?? PACE_RULES_MS;
  const words: PWord[] = [], lineOf: number[] = [];
  for (const l of map.lines) for (const w of l.words) { words.push({ word: w.word, start: w.start, end: w.end }); lineOf.push(l.id); }
  const ref = refine(words, x16);
  const kinds = classify(words, lineOf, new Set(o.twistLines ?? []));
  const h = SR / 100, nfr = Math.floor(x.length / h);
  const env = new Float64Array(nfr);
  for (let k = 0; k < nfr; k++) { let s = 0; for (let i = k * h; i < (k + 1) * h; i++) s += x[i] * x[i]; env[k] = 10 * Math.log10(s / h + 1e-12); }
  const p50 = percentile(env, 50);
  const speechMed = median(Array.from(env).filter((v) => v > p50));
  const silent = Array.from(env, (v) => v < speechMed - 18);
  for (const w of refine(words, x16, 30, [80, 8000])) {
    for (let k = Math.max(0, Math.trunc((w.start - 0.04) * 100)); k < Math.min(nfr, Math.ceil((w.end + 0.04) * 100)); k++) silent[k] = false;
  }
  const silentRun = (t0: number, t1: number): [number, number] | null => {
    const i0 = Math.max(0, Math.trunc(t0 * 100)), i1 = Math.min(nfr, Math.trunc(t1 * 100));
    let best = [0, 0, 0], cur = 0, st = 0;
    for (let j = i0; j < i1; j++) {
      if (silent[j]) { if (cur === 0) st = j; cur++; if (cur > best[0]) best = [cur, st, j + 1]; } else cur = 0;
    }
    return best[0] ? [best[1] / 100, best[2] / 100] : null;
  };
  const r4 = (v: number) => Number(v.toFixed(4));
  const edits: PaceEdit[] = [];
  kinds.forEach((k, i) => {
    const s0 = ref[i].end, s1 = ref[i + 1].start;
    const run = silentRun(Math.max(words[i].start + 0.02, s0 - 0.1), Math.min(words[i + 1].end - 0.02, s1 + 0.1));
    const cur = Math.max(0, s1 - s0);
    const [lo, hi] = R[k];
    const tgt = Math.min(Math.min(Math.max(cur, lo / 1000), hi / 1000), R.max_silence[1] / 1000);
    let d = tgt - cur;
    if (Math.abs(d) < 0.015) return;
    if (!run || (run[1] - run[0]) * SR < 2 * EDGE + XF) return;
    if (d < 0) { d = -Math.min(-d, run[1] - run[0] - (2 * EDGE + XF) / SR); if (d > -0.015) return; }
    edits.push({ i, kind: k, after: words[i].word, t: r4((run[0] + run[1]) / 2), s0: r4(run[0]), s1: r4(run[1]), wasMs: Math.round(cur * 1000), targetMs: Math.round(tgt * 1000), delta: r4(d), applied: 0 });
  });
  const pieces: Float32Array[] = [];
  let pos = 0;
  for (const e of edits) {
    const a0 = Math.trunc(e.s0 * SR) + EDGE, a1 = Math.trunc(e.s1 * SR) - EDGE, mid = Math.floor((a0 + a1) / 2);
    let n = Math.round(Math.abs(e.delta) * SR);
    if (e.delta < 0) {
      n = Math.min(n, a1 - a0 - XF);
      const c0 = mid - Math.floor(n / 2), c1 = c0 + n;
      const head = x.slice(pos, c0 + XF);
      for (let i = 0; i < XF; i++) { const f = 1 - i / (XF - 1); head[head.length - XF + i] = head[head.length - XF + i] * f + x[c1 + i] * (1 - f); }
      pieces.push(head); pos = c1 + XF;
      e.applied = -n;
    } else {
      const seg = x.subarray(a0, a1), wl = Math.min(seg.length, Math.trunc(0.04 * SR));
      if (wl < XF * 2) continue;
      const step = Math.max(1, Math.floor(wl / 4));
      let bj = 0, br = Infinity;
      for (let j = 0; j + wl <= seg.length; j += step) { let s = 0; for (let q = j; q < j + wl; q++) s += seg[q] * seg[q]; const r = Math.sqrt(s / wl); if (r < br) { br = r; bj = j; } }
      const tone = seg.slice(bj, bj + wl);
      for (let i = 0; i < XF; i++) { tone[i] *= i / (XF - 1); tone[wl - 1 - i] *= i / (XF - 1); }
      const fill = new Float32Array(n + XF);
      for (let k0 = 0; k0 < n; k0 += wl - XF) for (let q = 0; q < wl && k0 + q < fill.length; q++) fill[k0 + q] += tone[q];
      pieces.push(x.slice(pos, mid), fill.slice(0, n)); pos = mid;
      e.applied = n;
    }
  }
  pieces.push(x.slice(pos));
  const total = pieces.reduce((s, p) => s + p.length, 0);
  const y = new Float32Array(total);
  let o2 = 0;
  for (const p of pieces) { y.set(p, o2); o2 += p.length; }
  const applied = edits.filter((e) => e.applied !== 0);
  // exact shift in samples (the old tool summed rounded milliseconds and drifted by up to 0.5 ms per edit)
  const remap = (t: number) => { let sh = 0; for (const e of applied) if (t > e.t) sh += e.applied / SR; return r4(t + sh); };
  const nm: VoiceMap = JSON.parse(JSON.stringify(map));
  for (const l of nm.lines) { l.start = remap(l.start); l.end = remap(l.end); for (const w of l.words) { w.start = remap(w.start); w.end = remap(w.end); } }
  nm.duration = Number((total / SR).toFixed(3));
  (nm as VoiceMap & { paced?: unknown }).paced = { tool: 'sancho-media pace', edits: applied.length, speedup: 1 };
  const byKind: Record<string, number> = {};
  for (const e of applied) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
  return { voice: y, map: nm, edits: applied, remap, report: { n: applied.length, totalMs: Math.round((applied.reduce((s, e) => s + e.applied, 0) / SR) * 1000), oldS: x.length / SR, newS: total / SR, byKind } };
}

// ---------------------------------------------------------------- measure and gate 3.2

export interface PauseStats {
  words: number; spanS: number; wpm: number;
  /** the share of the voice that is silence and the longest silence, ms: by the sound when it is given (see below) */
  silenceShare: number; silenceMaxMs: number; longest: { after: string; t: number; ms: number }[];
  /** measure.py's figure: the share of the span outside the loud cores of the words (soft word ends count as gaps) */
  gapShare: number;
}

/**
 * The pauses of a voice with its word map. With the sound: silence is what is heard as silence, 10 ms frames more
 * than 26 dB under the level of speech, between the first and the last word; its share and its longest stretches,
 * each named by the word before it. measure.py took the share outside the loud cores of the words instead, and that
 * figure follows the text, not the pauses: a word that ends in a soft "s" counts as a gap (mom-shrinks and domino-leo
 * read 42% and 43% against granny-loud's 37% while all three hold 16% of real silence and no pause over 380 ms;
 * "laters. Zero" read as a 590 ms pause with 60 ms of silence in it). Without the sound: the gaps of the word map.
 */
export function pauseStats(words: PWord[], x16: Float32Array | null): PauseStats {
  let w = words.filter((q) => q.end > q.start && /\w/.test(q.word)).map((q) => ({ ...q }));
  for (let i = 1; i < w.length; i++) if (w[i].start < w[i - 1].end) w[i].start = w[i - 1].end;
  const map = w;
  if (x16) w = refine(w, x16);
  const span = w[w.length - 1].end - w[0].start;
  const covered = w.reduce((s, q) => s + (q.end - q.start), 0);
  const gapShare = Number((1 - covered / span).toFixed(3));
  const base = { words: w.length, spanS: Number(span.toFixed(2)), wpm: Number(((w.length / span) * 60).toFixed(1)), gapShare };
  if (!x16) {
    const gaps = w.slice(1).map((q, i) => ({ after: w[i].word, t: w[i].end, ms: Math.round(Math.max(0, q.start - w[i].end) * 1000) }));
    const longest = [...gaps].sort((a, b) => b.ms - a.ms).slice(0, 5);
    return { ...base, silenceShare: gapShare, silenceMaxMs: longest[0]?.ms ?? 0, longest };
  }
  const H = 160, n = Math.floor(x16.length / H), e = new Float64Array(n);
  for (let k = 0; k < n; k++) { let s = 0; for (let q = k * H; q < (k + 1) * H; q++) s += x16[q] * x16[q]; e[k] = 10 * Math.log10(s / H + 1e-12); }
  const f0 = Math.max(0, Math.floor(map[0].start * 100)), f1 = Math.min(n, Math.ceil(map[map.length - 1].end * 100));
  const voiced = Array.from(e.subarray(f0, f1)).filter((v) => v > -45);
  const thr = (voiced.length ? median(voiced) : -24) - 26;
  // the stretch between the first and the last frame of sound
  let a = f0, b = f1;
  while (a < b && e[a] < thr) a++;
  while (b > a && e[b - 1] < thr) b--;
  const runs: { t: number; ms: number }[] = [];
  let silent = 0;
  for (let k = a; k < b; ) {
    if (e[k] < thr) { let j = k; while (j < b && e[j] < thr) j++; silent += j - k; runs.push({ t: k / 100, ms: (j - k) * 10 }); k = j; } else k++;
  }
  const before = (t: number) => { let name = map[0].word; for (const q of map) { if (q.start <= t + 0.05) name = q.word; else break; } return name; };
  const longest = runs.sort((x, y) => y.ms - x.ms).slice(0, 5).map((r) => ({ after: before(r.t), t: Number(r.t.toFixed(2)), ms: r.ms }));
  return { ...base, silenceShare: Number((silent / Math.max(1, b - a)).toFixed(3)), silenceMaxMs: longest[0]?.ms ?? 0, longest };
}

/**
 * Gate 3.2 (C4): long pauses and silence, by the sound. An error is the incident level (a pause over 750 ms; Mom before
 * voice-pace had one of 2020 ms) or a third of the voice in silence; a warning is a pause over the references' 410 ms
 * or more silence than a take keeps after its pauses are trimmed (takes as generated hold 19% of silence, trimmed ones
 * 16%: granny-loud at 0.38 and 0.50, mom-shrinks, domino-leo).
 */
export const PAUSE_RULES = { errorMaxMs: 750, errorShare: 0.3, warnMaxMs: 410, warnShare: 0.18 };
export function pauseGates(s: PauseStats, R = PAUSE_RULES): GateFinding[] {
  const out: GateFinding[] = [];
  const add = (severity: 'error' | 'warning', text: string, t?: number) => out.push({ gate: 'voice', requirement: '3.2', severity, text, ...(t !== undefined ? { t } : {}) });
  for (const g of s.longest) {
    if (g.ms > R.errorMaxMs) add('error', `пауза ${g.ms} мс после «${g.after}»: длинная тишина, у референсов до ${R.warnMaxMs} мс`, g.t);
    else if (g.ms > R.warnMaxMs) add('warning', `пауза ${g.ms} мс после «${g.after}», у референсов до ${R.warnMaxMs} мс`, g.t);
  }
  if (s.silenceShare > R.errorShare) add('error', `тишина ${Math.round(s.silenceShare * 100)}% голоса, допустимо до ${Math.round(R.errorShare * 100)}% (после подрезки пауз бывает 16%)`);
  else if (s.silenceShare > R.warnShare) add('warning', `тишина ${Math.round(s.silenceShare * 100)}% голоса: паузы как из генерации, после подрезки бывает 16%`);
  return out;
}
