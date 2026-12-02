// The stager, the measure of motion and the reader of a voice take (ADR 0012, decisions 29-31).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Stage, takeKey } from '../src/stager.ts';
import { norm } from '../src/standard.ts';
import { MOTION_GOALS, motionMisses, motionStats } from '../src/motion-metric.ts';
import { loudnessSteps, readWavMono } from '../src/wav.ts';

test('the stager: a lens from a recipe that moves, a stage that remembers, a line as long as its take', () => {
  const key = takeKey('voiceA', 'model', 0.5, 0.75, 'Hello there!');
  const st = new Stage({ id: 't', action: false, intercut: false, cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } }, speakers: { A: { color: '#fff', voice: 'voiceA' }, B: { color: '#000', voice: 'voiceB' } },
    voice: { model: 'model' }, take: (k) => (k === key ? { file: '/takes/a.wav', seconds: 2.4 } : null), lens: 'alive' });
  st.scene([10, 0, 20, 0], { A: { place: [0, 0, 0], pose: 'rest', face: 'calm' }, B: { place: [4, 0, 180] } }, 'sunset');
  st.step('1').beat({ lens: 'wide', on: 'A', dur: 2, acts: { A: [{ t: 0.2, walk: [[0, -6], [5, -6]], gait: 'run' }, { t: 1.5, pose: 'cheer', dur: 0.2 }, { t: 1.6, face: 'joy' }] } })
    .beat({ lens: 'close', on: 'A', cast: [], say: { who: 'A', text: 'Hello there!' } })
    .beat({ lens: 'face', on: 'B', cast: [], say: { who: 'B', text: 'No.' }, move: 'still' });
  const plan = st.plan({ music: [] }) as { shots: { dur: number; at: number[]; light?: string; cam: Record<string, unknown>; actors: Record<string, { place: number[]; pose?: string; face?: string; act?: unknown[] }> }[]; lines: { t: number; who: string; voice?: string }[]; steps?: boolean; life?: unknown };
  assert.equal(plan.shots.length, 3);
  // a recipe's lens: a rig round the hero, never the engine's own framing, moving by default
  assert.deepEqual([plan.shots[0].cam.rig, plan.shots[0].cam.auto, plan.shots[0].cam.on], ['wide', false, 'A']);
  assert.ok((plan.shots[0].cam.push as number) > 0 && plan.shots[2].cam.push === undefined && plan.shots[2].cam.orbit === undefined);
  assert.equal(plan.shots[0].light, 'sunset');
  // after the walk the hero stands where it ended, facing the way it went (+X: yaw -90), in its last pose and face
  assert.deepEqual(plan.shots[1].actors.A.place, [5, -6, -90]);
  assert.deepEqual([plan.shots[1].actors.A.pose, plan.shots[1].actors.A.face], ['cheer', 'joy']);
  assert.deepEqual(Object.keys(plan.shots[1].actors), ['A'], 'cast: [] is the hero alone');
  // the line with a take: its file, and the shot lasts the take plus a breath; the line without one is wanted
  assert.equal(plan.lines[0].voice, '/takes/a.wav');
  // ... rounded up to a whole count of frames of the grid (30 a second): a cut stands on the same moment at any rate
  assert.ok(plan.shots[1].dur >= 0.15 + 2.4 + 0.3 - 1e-9 && plan.shots[1].dur < 0.15 + 2.4 + 0.3 + 1 / 30);
  for (const s of plan.shots) assert.ok(Math.abs(s.dur * 30 - Math.round(s.dur * 30)) < 1e-9, `длина плана ${s.dur} не по сетке кадров`);
  assert.equal(plan.lines[1].voice, undefined);
  assert.deepEqual(st.wanted.map((w) => [w.voice, w.text]), [['voiceB', 'No.']]);
  assert.ok(plan.steps === true);
  assert.deepEqual(plan.life, { breath: 0, sway: 0, look: 0 }, 'purpose: the eyes blink and the mouth speaks, nothing else');
  assert.throws(() => st.beat({ lens: 'close', on: 'Nobody' }), /нет на сцене/);
});

