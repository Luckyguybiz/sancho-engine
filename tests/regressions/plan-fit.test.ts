// The frame of a plan comes from its intent (coordinator, 15 Nov, after the experiment director-solved: the automatic
// solver framed one hero by a rig and lost the second actor, the thing of the phrase and the size). The director's own
// way of granny-loud (engine/direct/fit.ts) is the operation plan.fit: a frame around the set of targets (the hero and
// its partner with their faces above the captions, the scale reference whole with its feet) from the wished side, then
// the search around it, judged by the plan's gates. A clean frame set by hand is never moved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, evaluate, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import { measure, type FrameRules } from '@sancho/gates';
import type { Word } from '@sancho/schema';
import { withEngineRules, loadWorldFor, fitShot, fitTargets, frameTargets, FIT, runOperation } from '@sancho/pipeline';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const fx = read('packages/gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('packages/backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));
const world = loadWorldFor('hub-v003');
const R = withEngineRules(fx.rules as Rules);
const F = R.frame as unknown as FrameRules;
const RF = R.frame;

/** the Price plan with the camera of one shot replaced (an intent without a frame: who is the hero, who is with it) */
function price(n: number, cam: Record<string, unknown>): { ctx: EvalContext; s: EvalContext['resolved']['shots'][number] } {
  const plan = structuredClone(fx.plan) as ShotsJson;
  (plan.shots[n - 1] as unknown as { cam: Record<string, unknown> }).cam = cam;
  const ep = importShots(plan, words, 'price-argon-009/full-70s');
  const ctx: EvalContext = { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: RF.safe.top, right: RF.safe.right, left: RF.safe.left, head_target: RF.head_target, hero_target: RF.hero_target, head_min: RF.head_min_auto ?? RF.head_min } };
  return { ctx, s: ctx.resolved.shots[n - 1] };
}
const two = (fx.plan.shots as { actors: Record<string, unknown> }[]).findIndex((s) => Object.keys(s.actors).length === 2) + 1;

test('a frame around the targets: the faces of the hero and its partner inside the safe zone above the captions', () => {
  const names = Object.keys((fx.plan.shots[two - 1] as { actors: Record<string, unknown> }).actors);
  const { ctx, s } = price(two, { on: names[0], with: names[1], rig: 'medium' });
  const T = fitTargets(ctx, s, world, { size: 'medium' });
  assert.deepEqual(T.who.sort(), [...names].sort());
  const fr = frameTargets(T, [T.facing[0] * 0.98, 0.07, T.facing[2] * 0.98], FIT.fov, F);
  assert.ok(fr, 'a frame from the front');
  // every face point inside the zone, above the line of the captions
  const tanH = Math.tan((FIT.fov * Math.PI) / 360), tanW = (tanH * 9) / 16;
  const fwd = [fr!.look[0] - fr!.eye[0], fr!.look[1] - fr!.eye[1], fr!.look[2] - fr!.eye[2]], l = Math.hypot(...fwd);
  const f = fwd.map((x) => x / l), right = [-f[2], 0, f[0]].map((x) => x / Math.hypot(f[0], f[2])), up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
  for (const p of T.faces) {
    const r = [p[0] - fr!.eye[0], p[1] - fr!.eye[1], p[2] - fr!.eye[2]], z = r[0] * f[0] + r[1] * f[1] + r[2] * f[2];
    const x = 0.5 + (r[0] * right[0] + r[2] * right[2]) / z / (2 * tanW), y = 0.5 - (r[0] * up[0] + r[1] * up[1] + r[2] * up[2]) / z / (2 * tanH);
    assert.ok(x >= F.safe.left - 0.01 && x <= 1 - F.safe.right + 0.01 && y >= F.safe.top - 0.01 && y <= FIT.faceBottom + 0.02, `лицо в ${x.toFixed(2)}, ${y.toFixed(2)}`);
  }
});

test('fitShot: an intent without a frame gets a hand camera no worse than the plan\'s rig, both heroes in it', () => {
  const names = Object.keys((fx.plan.shots[two - 1] as { actors: Record<string, unknown> }).actors);
  const { ctx, s } = price(two, { on: names[0], with: names[1], rig: 'medium' });
  const r = fitShot(ctx, s, world, F, { size: 'medium', side: 20 }, true);
  // no worse than the rig the plan had, by the same gates
  assert.ok(r.before !== null && r.after <= r.before, `было ${r.before}, стало ${r.after}: ${r.findings.join('; ')}`);
  assert.ok(r.changed && r.cam && s.cam.eye && (s.cam as { _fitted?: boolean })._fitted && !s.cam.rig, JSON.stringify(r));
  assert.ok(Math.abs((r.side ?? 0) - 20) <= 30, `сторона ${r.side}`);
  // both faces are in the frame at the middle of the shot
  const m = measure(evaluate(ctx, (s.t0 + s.t1) / 2), s, rigs, ctx.episode.cast);
  const other = m.others.find((o) => o.who === names[1])!;
  for (const b of [m.zone ?? m.head, other.zone ?? other.head]) assert.ok(b[4] && b[0] > -0.02 && b[2] < 1.02 && b[1] > 0 && b[3] < FIT.faceBottom + 0.08, JSON.stringify(b));
});

test('a clean frame set by hand is not moved; a worse one is kept unless the fit has fewer findings', () => {
  const { ctx, s } = price(5, { eye: [3, 4.6, 5], look: [0.2, 3.6, -3.4], fov: 55, on: 'Bought', _fitted: true });
  const before = structuredClone(s.cam);
  const r = fitShot(ctx, s, world, F, { size: 'medium' });
  if (r.before === 0) { assert.equal(r.changed, false); assert.match(r.skipped!, /уже чистый/); assert.deepEqual(s.cam, before); }
  else assert.ok(!r.changed || r.after < r.before!, JSON.stringify(r));
});

test('plan.fit is an operation: bad input is an error in words', async () => {
  assert.match((await runOperation('plan.fit', { id: 'x:director' }, { actor: 'тест' })).error!, /назови планы в shots или поставь all/);
  assert.match((await runOperation('plan.fit', { id: 'x:director', shots: 'abc' }, { actor: 'тест' })).error!, /нужно имя плана вроде 18 или 18a/);
  assert.match((await runOperation('plan.where', { id: 'x' }, { actor: 'тест' })).error!, /назови планы/);
});
