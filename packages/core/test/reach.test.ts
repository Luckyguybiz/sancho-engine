// A hand that goes to a thing (reach.ts): the arm points at the point, the torso leans when the point is far, the
// elbow bends when it is near, the way there and back is smooth.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Vec3 } from '@sancho/schema';
import { armAlong, armDirection, DIG, digAt, digMoments, digPath, reachTo, reachWeight, toolReach, toolTo, type ReachBody } from '../src/reach.ts';
import type { CFrame, Episode } from '@sancho/schema';
import { evaluate, GAME_DISPLAY, point, resolveEpisode, toolTip, type EvalContext, type RigMetrics, type Rules, type WarehouseProp } from '../src/index.ts';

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

// ---------------------------------------------------------------- a dig
// the blocky player of the series (lib/rigs.json): the torso's middle 2.8125 studs over its place, the shoulder's pivot
// 0.625 over it, an arm 1.875 long
const blocky: RigMetrics = {
  torso_size: [1.25, 1.875, 0.625], head_size: [1.25, 1.25, 1.25], arm_size: [0.625, 1.875, 0.625], torso_rel: at([0, 2.8125, 0]),
  rest: { Head: at([0, 1.5625, 0]), 'Right Arm': at([0.9375, 0, 0]), 'Left Arm': at([-0.9375, 0, 0]), 'Right Leg': at([0.3125, -1.875, 0]), 'Left Leg': at([-0.3125, -1.875, 0]) },
  pivots: { Head: [0, 0.9375, 0], 'Right Arm': [0.9375, 0.625, 0], 'Left Arm': [-0.9375, 0.625, 0], 'Right Leg': [0.3125, -0.9375, 0], 'Left Leg': [-0.3125, -0.9375, 0] },
  half: { Head: [0.625, 0.625, 0.625], Torso: [0.625, 0.9375, 0.3125], 'Left Arm': [0.3125, 0.9375, 0.3125], 'Right Arm': [0.3125, 0.9375, 0.3125], 'Left Leg': [0.3125, 0.9375, 0.3125], 'Right Leg': [0.3125, 0.9375, 0.3125] },
} as unknown as RigMetrics;
const SPADE: WarehouseProp = { scale: 1, box_center: [0, 0, 0], box_size: [2.5, 2.5, 0.16], grip: null, hold: true, display: GAME_DISPLAY.handheld };
function digCtx(act: unknown[], hand: 'Right' | 'Left' = 'Right', spade = true): EvalContext {
  const episode: Episode = {
    schema: 'sancho-episode/1', id: 't/dig', fps: 30, start: 0, end: 6, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
    words: [{ i: 0, word: 'go', start: 0, end: 0.2 }], cast: { A: { role: 'b', outfit: 1 }, B: { role: 'b', outfit: 1 } },
    shots: [{ w: 0, at: [0, 0, 0, 0], actors: { A: { place: [0, 0, 0], act, props: spade ? [{ kind: 'spade', hand }] : [] }, B: { place: [20, 0, 0] } }, cam: { on: 'B', eye: [20, 4, 12], look: [20, 3, 0], fov: 40 } }] as Episode['shots'],
  };
  return { episode, resolved: resolveEpisode(episode, RULES), poses: { rest: {} }, rigs: { b__1: blocky }, whProps: { spade: SPADE }, frame: { top: 0, head_target: 0.2, hero_target: 0.3 }, steps: true };
}
/** the end of the blade of the spade in A's hand: a point of the scene */
const blade = (ctx: EvalContext, t: number): Vec3 => {
  const p = evaluate(ctx, t).props.find((x) => x.id.startsWith('A'))!;
  return toolTip(p.cf, p.scale ?? 1, 1.875, 1);
};