test('the stager: who walks is never shot from straight above; what an actor wears goes into the plan', () => {
  const st = new Stage({ id: 't', action: false, cast: { A: { role: 'a', outfit: 1 } } });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0], wear: [{ kind: 'bowtie', part: 'Torso', at: [0, 0.3, -0.4], scale: 0.08 }] } });
  const go = { A: [{ t: 0, walk: [[5, 0]], gait: 'run' }] };
  assert.throws(() => st.beat({ lens: 'top', on: 'A', acts: go }), /строго сверху/);
  assert.throws(() => st.beat({ lens: 'point', on: 'A', eye: [0, 30, 3], look: [0, 0, 0], acts: go }), /строго сверху/);
  // a high lens at an angle, and a top lens over who stands, are fine
  st.beat({ lens: 'high', on: 'A', acts: go }).beat({ lens: 'top', on: 'A' }).beat({ lens: 'point', on: 'A', eye: [0, 12, 14], look: [0, 0, 0], acts: { A: [{ t: 0, walk: [[9, 0]] }] } });
  const plan = st.plan() as { shots: { actors: Record<string, { wear?: { kind: string }[] }> }[] };
  assert.equal(plan.shots.length, 3);
  assert.deepEqual(plan.shots[0].actors.A.wear?.map((w) => w.kind), ['bowtie']);
});

test('the stager: a counter at the top of the frame; a length the beat names goes to the grid of frames', () => {
  const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 } } });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] } });
  st.beat({ lens: 'close', on: 'A', dur: 1.01, tag: [[0.2, 0.9, 'HIDING SPOT #1', '#ffe14d']] }).beat({ lens: 'close', on: 'A', dur: 0.75 });
  const plan = st.plan() as { shots: { dur: number }[]; captions: Record<string, unknown>[] };
  assert.deepEqual(plan.shots.map((s) => Math.round(s.dur * 30)), [30, 23]);
  assert.ok(Math.abs(st.seconds - 53 / 30) < 1e-9, 'время сцены это сумма кадров, а не округлённых секунд');
  assert.deepEqual(plan.captions, [{ t0: 0.2, t1: 0.9, text: 'HIDING SPOT #1', color: '#ffe14d', at: 'top' }]);
});

test('the stager: a title over a black screen names the colour of the frame under it', () => {
  const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 } } });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] } });
  st.beat({ lens: 'close', on: 'A', dur: 2, title: [[0, 2, 'CHOMP', '#ff5555', '#000000'], [0.5, 1, 'plain']] });
  const plan = st.plan() as { captions: Record<string, unknown>[] };
  assert.deepEqual(plan.captions, [{ t0: 0, t1: 2, text: 'CHOMP', color: '#ff5555', back: '#000000' }, { t0: 0.5, t1: 1, text: 'plain', color: '#ffffff' }]);
});

test('the stager: a lively lens: every motion times a factor, a push that also turns round the hero by turns', () => {
  const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 } }, motion: 1.5, swing: 10, lens: 'alive' });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] } });
  st.beat({ lens: 'close', on: 'A', dur: 1 }).beat({ lens: 'close', on: 'A', dur: 1, amount: 0.2 }).beat({ lens: 'medium', on: 'A', dur: 1 }).beat({ lens: 'close', on: 'A', dur: 1, cam: { orbit: 0 } });
  const cams = (st.plan() as { shots: { cam: Record<string, number> }[] }).shots.map((s) => s.cam);
  assert.ok(Math.abs(cams[0].push - 0.12 * 1.5) < 1e-9 && cams[0].orbit === 10, 'рецепт: наезд в полтора раза сильнее и поворот');
  assert.ok(Math.abs(cams[1].push - 0.3) < 1e-9 && cams[1].orbit === -10, 'своя величина плана тоже умножается, поворот в другую сторону');
  assert.ok(Math.abs(Math.abs(cams[2].orbit) - 24) < 1e-9, 'облёт рецепта умножается, второго поворота нет');
  assert.equal(cams[3].orbit, 0, 'план может снять поворот сам (объектив у стены)');
});

