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
/** a shot that still has findings: timedOut when its units (or the fuse) ran out before a camera passed */
export interface Unsolved { shot: number; findings: number; timedOut: boolean; ms: number; units: number }
export interface SolvedVersion extends Solved { key: string; at: string; seconds: number; workers: number; shots: ResolvedShot[]; unsolved: Unsolved[]; ms: { shot: number; ms: number; units: number }[]; fuse: number }

/**
 * The budget is work, not time (coordinator, 14 Nov: a test of wall time went red whenever the machine was busy): a shot
 * gets shotUnits units (a coarse try 1, a full measure 3), the episode episodeUnits shared out before the start, so the
 * solution does not depend on the machine or the order of the threads. shotMs and totalMs are the times the units are
 * calibrated to (a second a shot, twenty seconds the episode on this Mac, checked by `npm run perf`); while working they
 * are only fuses against a stall: a shot is cut at SOLVE_FUSE times its second, the episode stops taking shots at SOLVE_EPISODE_FUSE times
 * its twenty seconds. A shot cut by a fuse is counted in the version (fuse) and in the report.
 */
export const SOLVE_BUDGET = { shotUnits: 150, episodeUnits: 12150, shotMs: 1000, totalMs: 20000 };
/** a shot's fuse fires at this many times its second: a stall, not a busy machine (a load of 2.8 gave 1.9 s at most) */
export const SOLVE_FUSE = 20;
/** the episode stops taking shots at this many times its seconds: a stall, not a busy machine (the director, 15 Nov: at
 *  a load of 140 the solver hit the fuse and the gates' result changed from run to run) */
export const SOLVE_EPISODE_FUSE = 6;
/** the units a shot of an episode of n shots gets */
export const unitsPerShot = (n: number) => Math.min(SOLVE_BUDGET.shotUnits, Math.floor(SOLVE_BUDGET.episodeUnits / Math.max(1, n)));

const late = (c: Clock) => (c.left !== undefined && c.left <= 0) || performance.now() > c.end;

/** findings of a plan shot, over both parts when it was split */
const planFindings = (ctx: EvalContext, n: number, world: World, F: FrameRules) =>
  ctx.resolved.shots.filter((s) => s.n === n).reduce((m, s) => m + shotFindings(ctx, s, world, F).length, 0);

export interface ShotSolution extends Solved { n: number; shots: ResolvedShot[]; findings: number; timedOut: boolean; ms: number; units: number; fused: boolean }

/** shares of the rules' motion a shot may keep, largest first (B13: the layer over an explicit camera) */
export const LAYER_STEPS = [1, 0.7, 0.5, 0.35, 0.2];
/** units the fit of the motion layer keeps for itself: a measure (3) at each share and one without the layer */
export const LAYER_FIT_UNITS = 3 * (LAYER_STEPS.length + 1);
/** the share of a punch cut the fit keeps at least (a smaller one is no jump on the video: coordinator, 15 Nov) */
export const PUNCH_FLOOR = 0.7;

/**
 * The motion the rules added over the plan's camera (cam._layer: orbit, sweep, push, punch, its turn and side shift) may
 * carry the hero out of the safe zone that the plan's own frame keeps (a director's fitted camera, coordinator 14 Nov).
 * Scale it down, the same share for every added field, to the largest share that adds no finding to the shot without the
 * layer; when every share adds some, the one with the fewest. The plan's own values are never touched, a still shot has
 * no layer. Returns the share kept and the findings left, or null for a shot without a layer.
 */
