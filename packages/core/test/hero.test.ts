// The hero of a shot and the split of a shot (coordinator, 14 Nov): pure functions of the core.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ResolvedShot, SceneState, Word } from '@sancho/schema';
import { heroesOf, heroOf, isGroupShot, keyActors, keyTime, splitShot, splitTimes, shotLabel } from '../src/index.ts';

const shot = (o: Partial<ResolvedShot> = {}): ResolvedShot => ({
  w: 0, at: [0, 0, 0, 0], t0: 10, t1: 10.8,
  actors: {
    A: { place: [0, 0, 0], act: [{ t: 0.06, pose: 'wave_hi' }] },
    B: { place: [2, 0, 0], act: [{ t: 0.4, pose: 'arms_up', dur: 0.2 }], props: [{ kind: 'cup', t0: 0.5 }] },
    C: { place: [4, 0, 0], act: [{ t: 0.4, pose: 'flinch' }] },
  },
  fx: [{ type: 'poof', on: 'B', t: 0.4 }],
  cam: { rig: 'wide', on: 'A', group: true, punch: 0.06, punch_t: 0.4, punch_cut: true, shake: 0.5, shake_t: 0.4, whip_deg: 30, whip_dur: 0.1 },
  ...o,
}) as ResolvedShot;

/** a frame with the lens at the origin and the heads at the given distances */
const frame = (d: Record<string, number>): SceneState => ({
  camera: { cf: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], fovY: 70 },
  actors: Object.entries(d).map(([id, z]) => ({ id, visible: true, parts: { Head: [0, 0, -z, 1, 0, 0, 0, 1, 0, 0, 0, 1] } })),
}) as unknown as SceneState;

test('a group shot is one that asked for the group or a hand camera on more than one actor', () => {
  assert.ok(isGroupShot(shot()));
  assert.ok(isGroupShot(shot({ cam: { on: 'A', eye: [0, 5, -10], look: [0, 3, 0] } })));
  assert.ok(!isGroupShot(shot({ cam: { on: 'A', rig: 'medium' } })));
  assert.ok(!isGroupShot(shot({ actors: { A: {} }, cam: { on: 'A', eye: [0, 5, -10], look: [0, 3, 0] } })));
});

test('the key word is the punch, else the shake; the actors on it start an action within 50 ms of it', () => {
  assert.equal(keyTime(shot()), 0.4);
  assert.equal(keyTime(shot({ cam: { on: 'A', rig: 'wide', shake_t: 0.2 } })), 0.2);
  assert.deepEqual(keyActors(shot()), ['B', 'C']);
  assert.deepEqual(keyActors(shot({ cam: { on: 'A', rig: 'wide' } })), []);
});

test('the hero: the camera subject on the key word, else the nearest actor on it, else the nearest participant', () => {
  // A is the subject but not on the key word: B and C are, C nearer the lens
  assert.deepEqual(heroesOf(shot(), frame({ A: 5, B: 9, C: 7 })), ['C', 'B']);
  assert.equal(heroOf(shot(), frame({ A: 5, B: 9, C: 7 })), 'C');
  // the subject on the key word keeps it
  assert.deepEqual(heroesOf(shot({ cam: { ...shot().cam, on: 'B' } }), frame({ A: 5, B: 9, C: 7 })), ['B', 'C']);
  // nobody on the key word: the nearest participant
  assert.deepEqual(heroesOf(shot({ cam: { on: 'A', rig: 'wide', group: true } }), frame({ A: 6, B: 4, C: 7 })), ['B']);
  // a shot of one subject is judged by it
  assert.deepEqual(heroesOf(shot({ cam: { on: 'A', rig: 'medium', punch_t: 0.4 } }), frame({ A: 9, B: 4, C: 3 })), ['A']);
});

test('a split keeps the staging continuous and moves the inner times of the second part', () => {
  const s = shot();
  const before = JSON.stringify(s);
  const [a, b] = splitShot(s, 0.34, 7);
  assert.equal(JSON.stringify(s), before, 'the shot passed in is not changed');
  assert.deepEqual([a.t0, a.t1, b.t0, b.t1], [10, 10.34, 10.34, 10.8]);
  assert.deepEqual([a.n, a.part, a.establish, b.n, b.part, b.establish], [7, 'a', true, 7, 'b', false]);
  // the second part continues every action where the first stops
  assert.deepEqual(b.actors.A.act!.map((x) => x.t), [-0.28]);
  assert.deepEqual(b.actors.B.act!.map((x) => x.t), [0.06]);
  assert.equal(b.actors.B.props![0].t0, 0.16);
  assert.equal(b.fx![0].t, 0.06);
  // the key word falls in the second part: its punch and shake move there, the first part has none, and the second
  // starts on a cut, not a whip
  assert.equal(b.cam.punch_t, 0.06); assert.equal(b.cam.shake_t, 0.06);
  assert.equal(a.cam.punch, undefined); assert.equal(a.cam.shake, undefined); assert.equal(a.cam.whip_deg, 30);
  assert.equal(b.cam.whip_deg, undefined);
  assert.deepEqual([shotLabel(a, 7), shotLabel(b, 8), shotLabel(shot(), 3)], ['7a', '7b', '4']);
});

test('a split lands near a word: the key word first, then the others from the middle out, both parts long enough', () => {
  const words: Word[] = [{ i: 0, word: 'one', start: 20.06, end: 20.3 }, { i: 1, word: 'two', start: 20.32, end: 20.5 }, { i: 2, word: 'three', start: 20.46, end: 20.7 }, { i: 3, word: 'four', start: 20.7, end: 20.8 }];
  // clip from 10 s: the shot covers 10 to 10.8 of the clip, the key word (punch) at 0.46 inside it
  const s = shot({ cam: { ...shot().cam, punch_t: 0.46 } });
  const ts = splitTimes(s, words, 10, 0.06);
  assert.equal(ts[0], 0.4, 'the key word, less the lead');
  assert.ok(ts.every((t) => t >= 0.25 && t <= 0.55), 'both parts at least 0.25 s');
  assert.ok(!ts.includes(0), 'never at the very start');
  // a shot too short for two parts of 0.25 s is never split
  assert.deepEqual(splitTimes(shot({ t1: 10.45 }), words, 10, 0.06), []);
});
