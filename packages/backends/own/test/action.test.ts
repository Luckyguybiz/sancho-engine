// A run cut into short shots that ride beside the runner (the owner after video 10, 2 Dec 2026: «намного хуже, чем в
// референсе»; the reference's chase cuts every 0.4-0.6 s from behind, the side and the front).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_LENSES, ACTION_PIECE, LIVELY_STEP_LOOK, STRONG_DUR, Stage, WINDUP, punchy, startle } from '../src/stager.ts';
import { STYLES, listenActs, speakActs } from '../src/gestures.ts';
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
  const st = stage({ steps: { look: 'reference' }, manner: 'calm' });
  st.beat({ lens: 'wide', on: 'A', dur: 1 } as never);
  assert.deepEqual((st.plan() as { steps: unknown }).steps, { look: LIVELY_STEP_LOOK });
  // purpose (the default since 3 Dec 2026): the same run without the look back
  const still = stage({ steps: { look: 'reference' } });
  still.beat({ lens: 'wide', on: 'A', dur: 1 } as never);
  const { lookBack: _, ...run } = LIVELY_STEP_LOOK.run!;
  assert.deepEqual((still.plan() as { steps: unknown }).steps, { look: { ...LIVELY_STEP_LOOK, run } });
  const plain = stage({ steps: { look: 'reference' }, body: 'plain' });
  plain.beat({ lens: 'wide', on: 'A', dur: 1 } as never);
  assert.deepEqual((plain.plan() as { steps: unknown }).steps, { look: 'reference' });
  assert.ok(LIVELY_STEP_LOOK.run.lean >= 20 && LIVELY_STEP_LOOK.run.arms >= 60);
});

test('moves that mean something are fast; a body at rest stays at rest', () => {
  // a fright jolts the whole body fast and past its mark, then it stands as it stood
  const j = startle([{ t: 1, face: 'fear' }, { t: 2, face: 'joy' }] as { t: number; face?: string; pose?: string; dur?: number; ease?: string }[], 'rest', 3);
  const jolt = j.find((x) => x.pose === 'jolt_startle')!;
  assert.ok(jolt && jolt.t === 1 && jolt.dur === STRONG_DUR && jolt.ease === 'pop');
  assert.ok(j.some((x) => x.pose === 'rest' && Math.abs(x.t - 1.6) < 1e-9), 'потом стоит как стоял');
  assert.equal(j.filter((x) => x.pose).length, 2, 'радость без вздрога');
  // a fright held on (fear after fear) and a second fright within JOLT_EVERY: no jolt; the face before the shot counts
  assert.equal(startle([{ t: 1, face: 'fear' }, { t: 1.5, face: 'joy' }, { t: 2.5, face: 'fear' }] as { t: number; face?: string; pose?: string }[], 'rest', 6).filter((x) => x.pose === 'jolt_startle').length, 1, 'не чаще раза в 3 с');
  assert.equal(startle([{ t: 1, face: 'fear' }] as { t: number; face?: string; pose?: string }[], 'rest', 3, { face: 'surprise' }).filter((x) => x.pose === 'jolt_startle').length, 0, 'испуг после испуга');
  assert.equal(startle([{ t: 1, face: 'fear' }] as { t: number; face?: string; pose?: string }[], 'rest', 3, { since: 1.5 }).filter((x) => x.pose === 'jolt_startle').length, 0, 'с прошлого вздрога 2,5 с: рано');
  // a pose of its own near the fright: no jolt over it
  assert.ok(!startle([{ t: 1, face: 'fear' }, { t: 1.1, pose: 'scared_hands_up' }] as { t: number; face?: string; pose?: string }[], 'rest', 3).some((x) => x.pose === 'jolt_startle'));
  // a strong pose comes in STRONG_DUR
  assert.equal(punchy([{ t: 1, pose: 'scream_arms_up', dur: 0.3 }] as { t: number; pose?: string; dur?: number }[]).find((x) => x.pose)!.dur, STRONG_DUR);
  // the calm manner: a «!» is a strong pose when the hands have rested, never a hop; a listener answers fast
  const words = [{ text: 'Hello', t0: 0, t1: 0.3 }, { text: 'there', t0: 0.4, t1: 0.7 }, { text: 'RUN!', t0: 1.6, t1: 2 }, { text: 'now!', t0: 2.1, t1: 2.4 }];
  const acts = speakActs(words, STYLES.plain, { base: 'rest', seed: 1, from: 0, calm: true });
  assert.ok(acts.some((a) => STYLES.plain.strong.includes(a.pose ?? '') && a.t === 1.6), 'удар слова');
  assert.ok(!acts.some((a) => a.lift !== undefined && a.t > 2), 'на «now!» без прыжка');
  // one jump a line in the calm manner, on a shout of three letters and more (c07, c25 of video 9)
  const shout = (text: string) => speakActs(text.split(' ').map((x, i) => ({ text: x, t0: i * 0.3, t1: i * 0.3 + 0.25 })), STYLES.plain, { base: 'rest', seed: 1, from: 0, calm: true }).filter((a) => a.lift !== undefined).length;
  assert.equal(shout('JJ! Get back here! That potion was EXPENSIVE!'), 1);
  assert.equal(shout('Seriously?! Even the ICE CREAM guy?!'), 1);
  assert.equal(shout('JJ! Come here!'), 0, 'имя не крик');
  const heard = listenActs(6, STYLES.plain, { base: 'rest', seed: 3, ends: [2], mode: 'react', calm: true });
  assert.ok(heard.length >= 1 && heard.every((a) => a.lift === undefined) && heard.some((a) => a.dur === 0.18 && a.ease === 'pop'), JSON.stringify(heard));
});

