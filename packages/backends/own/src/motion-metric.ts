// How much moves in a finished video (the coordinator's measure of 19 Nov 2026, taken from the reference cartoons the
// same way): a frame every quarter of a second, made 64x36, the mean difference of neighbours over the three channels
// (0-255). From it: the cuts, the length of the shots, the stretches where nothing moves. The same numbers as
// motion_metric.py of the project, so a render and a reference are told by one rule.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProgram } from '@sancho/platform';
import { norm } from './standard.ts';

const W = 64, H = 36, STEP = 0.25;
export interface MotionStats {
  seconds: number;
  diff: { p10: number; p25: number; p50: number; p75: number; p90: number };
  staticShare: { lt03: number; lt08: number; lt15: number };
  cuts: number; cutsPerMin: number | null;
  shotLen: { median: number | null; p90: number | null; max: number | null };
  /** stretches of a second and more where the frame hardly changes: how many, and the longest as [start, seconds] */
  stillRuns: number; longestStill: [number, number][];
}
/** what a finished video is held to: the numbers of the standard (standard.ts) */
export const MOTION_GOALS = { cutsPerMin: norm('cuts').min, shotMedian: norm('shot median').max, shotP90: norm('shot p90').max, diffP50: norm('change').min, stillPerMin: norm('still picture').perMin, stillMax: norm('still picture').max };

/** the differences of the neighbour frames of a file, a quarter of a second apart */
export function frameDiffs(file: string, from?: number, dur?: number): number[] {
  const raw = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'motion-')), 'frames.rgb');
  try {
    runProgram('ffmpeg', ['-v', 'error', '-y', ...(from !== undefined ? ['-ss', String(from)] : []), ...(dur !== undefined ? ['-t', String(dur)] : []), '-i', file, '-an',
      '-vf', `fps=${1 / STEP},scale=${W}:${H}:flags=area`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', raw], { maxBuffer: 1 << 20 });
    const b = fs.readFileSync(raw), size = W * H * 3, out: number[] = [];
    for (let i = size; i + size <= b.length; i += size) {
      let s = 0;
      for (let k = 0; k < size; k++) s += Math.abs(b[i + k] - b[i - size + k]);
      out.push(s / size);
    }
    return out;
  } finally { fs.rmSync(path.dirname(raw), { recursive: true, force: true }); }
}

export function motionStats(diffs: readonly number[], t0 = 0): MotionStats {
  const r2 = (x: number) => Math.round(x * 100) / 100, r3 = (x: number) => Math.round(x * 1000) / 1000;
  const times = diffs.map((_, i) => t0 + (i + 1) * STEP), s = [...diffs].sort((a, b) => a - b);
  const q = (p: number) => (s.length ? r2(s[Math.trunc(p * (s.length - 1))]) : 0);
  const cuts = times.filter((_, i) => diffs[i] > 22 && (i === 0 || diffs[i] > 2.5 * diffs[i - 1]));
  const gaps = cuts.slice(1).map((c, i) => r2(c - cuts[i])).sort((a, b) => a - b);
  const span = times.length ? times[times.length - 1] - times[0] : 0;
  const runs: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= diffs.length; i++) {
    if (i < diffs.length && diffs[i] < 0.8) { if (start < 0) start = i; continue; }
    if (start >= 0 && i - start >= 4) runs.push([r2(times[start]), r2((i - start) * STEP)]);
    start = -1;
  }
  runs.sort((a, b) => b[1] - a[1]);
  const share = (lim: number) => (diffs.length ? r3(diffs.filter((d) => d < lim).length / diffs.length) : 0);
  return {
    seconds: Math.round(span * 10) / 10, diff: { p10: q(0.1), p25: q(0.25), p50: q(0.5), p75: q(0.75), p90: q(0.9) },
    staticShare: { lt03: share(0.3), lt08: share(0.8), lt15: share(1.5) },
    cuts: cuts.length, cutsPerMin: span ? Math.round((cuts.length / span) * 600) / 10 : null,
    shotLen: { median: gaps.length ? gaps[Math.trunc(gaps.length / 2)] : null, p90: gaps.length ? gaps[Math.trunc(0.9 * (gaps.length - 1))] : null, max: gaps.length ? gaps[gaps.length - 1] : null },
    stillRuns: runs.length, longestStill: runs.slice(0, 8),
  };
}

/** The goals a video misses, in words; none: it holds them all. */
export function motionMisses(m: MotionStats, g = MOTION_GOALS): string[] {
  const out: string[] = [];
  if (m.cutsPerMin !== null && m.cutsPerMin < g.cutsPerMin) out.push(`склеек в минуту ${m.cutsPerMin}, цель от ${g.cutsPerMin}`);
  if (m.shotLen.median !== null && m.shotLen.median > g.shotMedian) out.push(`медиана плана ${m.shotLen.median} с, цель до ${g.shotMedian}`);
  if (m.shotLen.p90 !== null && m.shotLen.p90 > g.shotP90) out.push(`90% планов короче ${m.shotLen.p90} с, цель ${g.shotP90}`);
  if (m.diff.p50 < g.diffP50) out.push(`изменение кадра, медиана ${m.diff.p50}, цель от ${g.diffP50}`);
  if (m.seconds && m.stillRuns / (m.seconds / 60) > g.stillPerMin) out.push(`неподвижных участков ${m.stillRuns} за ${m.seconds} с, цель не чаще ${g.stillPerMin} в минуту`);
  if (m.longestStill.length && m.longestStill[0][1] > g.stillMax) out.push(`самый долгий неподвижный участок ${m.longestStill[0][1]} с (с ${m.longestStill[0][0]} с), цель до ${g.stillMax}`);
  return out;
}

export const motionOf = (file: string, from?: number, dur?: number): MotionStats => motionStats(frameDiffs(file, from, dur), from ?? 0);
