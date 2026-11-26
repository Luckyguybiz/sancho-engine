// Props that stand in the place of a shot and the hearts (ADR 0012): a set prop is shown between its times, moves to
// its target on an arc, stands in the place's own frame; hearts rise around a hero for their time, a heart shot flies
// from one hero's head to another's; a plan without them gives the same frame as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, Episode, Vec3 } from '@sancho/schema';
import { evaluate, resolveEpisode, FX_TYPES, HEART_PINK, type EvalContext, type RigMetrics, type Rules } from '../src/index.ts';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (v: Vec3): CFrame => [v[0], v[1], v[2], ...I] as unknown as CFrame;
const r6: RigMetrics = {
  torso_size: [2, 2, 1], head_size: [2, 1.2, 1], arm_size: [1, 2, 1], torso_rel: at([0, 3, 0]),
  rest: { Head: at([0, 1.5, 0]), 'Right Arm': at([1.5, 0, 0]), 'Left Arm': at([-1.5, 0, 0]), 'Right Leg': at([0.5, -2, 0]), 'Left Leg': at([-0.5, -2, 0]) },
};
const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;

function ctxOf(shot: Record<string, unknown>): EvalContext {
  const episode: Episode = {
    schema: 'sancho-episode/1', id: 't/set-props', fps: 30, start: 0, end: 4, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
    words: [{ i: 0, word: 'go', start: 0, end: 0.2 }], cast: { A: { role: 'a', outfit: 1 }, B: { role: 'a', outfit: 1 } },
    shots: [{ w: 0, at: [10, 2, -5, 90], actors: { A: { place: [0, 0, 0] }, B: { place: [8, 0, 0] } }, cam: { on: 'A', eye: [0, 4, 12], look: [0, 3, 0], fov: 40 }, ...shot }],
  };
  return { episode, resolved: resolveEpisode(episode, RULES), poses: { rest: {} }, rigs: { a__1: r6 }, frame: { top: 0, head_target: 0.2, hero_target: 0.3 } };
}

test('a set prop: shown between its times, in the frame of the place, moved to its target on an arc', () => {
  const ctx = ctxOf({ props: [
    { kind: 'carpet', at: [2, 0, 3], yaw: 0, t1: 2 },
    { kind: 'cake', at: [0, 1, 0], to: [4, 1, 0], tm: 1, dur: 1, arc: 2, spin: 180, t0: 0.5 },
  ] });
  const ids = (t: number) => evaluate(ctx, t).props.map((p) => p.id);
  assert.deepEqual(ids(0.2), ['set1carpet']);
  assert.deepEqual(ids(1.0), ['set1carpet', 'set2cake']);
  assert.deepEqual(ids(2.5), ['set2cake']);
  const carpet = evaluate(ctx, 0.2).props[0];
  assert.equal(carpet.asset, 'wh:carpet');
  // the place stands at (10, 2, -5) turned 90 degrees (its x runs to -Z of the world, its z to +X)
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  assert.ok(near(carpet.cf[0], 10 + 3) && near(carpet.cf[1], 2) && near(carpet.cf[2], -5 - 2), `ковёр ${carpet.cf.slice(0, 3)}`);
  const cake = (t: number) => evaluate(ctx, t).props.find((p) => p.id === 'set2cake')!.cf;
  assert.ok(near(cake(0.8)[1], 3) && near(cake(0.8)[2], -5));
  // half way: two units along its move, lifted by the arc
  assert.ok(near(cake(1.5)[2], -5 - 2) && near(cake(1.5)[1], 3 + 2), `торт в полёте ${cake(1.5).slice(0, 3)}`);
  assert.ok(near(cake(3)[2], -5 - 4) && near(cake(3)[1], 3));
  // turned by its spin at the end: half a turn more than the place's quarter
  assert.ok(near(cake(3)[3], -cake(0.8)[3]) && near(cake(3)[5], -cake(0.8)[5]));
});

