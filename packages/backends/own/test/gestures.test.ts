// Gestures by themselves (ADR 0012, decision 39): the words of a take with their moments, what a speaker and a
// listener do, the author's actions over the automatic ones; the stage puts them into a plan and holds the rules of
// the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STYLES, boundPose, listenActs, mergeActs, speakActs, wordsOfTake } from '../src/gestures.ts';
import { Stage, takeKey } from '../src/stager.ts';

test('the words of a take: by the times of its letters, or spread by their length without them', () => {
  const text = 'No WAY!';
  const al = { characters: [...text], starts: [0, 0.1, 0.2, 0.5, 0.6, 0.7, 0.8], ends: [0.1, 0.2, 0.5, 0.6, 0.7, 0.8, 1.0] };
  assert.deepEqual(wordsOfTake(text, 1, al), [{ text: 'No', t0: 0, t1: 0.2 }, { text: 'WAY!', t0: 0.5, t1: 1 }]);
  const even = wordsOfTake('one three', 2, null);
  assert.equal(even.length, 2);
  assert.ok(even[0].t0 === 0 && even[1].t0 > even[0].t1 && even[1].t1 <= 2);
  // times of another text are not trusted
  assert.equal(wordsOfTake('other words', 2, al)[0].t0, 0);
});

test('a speaker: a pose at the first word, a jump and a strong pose on a word in capitals, the pose of a question, its own pose back', () => {
  const st = STYLES.commanding;
  const words = [{ text: 'You', t0: 0, t1: 0.2 }, { text: 'NEVER', t0: 0.3, t1: 0.7 }, { text: 'steal', t0: 0.8, t1: 1.1 }, { text: 'cake', t0: 1.2, t1: 1.5 }, { text: 'again.', t0: 1.6, t1: 2.0 }, { text: 'Deal?', t0: 2.3, t1: 2.7 }];
  const acts = speakActs(words, st, { base: 'rest', seed: 7, from: 0.1 });
  assert.ok(st.talk.includes(acts[0].pose!) && acts[0].t === 0.1, 'первая поза на первом слове');
  const never = acts.filter((a) => Math.abs(a.t - 0.4) < 1e-9);
  assert.ok(never.some((a) => st.strong.includes(a.pose ?? '')) && never.some((a) => a.lift === st.hop), 'слово заглавными: сильная поза и прыжок');
  assert.ok(acts.some((a) => Math.abs(a.t - 2.4) < 1e-9 && st.ask.includes(a.pose ?? '')), 'вопрос: поза вопроса');
  assert.deepEqual(acts[acts.length - 1], { t: 2.9, pose: 'rest', dur: 0.25 }, 'после реплики своя поза');
  // no stretch of the line longer than half a second without a motion of the body
  const moments = acts.map((a) => a.t).sort((p, q) => p - q);
  for (let i = 1; i < moments.length; i++) assert.ok(moments[i] - moments[i - 1] <= 0.61, `между движениями ${(moments[i] - moments[i - 1]).toFixed(2)} с`);
  // a body that holds its pose (it sits, it carries) only springs
  assert.ok(speakActs(words, st, { base: 'sit_ground', seed: 7, from: 0, poses: false }).every((a) => a.pose === undefined && a.lift !== undefined));
  // a line that is one question, said by a body that holds its pose: a spring, and no endless loop
  assert.deepEqual(speakActs([{ text: 'Me?', t0: 0, t1: 0.4 }, { text: 'Really', t0: 1.2, t1: 1.6 }], st, { base: 'sit_ground', seed: 1, from: 0, poses: false }).map((x) => x.t), [0, 0.4, 0.8, 1.2]);
  assert.ok(boundPose('sit_chair_tied') && boundPose('carry_front') && !boundPose('rest') && !boundPose(undefined));
});

test('a listener shifts its weight and answers the end of a line; nothing is added while it speaks itself', () => {
  const st = STYLES.calm, acts = listenActs(4, st, { base: 'rest', seed: 3, ends: [1.5], busy: [[2.4, 3.6]] });
  assert.ok(acts.filter((a) => a.pose !== undefined).length >= 2, 'перенос веса позами');
  assert.ok(acts.some((a) => Math.abs(a.t - 1.55) < 1e-9 && a.lift !== undefined), 'ответ на конец реплики');
  assert.ok(acts.every((a) => !(a.t >= 2.3 && a.t < 3.6)), 'пока говорит сам, ничего не добавлено');
  // the author's actions stay; the automatic ones next to them go
  const merged = mergeActs([{ t: 0.5, pose: 'point_up' }, { t: 2, walk: [[1, 1]] }], [{ t: 0.6, pose: 'shrug' }, { t: 1.2, pose: 'rest' }, { t: 2.1, lift: 0.2 }, { t: 3, lift: 0.2 }]);
  assert.deepEqual(merged.map((a) => a.t), [0.5, 1.2, 2, 3]);
});

