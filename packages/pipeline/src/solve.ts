// Solving a plan (requirements 4.6 and 5.1 to 5.7 on SceneState) is its own stage, `sancho solve`: loading an episode
// solves nothing, it reads the solved version of the episode whose key matches its inputs (audit B1). Every plan shot is
// solved on its own (the hero rule, the staging solver, the camera solver, other layouts of a group), with a budget: a
// shot gets at most a second, the episode at most twenty (coordinator, 14 Nov: the solver ran for 14 minutes on a plan of
// 81 shots and the quick look waited). A shot that does not pass in its budget keeps the best camera found and is listed
// as not solved; the gates report it. Shots are independent, so worker threads solve them side by side.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import type { ResolvedShot } from '@sancho/schema';
import { heroOf, heroesOf, isGroupShot, evaluate, type EvalContext } from '@sancho/core';
import type { World, FrameRules } from '@sancho/gates';
import { solveStaging, type StagingMove } from './staging.ts';
import { solveCameras, shotFindings, type CameraChoice, type Clock } from './camera.ts';

export interface HeroChange { shot: number; from: string; to: string }
export interface Solved { heroes: HeroChange[]; staging: StagingMove[]; cameras: CameraChoice[]; anchors: { shot: number; anchor: string }[] }
/** a shot that did not pass in its budget: how many findings it kept (-1: the episode's time ran out before it), whether
 *  the time ran out, how long it took */
export interface Unsolved { shot: number; findings: number; timedOut: boolean; ms: number }
export interface SolvedVersion extends Solved { key: string; at: string; seconds: number; workers: number; shots: ResolvedShot[]; unsolved: Unsolved[]; ms: { shot: number; ms: number }[] }

/** a second a shot, twenty seconds the episode, on this Mac (coordinator, 14 Nov) */
export const SOLVE_BUDGET = { shotMs: 1000, totalMs: 20000 };
/** a search stops this share into its shot's budget: the try under way when the clock runs out still has to finish */
export const SOLVE_CLOCK_SHARE = 0.6;

const late = (c: Clock) => performance.now() > c.end;

/** findings of a plan shot, over both parts when it was split */
const planFindings = (ctx: EvalContext, n: number, world: World, F: FrameRules) =>
  ctx.resolved.shots.filter((s) => s.n === n).reduce((m, s) => m + shotFindings(ctx, s, world, F).length, 0);

export interface ShotSolution extends Solved { n: number; shots: ResolvedShot[]; findings: number; timedOut: boolean; ms: number }

/**
 * Solve one plan shot in place (index si of ctx.resolved.shots): its hero by the rule, the staging around it, the camera
 * (a dolly, a split, a rig); a group shot that still fails is laid out again around the other actors on the key word and
 * then the plan's own subject, the hero kept by the rule. Stops at the clock and keeps the best found.
 */
export function solveShot(ctx: EvalContext, world: World, F: FrameRules, si: number, clock: Clock): ShotSolution {
  const t0 = performance.now();
  const shots = ctx.resolved.shots;
  const s = shots[si];
  const n = (s.n ??= si + 1);
  // a shot the director placed exactly (solve: false) keeps every actor and its camera; it is only measured
  if ((s as { solve?: boolean }).solve === false) {
    const f = shotFindings(ctx, s, world, F, clock).length;
    return { n, shots: [s], heroes: [], staging: [], cameras: [], anchors: [], findings: f, timedOut: late(clock), ms: Math.round(performance.now() - t0) };
  }
  const p = { on: s.cam.on, actors: structuredClone(s.actors), cam: structuredClone(s.cam) };
  const heroes: HeroChange[] = [];
  if (isGroupShot(s)) {
    const h = heroOf(s, evaluate(ctx, (s.t0 + s.t1) / 2));
    if (h !== s.cam.on) { heroes.push({ shot: n, from: s.cam.on, to: h }); s.cam = { ...s.cam, on: h }; }
  }
  // the staging takes at most a third of the shot's time, the camera the rest
  const t1 = performance.now();
  let staging = solveStaging(ctx, world, undefined, new Set([s]), { end: Math.min(clock.end, t1 + (clock.end - t1) / 3) });
  // the camera solver reports the findings its camera keeps (no second full measure after the clock)
  let left = -1;
  let cameras = solveCameras(ctx, world, F, new Set([s]), clock, (_, f) => { left = f; });
  if (left < 0) left = planFindings(ctx, n, world, F);
  const anchors: Solved['anchors'] = [];
  // another layout costs a staging and a full measure before its search: only with a third of a second left
  const roomy = () => clock.end - performance.now() > 330;
  if (left && shots.includes(s) && isGroupShot({ ...s, cam: p.cam } as ResolvedShot) && roomy()) {
    // the hero's own layout, kept unless another passes
    const first = { actors: structuredClone(s.actors), cam: structuredClone(s.cam), staging, cameras };
    const used = s.cam.on;
    const plan0 = { ...s, actors: structuredClone(p.actors), cam: { ...p.cam } } as ResolvedShot;
    const others = [...heroesOf(plan0, evaluate(ctx, (s.t0 + s.t1) / 2)), p.on].filter((a, i, all) => a !== used && all.indexOf(a) === i);
    let done = false;
    for (const a of others) {
      if (!roomy()) break;
      s.actors = structuredClone(p.actors);
      s.cam = { ...p.cam, on: a };
      const moves = solveStaging(ctx, world, undefined, new Set([s]), clock);
      let f = -1;
      const cams = solveCameras(ctx, world, F, new Set([s]), clock, (_, x) => { f = x; });
      if (f === 0) { staging = moves; cameras = cams; anchors.push({ shot: n, anchor: a }); done = true; left = 0; break; }
      // a split leaves its parts only when both pass, so a failed try left the shot whole
    }
    if (!done) { s.actors = first.actors; s.cam = first.cam; staging = first.staging; cameras = first.cameras; }
  }
  return { n, shots: shots.filter((x) => x.n === n), heroes, staging, cameras, anchors, findings: left, timedOut: late(clock), ms: Math.round(performance.now() - t0) };
}