test('hearts: they rise around the hero for their time; a shot of hearts flies from one head to the other', () => {
  assert.ok(FX_TYPES.includes('hearts') && FX_TYPES.includes('heart_shot'));
  const ctx = ctxOf({ fx: [{ type: 'hearts', on: 'A', t: 0.5, dur: 1 }, { type: 'heart_shot', on: 'B', to: 'A', t: 2, count: 3, flight: 0.5, gap: 0.2 }] });
  const st = (t: number) => evaluate(ctx, t);
  assert.equal(st(0.3).fx.length, 0);
  const rising = st(1.0).fx.find((f) => f.id.startsWith('hearts'))!;
  // a heart is seven bars of the pink, finished colour, turned to the lens
  assert.ok(rising.instances!.length >= 14 && rising.instances!.length % 7 === 0);
  assert.ok(rising.instances!.every((p) => p.material === 'Neon' && p.color.join() === HEART_PINK.join() && p.shape === 'box'));
  const cam = st(1.0).camera.cf, bar = rising.instances![0].cf;
  assert.ok([5, 8, 11].every((k) => Math.abs(bar[k] - cam[k]) < 1e-9), 'сердечко смотрит в объектив');
  const headY = st(1.0).actors.find((a) => a.id === 'A')!.parts!.Head![1];
  assert.ok(rising.instances!.every((p) => p.cf[1] > headY - 1.2 && p.cf[1] < headY + 4));
  assert.equal(st(3.9).fx.find((f) => f.id.startsWith('hearts'))!.instances!.length, 0, 'после своего времени сердечек нет');
  // the shot: three hearts leave B one after another and reach A; the first is a third of the way after a sixth of a second
  const shot = (t: number) => st(t).fx.find((f) => f.id.startsWith('heart_shot'))!.instances!;
  assert.equal(shot(2.05).length, 7);
  assert.equal(shot(2.45).length, 21);
  assert.equal(shot(3.2).length, 0);
  const a = st(2.25).actors.find((x) => x.id === 'A')!.parts!.Head!, b = st(2.25).actors.find((x) => x.id === 'B')!.parts!.Head!;
  const first = shot(2.25).slice(0, 7), mid = first.reduce((s, p) => s + p.cf[0], 0) / 7, midZ = first.reduce((s, p) => s + p.cf[2], 0) / 7;
  const along = ((mid - b[0]) * (a[0] - b[0]) + (midZ - b[2]) * (a[2] - b[2])) / ((a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2);
  assert.ok(Math.abs(along - 0.5) < 0.08, `первое сердечко на пути ${along.toFixed(2)}`);
});

test('a shot without set props and hearts is the frame it was', () => {
  const plain = evaluate(ctxOf({}), 1), same = evaluate(ctxOf({ props: [], fx: [] }), 1);
  assert.deepEqual(same, plain);
  assert.deepEqual(plain.props, []);
});

test('a thing thrown from a hand into a hand is in the first hand before its flight and in the second after it (ADR 0018; #253, #254)', () => {
  const ctx = ctxOf({ props: [{ kind: 'ball', at: [0, 0, 0], from: 'A', into: 'B.Left', tm: 1, dur: 1, arc: 2 }] });
  const ball = (t: number) => evaluate(ctx, t).props.find((p) => p.id === 'set1ball')!.cf;
  const hand = (t: number, who: string, side: 'Right Arm' | 'Left Arm') => { const c = evaluate(ctx, t).actors.find((a) => a.id === who)!.parts![side]!; return [c[0] + c[4] * -1.15, c[1] + c[7] * -1.15, c[2] + c[10] * -1.15]; };
  const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // in the thrower's right hand until the throw (the end of the arm: half its length and the palm's 0.15)
  assert.ok(dist(ball(0.5), hand(0.5, 'A', 'Right Arm')) < 1e-6, 'до броска в руке бросающего');
  // in the catcher's left hand after the flight, and it stays there
  assert.ok(dist(ball(2.0), hand(2.0, 'B', 'Left Arm')) < 1e-6, 'после полёта в руке ловящего');
  assert.ok(dist(ball(3.0), hand(3.0, 'B', 'Left Arm')) < 1e-6);
  // half way: over the straight line between the hands by the arc
  const a = hand(1.5, 'A', 'Right Arm'), b = hand(1.5, 'B', 'Left Arm'), m = ball(1.5);
  assert.ok(Math.abs(m[1] - ((a[1] + b[1]) / 2 + 2)) < 1e-6, `дуга: ${m[1]}`);
  // a hand of somebody who is not in the shot: the plan's own `at` and `to`, as before
  const lone = evaluate(ctxOf({ props: [{ kind: 'ball', at: [1, 2, 3], from: 'NOBODY' }] }), 0.5).props[0].cf;
  const plain = evaluate(ctxOf({ props: [{ kind: 'ball', at: [1, 2, 3] }] }), 0.5).props[0].cf;
  assert.deepEqual(lone, plain);
});
