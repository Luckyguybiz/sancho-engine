// A hand that goes to a thing (reach.ts): the arm points at the point, the torso leans when the point is far, the
// elbow bends when it is near, the way there and back is smooth.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Vec3 } from '@sancho/schema';
import { armAlong, armDirection, reachTo, reachWeight, type ReachBody } from '../src/reach.ts';
import type { CFrame, Episode } from '@sancho/schema';
import { evaluate, point, resolveEpisode, type EvalContext, type RigMetrics, type Rules } from '../src/index.ts';

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
// the blocky player in studs (a pixel is 5/32): the shoulder 6 px out and 4 px over the torso's middle, the arm 10 px
// from its pivot to the hand, the hips 6 px under the torso's middle
const PX = 5 / 32;
const BODY: ReachBody = { shoulder: [6 * PX, 4 * PX, 0], arm: 10 * PX, hips: [0, -6 * PX, 0] };

test('an arm along a direction: down hangs, forward is 90 degrees, out to its own side is the second angle', () => {
  assert.deepEqual(armAlong([0, -1, 0], 'Right').map((v) => Math.round(v) + 0), [0, 0, 0]);
  assert.deepEqual(armAlong([0, 0, -1], 'Right').map((v) => Math.round(v) + 0), [90, 0, 0]);
  assert.deepEqual(armAlong([1, 0, 0], 'Right').map((v) => Math.round(v) + 0), [0, 90, 0]);
  assert.deepEqual(armAlong([-1, 0, 0], 'Left').map((v) => Math.round(v) + 0), [0, 90, 0]);
  assert.deepEqual(armAlong([0, 1, 0], 'Right').map((v) => Math.round(Math.abs(v))), [180, 0, 0]);
  // and back: the direction of the angles is the direction asked
  for (const d of [[0.3, -0.5, -0.8], [-0.4, 0.2, -0.9], [0.1, -0.9, 0.2]] as Vec3[]) for (const side of ['Right', 'Left'] as const) {
    const n = Math.hypot(...d), got = armDirection(armAlong(d, side), side);
    assert.ok(got.every((v, i) => near(v, d[i] / n, 1e-9)), `${side} ${d}: ${got}`);
  }
});

test('a reach: a point within the arm bends the elbow, a far and low one leans the torso, the hand comes onto it', () => {
  // a point straight before the shoulder at arm's length: the arm forward, nothing bent, no lean
  const ahead = reachTo([6 * PX, 4 * PX, -10 * PX], 'Right', BODY);
  assert.ok(near(ahead.shoulder[0], 90, 1e-6) && near(ahead.elbow, 0) && ahead.lean === 0 && near(ahead.short, 0, 1e-9), JSON.stringify(ahead));
  // half as far: the elbow bends 120 degrees and the upper arm drops by half of it
  const close = reachTo([6 * PX, 4 * PX, -5 * PX], 'Right', BODY);
  assert.ok(near(close.elbow, 120, 1e-6) && near(close.shoulder[0], 30, 1e-6) && close.lean === 0, JSON.stringify(close));
  // a thing at the height of the knees a step before the body (the wall of a sand castle): out of reach upright, the
  // torso leans to it and the hand comes onto it
  const low: Vec3 = [3 * PX, -9 * PX, -10 * PX];
  const down = reachTo(low, 'Right', BODY);
  assert.ok(down.lean >= 20 && down.lean <= 55, `наклон ${down.lean}`);
  assert.ok(down.short < 0.05, `кисть на точке: не хватает ${down.short.toFixed(2)}`);
  assert.ok(down.shoulder[0] > -30 && down.shoulder[0] < 80, `рука вниз и вперёд: ${down.shoulder[0].toFixed(0)}`);
  // a thing on the ground far before the feet: the deepest bow, and the reach says how much is short (the staging
  // kneels or steps to it)
  const out = reachTo([0, -18 * PX, -40 * PX], 'Right', BODY);
  assert.ok(out.lean >= 54 && out.lean <= 55 && out.short > 1, JSON.stringify(out));
  // a point behind the body is not leaned to
  assert.equal(reachTo([0, 0, 30 * PX], 'Right', BODY).lean, 0);
});

test('the weight of a reach: none before, whole on the point, none after, smooth between', () => {
  const w = (u: number) => reachWeight(u, 1, 0.4, 0.3);
  assert.equal(w(0.9), 0); assert.equal(w(1), 0);
  assert.ok(w(1.2) > 0.4 && w(1.2) < 0.6);
  assert.equal(w(1.4), 1); assert.equal(w(1.6), 1); assert.equal(w(1.7), 1);
  assert.ok(w(1.9) > 0.4 && w(1.9) < 0.6);
  assert.equal(w(2.1), 0); assert.equal(w(3), 0);
  // no jump from frame to frame
  let worst = 0;
  for (let f = 0; f < 60; f++) worst = Math.max(worst, Math.abs(w(1 + (f + 1) / 30) - w(1 + f / 30)));
  assert.ok(worst < 0.15, `шаг веса за кадр ${worst.toFixed(3)}`);
});

