// Regression B13 (coordinator, 14 Nov, probe of granny-loud 1-12 on the own renderer): the camera hardly moved (smooth
// camera 3.2 %/s against Gneef's 31.2, 3.2 jumps a minute against 76.6, 60% of the time frozen against 8%). The director
// writes every camera explicitly (eye, look, fov, _fitted) with a small push of its own; the rules took any move key as
// the whole motion (no orbit, no sweep), and an explicit eye switched the whip and the punch cut off and halved the
// punch. The motion layer now works over any base camera: the plan's camera is the base frame, its own move values stay,
// the missing ones come from the rules, the key word gets the punch cut; a shot stays still only when the plan says so.
// The old rules (shots.py parity, the golden tests of core) keep the old behaviour: the layer is the engine's rule
// camera.over_explicit, set by the loader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, evaluate, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import { measure, type FrameRules } from '@sancho/gates';
import type { Word } from '@sancho/schema';
import { ENGINE_RULES, withEngineRules } from '@sancho/pipeline';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const fx = read('packages/gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('packages/backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));
const N = 4; // shot 5 of the Price plan: Bought alone, the word "they're"

/** the Price plan with shot 5 framed by hand as the director frames it, resolved by the given rules */
function directed(R: Rules, cam: Record<string, unknown>): EvalContext {
  const plan = structuredClone(fx.plan) as ShotsJson;
  (plan.shots[N] as { cam: Record<string, unknown> }).cam = { eye: [3, 4.6, 5], look: [0.2, 3.6, -3.4], fov: 55, on: 'Bought', push: 0.08, _fitted: true, ...cam };
  const ep = importShots(plan, words, 'price-argon-009/full-70s');
  const F = R.frame;
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
}
/** how far the hero's head travels across the frame over the shot, in frame widths a second */
function travel(ctx: EvalContext): number {
  const s = ctx.resolved.shots[N];
  const xs: [number, number][] = [];
  for (let t = s.t0 + 0.05; t < s.t1 - 0.02; t += 1 / 30) {
    const m = measure(evaluate(ctx, t), s, rigs, ctx.episode.cast);
    if (m.head[4]) xs.push([t, (m.head[0] + m.head[2]) / 2]);
  }
  let d = 0;
  for (let i = 1; i < xs.length; i++) if (xs[i][0] - xs[i - 1][0] < 0.1) d += Math.abs(xs[i][1] - xs[i - 1][1]);
  return d / (s.t1 - s.t0);
}

test('B13: an explicit camera keeps its own push and gets the motion layer, the punch cut on its key word', () => {
  const R = withEngineRules(fx.rules as Rules);
  assert.equal(ENGINE_RULES.camera.over_explicit, true);
  const ctx = directed(R, {});
  const c = ctx.resolved.shots[N].cam;
  assert.equal(c.push, 0.08, "the director's own push stays");
  assert.ok(Math.abs((c.orbit as number) ?? 0) > 0, 'an orbit around the aim');
  assert.ok(Math.abs((c.sweep as number) ?? 0) > 0, 'a sweep across the frame');
  assert.ok((c.punch as number) > 0 && c.punch_cut === true, 'the punch cut on the key word, not half a zoom');
  assert.ok(c.punch_t !== undefined);
  // the picture moves: the hero's head crosses the frame as fast as on the Price shots (the corridor of Gneef's 31 %/s)
  const v = travel(ctx);
  assert.ok(v > 0.12, `the head travels ${(v * 100).toFixed(1)}% of the width a second`);
});

test('B13: a still shot only when the plan says so, and the old rules keep shots.py parity', () => {
  const R = withEngineRules(fx.rules as Rules);
  const still = directed(R, { still: true }).resolved.shots[N].cam;
  assert.ok(!still.orbit && !still.sweep && !still.punch && !still.whip_deg, 'still: no move added');
  assert.equal(still.push, 0.08, 'the plan’s own values stay even in a still shot');
  // the rules of shots.py (no over_explicit): a move key of the plan is the whole motion, as before
  const old = directed(fx.rules as Rules, {}).resolved.shots[N].cam;
  assert.ok(!old.orbit && !old.sweep && !old.punch_cut);
  assert.ok(travel(directed(fx.rules as Rules, {})) < travel(directed(R, {})));
});