test('a long line of one speaker is cut to the listener, a full shot of both and back; a villager without lines is no listener', async () => {
  const { Stage: S } = await import('../src/stager.ts');
  const make = (o: Record<string, unknown> = {}, beat: Record<string, unknown> = {}) => {
    const st = new S({ id: 't', cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 }, V: { role: 'v', outfit: 1 } }, speakers: { A: { color: '#fff', voice: 'va' }, B: { color: '#000', voice: 'vb' }, V: { color: '#888', voice: 'vv' } }, voice: { model: 'm' }, take: (key: string) => ({ file: '/t.wav', seconds: key.includes('Hi') ? 1 : 5.4 }), ...o } as never);
    // the villager stands nearer than B, but has no voice of its own
    st.scene([0, 0, 0, 0], { A: { place: [0, 0, 90] }, B: { place: [6, 0, -90] }, V: { place: [2, 3, 0] } });
    // (B has talked before; the villager V has a voice but no line in this stage: no listener)
    st.beat({ lens: 'medium', on: 'B', say: { who: 'B', text: 'Hi.' } } as never);
    st.beat({ lens: 'medium', on: 'A', say: { who: 'A', text: 'This is a very long line that goes on and on and on.' }, ...beat } as never);
    return { shots: (st.plan() as { shots: { cam: Record<string, unknown> }[] }).shots.slice(1) };
  };
  const shots = make().shots;
  assert.ok(shots.length >= 3, `разрезан: ${shots.length}`);
  assert.equal(shots[1].cam.on, 'B', 'лицо слушателя B, не жителя');
  assert.ok(shots[1].cam.eye && (shots[1].cam.alt as { eye?: unknown }).eye, 'с другой стороной про запас');
  assert.equal(shots[2].cam.on, 'A', 'общий план');
  assert.ok(shots.slice(1).every((s) => s.cam.talk === shots[1].cam.talk), 'одна группа');
  assert.equal(make({ intercut: false }).shots.length, 1, 'выключено');
  assert.equal(make({}, { cut: false }).shots.length, 1, 'cut: false в бите');
});
