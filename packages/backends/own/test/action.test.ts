// A run cut into short shots that ride beside the runner (the owner after video 10, 2 Dec 2026: «намного хуже, чем в
// референсе»; the reference's chase cuts every 0.4-0.6 s from behind, the side and the front).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_LENSES, ACTION_PIECE, LIVELY_STEP_LOOK, Stage, WINDUP, punchy } from '../src/stager.ts';
import { heldLens, holdTrack, RIDE_LAG } from '../src/lens-hold.ts';

const stage = (o: Record<string, unknown> = {}) => {
  const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } }, ...o } as never);
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] }, B: { place: [6, 0, 180] } });
  return st;
};
type Shot = { dur: number; cam: Record<string, unknown> };

test('a run of two seconds is four shots of half a second, from behind, the side and the front, riding beside the runner', () => {
  const st = stage();
  st.beat({ lens: 'wide', on: 'A', dur: 2, acts: { A: [{ t: 0, walk: [[0, -20]], gait: 'run', dur: 2 }] } } as never);
  const shots = (st.plan() as { shots: Shot[] }).shots;
  assert.equal(shots.length, 4, shots.map((s) => s.dur).join(' '));
  for (const s of shots) assert.ok(Math.abs(s.dur - ACTION_PIECE) < 0.05, `кусок ${s.dur}`);
  assert.equal(shots[0].cam.rig, 'wide', 'первый кусок: ракурс бита');
  for (const [i, s] of shots.slice(1).entries()) { assert.equal(s.cam.track, true, 'камера едет рядом'); assert.equal(s.cam.on, 'A'); void ACTION_LENSES[i]; }
  assert.ok(new Set(shots.slice(1).map((s) => `${s.cam.rig}${s.cam.az}`)).size === 3, 'три разных ракурса');
});

test('a short run, a walk and a beat that says cut: false are not cut; action: false keeps the run whole', () => {
  const one = (acts: unknown[], b: Record<string, unknown> = {}, o: Record<string, unknown> = {}) => { const st = stage(o); st.beat({ lens: 'wide', on: 'A', dur: 2, acts: { A: acts }, ...b } as never); return (st.plan() as { shots: Shot[] }).shots.length; };
  assert.equal(one([{ t: 0, walk: [[0, -5]], gait: 'run', dur: 0.8 }]), 1, 'короткий бег');
  assert.equal(one([{ t: 0, walk: [[0, -5]], dur: 2 }]), 1, 'шаг');
  assert.equal(one([{ t: 0, walk: [[0, -20]], gait: 'run', dur: 2 }], { cut: false }), 1);
  assert.equal(one([{ t: 0, walk: [[0, -20]], gait: 'run', dur: 2 }], {}, { action: false }), 1);
});

test('the riding lens: the eye goes with the runner at once, without a dead zone', () => {
  const samples = Array.from({ length: 31 }, (_, i) => ({ u: i / 30, at: [i / 30 * 8, 0, 0] as [number, number, number] }));
  const off = holdTrack(samples, { dead: 0, lag: RIDE_LAG })(0.5);
  assert.ok(off[0] > 2, `едет: ${off[0]}`);
  const l = heldLens([0, 5, 10], [0, 4, 0], off, 0, 0, true);
  assert.ok(Math.abs(l.eye[0] - off[0]) < 1e-9 && Math.abs(l.look[0] - off[0]) < 1e-9);
});

test('a lively body: a strong pose takes a crouch before it and goes past its mark; the run of the reference look leans and swings wide', () => {
  const acts = punchy([{ t: 1, pose: 'scared_hands_up', dur: 0.2 }, { t: 2, pose: 'shrug', dur: 0.2 }, { t: 3, pose: 'cheer_arms_up' }, { t: 3.1, lift: 0.5, dur: 0.3 }] as { t: number; pose?: string; lift?: number; dur?: number; ease?: string }[]);
  assert.deepEqual(acts[0], { t: 1 - WINDUP.dur, lift: WINDUP.lift, dur: WINDUP.dur, ease: 'linear' }, 'замах перед испугом');
  assert.equal(acts.find((a) => a.pose === 'scared_hands_up')!.ease, 'pop', 'перелёт');
  assert.equal(acts.find((a) => a.pose === 'shrug')!.ease, undefined, 'обычная поза как была');
  assert.equal(acts.filter((a) => a.lift === WINDUP.lift).length, 1, 'у ликования свой прыжок рядом: без приседа');
  const st = stage({ steps: { look: 'reference' } });
  st.beat({ lens: 'wide', on: 'A', dur: 1 } as never);
  assert.deepEqual((st.plan() as { steps: unknown }).steps, { look: LIVELY_STEP_LOOK });
  const plain = stage({ steps: { look: 'reference' }, body: 'plain' });
  plain.beat({ lens: 'wide', on: 'A', dur: 1 } as never);
  assert.deepEqual((plain.plan() as { steps: unknown }).steps, { look: 'reference' });
  assert.ok(LIVELY_STEP_LOOK.run.lean >= 20 && LIVELY_STEP_LOOK.run.arms >= 60);
});