test('the stager: the props a scene keeps, a badge at the top of the frame', () => {
  const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 } } });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] } }).keep([{ kind: 'plug', at: [1, 0, 1] }]);
  st.beat({ lens: 'close', on: 'A', dur: 1 }).beat({ lens: 'close', on: 'A', dur: 1, props: [{ kind: 'cake', at: [0, 0, 0] }] }).beat({ lens: 'close', on: 'A', dur: 2, bare: true, badge: [[0.5, 1.5, 'WEDDING AT SUNSET', 0.8]] });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] } }).beat({ lens: 'close', on: 'A', dur: 1 });
  const plan = st.plan() as { shots: { props?: { kind: string }[] }[]; captions: Record<string, unknown>[] };
  assert.deepEqual(plan.shots.map((s) => (s.props ?? []).map((p) => p.kind)), [['plug'], ['plug', 'cake'], [], []], 'свои предметы у сцены, без них у вставки, новая сцена начинает с пустого');
  assert.deepEqual(plan.captions, [{ t0: 2.5, t1: 3.5, text: 'WEDDING AT SUNSET', color: '#ffff55', at: 'top', icon: 'sun', sun: 0.8 }]);
});

test('the stager: a tight dialogue: a shot as long as its line, a cut before the last sound, a badge that stays over a cut', () => {
  const k = (t: string) => takeKey('voiceA', 'model', 0.5, 0.75, t), takes: Record<string, number> = { [k('One two three.')]: 2.0, [k('Four!')]: 0.6 };
  const run = (o: object) => {
    const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 } }, speakers: { A: { color: '#fff', voice: 'voiceA' } }, voice: { model: 'model' }, take: (key) => (takes[key] ? { file: `/takes/${key}.wav`, seconds: takes[key] } : null), ...o });
    st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] } });
    st.beat({ lens: 'wide', on: 'A', say: { who: 'A', text: 'One two three.' }, badge: [[0.5, 99, 'SOON', 0.5]] }).beat({ lens: 'wide', on: 'A', say: { who: 'A', text: 'Four!' }, badge: [[0, 99, 'SOON', 0.5]] })
      .beat({ lens: 'wide', on: 'A', dur: 1, badge: [[0.2, 0.8, 'LATER', 0.2]] });
    return st.plan() as { shots: { dur: number }[]; lines: { t: number }[]; captions: { t0: number; t1: number; text: string }[] };
  };
  const loose = run({}), tight = run({ breath: -0.1, lineAt: 0.1, tight: true }), near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-6, `${x} не ${y}`);
  // by default a shot holds its line and a breath, and a short line does not make a shot shorter than its lens holds it
  near(loose.shots[0].dur, 74 / 30);
  assert.ok(loose.shots[1].dur >= 1.6);
  // tight: the cut comes 0.1 s before the line ends, a short line is a short shot (not under 0.7 s)
  near(tight.shots[0].dur, 2.0);
  near(tight.shots[1].dur, 0.7);
  // the next line waits for the last sound of the line before it: one voice never says two words at once
  near(tight.lines[0].t, 0.1);
  near(tight.lines[1].t, 2.12);
  assert.ok(tight.lines[1].t >= tight.lines[0].t + 2.0);
  // the same badge over the next shot is one badge (it does not blink at the cut) and ends with its last shot
  assert.deepEqual(tight.captions.map((c) => [c.t0, c.t1, c.text]), [[0.5, 2.7, 'SOON'], [2.9, 3.5, 'LATER']]);
});

