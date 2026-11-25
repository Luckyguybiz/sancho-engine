// The rule midstride of the standard: a body frozen in the pose of a step (note 142 of the owner, 25 Nov 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, R6Part, Vec3 } from '@sancho/schema';
import { heldStrides, strideSample, type StrideNorm, type StrideSample } from '../src/stride-held.ts';
import { norm } from '../src/standard.ts';

const N = norm('midstride') as unknown as StrideNorm;
const at = (x: number, y: number, z: number): CFrame => [x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const half: Partial<Record<R6Part, Vec3>> = { Torso: [1, 1, 0.5], 'Right Leg': [0.5, 1, 0.5], 'Left Leg': [0.5, 1, 0.5] };
/** a body that faces -Z with its legs straight down, the right foot `reach` studs ahead of the left */
const body = (reach: number, o: { torso?: CFrame; legs?: [CFrame, CFrame] } = {}) => ({
  id: 'JJ', visible: true, scale: 1, root: at(0, 3, 0), face: 'happy',
  parts: { Torso: o.torso ?? at(0, 3, 0), 'Right Leg': o.legs?.[0] ?? at(0.5, 1, -reach / 2), 'Left Leg': o.legs?.[1] ?? at(-0.5, 1, reach / 2) },
}) as never;

test('the reach of a step: feet apart along the facing in lengths of the leg; a body that lies or sits has none', () => {
  assert.equal(strideSample(body(0), half)!.apart, 0);
  assert.ok(Math.abs(strideSample(body(1.4), half)!.apart - 0.7) < 1e-9, 'ступни врозь на 1,4 стада при ноге в 2 стада');
  // feet apart to the sides (a wide stance) are not a step
  assert.equal(strideSample(body(0, { legs: [at(1.2, 1, 0), at(-1.2, 1, 0)] }), half)!.apart, 0);
  // a kick held: one foot far before the body, the other under it (no foot behind): not a step
  assert.equal(strideSample(body(0, { legs: [at(0.5, 1, -1.6), at(-0.5, 1, 0)] }), half)!.apart, 0);
  // the torso on its back: its up looks along the ground
  assert.equal(strideSample(body(1.4, { torso: [0, 0.5, 0, 1, 0, 0, 0, 0, 1, 0, -1, 0] }), half), null);
  // who sits: both thighs lie forward
  const thigh: CFrame = [0.5, 2, -1, 1, 0, 0, 0, 0, 1, 0, -1, 0];
  assert.equal(strideSample(body(0, { legs: [thigh, [-0.5, 2, -1, ...thigh.slice(3)] as never] }), half), null);
  assert.equal(strideSample({ ...(body(1.4) as object), visible: false } as never, half), null);
});

test('a stride held: feet apart, going nowhere, legs not swinging, longer than the norm', () => {
  const fps = 30;
  const run = (k: number): StrideSample => ({ apart: Math.abs(Math.sin(k * 0.7)) * 1.3, at: [k * 0.3, 0] });   // 9 studs a second
  const stand = (x: number, apart = 1.28): StrideSample => ({ apart, at: [x, 0] });
  // the shot of note 142: a run to the old end of the shot, then 0.5 s in the pose of the run
  const grown = [...Array.from({ length: 40 }, (_, k) => run(k)), ...Array.from({ length: 15 }, () => stand(12))];
  const hit = heldStrides(grown, fps, N);
  assert.equal(hit.length, 1);
  assert.ok(Math.abs(hit[0].from - 41 / fps) < 1e-9 && Math.abs(hit[0].len - 14 / fps) < 1e-9, 'первый кадр остановки ещё считается движением');
  assert.ok(Math.abs(hit[0].apart - 1.28) < 1e-9);
  // the way goes on to the end of the shot: nothing
  assert.deepEqual(heldStrides(Array.from({ length: 55 }, (_, k) => run(k)), fps, N), []);
  // a stop shorter than the norm (the last step before a cut): nothing
  assert.deepEqual(heldStrides([...Array.from({ length: 40 }, (_, k) => run(k)), ...Array.from({ length: 11 }, () => stand(12))], fps, N), []);
  // a run on the spot swings its legs: nothing; a stand with the feet together: nothing
  assert.deepEqual(heldStrides(Array.from({ length: 60 }, (_, k) => ({ apart: Math.abs(Math.sin(k * 0.7)) * 1.3, at: [0, 0] as [number, number] })), fps, N), []);
  assert.deepEqual(heldStrides(Array.from({ length: 60 }, () => stand(0, 0.1)), fps, N), []);
  // a whole shot held in the pose of a step, from its first frame
  assert.deepEqual(heldStrides(Array.from({ length: 30 }, () => stand(0, 0.75)), fps, N).map((h) => [h.from, h.len]), [[0, 1]]);
  // out of sight in the middle: two short runs do not add up
  const gap = [...Array.from({ length: 10 }, () => stand(0)), null, ...Array.from({ length: 10 }, () => stand(0))];
  assert.deepEqual(heldStrides(gap, fps, N), []);
});