test('the way of a stroke: raised, into the ground, a push, up and out to the side of the hand, back; whole and smooth', () => {
  const same = (a: Vec3, b: readonly number[]) => assert.ok(far(a, b as Vec3) < 1e-9, `${a} / ${b}`);
  same(digPath(0), [0, DIG.raise, -DIG.back]);
  same(digPath(DIG.plunge), [0, -DIG.depth, 0]);
  same(digPath(DIG.scoop), [0, -DIG.depth, DIG.push]);
  same(digPath(DIG.toss), [DIG.side, DIG.lift, 0]);
  same(digPath(1), digPath(0));
  let worst = 0;
  for (let i = 0; i < 100; i++) { const a = digPath(i / 100), b = digPath((i + 1) / 100); worst = Math.max(worst, far(a, b)); }
  assert.ok(worst < 0.16, `шаг пути ${worst.toFixed(3)}`);
  // three strokes of 0.9 s from 1 s: on from the first moment, off a third of a second after the last stroke
  assert.equal(digAt(0.9, 1, 2.7, 0.9).w, 0);
  assert.deepEqual([digAt(1.45, 1, 2.7, 0.9).stroke, digAt(2.0, 1, 2.7, 0.9).stroke, digAt(3.6, 1, 2.7, 0.9).stroke], [0, 1, 2]);
  assert.equal(digAt(1.5, 1, 2.7, 0.9).w, 1);
  assert.equal(digAt(4.1, 1, 2.7, 0.9).w, 0);
  assert.deepEqual(digMoments(1, 2.7, 0.9).plunge.map((x) => Math.round(x * 100) / 100), [1.27, 2.17, 3.07]);
});

test('the arm puts the end of its tool on a point: straight when the point is at the tool\'s reach, bent when nearer', () => {
  // a tool whose end is 3 studs down the arm from its middle and half a stud before it, the elbow 0.625 under the pivot
  const tool = { tip: [3, 0.5] as const, elbow: 0.625 }, body: ReachBody = { shoulder: [0.9375, 0.625, 0], arm: 0, hips: [0, -0.9375, 0] };
  const reach = toolReach(tool);
  assert.ok(near(reach, Math.hypot(3.625, 0.5), 1e-9));
  // straight down from the shoulder at the tool's reach: the arm back by the angle the tool stands before it
  const down = toolTo([0.9375, 0.625 - reach, 0], 'Right', body, 0, tool);
  assert.ok(near(down.elbow, 0) && near(down.short, 0, 1e-9) && near(down.shoulder[0], -(Math.atan2(0.5, 3.625) * 180) / Math.PI, 1e-6) && near(down.shoulder[2], 0, 1e-6), JSON.stringify(down));
  // nearer: the elbow bends and the end is still on the point
  const close = toolTo([0.9375, 0.625 - 3.0, -1.0], 'Right', body, 0, tool);
  assert.ok(close.elbow > 20 && close.short < 1e-4, JSON.stringify(close));
  // out of reach: the arm straight, the miss told
  const out = toolTo([0.9375, -6, -3], 'Right', body, 0, tool);
  assert.ok(near(out.elbow, 0) && out.short > 1, JSON.stringify(out));
});

test('through the engine: the blade of a spade goes into the ground at the point of a dig on every stroke', () => {
  // a point on the ground a stud and a half before the right shoulder
  const spot: Vec3 = [0.9, 0, -1.7];
  const ctx = digCtx([{ t: 0.5, dig: spot, dur: 2.7, every: 0.9 }]);
  // before the dig the spade is held as the game holds it: across the arm, far over the ground
  assert.ok(blade(ctx, 0.3)[1] > 1.5, `до действия лезвие над землёй: ${blade(ctx, 0.3)[1].toFixed(2)}`);
  const m = digMoments(0.5, 2.7, 0.9);
  for (const t of m.plunge) {
    const b = blade(ctx, t);
    assert.ok(b[1] < -0.2 && b[1] > -0.4, `лезвие в земле на 0,2-0,4 стада в ${t.toFixed(2)} с: ${b[1].toFixed(2)}`);
    assert.ok(Math.hypot(b[0] - spot[0], b[2] - spot[2]) < 0.1, `лезвие в точке: ${b.map((v) => v.toFixed(2))}`);
  }
  // the throw: the blade over the ground, out to the side of its hand
  for (const t of m.toss) { const b = blade(ctx, t); assert.ok(b[1] > 0.8 && b[0] > spot[0] + 0.5, `бросок в сторону руки: ${b.map((v) => v.toFixed(2))}`); }
  // the torso bows to its work and comes up after it
  const bow = actor(ctx, m.plunge[1]), after = actor(ctx, 0.5 + 2.7 + 0.6);
  assert.ok(bow.parts.Torso[2] < -0.3, `корпус наклонён: ${bow.parts.Torso[2].toFixed(2)}`);
  assert.ok(Math.abs(after.parts.Torso[2]) < 1e-6 && blade(ctx, 0.5 + 2.7 + 0.6)[1] > 1.5, 'после действия стоит прямо, лопата как в игре');
  // the blade moves a little every frame: no jump in or out of the dig, or between the strokes
  let worst = 0;
  for (let f = 9; f < 120; f++) worst = Math.max(worst, far(blade(ctx, (f + 1) / 30), blade(ctx, f / 30)));
  assert.ok(worst < 0.75, `шаг лезвия за кадр ${worst.toFixed(2)}`);
  // the left hand digs on its own side
  const left: Vec3 = [-0.9, 0, -1.7], lctx = digCtx([{ t: 0.5, dig: left, hand: 'Left', dur: 0.9 }], 'Left');
  const lb = blade(lctx, 0.5 + DIG.plunge * 0.9);
  assert.ok(lb[1] < -0.2 && Math.hypot(lb[0] - left[0], lb[2] - left[2]) < 0.1, `левая: ${lb.map((v) => v.toFixed(2))}`);
});