test('the stager: a face under the end of a line of the shot before it is a face with a voice', () => {
  const key = takeKey('voiceA', 'model', 0.5, 0.75, 'A long line that goes on.');
  const run = (heardOver: boolean) => {
    const st = new Stage({ id: 't', rules: true, cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } }, speakers: { A: { color: '#fff', voice: 'voiceA' } }, voice: { model: 'model' },
      take: (k) => (k === key ? { file: '/takes/a.wav', seconds: 3 } : null) });
    st.scene([0, 0, 0, 0], { A: { place: [0, 0, 180] }, B: { place: [3, 0, 180] } });
    // the line is 3 s long; its shot is cut after 1.2 s (or holds it whole), then the face of who listens for 1.5 s
    st.beat({ lens: 'medium', on: 'A', cast: [], dur: heardOver ? 1.2 : 3.4, cut: false, say: { who: 'A', text: 'A long line that goes on.' } }).beat({ lens: 'face', on: 'B', cast: [], dur: 1.5 });
    return st.plan() as { shots: { cam: { rig: string } }[]; _notes?: string[] };
  };
  // under the rest of the line the face stays a face; in silence a face longer than a second is opened to a medium shot
  assert.equal(run(true).shots[1].cam.rig, 'face');
  assert.equal(run(false).shots[1].cam.rig, 'close');
  assert.match(run(false)._notes!.join(' '), /лицо без реплики дольше секунды/);
});

test('the stager: the effects of the map with the sounds of the game, the air of a scene, a step that goes on over a cut, a shout broken off', () => {
  const keyOf = (t: string) => takeKey('voiceA', 'model', 0.5, 0.75, t), takes: Record<string, number> = { [keyOf('Out of the WAY!')]: 2.0, [keyOf('Oof!')]: 0.5 };
  const st = new Stage({ id: 't', action: false, cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } }, speakers: { A: { color: '#55ff55', voice: 'voiceA' } }, voice: { model: 'model' },
    take: (k) => (takes[k] ? { file: `/takes/${k}.wav`, seconds: takes[k] } : null), sound: (name) => `/game/${name}.ogg` });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, -90], face: 'calm' }, B: { place: [20, 5, 90], pose: 'eat_bite', face: 'joy', props: [{ kind: 'cake_slice', hand: 'Right' }] } }, 'day', { ground: 'oak_planks', ambient: { fx: { type: 'petals', rate: 6 } } });
  st.beat({ lens: 'wide', on: 'A', dur: 2, say: { who: 'A', text: 'Out of the WAY!', t: 0.1 }, more: [{ who: 'A', text: 'Oof!', t: 1.2 }], acts: { A: [{ t: 0, walk: [[12, 0]], gait: 'run', dur: 2 }] } })
    // the next shot: the same run goes on; the other one jumps high and its face turns to fear
    .beat({ lens: 'full', on: 'A', dur: 1.5, acts: { A: [{ t: 0, walk: [[24, 0]], gait: 'run', dur: 1.5 }], B: [{ t: 0.2, lift: 2.4, dur: 0.6 }, { t: 0.3, face: 'fear' }] } })
    .beat({ lens: 'face', on: 'A', cast: [], dur: 1, effects: false, acts: { A: [{ t: 0.1, lift: 0.6, dur: 0.3 }, { t: 0.5, lift: 3, dur: 0.4 }] } });
  type Fx = { type: string; key?: string; on?: string; t: number; tex?: string; seed?: number; dur?: number };
  const plan = st.plan({ cues: [] }) as { shots: { fx?: Fx[]; cam: { push?: number }; actors: Record<string, { place: number[]; act?: { t: number; walk?: unknown; lift?: number; dur?: number }[] }> }[]; lines: { text: string; t: number; stop?: number }[]; audio: { cues: { t: number; file: string }[] } };
  const fx = (i: number) => (plan.shots[i].fx ?? []).map((f) => `${f.key ?? '-'}:${f.type}:${f.on}`);
  // the run raises the floor of the scene (planks), who stands eating takes a bite, the air of the scene is the game's petals
  assert.deepEqual(fx(0), ['air:petals:A', 'run:crumbs:A', 'run:kick:A', 'eat:eat:B']);
  assert.ok(plan.shots[0].fx!.filter((f) => f.key === 'run').every((f) => f.tex === 'oak_planks') && new Set(plan.shots[0].fx!.map((f) => f.seed)).size === 4, 'у каждого эффекта свой номер');
  // a high jump lands with dust and the game's sound of a fall; fear throws its drops; the sounds lie where the game's do
  assert.ok(fx(1).includes('land:land:B') && fx(1).includes('face fear:sweat:B'));
  assert.ok(plan.audio.cues.some((c) => c.file === '/game/random/eat1.ogg') && plan.audio.cues.some((c) => c.file === '/game/damage/fallsmall.ogg' && Math.abs(c.t - 2.8) < 1e-6));
  // the run of the second shot began before it and behind where the stage has the runner: it comes in at its pace
  const run = plan.shots[1].actors.A.act!.find((x) => x.walk !== undefined)!;
  assert.ok(run.t < 0 && Math.abs(run.t + 0.3) < 1e-6 && Math.abs(run.dur! - 1.8) < 1e-6 && plan.shots[1].actors.A.place[0] < 12 && plan.shots[1].actors.A.place[0] >= 10, JSON.stringify(plan.shots[1].actors.A));
  // one voice never says two words at once: the shout is broken off where the same voice says its next line
  assert.deepEqual(plan.lines.map((l) => [l.text, l.t, l.stop]), [['Out of the WAY!', 0.1, 1.1], ['Oof!', 1.2, undefined]]);
  // a shot of a face: no effects of the map when the beat says so, its hero's small jump kept low, a flight left as it is, a short push
  assert.deepEqual(fx(2), ['air:petals:A'], 'без эффектов карты; воздух сцены остаётся');
  assert.deepEqual(plan.shots[2].actors.A.act!.filter((x) => x.lift !== undefined).map((x) => x.lift), [norm('headroom').face, 3]);
  assert.ok((plan.shots[2].cam.push ?? 0) <= norm('headroom').push + 1e-9);
});

