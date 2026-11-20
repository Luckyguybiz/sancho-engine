// A second angle inside a shot (ADR 0012, decision 42): a shot cut in two keeps what was going on (a walk, a pose, a
// thing in flight, an effect that lasts), and the stage cuts a long shot with a line by itself, on a word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actorAt, cutBreaks, splitShot, type PlanShot } from '../src/split.ts';
import { Stage, takeKey } from '../src/stager.ts';
import { norm } from '../src/standard.ts';

test('an actor at a moment of its shot: where its walk has brought it, its pose and face, what is left to do', () => {
  const spec = { place: [0, 0, 180], pose: 'rest', face: 'calm', props: [{ kind: 'cake' }],
    act: [{ t: 0, walk: [[10, 0]], gait: 'run', dur: 2 }, { t: 0.5, pose: 'cheer', dur: 0.2 }, { t: 0.8, face: 'joy' }, { t: 0.9, lift: 0.3, dur: 0.3 }, { t: 1.4, pose: 'point', dur: 0.2 }, { t: 1.6, face: 'shout' }] };
  const a = actorAt(spec, 1, 3) as { place: number[]; pose: string; face: string; props: unknown[]; act: Record<string, unknown>[] };
  // half of the time of the walk: half of its way, facing the way it goes (+X: yaw -90); the pose and the face taken
  assert.deepEqual(a.place, [5, 0, -90]);
  assert.deepEqual([a.pose, a.face], ['cheer', 'joy']);
  assert.deepEqual(a.props, [{ kind: 'cake' }], 'что держит, то и держит');
  // the rest of the walk in the rest of its time; the jump under way is dropped; later actions by that much earlier
  assert.deepEqual(a.act, [{ t: 0, walk: [[10, 0]], gait: 'run', dur: 1 }, { t: 0.4, pose: 'point', dur: 0.2 }, { t: 0.6, face: 'shout' }]);
  // a walk over a corner: the point passed is not walked again; a walk without a length lasts to the end of its shot
  const b = actorAt({ place: [0, 0, 0], act: [{ t: 0, walk: [[4, 0], [4, 4]] }] }, 3, 4) as { place: number[]; act: Record<string, unknown>[] };
  assert.deepEqual(b.place, [4, 2, 180]);
  assert.deepEqual(b.act, [{ t: 0, walk: [[4, 4]], dur: 1 }]);
  // a walk that has ended leaves the actor at its end; a move under way goes on by its share; the height stays
  const c = actorAt({ place: [0, 0, 0, 7.5], act: [{ t: 0, walk: [[2, 0]], dur: 0.5 }, { t: 1, move: [4, 0, 90], dur: 2 }] }, 2, 4) as { place: number[]; act: Record<string, unknown>[] };
  assert.deepEqual(c.place, [4, 0, -45, 7.5]);
  assert.deepEqual(c.act, [{ t: 0, move: [2, 0, 45], dur: 1 }]);
});