const merge = (all: ShotSolution[]): Solved => ({
  heroes: all.flatMap((r) => r.heroes),
  staging: all.flatMap((r) => r.staging).sort((a, b) => a.shot - b.shot),
  cameras: all.flatMap((r) => r.cameras).sort((a, b) => a.shot - b.shot || (a.part ?? '').localeCompare(b.part ?? '')),
  anchors: all.flatMap((r) => r.anchors),
});

/** solve every shot in one thread, each within its budget (tests and short plans) */
export function solvePlan(ctx: EvalContext, world: World, F: FrameRules, o: { shotMs?: number; totalMs?: number } = {}): Solved & { unsolved: Unsolved[] } {
  const shots = ctx.resolved.shots;
  shots.forEach((s, i) => { if (s.n === undefined) s.n = i + 1; });
  const end = performance.now() + (o.totalMs ?? Infinity);
  const all: ShotSolution[] = [];
  for (const s of [...shots]) all.push(solveShot(ctx, world, F, shots.indexOf(s), { end: Math.min(performance.now() + (o.shotMs ?? Infinity) * SOLVE_CLOCK_SHARE, end) }));
  return { ...merge(all), unsolved: all.filter((r) => r.findings).map((r) => ({ shot: r.n, findings: r.findings, timedOut: r.timedOut, ms: r.ms })) };
}

// ------------------------------------------------------------------ the solved version of an episode

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const KEEP = 5; // solved versions kept per episode

/** the source of everything that decides a solved plan: the packages the solvers and gates live in, and the map */
function solverSources(): string {
  const h = crypto.createHash('sha256');
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { h.update(path.relative(REPO, p)); h.update(fs.readFileSync(p)); } } };
  for (const d of ['packages/schema/src', 'packages/core/src', 'packages/gates/src', 'packages/pipeline/src']) walk(path.join(REPO, d));
  for (const f of ['world-hub-v003.json.gz', 'zones-hub-v003.json', 'rigs-hub-v003.json', 'props-hub-v003.json']) h.update(fs.readFileSync(path.join(REPO, 'packages/backends/studio/data', f)));
  return h.digest('hex');
}

/** the key of a solve: the episode, its resolved shots before the solvers, the frame rules, poses, warehouse props, rigs and
 *  the source of the solvers, gates and map; the budget is part of it (a bigger budget may solve more) */
export function solveKey(ctx: EvalContext, F: FrameRules): string {
  return crypto.createHash('sha256').update(JSON.stringify({ ep: ctx.episode, shots: ctx.resolved.shots, F, frame: ctx.frame, poses: ctx.poses, wh: ctx.whProps ?? null, budget: SOLVE_BUDGET }))
    .update(solverSources()).digest('hex');
}

const fileOf = (dir: string, key: string) => path.join(dir, `solved-${key.slice(0, 16)}.json`);

/** the solved version for these inputs, applied to ctx (its shots replaced by the solved ones), or null */
export function readSolved(ctx: EvalContext, F: FrameRules, dir: string): SolvedVersion | null {
  const key = solveKey(ctx, F);
  const file = fileOf(dir, key);
  if (!fs.existsSync(file)) return null;
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as SolvedVersion;
    if (v.key !== key) return null;
    ctx.resolved.shots = v.shots;
    return v;
  } catch { return null; }
}