test('the measure of motion: cuts, the lengths of shots, the still stretches, what misses the goals', () => {
  // four frames a second: a cut every 1.5 s over a moving picture, then two seconds of nothing
  const diffs: number[] = [];
  for (let i = 0; i < 48; i++) diffs.push(i % 6 === 5 ? 60 : 12);
  for (let i = 0; i < 8; i++) diffs.push(0.2);
  const m = motionStats(diffs);
  assert.equal(m.cuts, 8);
  assert.deepEqual([m.shotLen.median, m.diff.p50], [1.5, 12]);
  assert.deepEqual([m.stillRuns, m.longestStill[0]], [1, [12.25, 2]]);
  // one still stretch in fourteen seconds is more than one a minute; the rest holds
  assert.deepEqual(motionMisses(m).map((x) => x.split(' ')[0]), ['неподвижных']);
  assert.deepEqual(motionMisses(motionStats(diffs.slice(0, 48))), []);
  const dull = motionStats(Array.from({ length: 240 }, (_, i) => (i % 16 === 15 ? 60 : 3)));
  const miss = motionMisses(dull);
  assert.ok(miss.some((x) => x.includes('склеек')) && miss.some((x) => x.includes('медиана плана')) && miss.some((x) => x.includes('изменение кадра')), miss.join('; '));
  assert.equal(MOTION_GOALS.diffP50, 10);
});

