// Solving a plan before anything is baked or gated (requirements 4.6 and 5.1 to 5.7 on SceneState), in one place for
// every caller: the hero rule, then the staging solver (the group laid out so the hero is clear), then the camera solver.
// A group shot whose camera still fails is laid out again around another anchor (the other actors on the key word, then
// the plan's own subject) and its camera solved again; the hero stays the one the rule gives, only the layout changes.
// The first layout that passes stays; when none does, the hero's own layout stays and the gates report the shot.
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