test('the strength of the motion follows the phrase: a quiet phrase moves the camera gently, a blow hard', () => {
  // two shots framed by hand: "She only whispers" (quiet) and "He hit the wall" (anger by the rules' words)
  const ws: Word[] = ['She', 'only', 'whispers', 'He', 'hit', 'the', 'wall'].map((w, i) => ({ i, word: w, start: i * 0.4, end: i * 0.4 + 0.35 }));
  const shot = (w: number) => ({ w, at: fx.plan.shots[N].at, actors: { Bought: { place: [0.2, -3.4, -63.4], pose: 'idle_relaxed', face: 'calm' } }, cam: { eye: [3, 4.6, 5], look: [0.2, 3.6, -3.4], fov: 55, on: 'Bought' } });
  const plan = { ...structuredClone(fx.plan), start: 0, end: 2.8, shots: [shot(0), shot(3)] } as unknown as ShotsJson;
  const r = resolveEpisode(importShots(plan, ws, 'energy'), withEngineRules(fx.rules as Rules));
  const [quiet, blow] = r.shots.map((x) => x.cam);
  const E = ENGINE_RULES.camera.energy;
  assert.ok(Math.abs(quiet.orbit as number) > 0 && Math.abs(blow.orbit as number) > 0);
  assert.ok(Math.abs(Math.abs(quiet.orbit as number) / Math.abs(blow.orbit as number) - E.quietShare / E.emo.anger) < 0.02, `orbit ${quiet.orbit} against ${blow.orbit}`);
  assert.ok(Math.abs(quiet.sweep as number) < Math.abs(blow.sweep as number));
  assert.ok((quiet.punch as number) < (blow.punch as number), 'the punch of a quiet phrase is softer');
  assert.equal(blow.punch, (fx.rules as Rules).camera.punch, 'a blow gets the whole punch');
});

test('the punch cuts as Gneef jumps: two in a long shot of the opening, none on a calm shot after it', () => {
  // the opening: "the louder you are the bigger you get" over 2.4 s in one shot, the accent "bigger" as its second stress
  const ws: Word[] = 'the louder you are the bigger you get'.split(' ').map((w, i) => ({ i, word: w, start: i * 0.3, end: i * 0.3 + 0.25 }));
  const shot = (w: number, extra: Record<string, unknown> = {}) => ({ w, at: fx.plan.shots[N].at, actors: { Bought: { place: [0.2, -3.4, -63.4], pose: 'idle_relaxed', face: 'calm' } }, cam: { eye: [3, 4.6, 5], look: [0.2, 3.6, -3.4], fov: 55, on: 'Bought' }, key: 1, ...extra });
  const R = withEngineRules(fx.rules as Rules);
  const open = { ...structuredClone(fx.plan), start: 0, end: 2.4, accent: 'louder|bigger', shots: [shot(0)] } as unknown as ShotsJson;
  const c = resolveEpisode(importShots(open, ws, 'hook'), R).shots[0].cam;
  assert.ok(c.punch_cut && (c.punch as number) > 0);
  assert.equal(c.punch2_w, 5, 'the second stressed word, "bigger"');
  assert.ok((c.punch2_t as number) > (c.punch_t as number) + 0.3);
  // the same words again as a calm shot 30 s into the clip (after the opening): no punch cut
  const both: Word[] = [...ws, ...ws.map((w, i) => ({ ...w, i: i + ws.length, start: w.start + 30, end: w.end + 30 }))];
  const after = { ...open, end: 32.4, shots: [shot(0), shot(ws.length, { pace: 'calm', key: ws.length + 1 })] } as unknown as ShotsJson;
  const d = resolveEpisode(importShots(after, both, 'rest'), R).shots[1].cam;
  assert.ok(!d.punch_cut && !d.punch2_w, JSON.stringify(d));
});