test('a shot cut in two: the first part shorter, the second with the rest of the things, the effects and the lens given', () => {
  const shot: PlanShot = { dur: 3, at: [0, 0, 0, 0], light: 'day', cam: { on: 'A', rig: 'wide' },
    actors: { A: { place: [0, 0, 0], face: 'calm', act: [{ t: 0.2, walk: [[0, -6]] }] }, B: { place: [3, 0, 0], pose: 'rest', face: 'calm' } },
    fx: [{ type: 'poof', on: 'A', t: 0.2 }, { type: 'hearts', on: 'A', t: 0, dur: 3, rate: 4 }, { type: 'dust', on: 'A', t: 2 }],
    props: [{ kind: 'carpet', at: [0, 0, 0] }, { kind: 'note', at: [1, 0, 0], t0: 0.2, t1: 0.9 }, { kind: 'lid', at: [0, 0, 0], to: [4, 0, 0], tm: 0, dur: 2, arc: 2 }, { kind: 'clod', at: [0, 0, 0], to: [2, 0, 0], tm: 0.1, dur: 0.5 }, { kind: 'late', at: [0, 0, 0], t0: 2 }] };
  const [a, b] = splitShot(shot, 1, { on: 'B', rig: 'close' });
  assert.deepEqual([a.dur, b.dur], [1, 2]);
  assert.deepEqual([a.cam, b.cam], [{ on: 'A', rig: 'wide' }, { on: 'B', rig: 'close' }]);
  assert.deepEqual([b.at, b.light], [[0, 0, 0, 0], 'day']);
  // the walk that lasts to the end of its shot keeps its pace in the first part, and goes on in the second
  assert.deepEqual((a.actors.A.act as Record<string, unknown>[])[0], { t: 0.2, walk: [[0, -6]], dur: 2.8 });
  const walker = b.actors.A as { place: number[]; act: Record<string, unknown>[] };
  assert.ok(Math.abs(walker.place[1] - -6 * (0.8 / 2.8)) < 1e-3 && walker.place[2] === 0);
  assert.deepEqual(walker.act, [{ t: 0, walk: [[0, -6]], dur: 2 }]);
  assert.deepEqual(b.actors.B, { place: [3, 0, 0], pose: 'rest', face: 'calm' });
  // the effect at a moment stays in its part, the one that lasts goes on, the later one comes later by the cut
  assert.deepEqual(b.fx, [{ type: 'hearts', on: 'A', t: 0, dur: 2, rate: 4 }, { type: 'dust', on: 'A', t: 1 }]);
  // the things: one that stands, one whose time is over (gone), one in flight (from where it is, the rest of its
  // time), one that has landed (where it landed), one whose time has not come
  assert.deepEqual(b.props, [{ kind: 'carpet', at: [0, 0, 0] }, { kind: 'lid', at: [2, 2, 0], to: [4, 0, 0], tm: 0, dur: 1, arc: 0.5 }, { kind: 'clod', at: [2, 0, 0] }, { kind: 'late', at: [0, 0, 0], t0: 1 }]);
  assert.throws(() => splitShot(shot, 3, {}), /разрез плана/);
  // a cut inside a flight of a body would show a jump
  const flight: PlanShot = { dur: 3, cam: {}, actors: { A: { place: [0, 0, 0], act: [{ t: 1, lift: 2.4, dur: 0.6 }, { t: 2.2, lift: 0.3, dur: 0.3 }] } } };
  assert.deepEqual([cutBreaks(flight, 1.3), cutBreaks(flight, 0.5), cutBreaks(flight, 2.3)], [true, false, false]);
});

test('the stage cuts a long shot with a line by itself: on a word, by another lens, on the grid of frames', () => {
  const text = 'One two three four five six seven eight.', key = takeKey('voiceA', 'model', 0.5, 0.75, text), limit = norm('split').max;
  const stage = (o: object) => new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } }, speakers: { A: { color: '#fff', voice: 'voiceA' } }, voice: { model: 'model' },
    take: (k) => (k === key ? { file: '/takes/a.wav', seconds: 4 } : null), ...o });
  type Plan = { shots: { dur: number; cam: { on: string; rig: string }; actors: Record<string, { place: number[]; act?: { t: number; walk?: unknown }[] }> }[]; lines: { t: number }[]; _notes?: string[] };
  const run = (o: object, beat: object = {}) => {
    const st = stage(o).scene([0, 0, 0, 0], { A: { place: [0, 0, 180] }, B: { place: [3, 0, 180] } });
    st.beat({ lens: 'full', on: 'A', say: { who: 'A', text }, acts: { B: [{ t: 0, walk: [[3, 8]], dur: 4 }] }, ...beat });
    return st.plan() as Plan;
  };
  // without the rules: one shot as long as its line
  assert.equal(run({}).shots.length, 1);
  // with them: a shot longer than the standard lets is two shots, each not longer, the second by a nearer lens
  const cut = run({ rules: true });
  assert.equal(cut.shots.length, 2);
  assert.ok(cut.shots.every((s) => s.dur <= limit + 1e-6 && s.dur >= norm('split').piece && Math.abs(s.dur * 30 - Math.round(s.dur * 30)) < 1e-6));
  assert.deepEqual(cut.shots.map((s) => [s.cam.rig, s.cam.on]), [['medium', 'A'], ['close', 'A']], 'общий план, затем средний на говорящем');
  assert.equal(cut.lines.length, 1, 'реплика одна и звучит через склейку');
  assert.match(cut._notes![0], /разрезан/);
  // who walked walks on from where the cut found it
  const walker = cut.shots[1].actors.B;
  assert.ok(walker.place[1] > 2 && walker.place[1] < 6 && walker.act?.some((a) => a.walk !== undefined && a.t === 0));
  // the beat's own word: never cut, or cut where and how it says
  assert.equal(run({ rules: true }, { cut: false }).shots.length, 1);
  const named = run({}, { cut: { at: 1, lens: 'side', on: 'B' } });
  assert.deepEqual(named.shots.map((s) => [s.dur, s.cam.on]), [[1, 'A'], [named.shots[1].dur, 'B']]);
  assert.ok(Math.abs(named.shots[0].dur + named.shots[1].dur - cut.shots[0].dur - cut.shots[1].dur) < 1e-6, 'длина плана от разреза не меняется');
});
