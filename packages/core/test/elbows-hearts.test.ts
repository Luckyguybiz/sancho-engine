// Elbows and larger hearts (ADR 0012): a pose may name how far each elbow is bent; the bend goes with the pose, turns
// the hand and what it holds around the middle of the arm, and reaches the renderer beside the schema's fields. A
// heart shot may be larger, leave a trail, start at a point of the place and fly to one. A plan without any of this
// gives what it gave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, Episode, Vec3 } from '@sancho/schema';
import { evaluate, resolveEpisode, type EvalContext, type PoseLibrary, type RigMetrics, type Rules } from '../src/index.ts';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (v: Vec3): CFrame => [v[0], v[1], v[2], ...I] as unknown as CFrame;
const r6: RigMetrics = {
  torso_size: [2, 2, 1], head_size: [2, 1.2, 1], arm_size: [1, 2, 1], torso_rel: at([0, 3, 0]),
  rest: { Head: at([0, 1.5, 0]), 'Right Arm': at([1.5, 0, 0]), 'Left Arm': at([-1.5, 0, 0]), 'Right Leg': at([0.5, -2, 0]), 'Left Leg': at([-0.5, -2, 0]) },
};
const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;
const POSES: PoseLibrary = { rest: {}, bent: { relbow: 90 }, both: { relbow: 40, lelbow: 60 } };

function ctxOf(actors: Record<string, unknown>, shot: Record<string, unknown> = {}): EvalContext {
  const episode: Episode = {
    schema: 'sancho-episode/1', id: 't/elbows', fps: 30, start: 0, end: 4, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
    words: [{ i: 0, word: 'go', start: 0, end: 0.2 }], cast: { A: { role: 'a', outfit: 1 }, B: { role: 'a', outfit: 1 } },
    shots: [{ w: 0, at: [0, 0, 0, 0], actors, cam: { on: 'A', eye: [0, 4, 12], look: [0, 3, 0], fov: 40 }, ...shot }] as Episode['shots'],
  };
  return {
    episode, resolved: resolveEpisode(episode, RULES), poses: POSES, rigs: { a__1: r6 }, frame: { top: 0, head_target: 0.2, hero_target: 0.3 },
    whProps: { cup: { scale: 1, box_center: [0, 0, 0], box_size: [0.4, 0.4, 0.4], grip: null, hold: true } },
  };
}
const bendOf = (s: ReturnType<typeof evaluate>, id: string) => (s.actors.find((a) => a.id === id) as unknown as { bend?: Record<string, number> }).bend;
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

test('an elbow: the bend of the pose reaches the actor state, a pose without one leaves no field', () => {
  const s = evaluate(ctxOf({ A: { place: [0, 0, 0], pose: 'bent' }, B: { place: [6, 0, 0] } }), 0.5);
  assert.deepEqual(bendOf(s, 'A'), { 'Right Arm': 90, 'Left Arm': 0 });
  assert.equal(bendOf(s, 'B'), undefined, 'прямые руки не несут поля');
  assert.deepEqual(bendOf(evaluate(ctxOf({ A: { place: [0, 0, 0], pose: 'both' }, B: { place: [6, 0, 0] } }), 0.5), 'A'), { 'Right Arm': 40, 'Left Arm': 60 });
});

test('an elbow bends with the change of pose, on the curve of the action', () => {
  const ctx = ctxOf({ A: { place: [0, 0, 0], act: [{ t: 1, pose: 'bent', dur: 1, ease: 'linear' }] }, B: { place: [6, 0, 0] } });
  assert.equal(bendOf(evaluate(ctx, 0.5), 'A'), undefined);
  assert.ok(near(bendOf(evaluate(ctx, 1.5), 'A')!['Right Arm'], 45, 0.01), `на середине ${bendOf(evaluate(ctx, 1.5), 'A')!['Right Arm']}`);
  assert.equal(bendOf(evaluate(ctx, 2.5), 'A')!['Right Arm'], 90);
});

test('what the hand holds turns with the forearm: a quarter turn of the elbow brings it forward and up', () => {
  // the lens looks at B, so A is not turned to it and looks to -Z
  const held = (pose: string) => evaluate(ctxOf({ A: { place: [0, 0, 0], pose, props: [{ kind: 'cup', hand: 'Right' }] }, B: { place: [6, 0, 0] } }, { cam: { on: 'B', eye: [6, 4, 12], look: [6, 3, 0], fov: 40 } }), 0.5).props[0].cf;
  const straight = held('rest'), bent = held('bent');
  // the cup hangs 1.168 under the middle of the straight arm and 0.2 in front of it; the quarter turn at the middle
  // of the arm puts it 1.168 in front and 0.2 above
  assert.ok(near(bent[1] - straight[1], 1.168 + 0.2), `вверх на ${bent[1] - straight[1]}`);
  assert.ok(near(bent[2] - straight[2], -(1.168 - 0.2)), `вперёд на ${bent[2] - straight[2]}`);
  assert.ok(near(bent[0], straight[0]), 'вбок не уходит');
});

test('a heart shot: larger with size, a trail behind each, from a point of the place to a point', () => {
  const shot = (o: Record<string, unknown>) => evaluate(ctxOf({ A: { place: [0, 0, 0] }, B: { place: [8, 0, 0] } }, { fx: [{ type: 'heart_shot', t: 0, count: 1, flight: 1, ...o }] }), 0.5).fx[0].instances!;
  const plain = shot({ on: 'A', to: 'B' }), big = shot({ on: 'A', to: 'B', size: 3 }), tailed = shot({ on: 'A', to: 'B', trail: 3 });
  assert.equal(plain.length, 7, 'одно сердце это семь полос');
  assert.ok(near(big[0].size[1], plain[0].size[1] * 3), `втрое крупнее: ${big[0].size[1]} против ${plain[0].size[1]}`);
  // the heart is the same to the left and to the right of its middle: the middle of its bars by their width is its place
  const middle = (ps: typeof plain) => ps.reduce((x, p) => x + p.cf[0] * p.size[0], 0) / ps.reduce((x, p) => x + p.size[0], 0);
  assert.ok(near(middle(big), middle(plain)), `летит той же дорогой: ${middle(big)} против ${middle(plain)}`);
  assert.equal(tailed.length, 7 * 4, 'три сердца следа и само');
  assert.ok(tailed[0].size[1] < tailed.at(-1)!.size[1] && tailed[0].transparency > 0.5 && tailed.at(-1)!.transparency === 0, 'след мельче и бледнее');
  // from a point to a point: half way at half the flight (the arc lifts it)
  const p2p = shot({ at: [0, 3, 0], to: [10, 3, 0] });
  assert.equal(p2p.length, 7);
  const xs = p2p.map((p) => p.cf[0]);
  assert.ok(Math.min(...xs) > 4 && Math.max(...xs) < 6, `посередине пути: ${Math.min(...xs)}..${Math.max(...xs)}`);
  assert.equal(shot({ at: [0, 3, 0], to: 'nobody' }).length, 0, 'неизвестная цель: сердец нет');
});

test('hearts around a hero grow with size', () => {
  const cloud = (o: Record<string, unknown>) => evaluate(ctxOf({ A: { place: [0, 0, 0] }, B: { place: [8, 0, 0] } }, { fx: [{ type: 'hearts', on: 'A', t: 0, rate: 1, dur: 1, ...o }] }), 0.5).fx[0].instances!;
  assert.ok(near(cloud({ size: 2 })[0].size[1], cloud({})[0].size[1] * 2));
});