test('a dig sits down to its work and throws to a heap: the knees bend, the feet stay, the body turns to its throw', () => {
  const spot: Vec3 = [0.9, 0, -1.7], m = digMoments(0.5, 2.7, 0.9);
  // by itself it sits: the hips 0.3 of the leg lower in the ground, the knees bent, the blade in the ground all the same
  const sat = digCtx([{ t: 0.5, dig: spot, dur: 2.7, every: 0.9 }]), a = actor(sat, m.plunge[1]);
  assert.ok(a.parts.Torso[1] < 2.8125 - 0.45 && a.parts.Torso[1] > 2.8125 - 0.7, `бёдра ниже: торс на ${a.parts.Torso[1].toFixed(2)}`);
  assert.ok((a.bend?.['Right Leg'] ?? 0) > 50 && (a.bend?.['Left Leg'] ?? 0) > 50, `колени согнуты: ${JSON.stringify(a.bend)}`);
  const b = blade(sat, m.plunge[1]);
  assert.ok(b[1] < -0.2 && b[1] > -0.4 && Math.hypot(b[0] - spot[0], b[2] - spot[2]) < 0.1, `лезвие в точке: ${b.map((v) => v.toFixed(2))}`);
  // the knees come in and go out a little every frame, and the body sits less deep than a standing one bows
  let pop = 0, prev = 0;
  for (let f = 12; f <= 110; f++) { const k = actor(sat, f / 30).bend?.['Right Leg'] ?? 0; pop = Math.max(pop, Math.abs(k - prev)); prev = k; }
  assert.ok(pop < 30, `колено за кадр меняется до ${pop.toFixed(1)}°`);
  // squat 0: it stands on straight legs and bows deeper
  const stood = digCtx([{ t: 0.5, dig: spot, dur: 2.7, every: 0.9, squat: 0 }]), s = actor(stood, m.plunge[1]);
  assert.ok(Math.abs(s.parts.Torso[1] - 2.8125) < 0.35 && (s.bend?.['Right Leg'] ?? 0) < 3, `стоя: торс на ${s.parts.Torso[1].toFixed(2)}, колено ${(s.bend?.['Right Leg'] ?? 0).toFixed(1)}`);
  assert.ok(s.parts.Torso[2] < a.parts.Torso[2] - 0.1, `стоя кланяется глубже: ${s.parts.Torso[2].toFixed(2)} против ${a.parts.Torso[2].toFixed(2)}`);
  // a heap to the left and ahead: the blade throws over the way to it (not to the right, the side of its hand), and
  // the shoulders turn to the left with the throw and come back
  const heap: Vec3 = [-1.6, 0.4, -2.2], thrown = digCtx([{ t: 0.5, dig: spot, dur: 2.7, every: 0.9, heap }]);
  const tb = blade(thrown, m.toss[1]);
  assert.ok(tb[0] < spot[0] - 0.4 && tb[1] > 0.8, `бросок в сторону кучи: ${tb.map((v) => v.toFixed(2))}`);
  const turned = actor(thrown, m.toss[1]), back = actor(thrown, m.plunge[2]);
  // (the right shoulder goes forward as the torso turns to the left: the right arm's part is nearer to -Z)
  assert.ok(turned.parts.Torso[5] !== back.parts.Torso[5], 'корпус поворачивается к броску');
  const lb = blade(thrown, m.plunge[2]);
  assert.ok(lb[1] < -0.2 && Math.hypot(lb[0] - spot[0], lb[2] - spot[2]) < 0.1, `после броска лезвие снова в точке: ${lb.map((v) => v.toFixed(2))}`);
});