// ---------------------------------------------------------------- through the engine
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (v: Vec3): CFrame => [v[0], v[1], v[2], ...I] as unknown as CFrame;
// an R6 body: the torso's middle 3 studs over its place, the shoulder's pivot at [1.5, 3.5, 0], the arm 2 long and 1
// wide (from its pivot to the middle of its hand: 1 stud)
const r6: RigMetrics = {
  torso_size: [2, 2, 1], head_size: [2, 1.2, 1], arm_size: [1, 2, 1], torso_rel: at([0, 3, 0]),
  rest: { Head: at([0, 1.5, 0]), 'Right Arm': at([1.5, 0, 0]), 'Left Arm': at([-1.5, 0, 0]), 'Right Leg': at([0.5, -2, 0]), 'Left Leg': at([-0.5, -2, 0]) },
};
const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;
function ctxOf(act: unknown[]): EvalContext {
  const episode: Episode = {
    schema: 'sancho-episode/1', id: 't/reach', fps: 30, start: 0, end: 4, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
    words: [{ i: 0, word: 'go', start: 0, end: 0.2 }], cast: { A: { role: 'a', outfit: 1 }, B: { role: 'a', outfit: 1 } },
    shots: [{ w: 0, at: [0, 0, 0, 0], actors: { A: { place: [0, 0, 0], act }, B: { place: [20, 0, 0] } }, cam: { on: 'B', eye: [20, 4, 12], look: [20, 3, 0], fov: 40 } }] as Episode['shots'],
  };
  return { episode, resolved: resolveEpisode(episode, RULES), poses: { rest: {} }, rigs: { a__1: r6 }, frame: { top: 0, head_target: 0.2, hero_target: 0.3 }, steps: true };
}
type Posed = { parts: Record<string, CFrame>; bend?: Record<string, number> };
const actor = (ctx: EvalContext, t: number) => evaluate(ctx, t).actors.find((a) => a.id === 'A') as unknown as Posed;
/** the middle of the hand of a straight arm: half a stud over its end */
const hand = (a: Posed, side: string): Vec3 => point(a.parts[`${side} Arm`], [0, -0.5, 0]);
const far = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

test('through the engine: the hand goes to the point of a reach, stays on it and comes back; a far low point leans the torso', () => {
  // a point straight before the right shoulder at arm's length
  const ahead: Vec3 = [1.5, 3.5, -1];
  const ctx = ctxOf([{ t: 0.5, reach: ahead, dur: 1, hold: 0.2 }]);
  assert.ok(far(hand(actor(ctx, 0.3), 'Right'), [1.5, 2.5, 0]) < 1e-6, 'до действия рука висит');
  assert.ok(far(hand(actor(ctx, 1.0), 'Right'), ahead) < 0.02, `кисть на точке: ${hand(actor(ctx, 1.0), 'Right')}`);
  assert.ok(far(hand(actor(ctx, 1.8), 'Right'), [1.5, 2.5, 0]) < 1e-6, 'после действия рука висит');
  // on its way the hand moves a little every frame, with no jump
  let worst = 0;
  for (let f = 15; f < 45; f++) worst = Math.max(worst, far(hand(actor(ctx, (f + 1) / 30), 'Right'), hand(actor(ctx, f / 30), 'Right')));
  assert.ok(worst < 0.35, `шаг кисти за кадр ${worst.toFixed(2)}`);
  // the left hand to a point on its own side
  const left: Vec3 = [-1.5, 3.5, -1];
  assert.ok(far(hand(actor(ctxOf([{ t: 0.5, reach: left, hand: 'Left', dur: 1, hold: 0.2 }]), 1.0), 'Left'), left) < 0.02);
  // a point low and far before the body: the torso leans to it (its top goes forward) and the hand comes near
  const low: Vec3 = [1.5, 2, -1.8];
  const down = actor(ctxOf([{ t: 0.5, reach: low, dur: 1, hold: 0.2 }]), 1.0);
  assert.ok(down.parts.Torso[2] < -0.2, `корпус наклонён вперёд: ${down.parts.Torso[2].toFixed(2)}`);
  assert.ok(far(hand(down, 'Right'), low) < 0.3, `кисть у точки: ${far(hand(down, 'Right'), low).toFixed(2)}`);
});