test('a voice take: its samples and its loudness step by step', () => {
  const rate = 8000, n = rate, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  // silent first half, a loud tone in the second
  for (let i = n / 2; i < n; i++) b.writeInt16LE(Math.round(20000 * Math.sin(i * 0.3)), 44 + i * 2);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wav-')), file = path.join(dir, 'a.wav');
  try {
    fs.writeFileSync(file, b);
    const w = readWavMono(file), loud = loudnessSteps(w, 0.1);
    assert.deepEqual([w.rate, w.x.length, loud.length], [rate, n, 10]);
    assert.ok(loud.slice(0, 5).every((v) => v < 0.01) && loud.slice(5).every((v) => v > 0.9));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('hands on each other (decision 53): a thing given from hand to hand, a touch, a push; the bodies come near and turn to each other', () => {
  const st = new Stage({ id: 't', cast: { A: { role: 'a' }, B: { role: 'b' } }, sound: (n) => (n === 'random/pop' ? '/game/pop.ogg' : null) });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0], pose: 'rest', props: [{ kind: 'bread', hand: 'Left', scale: 0.16 }] }, B: { place: [0, -8, 0], pose: 'rest' } });
  st.beat({ lens: 'medium', on: 'A', dur: 2, touch: { kind: 'give', who: 'A', to: 'B', at: 1.2 } }).beat({ lens: 'medium', on: 'B', dur: 1 });
  st.beat({ lens: 'medium', on: 'B', dur: 2, touch: [{ kind: 'touch', who: 'B', to: 'A', at: 0.4 }] });
  const plan = st.plan() as { shots: { actors: Record<string, { place: number[]; props?: Record<string, unknown>[]; act?: Record<string, unknown>[] }> }[]; audio: { cues: { t: number; file: string }[] } };
  const [give, after] = plan.shots, a = give.actors.A, b = give.actors.B;
  // A goes up to B (a step: 8 studs away, the handshake's 2.6 wanted) and both reach out with the right hand
  assert.ok(a.act!.some((x) => Array.isArray(x.walk) && Math.abs((x.walk as number[])[1] + 5.4) < 1e-6), JSON.stringify(a.act));
  assert.ok(a.act!.some((x) => x.pose === 'hold_out_r' && Math.abs((x.t as number) - 0.85) < 1e-6) && b.act!.some((x) => x.pose === 'hold_out_r'));
  // the thing leaves A's hand (taken in the right one to give it) at the moment it comes into B's
  assert.deepEqual(a.props, [{ kind: 'bread', hand: 'Right', scale: 0.16, t1: 1.2 }]);
  assert.deepEqual(b.props, [{ kind: 'bread', hand: 'Right', scale: 0.16, t0: 1.2 }]);
  assert.deepEqual(plan.audio.cues.map((c) => [c.t, c.file]), [[1.2, '/game/pop.ogg']]);
  // B draws the thing to itself the moment it has it: a thing in a hand held out stands up before the face of who
  // took it (the sheet «было / стало», item 12: an envelope over Mikey's face 0.4 s)
  const reach = b.act!.find((x) => x.pose === 'hold_out_r')!, back = b.act!.find((x) => x.pose === 'rest')!;
  assert.ok((reach.t as number) + (reach.dur as number) + (reach.keep as number) <= 1.2 + 0.05 + 1e-6, JSON.stringify(b.act));
  assert.ok(Math.abs((back.t as number) - 1.25) < 1e-6, JSON.stringify(b.act));
  // after it B holds it, A holds nothing, and they face each other
  assert.equal(after.actors.A.props, undefined);
  assert.deepEqual(after.actors.B.props, [{ kind: 'bread', hand: 'Right', scale: 0.16 }]);
  assert.ok(Math.abs(((after.actors.B.place[2] - 180 + 540) % 360) - 180) < 40, `B повернулся к A: ${after.actors.B.place}`);
  // a hand on another: the toucher's pose held as long as the touch, nothing given
  assert.ok(plan.shots[2].actors.B.act!.some((x) => x.pose === 'hold_out_r' && typeof x.keep === 'number'));
  assert.throws(() => st.beat({ lens: 'medium', on: 'A', touch: { kind: 'give', who: 'A', to: 'B' } }), /ничего нет/);
  assert.throws(() => st.beat({ lens: 'medium', on: 'A', touch: { kind: 'kiss' as never, who: 'A', to: 'B' } }), /касания «kiss» нет/);
});