export function fitLayer(ctx: EvalContext, world: World, F: FrameRules, s: ResolvedShot, clock: Clock): { share: number; findings: number } | null {
  const keys = (s.cam as { _layer?: string[] })._layer;
  if (!keys?.length) return null;
  const cam = s.cam as Record<string, unknown>;
  const base = Object.fromEntries(keys.map((k) => [k, cam[k]]));
  // the smooth motion scales down to the share; the punch cut, a jump the eye has to see, keeps PUNCH_FLOOR of itself
  const set = (m: number) => { for (const k of keys) if (typeof base[k] === 'number') cam[k] = +((base[k] as number) * (/^punch/.test(k) && m > 0 ? Math.max(m, PUNCH_FLOOR) : m)).toFixed(4); };
  // the findings by kind (the requirement and the words without numbers): a share must add no kind the frame of the plan's
  // own camera does not have, not only no more findings (the director, 15 Nov: a share that traded a head at the edge for
  // a face under the captions passed on the count)
  const kinds = (fs: { requirement: string; text: string }[]) => { const k = new Map<string, number>(); for (const f of fs) { const key = `${f.requirement} ${f.text.replace(/[\d.,%°]+/g, '#')}`; k.set(key, (k.get(key) ?? 0) + 1); } return k; };
  let bareKinds: Map<string, number> | null = null;
  const added = (k: Map<string, number>) => { let n = 0; for (const [key, c] of k) n += Math.max(0, c - (bareKinds?.get(key) ?? 0)); return n; };
  const measure = (m: number) => { set(m); const fs = shotFindings(ctx, s, world, F, clock); last = kinds(fs); return fs.length; };
  let last = new Map<string, number>();
  const room = () => clock.left === undefined || clock.left >= 3;
  if (!room()) { set(1); return { share: 1, findings: -1 }; }
  const full = measure(1);
  if (full === 0 || !room()) { set(1); return { share: 1, findings: full }; }
  const fullKinds = last;
  const bare = measure(0);
  bareKinds = last;
  if (added(fullKinds) === 0) { set(1); return { share: 1, findings: full }; }
  let best = { share: 1, findings: full, added: added(fullKinds) };
  for (const m of LAYER_STEPS.slice(1)) {
    if (!room()) break;
    const f = measure(m);
    const a = added(last);
    if (a === 0) { best = { share: m, findings: f, added: 0 }; break; }
    if (a < best.added || (a === best.added && f < best.findings)) best = { share: m, findings: f, added: a };
  }
  void bare;
  set(best.share);
  cam._layer_share = best.share;
  return { share: best.share, findings: best.findings };
}

/**
 * Solve one plan shot in place (index si of ctx.resolved.shots): its hero by the rule, the staging around it, the camera
 * (a dolly, a split, a rig); a group shot that still fails is laid out again around the other actors on the key word and
 * then the plan's own subject, the hero kept by the rule. Stops at the clock and keeps the best found.
 */
