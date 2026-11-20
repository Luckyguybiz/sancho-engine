// A second angle inside a shot (ADR 0012, decision 42): a shot cut in two keeps what was going on (a walk, a pose, a
// thing in flight, an effect that lasts), and the stage cuts a long shot with a line by itself, on a word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actorAt, cutBreaks, splitShot, type PlanShot } from '../src/split.ts';
import { Stage, takeKey } from '../src/stager.ts';
import { norm } from '../src/standard.ts';

test('an actor from a moment of its shot on: it starts as the shot started it, every action keeps its own beginning', () => {
  const spec = { place: [0, 0, 180], pose: 'rest', face: 'calm', props: [{ kind: 'cake' }],
    act: [{ t: 0, walk: [[10, 0]], gait: 'run', dur: 2 }, { t: 0.5, pose: 'cheer', dur: 0.2 }, { t: 0.8, face: 'joy' }, { t: 0.9, lift: 0.3, dur: 0.3 }, { t: 1.4, pose: 'point', dur: 0.2 }, { t: 1.6, face: 'shout' }] };
  const a = actorAt(spec, 1) as { place: number[]; pose: string; face: string; props: unknown[]; act: Record<string, unknown>[] };
  // the engine plays an action by its age: the walk that began a second before the part is a second old at its start,
  // so the body is where the walk has brought it, on the same foot, and the jump under way is the same jump
  assert.deepEqual([a.place, a.pose, a.face, a.props], [[0, 0, 180], 'rest', 'calm', [{ kind: 'cake' }]]);
  assert.deepEqual(a.act, [{ t: -1, walk: [[10, 0]], gait: 'run', dur: 2 }, { t: -0.5, pose: 'cheer', dur: 0.2 }, { t: -0.2, face: 'joy' }, { t: -0.1, lift: 0.3, dur: 0.3 }, { t: 0.4, pose: 'point', dur: 0.2 }, { t: 0.6, face: 'shout' }]);
  assert.deepEqual(actorAt({ place: [1, 2, 0, 7.5], face: 'calm' }, 1), { place: [1, 2, 0, 7.5], face: 'calm' });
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
  // the first part is the shot as it was, only shorter; in the second the walk keeps its own beginning
  assert.deepEqual(a.actors, shot.actors);
  assert.deepEqual(b.actors.A, { place: [0, 0, 0], face: 'calm', act: [{ t: -0.8, walk: [[0, -6]] }] });
  assert.deepEqual(b.actors.B, { place: [3, 0, 0], pose: 'rest', face: 'calm' });
  // an effect is its particles by their age: one begun before the cut goes on with its own beginning (its particles
  // may still be in the air), a later one comes later by the cut
  assert.deepEqual(b.fx, [{ type: 'poof', on: 'A', t: -0.8 }, { type: 'hearts', on: 'A', t: -1, dur: 3, rate: 4 }, { type: 'dust', on: 'A', t: 1 }]);
  assert.deepEqual(splitShot({ ...shot, fx: [{ type: 'poof', on: 'A', t: 0.1 }], dur: 9 }, 6, {})[1].fx, undefined, 'давно кончившийся эффект во второй кусок не идёт');
  // the things: one that stands, one whose time is over (gone), one in flight (from where it is, the rest of its
  // time), one that has landed (where it landed), one whose time has not come
  assert.deepEqual(b.props, [{ kind: 'carpet', at: [0, 0, 0] }, { kind: 'lid', at: [2, 2, 0], to: [4, 0, 0], tm: 0, dur: 1, arc: 0.5 }, { kind: 'clod', at: [2, 0, 0] }, { kind: 'late', at: [0, 0, 0], t0: 1 }]);
  assert.throws(() => splitShot(shot, 3, {}), /разрез плана/);
  // a flight goes on over a cut as it was; an entrance does not
  const flight: PlanShot = { dur: 3, cam: {}, actors: { A: { place: [0, 0, 0], act: [{ t: 1, lift: 2.4, dur: 0.6 }] }, B: { place: [0, 0, 0], act: [{ t: 2, enter: [[5, 0]] }] } } };
  assert.deepEqual([cutBreaks(flight, 1.3), cutBreaks(flight, 2.3)], [false, true]);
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
  // who walked walks on with the same walk: it began before the second part
  const walker = cut.shots[1].actors.B;
  assert.ok(walker.place[1] === 0 && walker.act?.some((a) => a.walk !== undefined && a.t < 0));
  // the beat's own word: never cut, or cut where and how it says
  assert.equal(run({ rules: true }, { cut: false }).shots.length, 1);
  const named = run({}, { cut: { at: 1, lens: 'side', on: 'B' } });
  assert.deepEqual(named.shots.map((s) => [s.dur, s.cam.on]), [[1, 'A'], [named.shots[1].dur, 'B']]);
  assert.ok(Math.abs(named.shots[0].dur + named.shots[1].dur - cut.shots[0].dur - cut.shots[1].dur) < 1e-6, 'длина плана от разреза не меняется');
});