function writeSolved(dir: string, v: SolvedVersion): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = fileOf(dir, v.key);
  fs.writeFileSync(`${file}.tmp-${process.pid}`, JSON.stringify(v));
  fs.renameSync(`${file}.tmp-${process.pid}`, file);
  const old = fs.readdirSync(dir).filter((f) => /^solved-[0-9a-f]+\.json$/.test(f)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const x of old.slice(KEEP)) fs.rmSync(path.join(dir, x.f));
  return file;
}

export interface SolveOptions {
  workers?: number; force?: boolean; place?: string;
  /** only these plan shots (a quick look at a few shots): the others stay as resolved and no version is written */
  only?: number[];
  onShot?: (r: { n: number; ms: number; findings: number; timedOut: boolean; done: number; of: number }) => void;
}

/**
 * The solve stage: the solved version for the episode's inputs, read back when it exists (instant), else solved shot by
 * shot in worker threads within the budget, written next to the episode and applied to ctx.
 */
export async function solveEpisode(ctx: EvalContext, F: FrameRules, dir: string, o: SolveOptions = {}): Promise<SolvedVersion & { cached: boolean; file: string }> {
  const key = solveKey(ctx, F);
  if (!o.force) { const v = readSolved(ctx, F, dir); if (v) return { ...v, cached: true, file: fileOf(dir, key) }; }
  const t0 = performance.now();
  const base = ctx.resolved.shots;
  base.forEach((s, i) => { if (s.n === undefined) s.n = i + 1; });
  const n = base.length;
  const todo = o.only?.length ? base.map((s, i) => (o.only!.includes(s.n as number) ? i : -1)).filter((i) => i >= 0) : base.map((_, i) => i);
  // threads: the cores less one, at most 8, also on a busy machine (each shot keeps its own clock, and with fewer threads
  // a busy machine left shots unreached: load average 145 gave 2 threads and 21 of 81 shots not solved)
  const W = Math.max(1, Math.min(o.workers ?? os.availableParallelism() - 1, 8, todo.length));
  // the shots stop being taken at 85% of the episode's time: the threads still finish the ones under way
  const deadline = Date.now() + SOLVE_BUDGET.totalMs * 0.85;
  const payload = { ctx: { episode: ctx.episode, resolved: { ...ctx.resolved, shots: base }, poses: ctx.poses, rigs: ctx.rigs, frame: ctx.frame, light: ctx.light, whProps: ctx.whProps }, F, place: o.place ?? 'hub-v003', shotMs: SOLVE_BUDGET.shotMs, deadline };
  const results: (ShotSolution | null)[] = new Array(n).fill(null);
  let next = 0, done = 0;
  await new Promise<void>((resolve, reject) => {
    let live = W;
    for (let w = 0; w < W; w++) {
      const worker = new Worker(new URL('./solve-worker.ts', import.meta.url), { workerData: payload });
      const give = () => { if (next < todo.length) worker.postMessage({ si: todo[next++] }); else worker.terminate(); };
      worker.on('message', (m: { ready?: boolean; si?: number; r?: ShotSolution; error?: string }) => {
        if (m.error) { reject(new Error(`solve worker: ${m.error}`)); return; }
        if (m.r && m.si !== undefined) {
          results[m.si] = m.r; done++;
          o.onShot?.({ n: m.r.n, ms: m.r.ms, findings: m.r.findings, timedOut: m.r.timedOut, done, of: todo.length });
        }
        give();
      });
      worker.on('error', reject);
      worker.on('exit', () => { if (--live === 0) resolve(); });
    }
  });
  const all = results.map((r, i) => r ?? { n: base[i].n as number, shots: [base[i]], heroes: [], staging: [], cameras: [], anchors: [], findings: todo.includes(i) ? -1 : 0, timedOut: todo.includes(i), ms: 0 });
  ctx.resolved.shots = all.flatMap((r) => r.shots);
  const v: SolvedVersion = { key, at: new Date().toISOString(), seconds: +((performance.now() - t0) / 1000).toFixed(2), workers: W, shots: ctx.resolved.shots, ...merge(all),
    unsolved: all.filter((r) => r.findings).map((r) => ({ shot: r.n, findings: r.findings, timedOut: r.timedOut, ms: r.ms })), ms: all.map((r) => ({ shot: r.n, ms: r.ms })) };
  // a look at a few shots is not a version of the episode
  return { ...v, cached: false, file: o.only?.length ? '(не записано: решены только выбранные планы)' : writeSolved(dir, v) };
}
