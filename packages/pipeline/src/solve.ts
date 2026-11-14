// Solving a plan before anything is baked or gated (requirements 4.6 and 5.1 to 5.7 on SceneState), in one place for
// every caller: the hero rule, then the staging solver (the group laid out so the hero is clear), then the camera solver.
// A group shot whose camera still fails is laid out again around another anchor (the other actors on the key word, then
// the plan's own subject) and its camera solved again; the hero stays the one the rule gives, only the layout changes.
// The first layout that passes stays; when none does, the hero's own layout stays and the gates report the shot.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { ResolvedShot } from '@sancho/schema';
import { assignHeroes, heroesOf, isGroupShot, evaluate, type EvalContext } from '@sancho/core';
import type { World, FrameRules } from '@sancho/gates';
import { solveStaging, type StagingMove } from './staging.ts';
import { solveCameras, shotFindings, type CameraChoice } from './camera.ts';

export interface HeroChange { shot: number; from: string; to: string }
export interface Solved { heroes: HeroChange[]; staging: StagingMove[]; cameras: CameraChoice[]; anchors: { shot: number; anchor: string }[] }

/** findings of a plan shot, over both parts when it was split */
const planFindings = (ctx: EvalContext, n: number, world: World, F: FrameRules) =>
  ctx.resolved.shots.filter((s) => s.n === n).reduce((m, s) => m + shotFindings(ctx, s, world, F).length, 0);

export function solvePlan(ctx: EvalContext, world: World, F: FrameRules): Solved {
  const shots = ctx.resolved.shots;
  shots.forEach((s, i) => { if (s.n === undefined) s.n = i + 1; });
  const plan = shots.map((s) => ({ s, n: s.n as number, on: s.cam.on, actors: structuredClone(s.actors), cam: structuredClone(s.cam) }));
  const heroes = assignHeroes(ctx);
  let staging = solveStaging(ctx, world);
  let cameras = solveCameras(ctx, world, F);
  const anchors: Solved['anchors'] = [];
  for (const p of plan) {
    const s = p.s;
    if (!shots.includes(s) || !isGroupShot({ ...s, cam: p.cam } as ResolvedShot)) continue; // split shots passed already
    const left = planFindings(ctx, p.n, world, F);
    if (!left) continue;
    // the hero's own layout, kept unless another passes
    const first = { actors: structuredClone(s.actors), cam: structuredClone(s.cam), moves: staging.filter((m) => m.shot === p.n), cams: cameras.filter((c) => c.shot === p.n) };
    const used = s.cam.on;
    const plan0 = { ...s, actors: structuredClone(p.actors), cam: { ...p.cam } } as ResolvedShot;
    const others = [...heroesOf(plan0, evaluate(ctx, (s.t0 + s.t1) / 2)), p.on].filter((a, i, all) => a !== used && all.indexOf(a) === i);
    let done = false;
    for (const a of others) {
      s.actors = structuredClone(p.actors);
      s.cam = { ...p.cam, on: a };
      const moves = solveStaging(ctx, world, undefined, new Set([s]));
      const cams = solveCameras(ctx, world, F, new Set([s]));
      if (planFindings(ctx, p.n, world, F) === 0) {
        staging = [...staging.filter((m) => m.shot !== p.n), ...moves];
        cameras = [...cameras.filter((c) => c.shot !== p.n), ...cams];
        anchors.push({ shot: p.n, anchor: a });
        done = true;
        break;
      }
      // a split leaves its parts only when both pass, so a failed try left the shot whole
    }
    if (!done) { s.actors = first.actors; s.cam = first.cam; staging = [...staging.filter((m) => m.shot !== p.n), ...first.moves]; cameras = [...cameras.filter((c) => c.shot !== p.n), ...first.cams]; }
  }
  staging.sort((a, b) => a.shot - b.shot);
  cameras.sort((a, b) => a.shot - b.shot || (a.part ?? '').localeCompare(b.part ?? ''));
  return { heroes, staging, cameras, anchors };
}

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CACHE = path.join(REPO, '.cache/solved');
const KEEP = 40; // solved plans kept (E3: the cache has a limit)

/** the source of everything that decides a solved plan: the packages the solvers and gates live in, and the map */
function solverSources(): string {
  const h = crypto.createHash('sha256');
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { h.update(path.relative(REPO, p)); h.update(fs.readFileSync(p)); } } };
  for (const d of ['packages/schema/src', 'packages/core/src', 'packages/gates/src', 'packages/pipeline/src']) walk(path.join(REPO, d));
  for (const f of ['world-hub-v003.json.gz', 'zones-hub-v003.json', 'rigs-hub-v003.json', 'props-hub-v003.json']) h.update(fs.readFileSync(path.join(REPO, 'packages/backends/studio/data', f)));
  return h.digest('hex');
}

/**
 * solvePlan with a cache (a solved plan is a version of the episode, audit B1): the key is the episode, its resolved
 * shots before the solvers, the frame rules, the poses and rigs in the context, and the source of the solvers, gates and
 * map; the same key gives the same solved shots, read back instead of solved again (the solvers take minutes on a plan
 * with many failing shots, `sancho stills` has to be quick). The cache keeps the last KEEP plans.
 */
export function solvePlanCached(ctx: EvalContext, world: World, F: FrameRules): Solved & { cached: boolean; key: string } {
  const key = crypto.createHash('sha256').update(JSON.stringify({ ep: ctx.episode, shots: ctx.resolved.shots, F, frame: ctx.frame, poses: ctx.poses, wh: ctx.whProps ?? null }))
    .update(solverSources()).digest('hex');
  const file = path.join(CACHE, `${key.slice(0, 24)}.json`);
  if (fs.existsSync(file)) {
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (c.key === key) { ctx.resolved.shots = c.shots; return { heroes: c.heroes, staging: c.staging, cameras: c.cameras, anchors: c.anchors, cached: true, key }; }
    } catch { /* a broken cache file is solved again and replaced */ }
  }
  const r = solvePlan(ctx, world, F);
  fs.mkdirSync(CACHE, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify({ key, at: new Date().toISOString(), episode: ctx.episode.id, shots: ctx.resolved.shots, ...r }));
  fs.renameSync(tmp, file);
  const old = fs.readdirSync(CACHE).filter((f) => f.endsWith('.json')).map((f) => ({ f, t: fs.statSync(path.join(CACHE, f)).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const x of old.slice(KEEP)) fs.rmSync(path.join(CACHE, x.f));
  return { ...r, cached: false, key };
}
