// The rule fidget of the standard: a body that only flips between two poses on its spot (the owner, 25 Nov 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poseFlips, worksOnSomething, type FidgetNorm } from '../src/fidget.ts';
import { norm } from '../src/standard.ts';

const N = norm('fidget') as unknown as FidgetNorm;
const flip = (a: string, b: string, t0: number, t1: number, step = 0.45) => { const out = []; for (let t = t0, k = 0; t < t1 - 0.05; t += step, k++) out.push({ t: Math.round(t * 100) / 100, pose: k % 2 ? b : a }); return out; };

test('a fidget: the same two poses back and forth on the spot', () => {
  // the beach, part 5, plan 1: dig, look_down, dig, look_down... every 0.45 s for the whole shot
  const part5 = [...flip('dig', 'look_down', 0, 2.7), { t: 0.05, turn: 3, dur: 0.72 }, { t: 0.1, lift: 0.07, dur: 0.63 }];
  const hit = poseFlips(part5 as never, 2.63, N);
  assert.equal(hit.length, 1);
  assert.deepEqual([hit[0].from, hit[0].a, hit[0].b, hit[0].flips], [0, 'dig', 'look_down', 5]);
  assert.ok(Math.abs(hit[0].to - 2.63) < 1e-9, 'до конца плана');
  // a gesture and back is acting, not a fidget: a pose, another, the first again
  assert.deepEqual(poseFlips([{ t: 0, pose: 'stand_smile' }, { t: 0.4, pose: 'point_side' }, { t: 0.9, pose: 'stand_smile' }] as never, 3, N), []);
  // three poses in turn are a sequence of an action
  assert.deepEqual(poseFlips([{ t: 0, pose: 'scoop' }, { t: 0.5, pose: 'carry' }, { t: 1, pose: 'pat' }, { t: 1.5, pose: 'scoop' }, { t: 2, pose: 'carry' }, { t: 2.5, pose: 'pat' }] as never, 3, N), []);
  // a hand that goes to a thing meanwhile is the work itself (the act reach, ADR 0015)
  assert.deepEqual(poseFlips([...flip('dig', 'look_down', 0, 2.7), { t: 0.6, reach: [1, 0.5, -1], dur: 1 }] as never, 2.63, N), []);
  // slow changes (a pose held for a second and more) are poses, not a flicker
  assert.deepEqual(poseFlips(flip('a', 'b', 0, 6, 1.2) as never, 6, N), []);
  // who walks meanwhile swings by the way: its steps are the action
  assert.deepEqual(poseFlips([...flip('swim_a', 'swim_b', 0, 3), { t: 0, walk: [[5, 5]], dur: 3 }] as never, 3, N), []);
  // a fidget in the second half of a shot only
  const late = poseFlips([{ t: 0, pose: 'stand_smile' }, ...flip('hands_up_small', 'stand_neutral', 1.5, 3.5, 0.5)] as never, 3.5, N);
  assert.deepEqual(late.map((f) => [f.from, f.a, f.b]), [[1.5, 'hands_up_small', 'stand_neutral']]);
});

test('the loop of a listener: the body keeps coming back to its base with other poses between', () => {
  // gestures.ts listenActs, the manner `loop`: a pose, the base, another pose, the base... every 0.65 s
  const loop = ['arms_crossed', 'stand_neutral', 'hands_on_hips', 'stand_neutral', 'head_tilt_curious', 'stand_neutral'].map((pose, k) => ({ t: Math.round((0.1 + k * 0.65) * 100) / 100, pose }));
  assert.deepEqual(poseFlips(loop as never, 4.2, N), [], 'without the lines of the body the rule is as it was: A, B, A, C is not two poses');
  const hit = poseFlips(loop as never, 4.2, N, []);
  assert.equal(hit.length, 1);
  assert.deepEqual([hit[0].from, hit[0].a, hit[0].flips, hit[0].others], [0.1, 'stand_neutral', 5, ['arms_crossed', 'hands_on_hips', 'head_tilt_curious']]);
  // the body speaks through the shot: the gestures of its words with the base between them are acting
  assert.deepEqual(poseFlips(loop as never, 4.2, N, [[0, 4.2]]), []);
  // it speaks first and listens after: only the silent part is the loop
  const half = poseFlips(loop as never, 4.2, N, [[0, 1.2]]);
  assert.deepEqual(half.map((f) => [f.from, f.a, f.flips]), [[1.4, 'stand_neutral', 3]]);
  // the manner `react`: one pose after a line and back to the base, then it stands
  assert.deepEqual(poseFlips([{ t: 0.9, pose: 'head_tilt_curious' }, { t: 1.8, pose: 'stand_neutral' }] as never, 4, N, []), []);
  // two poses back and forth are told as before, once, also with the lines given
  const two = poseFlips(['dig', 'look_down', 'dig', 'look_down', 'dig'].map((pose, k) => ({ t: k * 0.45, pose })) as never, 2.5, N, []);
  assert.deepEqual(two.map((f) => [f.a, f.b, f.flips, f.others]), [['dig', 'look_down', 4, undefined]]);
  // three poses in turn are a sequence of an action, with the lines given too
  assert.deepEqual(poseFlips([{ t: 0, pose: 'scoop' }, { t: 0.5, pose: 'carry' }, { t: 1, pose: 'pat' }, { t: 1.5, pose: 'scoop' }, { t: 2, pose: 'carry' }, { t: 2.5, pose: 'pat' }] as never, 3, N, []), []);
});

test('a work shown is not a fidget: a tool in the hand with its effect, or a thing that travels within reach', () => {
  const f = { from: 0, to: 2.6, a: 'dig', b: 'look_down', flips: 5 };
  const place = [48, 8];
  const crumbs = [{ t: 0.2, on: 'JJ' }, { t: 0.95, on: 'JJ' }];
  // the owner's shot: sand crumbs at the hero and a castle that pops up beside him, empty hands: a fidget
  assert.equal(worksOnSomething('JJ', place, f, crumbs, [{ at: [52.5, 0, 7.5], t0: 1 }], N.reach), false, 'частицы и появившийся замок, руки пустые');
  assert.equal(worksOnSomething('JJ', place, f, [], [{ at: [52.5, 0, 7.5] }], N.reach, true), false, 'инструмент в руке, но ничего не летит');
  assert.equal(worksOnSomething('JJ', place, f, crumbs, [], N.reach, true), true, 'лопата в руке и песок от неё');
  assert.equal(worksOnSomething('JJ', place, f, [{ t: 0.5, at: [48.5, 0.2, 7] }], [], N.reach, true), true, 'инструмент и частицы у тела');
  assert.equal(worksOnSomething('JJ', place, f, [{ t: 0.5, at: [90, 0, -60] }], [], N.reach, true), false, 'эффект далеко');
  assert.equal(worksOnSomething('JJ', place, f, [{ t: 5, on: 'JJ' }], [], N.reach, true), false, 'эффект не в это время');
  assert.equal(worksOnSomething('JJ', place, f, [], [{ at: [48, 1, 8], to: [50, 0, 9], tm: 0.8, dur: 0.4 }], N.reach), true, 'предмет движется у рук');
  assert.equal(worksOnSomething('JJ', place, f, [], [{ at: [90, 1, 8], to: [95, 0, 9], tm: 0.8, dur: 0.4 }], N.reach), false, 'предмет движется далеко');
});