export function solveShot(ctx: EvalContext, world: World, F: FrameRules, si: number, clock: Clock): ShotSolution {
  const t0 = performance.now();
  const units0 = clock.left ?? 0;
  let stagingFused = false;
  const done = () => ({ units: units0 - (clock.left ?? 0), fused: stagingFused || performance.now() > clock.end, ms: Math.round(performance.now() - t0) });
  const shots = ctx.resolved.shots;
  const s = shots[si];
  const n = (s.n ??= si + 1);
  // a shot the director placed exactly (solve: false) keeps every actor and its camera; only the motion the rules added
  // over it is fitted, then it is measured
  if ((s as { solve?: boolean }).solve === false) {
    const fit = fitLayer(ctx, world, F, s, clock);
    const f = fit && fit.findings >= 0 ? fit.findings : shotFindings(ctx, s, world, F, clock).length;
    return { n, shots: [s], heroes: [], staging: [], cameras: [], anchors: [], findings: f, timedOut: late(clock), ...done() };
  }
  // the fit of the motion layer keeps its units out of the search (the search runs with the layer whole)
  const reserve = (s.cam as { _layer?: string[] })._layer?.length && clock.left !== undefined ? Math.min(LAYER_FIT_UNITS, Math.floor(clock.left / 3)) : 0;
  if (reserve) clock.left! -= reserve;
  const p = { on: s.cam.on, actors: structuredClone(s.actors), cam: structuredClone(s.cam) };
  const heroes: HeroChange[] = [];
  if (isGroupShot(s)) {
    const h = heroOf(s, evaluate(ctx, (s.t0 + s.t1) / 2));
    if (h !== s.cam.on) { heroes.push({ shot: n, from: s.cam.on, to: h }); s.cam = { ...s.cam, on: h }; }
  }
  // the staging's work is bounded by its rings and directions (the same on any machine); the wall clock is its fuse only,
  // and a fired fuse marks the shot (audit K-3: a third of the shot's time made the layout depend on the machine)
  const stagingClock = { end: clock.end, fused: false };
  let staging = solveStaging(ctx, world, undefined, new Set([s]), stagingClock);
  stagingFused = stagingClock.fused;
  // the camera solver reports the findings its camera keeps (no second full measure after the clock)
  let left = -1;
  let cameras = solveCameras(ctx, world, F, new Set([s]), clock, (_, f) => { left = f; });
  if (left < 0) left = planFindings(ctx, n, world, F);
  const anchors: Solved['anchors'] = [];
  // another layout costs a staging and a full measure before its search: only with a third of the shot's units left
  // (and the fuse far)
  const roomy = () => clock.left === undefined || clock.left > units0 / 3;
  if (left && shots.includes(s) && isGroupShot({ ...s, cam: p.cam } as ResolvedShot) && roomy()) {
    // the hero's own layout, kept unless another passes
    const first = { actors: structuredClone(s.actors), cam: structuredClone(s.cam), staging, cameras };
    const used = s.cam.on;
    const plan0 = { ...s, actors: structuredClone(p.actors), cam: { ...p.cam } } as ResolvedShot;
    const others = [...heroesOf(plan0, evaluate(ctx, (s.t0 + s.t1) / 2)), p.on].filter((a, i, all) => a !== used && all.indexOf(a) === i);
    let passed = false;
    for (const a of others) {
      if (!roomy()) break;
      s.actors = structuredClone(p.actors);
      s.cam = { ...p.cam, on: a };
      const moves = solveStaging(ctx, world, undefined, new Set([s]), clock);
      let f = -1;
      const cams = solveCameras(ctx, world, F, new Set([s]), clock, (_, x) => { f = x; });
      if (f === 0) { staging = moves; cameras = cams; anchors.push({ shot: n, anchor: a }); passed = true; left = 0; break; }
      // a split leaves its parts only when both pass, so a failed try left the shot whole
    }
    if (!passed) { s.actors = first.actors; s.cam = first.cam; staging = first.staging; cameras = first.cameras; }
    if ((clock as { fused?: boolean }).fused) stagingFused = true;
  }
  if (reserve) clock.left! += reserve;
  // the motion layer of every part, fitted to the solved camera
  // the shots this shot became: itself, or the two parts of its split in its place (not every shot of its number: a
  // plan whose own parts share a number, 4a and 4b, came back doubled, 94 shots as 182)
  const parts = shots.includes(s) ? [s] : shots.slice(si, si + 2);
  if (parts.some((x) => (x.cam as { _layer?: string[] })._layer?.length)) {
    let f = 0;
    for (const x of parts) { const r = fitLayer(ctx, world, F, x, clock); f += r && r.findings >= 0 ? r.findings : 0; }
    if (parts.every((x) => (x.cam as { _layer?: string[] })._layer?.length)) left = f;
  }
  return { n, shots: parts, heroes, staging, cameras, anchors, findings: left, timedOut: late(clock), ...done() };
}

const merge = (all: ShotSolution[]): Solved => ({
  heroes: all.flatMap((r) => r.heroes),
  staging: all.flatMap((r) => r.staging).sort((a, b) => a.shot - b.shot),
  cameras: all.flatMap((r) => r.cameras).sort((a, b) => a.shot - b.shot || (a.part ?? '').localeCompare(b.part ?? '')),
  anchors: all.flatMap((r) => r.anchors),
});

/**
 * Solve every shot in one thread: the reference solve of the tests (what the rules can reach), with no budget unless one
 * is given; the solve stage (solveEpisode) gives every shot its units.
 */
export function solvePlan(ctx: EvalContext, world: World, F: FrameRules, o: { units?: number; shotMs?: number; totalMs?: number } = {}): Solved & { unsolved: Unsolved[] } {
  const shots = ctx.resolved.shots;
  shots.forEach((s, i) => { if (s.n === undefined) s.n = i + 1; });
  const end = performance.now() + (o.totalMs ?? Infinity);
  const units = o.units;
  const all: ShotSolution[] = [];
  for (const s of [...shots]) all.push(solveShot(ctx, world, F, shots.indexOf(s), { end: Math.min(performance.now() + (o.shotMs ?? Infinity) * SOLVE_FUSE, end), left: units }));
  return { ...merge(all), unsolved: all.filter((r) => r.findings).map((r) => ({ shot: r.n, findings: r.findings, timedOut: r.timedOut, ms: r.ms, units: r.units })) };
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
    // a version written before K-3 with a fired fuse is the machine's, not the inputs': solved again
    if (v.key !== key || (v.fuse ?? 0) > 0) return null;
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
  /** false: no wall clock at all (tests, a version that must not depend on the machine); the units still bound the work */
  fuse?: boolean;
  /** the shot's fuse in wall milliseconds instead of SOLVE_FUSE times its second (a test of a fired fuse) */
  fuseMs?: number;
  /** units a shot instead of the budget's (a test of the listing): no version is read or written */
  units?: number;
  onShot?: (r: { n: number; ms: number; units: number; fused: boolean; findings: number; timedOut: boolean; done: number; of: number }) => void;
}