test('a look together (decision 53): the bodies turn to the point, the shot carries it for the heads, the hero of it is not turned to the lens; a place and its main building', () => {
  const st = new Stage({ id: 't', cast: { A: { role: 'a' }, B: { role: 'b' }, C: { role: 'c' } } });
  st.scene([100, 0, 0, 0], { A: { place: [0, 0, 180] }, B: { place: [4, 0, 0] }, C: { place: [-4, 0, 90] } }, undefined, { place: 'kitchen', main: { at: [0, 10, -60], size: 40 } });
  st.beat({ lens: 'medium', on: 'A', dur: 1.5, gaze: { at: [0, 20, -60] } });
  const plan = st.plan() as { places: Record<string, unknown>; shots: { place?: string; gaze?: { at?: number[]; who: string[] }; cam: Record<string, unknown>; actors: Record<string, { place: number[] }> }[] };
  const s = plan.shots[0];
  assert.deepEqual(s.gaze, { at: [0, 20, -60], who: ['A', 'B', 'C'] });
  // all face the castle to the north (-z): yaw near 0
  for (const id of ['A', 'B', 'C']) assert.ok(Math.abs(s.actors[id].place[2]) < 5, `${id}: ${s.actors[id].place}`);
  assert.equal(s.cam.back, true);
  assert.equal(s.place, 'kitchen');
  assert.deepEqual(plan.places, { kitchen: { at: [100, 0, 0], main: { at: [100, 10, -60], size: 40 } } });
  assert.throws(() => st.beat({ lens: 'medium', on: 'A', gaze: { on: 'Nobody' } }), /нет на сцене/);
});

test('the stager: a decision of the rules of faces taken from an approved plan holds whatever the takes do', () => {
  // (episode 1, the fit by takes: a longer take cuts a line in two shots, the rules of faces count by shots and by what
  // is heard, and a face of another beat turned into a medium shot or back: the approval of the animation did not hold)
  const key = takeKey('voiceA', 'model', 0.5, 0.75, 'A long line that goes on.');
  const run = (heardOver: boolean, lensRule?: string) => {
    const st = new Stage({ id: 't', rules: true, cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } }, speakers: { A: { color: '#fff', voice: 'voiceA' } }, voice: { model: 'model' },
      take: (k) => (k === key ? { file: '/takes/a.wav', seconds: 3 } : null) });
    st.scene([0, 0, 0, 0], { A: { place: [0, 0, 180] }, B: { place: [3, 0, 180] } });
    st.beat({ lens: 'medium', on: 'A', cast: [], dur: heardOver ? 1.2 : 3.4, cut: false, say: { who: 'A', text: 'A long line that goes on.' } }).beat({ lens: 'face', on: 'B', cast: [], dur: 1.5, ...(lensRule ? { lensRule } : {}) });
    return st.plan() as { shots: { cam: { rig: string } }[]; _notes?: string[] };
  };
  // the decision as the rule itself took it: the very same plan, to the byte (the freeze of an approved plan changes nothing)
  assert.equal(JSON.stringify(run(true, 'keep')), JSON.stringify(run(true)));
  assert.equal(JSON.stringify(run(false, 'medium: лицо без реплики дольше секунды')), JSON.stringify(run(false)));
  // the takes changed what the rule would say: the decision holds
  assert.equal(run(false, 'keep').shots[1].cam.rig, 'face', 'a face that was kept stays a face in silence');
  assert.equal(run(false, 'keep')._notes, undefined);
  assert.equal(run(true, 'medium: лицо без реплики дольше секунды').shots[1].cam.rig, 'close', 'a face that was opened stays a medium shot under a line');
  assert.match(run(true, 'medium')._notes!.join(' '), /объектив face заменён на medium: так решено в одобренном плане/);
  // a lens that is not a face is not touched by a decision
  const st = new Stage({ id: 't', rules: true, cast: { A: { role: 'a', outfit: 1 } } });
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 180] } });
  st.beat({ lens: 'wide', on: 'A', dur: 2, lensRule: 'medium: x' });
  assert.equal((st.plan() as { _notes?: string[] })._notes, undefined);
});
