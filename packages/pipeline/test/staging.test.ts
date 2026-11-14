// Acceptance of the engine rules on the full «Price» plan (coordinator, 14 Nov): with the staging solver and the framing
// rules the plan passes 4.6, 5.1, 5.5 and 5.6 on SceneState, with no hand edit of the plan; and no body goes under the
// floor on any frame. The plan is the snapshot in the gates fixtures, the world is hub-v003.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { importShots, resolveEpisode, evaluate, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import type { Word, GateFinding } from '@sancho/schema';
import { loadWorld, measure, judge, worldMeasure, judgeWorld, sampleTimes, actorBoxes, rigFor, type FrameRules } from '@sancho/gates';
import { solveStaging } from '../src/staging.ts';
import { solveCameras } from '../src/camera.ts';

const read = (p: string) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const fx = read('../../gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('../../core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('../../backends/studio/data/rigs-hub-v003.json').actors;
const world = loadWorld(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../../backends/studio/data/world-hub-v003.json.gz', import.meta.url))).toString()));
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));
const R = fx.rules as Rules;
const F = R.frame;
const fresh = (): EvalContext => {
  const ep = importShots(fx.plan as ShotsJson, words, 'price-argon-009/full-70s');
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
};
const gates = (ctx: EvalContext) => {
  const out: GateFinding[] = [];
  for (const s of ctx.resolved.shots) for (const t of sampleTimes(s)) {
    const st = evaluate(ctx, t);
    out.push(...judge(measure(st, s, rigs, ctx.episode.cast), s, F as unknown as FrameRules), ...judgeWorld(worldMeasure(st, s, world, rigs, ctx.episode.cast), s));
  }
  return out.filter((f) => f.severity === 'error');
};

test('the Price plan passes 4.6, 5.1, 5.5 and 5.6 after the staging solver, without a hand edit', () => {
  const before = gates(fresh()).filter((f) => f.requirement === '4.6').length;
  const ctx = fresh();
  const moves = solveStaging(ctx, world);
  solveCameras(ctx, world, F as unknown as FrameRules); // as loadEpisode does
  const after = gates(ctx);
  assert.ok(before > 20, `before the solver: ${before} pass-through findings`);
  assert.ok(moves.length > 0);
  for (const r of ['4.6', '5.1', '5.5', '5.6']) assert.deepEqual(after.filter((f) => f.requirement === r).map((f) => `${f.shot} ${f.text}`), [], `requirement ${r}`);
  // and nothing else of the frame and world gates either (5.2, 5.3, 5.4 with the cheat to the lens, 5.7); shot 40 of the
  // snapshot is the wide shot that was re-planned after it (the live plan passes it, `sancho gates price-argon-009/full-70s`)
  // Open (to the coordinator, 14 Nov): the 12% head floor for establishing shots up to 1 s fails three hand-staged
  // establishing shots of the Price plan (2 a group wide, 18 and 22 hand-placed cameras); pinned here so nothing else slips
  const known = (f: { requirement: string; shot?: number }) => f.requirement === '5.3' && [2, 18, 22].includes(f.shot as number);
  assert.deepEqual(after.filter((f) => f.shot !== 40 && !known(f)).map((f) => `${f.requirement} ${f.shot} ${f.text}`), []);
});

test('no body part goes under the floor on any frame', () => {
  const ctx = fresh();
  solveStaging(ctx, world);
  const ep = ctx.episode;
  let worst = 0;
  for (let i = 0; i < Math.round((ep.end - ep.start) * ep.fps); i += 2) {
    const t = i / ep.fps;
    const st = evaluate(ctx, t);
    const s = ctx.resolved.shots[Number(st.shot) - 1];
    for (const a of st.actors) {
      if (!a.visible || !a.parts) continue;
      const rig = rigFor(ep.cast, rigs, a.id);
      const ground = (s.at[1] ?? 0) + ((s.actors[a.id].place ?? [])[3] ?? 0);
      for (const b of actorBoxes(a, rig)) {
        const low = b.cf[1] - Math.abs(b.cf[6]) * b.size[0] / 2 - Math.abs(b.cf[7]) * b.size[1] / 2 - Math.abs(b.cf[8]) * b.size[2] / 2;
        worst = Math.max(worst, (ground - low) / rig.k);
      }
    }
  }
  assert.ok(worst < 0.03, `a body part ${worst.toFixed(2)} rig units under the floor`);
});