/**
 * The solve stage: the solved version for the episode's inputs, read back when it exists (instant), else solved shot by
 * shot in worker threads within the budget, written next to the episode and applied to ctx.
 */
export async function solveEpisode(ctx: EvalContext, F: FrameRules, dir: string, o: SolveOptions = {}): Promise<SolvedVersion & { cached: boolean; file: string }> {
  const key = solveKey(ctx, F);
  if (!o.force && o.units === undefined) { const v = readSolved(ctx, F, dir); if (v) return { ...v, cached: true, file: fileOf(dir, key) }; }
  const t0 = performance.now();
  const base = ctx.resolved.shots;
  base.forEach((s, i) => { if (s.n === undefined) s.n = i + 1; });
  const n = base.length;
  const todo = o.only?.length ? base.map((s, i) => (o.only!.includes(s.n as number) ? i : -1)).filter((i) => i >= 0) : base.map((_, i) => i);
  // threads: the cores less one, at most 8, also on a busy machine (each shot keeps its own clock, and with fewer threads
  // a busy machine left shots unreached: load average 145 gave 2 threads and 21 of 81 shots not solved)
  const W = Math.max(1, Math.min(o.workers ?? os.availableParallelism() - 1, 8, todo.length));
  // the shots stop being taken at 85% of the episode's time: the threads still finish the ones under way
  const fuse = o.fuse !== false;
  const deadline = fuse ? Date.now() + SOLVE_BUDGET.totalMs * SOLVE_EPISODE_FUSE : Infinity;
  const payload = { ctx: { episode: ctx.episode, resolved: { ...ctx.resolved, shots: base }, poses: ctx.poses, rigs: ctx.rigs, frame: ctx.frame, light: ctx.light, whProps: ctx.whProps }, F, place: o.place ?? 'hub-v003', shotMs: fuse ? (o.fuseMs !== undefined ? o.fuseMs / SOLVE_FUSE : SOLVE_BUDGET.shotMs) : Infinity, deadline, units: o.units ?? unitsPerShot(n) };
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
          o.onShot?.({ n: m.r.n, ms: m.r.ms, units: m.r.units, fused: m.r.fused, findings: m.r.findings, timedOut: m.r.timedOut, done, of: todo.length });
        }
        give();
      });
      worker.on('error', reject);
      worker.on('exit', () => { if (--live === 0) resolve(); });
    }
  });
  const all = results.map((r, i) => r ?? { n: base[i].n as number, shots: [base[i]], heroes: [], staging: [], cameras: [], anchors: [], findings: todo.includes(i) ? -1 : 0, timedOut: todo.includes(i), ms: 0, units: 0, fused: todo.includes(i) });
  ctx.resolved.shots = all.flatMap((r) => r.shots);
  const v: SolvedVersion = { key, at: new Date().toISOString(), seconds: +((performance.now() - t0) / 1000).toFixed(2), workers: W, shots: ctx.resolved.shots, ...merge(all),
    unsolved: all.filter((r) => r.findings).map((r) => ({ shot: r.n, findings: r.findings, timedOut: r.timedOut, ms: r.ms, units: r.units })), ms: all.map((r) => ({ shot: r.n, ms: r.ms, units: r.units })),
    fuse: all.filter((r) => r.fused).length };
  // a look at a few shots (or another budget) is not a version of the episode; nor is a solve whose wall-clock fuse fired
  // (audit K-3: it depends on the machine and its load, and under the key of the inputs it would stay for good)
  const partial = o.only?.length ? '(не записано: решены только выбранные планы)' : o.units !== undefined ? '(не записано: другой бюджет)'
    : v.fuse ? `(не записано: сработал предохранитель в ${v.fuse} планах, решение зависит от машины; следующее решение повторит его)` : '';
  return { ...v, cached: false, file: partial || writeSolved(dir, v) };
}
