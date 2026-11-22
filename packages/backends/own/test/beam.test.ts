// A beam of sun through a window (ADR 0012, decision 51): the field `beam` of a shot made into the beam of the light
// of a moment (where it comes from, the point of the floor at that moment in the world, its patch, strength and
// colour), its creep as a thing of the place moves, its time in the shot, the words for a wrong field, and the second
// angle of a cut shot that goes on with the creep where it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEAM_COLOR, BEAM_SIZE, beamAt, beamErrors } from '../src/beam.ts';
import { splitShot } from '../src/split.ts';

const near = (a: readonly number[], b: readonly number[], eps = 1e-3) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < eps);

test('a beam: the place of the shot moves and turns it into the world, defaults for its patch', () => {
  const b = beamAt({ from: [-30, 16, -10], at: [5, 0, -10] }, [-750, 0, -750, 0], 0.5)!;
  assert.ok(near(b.from, [-780, 16, -760]) && near(b.to, [-745, 0, -760]), JSON.stringify(b));
  assert.equal(b.size, BEAM_SIZE);
  assert.equal(b.power, 1);
  assert.deepEqual(b.color, BEAM_COLOR);
  // a place turned a quarter: the point of the place [1, 0, 0] goes where the core puts a prop of that place
  const t = beamAt({ from: [0, 10, 0], at: [1, 0, 0], size: 2, power: 0.5, color: [255, 255, 255] }, [10, 2, 10, 90], 0)!;
  assert.ok(near(t.to, [10, 2, 9]), `поворот места: ${t.to}`);
  assert.ok(near(t.from, [10, 12, 10]));
  assert.equal(t.size, 2);
  assert.equal(t.power, 0.5);
});

test('a beam creeps as a thing of the place moves, and shows only in its time', () => {
  const b = { from: [-30, 16, -10], at: [0, 0, 0], to: [10, 0, 0], tm: 1, dur: 2, ease: 'linear' };
  assert.ok(near(beamAt(b, [0, 0, 0], 0.5)!.to, [0, 0, 0]), 'до начала стоит');
  assert.ok(near(beamAt(b, [0, 0, 0], 2)!.to, [5, 0, 0]), 'на середине пути');
  assert.ok(near(beamAt(b, [0, 0, 0], 9)!.to, [10, 0, 0]), 'после пути там, куда шёл');
  assert.ok(beamAt(b, [0, 0, 0], 2.7)!.to[0] > beamAt(b, [0, 0, 0], 2.6)!.to[0], 'ползёт вперёд');
  assert.equal(beamAt({ ...b, t0: 1 }, [0, 0, 0], 0.5), null, 'ещё не время');
  assert.equal(beamAt({ ...b, t1: 1 }, [0, 0, 0], 1), null, 'уже ушёл');
  // the same moment gives the same beam (no clock, no chance)
  assert.deepEqual(beamAt(b, [3, 0, 4, 30], 1.7), beamAt(b, [3, 0, 4, 30], 1.7));
});

test('a wrong beam is told in words before anything is drawn', () => {
  assert.deepEqual(beamErrors({ from: [-30, 16, -10], at: [0, 0, 0], to: [5, 0, 0], dur: 2, ease: 'linear', size: 3 }), []);
  assert.match(beamErrors({ at: [0, 0, 0] }).join(), /beam\.from/);
  assert.match(beamErrors({ from: [0, 1], at: [0, 0, 0] }).join(), /beam\.from: точка/);
  assert.match(beamErrors({ from: [0, 1, 2], at: [0, 0, 0], size: 0 }).join(), /beam\.size/);
  assert.match(beamErrors({ from: [0, 1, 2], at: [0, 0, 0], ease: 'bounce' }).join(), /beam\.ease/);
  assert.match(beamErrors({ from: [0, 1, 2], at: [0, 0, 0], colour: [1, 2, 3] }).join(), /beam\.colour: такого поля нет/);
  assert.match(beamErrors('луч').join(), /ожидался объект/);
});

test('a shot cut in two: the second angle goes on with the creep of the beam from where it was', () => {
  const shot = { dur: 4, actors: { A: { place: [0, 0, 0] } }, cam: { on: 'A' }, beam: { from: [-30, 16, -10], at: [0, 0, 0], to: [8, 0, 0], tm: 1, dur: 2, ease: 'linear' } };
  const [a, b] = splitShot(shot, 2, { on: 'A', rig: 'close' });
  assert.deepEqual(a.beam, shot.beam, 'первый кусок как был');
  const place = [0, 0, 0];
  // the moment 2.5 of the whole shot is the moment 0.5 of its second part
  assert.ok(near(beamAt(b.beam as never, place, 0.5)!.to, beamAt(shot.beam, place, 2.5)!.to), `${JSON.stringify(b.beam)}`);
  const [, c] = splitShot(shot, 3.5, { on: 'A' });
  assert.deepEqual((c.beam as { at: number[] }).at, [8, 0, 0], 'путь кончился до разреза: луч стоит в конце');
  const [, d] = splitShot({ ...shot, beam: { ...shot.beam, t1: 1.5 } }, 2, { on: 'A' });
  assert.equal(d.beam, undefined, 'луч ушёл до разреза: во втором куске его нет');
  const [, e] = splitShot({ dur: 4, actors: { A: { place: [0, 0, 0] } }, cam: { on: 'A' } }, 2, { on: 'A' });
  assert.equal('beam' in e, false, 'план без луча');
});

test('the stager hands the beam of a beat to its shot; a beat without one has none', async () => {
  const { Stage } = await import('../src/stager.ts');
  const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 } }, speakers: { A: { color: '#fff' } } });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0], pose: 'rest', face: 'calm' } }, 'blocky-pink');
  const beam = { from: [-46, 26, -16], at: [-2, 0, -13.75], to: [6, 0, -13.75], tm: 0, dur: 1.5, ease: 'linear' };
  st.step('1').beat({ lens: 'wide', on: 'A', dur: 1.5, beam, cut: false }).beat({ lens: 'close', on: 'A', dur: 1, cut: false });
  const plan = st.plan({ music: [] }) as { shots: { beam?: unknown }[] };
  assert.deepEqual(plan.shots[0].beam, beam);
  assert.equal(plan.shots[1].beam, undefined, 'луч принадлежит своему плану');
});