test('the stage: gestures of the speaker by the take, a listener that answers, lines one after another and one over another', () => {
  const text = 'Stop RIGHT there!';
  const key = takeKey('v1', 'm', 0.5, 0.75, text), al = { characters: [...text], starts: [...text].map((_, i) => i * 0.1), ends: [...text].map((_, i) => (i + 1) * 0.1) };
  const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } }, speakers: { A: { color: '#fff', voice: 'v1' }, B: { color: '#000' } }, voice: { model: 'm' },
    take: (k) => (k === key ? { file: '/a.wav', seconds: 1.7, alignment: al } : null), gestures: { A: 'commanding', B: 'fidgety' }, lineAt: 0.1, breath: 0.15 });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0], pose: 'rest' }, B: { place: [4, 0, 180], pose: 'sit_ground' } });
  st.beat({ lens: 'medium', on: 'A', say: { who: 'A', text }, more: [{ who: 'B', text: 'Okay.' }, { who: 'A', text: 'Now!', over: 0.2 }] });
  const plan = st.plan() as { shots: { dur: number; actors: Record<string, { pose?: string; act?: { t: number; pose?: string; lift?: number }[] }> }[]; lines: { t: number; who: string; text: string }[] };
  // the first line at the stage's moment, the second when the first has ended, the third over the second
  assert.deepEqual(plan.lines.map((l) => [l.who, Math.round(l.t * 100) / 100]), [['A', 0.1], ['B', 1.92], ['A', 2.12]]);
  const a = plan.shots[0].actors.A.act!, b = plan.shots[0].actors.B.act!;
  assert.ok(a.some((x) => Math.abs(x.t - 0.6) < 1e-9 && x.lift === STYLES.commanding.hop), 'прыжок на слове RIGHT по времени букв дубля');
  assert.ok(a.some((x) => STYLES.commanding.talk.includes(x.pose ?? '')));
  assert.ok(b.length > 0 && b.every((x) => x.pose === undefined), 'кто сидит, позу не меняет: только пружинит');
  assert.ok(b.some((x) => x.t < 1.7), 'пока слушает, переносит вес');
  assert.equal(st.plan().shots instanceof Array, true);
  // the stage remembers the pose of before the gestures, not the last gesture
  st.beat({ lens: 'medium', on: 'A', dur: 1 });
  assert.equal((st.plan() as typeof plan).shots[1].actors.A.pose, 'rest');
});

test('the stage holds the rules of the shots: no face for a body in action, no second silent face, no more faces than their share', () => {
  const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 } }, speakers: { A: { color: '#fff' } }, rules: true });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] } });
  st.beat({ lens: 'face', on: 'A', say: { who: 'A', text: 'Hi!' } })
    .beat({ lens: 'face', on: 'A', dur: 0.8 })                                             // the second face in a row, silent
    .beat({ lens: 'close', on: 'A', say: { who: 'A', text: 'Run!' }, acts: { A: [{ t: 0, walk: [[5, 0]] }] } }) // a body in action
    .beat({ lens: 'face', on: 'A', dur: 2.4 })                                             // a face without a line longer than a second
    .beat({ lens: 'close', on: 'A', say: { who: 'A', text: 'Fine.' } });
  // (faces with lines one after another: past the share of the standard, 55% since 26 Nov 2026, every other one is a waist shot)
  for (let i = 0; i < 8; i++) st.beat({ lens: 'close', on: 'A', say: { who: 'A', text: 'Yes.' } });
  const rigs = (st.plan() as { shots: { cam: { rig: string } }[] }).shots.map((s) => s.cam.rig);
  assert.deepEqual(rigs.slice(0, 5), ['face', 'close', 'close', 'close', 'face'], 'лицо, затем три замены на план по пояс (риг close), затем лицо');
  assert.equal(st.notes.length >= 4, true);
  assert.match(st.notes[0], /план 2: объектив face заменён на medium: второе лицо подряд/);
  assert.match(st.notes[1], /план 3: .*действие тела/);
  assert.match(st.notes[2], /план 4: .*дольше секунды/);
  assert.ok(st.notes.some((n) => /больше доли стандарта/.test(n)), 'сверх доли лиц объектив тоже меняется');
  const faces = rigs.filter((r) => r === 'face').length;
  assert.ok(faces / rigs.length <= 0.55, `лиц ${faces} из ${rigs.length}`);
});

test('the air of a scene lives in the shots where the heroes do not fill the frame', () => {
  const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 } } });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] } }, 'day', { ambient: { kind: 'butterfly', count: 2 } });
  st.beat({ lens: 'wide', on: 'A', dur: 2 }).beat({ lens: 'face', on: 'A', dur: 1 });
  const shots = (st.plan() as { shots: { props?: { kind: string; to: number[]; dur: number }[] }[] }).shots;
  assert.deepEqual(shots[0].props?.map((p) => p.kind), ['butterfly', 'butterfly']);
  assert.ok(shots[0].props!.every((p) => p.to.length === 3 && p.dur === 2));
  assert.equal(shots[1].props, undefined);
});
