// ADR 0008 · motion inside a shot. Growth: the size changes on the actor's word with a pop, by steps, the camera frames
// on the largest size of the shot (the hero grows into the frame), the tag and a held prop grow with the hero.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { actionOffsets, angleTo, beatPulse, bodyActions, cameraGrowth, ease, eyesAt, EYES_MOVE, BLINK_DOWN, BLINK_HOLD, BLINK_LEN, GAIT, gaitOffsets, walkAt, walkKeys, KNOCK_BACK, KNOCK_TIP, knockedAt, snoreBreath, snoreZTimes, snoreZs, SNORE_PERIOD, evaluate, growKeys, growthAt, growthMax, importShots, popEase, resolveEpisode, type PoseLibrary, type RigMetrics, type Rules, type ShotsJson } from '../src/index.ts';
import type { Word } from '@sancho/schema';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FX = path.join(HERE, 'fixtures');
const read = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));

test('pop: past the new size by about a tenth, then on it', () => {
  assert.ok(Math.abs(popEase(0)) < 1e-12);
  assert.ok(Math.abs(popEase(1) - 1) < 1e-12);
  const peak = Math.max(...Array.from({ length: 101 }, (_, i) => popEase(i / 100)));
  assert.ok(peak > 1.08 && peak < 1.12, `перелёт ${peak.toFixed(3)}`);
});

test('growth by steps: each key from the size its moment has, before the first key the start size', () => {
  const keys = [{ t: 1, grow: 1.5 }, { t: 2, grow: 2.2 }, { t: 3, grow: 3, ease: 'smooth' }];
  assert.equal(growthAt(0.5, 1, keys, ease), 1);
  assert.ok(Math.abs(growthAt(1.6, 1, keys, ease) - 1.5) < 1e-9, 'первая ступень дошла');
  assert.ok(growthAt(1.25, 1, keys, ease) > 1.5, 'поп: перелёт над ступенью');
  assert.ok(Math.abs(growthAt(2.6, 1, keys, ease) - 2.2) < 1e-9);
  assert.ok(Math.abs(growthAt(9, 1, keys, ease) - 3) < 1e-9);
  // smooth has no overshoot
  for (let u = 3; u < 3.5; u += 0.01) assert.ok(growthAt(u, 1, keys, ease) <= 3 + 1e-9);
  // a key that comes while the one before is under way takes over from where that one is
  const fast = [{ t: 0, grow: 2, dur: 1, ease: 'linear' }, { t: 0.5, grow: 1, dur: 1, ease: 'linear' }];
  assert.ok(Math.abs(growthAt(0.5, 1, fast, ease) - 1.5) < 1e-9);
  assert.ok(Math.abs(growthAt(1, 1, fast, ease) - 1.25) < 1e-9);
  assert.equal(growthMax(1, keys), 3);
  assert.equal(growthMax(0.5, []), 0.5);
});

test('growth keys come from the actions that carry grow, in time order', () => {
  const k = growKeys({ grow: 0.5, act: [{ t: 2, grow: 3 }, { t: 1, pose: 'x' } as never, { t: 1, grow: 2, dur: 0.3, ease: 'out' }] });
  assert.deepEqual(k, { g0: 0.5, keys: [{ t: 1, grow: 2, dur: 0.3, ease: 'out' }, { t: 2, grow: 3 }] });
  assert.deepEqual(growKeys(undefined), { g0: 1, keys: [] });
});

// the v18 hook plan with its rules, shot 1, own engine (not ShotRig compat)
function context(grow?: { g0?: number; keys?: { t: number; grow: number }[] }) {
  const plan = read(path.join(FX, 'price-argon-009--probe-15s-v7.json'));
  const poses: PoseLibrary = read(path.join(FX, 'lib', 'poses-2026-11-13.json'));
  const rigs: Record<string, RigMetrics> = read(path.join(HERE, '../../backends/studio/data/rigs-hub-v003.json')).actors;
  const words: Word[] = plan.words.map((w: Word, i: number) => ({ i, word: w.word, start: w.start, end: w.end }));
  const ep = importShots(plan.plan as ShotsJson, words, 'growth-test');
  const R = plan.rules as Rules;
  const resolved = resolveEpisode(ep, R);
  // the longest shot: the growth (0.45 s and the pop) ends well inside it
  const s = [...resolved.shots].sort((x, y) => (y.t1 - y.t0) - (x.t1 - x.t0))[0];
  const hero = s.cam.on;
  if (grow) {
    const a = s.actors[hero] as { grow?: number; act?: unknown[] };
    if (grow.g0 !== undefined) a.grow = grow.g0;
    a.act = [...(a.act ?? []), ...(grow.keys ?? [])];
  }
  const F = R.frame;
  return { ctx: { episode: ep, resolved, poses, rigs, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } }, shot: s, hero };
}

test('an actor grows on its word: the drawn size follows, the camera stays on the largest size, tag and effects follow', () => {
  const plain = context();
  const { ctx, shot, hero } = context({ keys: [{ t: 0.2, grow: 2 }] });
  const big = context({ g0: 2 });
  const t = (u: number) => shot.t0 + u;
  const actor = (st: ReturnType<typeof evaluate>) => st.actors.find((a) => a.id === hero)!;
  const height = (st: ReturnType<typeof evaluate>) => { const p = actor(st).parts!; return p.Head![1] - Math.min(p['Left Leg']![1], p['Right Leg']![1]); };
  const cast = plain.ctx.episode.cast[hero].scale ?? 1;
  // before the word: the cast size and the same body as without growth
  const before = evaluate(ctx, t(0.1)), plain0 = evaluate(plain.ctx, t(0.1));
  assert.equal(actor(before).scale, cast);
  assert.ok(Math.abs(height(before) - height(plain0)) < 1e-9, 'до слова тело то же');
  // after the pop: twice the size, the body twice as tall over its feet
  const after = evaluate(ctx, t(0.2 + 0.6));
  assert.ok(Math.abs(actor(after).scale - 2 * cast) < 1e-9, `размер ${actor(after).scale}`);
  assert.ok(Math.abs(height(after) / height(evaluate(plain.ctx, t(0.8))) - 2) < 0.02, 'вдвое выше');
  // the camera of the growing shot is the camera of the hero at its largest size, at every moment of the shot
  for (const u of [0.05, 0.3, 0.8]) {
    const a = evaluate(ctx, t(u)).camera.cf, b = evaluate(big.ctx, t(u)).camera.cf;
    assert.ok(Math.max(...a.map((x, i) => Math.abs(x - b[i]))) < 1e-9, `камера на ${u} с как у большого героя`);
  }
  // the tag grows with the hero
  const tag = (st: ReturnType<typeof evaluate>) => st.labels.find((l) => l.id === `Tag_${hero}`);
  if (tag(before) && tag(after)) assert.ok(Math.abs(tag(after)!.size[1] / tag(before)!.size[1] - 2) < 0.02, 'табличка вдвое');
});

test('plans without grow are evaluated exactly as before', () => {
  const a = context(), b = context({ g0: 1, keys: [] });
  for (const u of [0.1, 0.5, 1]) assert.deepEqual(evaluate(a.ctx, a.shot.t0 + u), evaluate(b.ctx, b.shot.t0 + u));
});

test('a shout bursts on every word of its phrase and holds its pose between the bursts', () => {
  assert.ok(beatPulse(0.08) === 1 && beatPulse(0) === 0 && beatPulse(0.25) === 0 && beatPulse(0.4) === 0, 'всплеск 0,25 с с пиком на 0,08');
  const acts = bodyActions([{ t: 0.2, do: 'shout' }, { t: 0.1, pose: 'x' } as never], 1.5, [0.1, 0.6, 1.0, 1.6]);
  assert.deepEqual(acts, [{ do: 'shout', t: 0.2, dur: 1.3, beats: [0.2, 0.6, 1.0] }], 'слова фразы внутри действия это его такты');
  assert.deepEqual(bodyActions([{ t: 0, do: 'shout', ddur: 0.5 }], 2, [0.3, 0.9])[0].beats, [0], 'слово ближе 0,4 с не даёт второго всплеска');
  assert.deepEqual(bodyActions([{ t: 0, do: 'shout' }], 2, [0.2, 0.4, 0.6, 0.8, 1.0])[0].beats, [0, 0.4, 0.8], 'частые слова: всплеск на каждое второе');
  assert.deepEqual(actionOffsets(0.1, acts), {}, 'до крика ничего');
  assert.deepEqual(actionOffsets(1.6, acts), {}, 'после крика ничего');
  const peak = actionOffsets(0.6 + 0.08, acts);
  assert.ok(peak.torso![0] > 18 && peak.neck![0] < -20, `на слове корпус вперёд ${peak.torso![0].toFixed(1)}, голова назад ${peak.neck![0].toFixed(1)}`);
  // between the bursts the pose is held: the same offsets at any moment, only the lean of the shout
  const hold1 = actionOffsets(0.6 + 0.3, acts), hold2 = actionOffsets(0.6 + 0.38, acts);
  assert.deepEqual(hold1, hold2, 'между всплесками поза стоит');
  assert.ok(Math.abs(hold1.torso![0] - 5) < 1e-9 && Math.abs(hold1.neck![0]) < 1e-9, 'держит только наклон крика');
});

test('a shouting hero: the body on the words of the phrase, the camera starts on them, nothing before the shout', () => {
  const plain = context();
  const { ctx, shot, hero } = context({ keys: [{ t: 0.3, do: 'shout' } as never] });
  const t = (u: number) => shot.t0 + u;
  const a = (st: ReturnType<typeof evaluate>) => st.actors.find((x) => x.id === hero)!;
  // before the shout: the same frame
  assert.deepEqual(evaluate(ctx, t(0.2)), evaluate(plain.ctx, t(0.2)));
  // on its word: the torso leans in, the head goes back, the camera starts
  const on = evaluate(ctx, t(0.3 + 0.09)), off = evaluate(plain.ctx, t(0.3 + 0.09));
  const tilt = (st: ReturnType<typeof evaluate>) => a(st).parts!.Torso![10]; // the torso's look vector y: forward lean lowers it
  assert.notDeepEqual(a(on).parts!.Head, a(off).parts!.Head, 'голова двигается на слове');
  assert.ok(Math.abs(tilt(on) - tilt(off)) > 0.05, 'корпус наклоняется');
  assert.notDeepEqual(on.camera.cf, off.camera.cf, 'камера вздрагивает на слове');
});

test('cam.grow follow: the camera frames the hero at its size before the word and pulls back after it', () => {
  const keys = [{ t: 0.2, grow: 2 }];
  assert.equal(cameraGrowth(0.1, 1, keys, false), 2, 'по умолчанию камера на наибольшем размере');
  assert.equal(cameraGrowth(0.1, 1, keys, true), 1, 'до слова камера на текущем размере');
  assert.ok(cameraGrowth(0.35, 1, keys, true) < growthAt(0.35, 1, keys, ease), 'на слове камера отстаёт от роста');
  assert.ok(Math.abs(cameraGrowth(1.5, 1, keys, true) - 2) < 1e-9, 'потом догоняет');
  for (let u = 0; u < 2; u += 0.01) assert.ok(cameraGrowth(u, 1, keys, true) <= 2 + 1e-9, 'без перелёта');
  const { ctx, shot, hero } = context({ keys: [{ t: 0.2, grow: 2 }] });
  (shot.cam as Record<string, unknown>).grow = 'follow';
  const plain = context();
  assert.deepEqual(evaluate(ctx, shot.t0 + 0.1).camera, evaluate(plain.ctx, shot.t0 + 0.1).camera, 'до слова кадр как без роста');
  void hero;
});

test('a snore: the chest heaves in a 0.9 s cycle, a Z leaves on every exhale, rises, grows and fades, turned to the camera', () => {
  const a = { do: 'snore', t: 0.1, dur: 2, beats: [0.1] };
  assert.equal(snoreBreath(0.05, a), 0);
  assert.ok(Math.abs(snoreBreath(0.1 + 0.6 * SNORE_PERIOD, a) - 1) < 1e-9, 'вдох до конца');
  assert.ok(snoreBreath(0.1 + 0.95 * SNORE_PERIOD, a) < 0.1, 'выдох вниз');
  assert.ok(Math.abs(snoreBreath(0.1 + 1.6 * SNORE_PERIOD, a) - 1) < 1e-9, 'цикл повторяется');
  assert.deepEqual(actionOffsets(0.05, [a]), {}, 'до храпа ничего');
  assert.ok(actionOffsets(0.1 + 0.6 * SNORE_PERIOD, [a]).neck![0] < -5, 'голова назад на вдохе');
  const lying = actionOffsets(0.1 + 0.6 * SNORE_PERIOD, [{ ...a, lying: true }]);
  assert.ok(lying.neck![0] > 5 && !lying.torso, 'лёжа на спине: подбородок вверх, тело не откидывается (не в подушку)');
  assert.deepEqual(snoreZTimes(a).map((x) => +x.toFixed(2)), [0.64, 1.54]);
  const right: [number, number, number] = [1, 0, 0], up: [number, number, number] = [0, 1, 0], back: [number, number, number] = [0, 0, 1];
  assert.equal(snoreZs(0.6, a, [0, 5, 0], right, up, back, 1.2).length, 0, 'до первого выдоха нет Z');
  const z1 = snoreZs(0.7, a, [0, 5, 0], right, up, back, 1.2), z2 = snoreZs(1.2, a, [0, 5, 0], right, up, back, 1.2), z3 = snoreZs(1.6, a, [0, 5, 0], right, up, back, 1.2);
  assert.equal(z1.length, 6, 'сначала одна Z: три штриха с обводкой');
  assert.equal(z2.length, 3 * 6, 'на выдох три буквы лесенкой');
  const white = (z: typeof z1) => z.filter((p) => p.material === 'Neon'), edge = (z: typeof z1) => z.filter((p) => p.material !== 'Neon');
  assert.ok(white(z1).every((p) => p.color.join() === '255,255,255') && edge(z1).every((p) => Math.max(...p.color) < 60), 'белая с тёмной обводкой');
  assert.ok(edge(z1)[0].size[1] > white(z1)[0].size[1], 'обводка толще буквы');
  const w2 = white(z2);
  assert.ok(w2[3].cf[1] > w2[0].cf[1] && w2[3].cf[0] > w2[0].cf[0] && w2[3].size[0] > w2[0].size[0], 'каждая следующая выше, дальше вбок и крупнее');
  assert.ok(white(z2)[0].cf[1] > white(z1)[0].cf[1] && white(z2)[0].size[0] > white(z1)[0].size[0], 'буква поднимается и растёт');
  assert.equal(white(z2)[0].transparency, 0, 'большую часть жизни плотная');
  assert.ok(white(z3)[0].transparency > 0, 'к концу гаснет');
  for (const p of z1) assert.deepEqual([p.cf[5], p.cf[8], p.cf[11]], back, 'штрих повёрнут к камере');
  // over the head and a little to the side (since 24.11: beside a wall the letters went over it), never on the face
  assert.ok(z1.every((p) => p.cf[0] > 0.05 && p.cf[1] > 5 + 0.5 * 1.2), 'над макушкой, чуть вбок, не на лице');
});

test('a snoring actor: Zs over its head in the frame, none without the snore', () => {
  const { ctx, shot, hero } = context({ keys: [{ t: 0.05, do: 'snore' } as never] });
  const plain = context();
  const u = 0.05 + 0.6 * SNORE_PERIOD + 0.1;
  if (u >= shot.t1 - shot.t0) return;
  const st = evaluate(ctx, shot.t0 + u);
  assert.ok(st.fx.some((f) => f.id === `snore_${hero}` && (f.instances?.length ?? 0) >= 6), 'Z над головой');
  assert.ok(!evaluate(plain.ctx, shot.t0 + u).fx.some((f) => f.id.startsWith('snore_')), 'без храпа нет Z');
});

test('knocked back by a sound: thrown back along its facing, off the ground, onto its back, and it stays down', () => {
  const a = { do: 'knocked', t: 0.2, dur: 2, beats: [0.2] };
  assert.deepEqual(knockedAt(0.1, a), { back: 0, lift: 0, tip: 0, joints: {} }, 'до слова ничего');
  const mid = knockedAt(0.35, a), end = knockedAt(1.5, a);
  assert.ok(mid.lift > 0.1 && mid.joints.rshoulder![0] > 60, 'на ударе подброшен, руки вперёд');
  assert.ok(Math.abs(end.back - KNOCK_BACK) < 1e-9 && Math.abs(end.tip - KNOCK_TIP) < 1e-9 && Math.abs(end.lift) < 1e-9, 'лежит на спине дальше от места');
  const { ctx, shot, hero } = context({ keys: [{ t: 0.2, do: 'knocked' } as never] });
  const plain = context();
  const torso = (c: typeof ctx, u: number) => evaluate(c, shot.t0 + u).actors.find((x) => x.id === hero)!.parts!.Torso!;
  const head = (c: typeof ctx, u: number) => evaluate(c, shot.t0 + u).actors.find((x) => x.id === hero)!.parts!.Head!;
  assert.deepEqual(torso(ctx, 0.1), torso(plain.ctx, 0.1), 'до слова как без удара');
  const h0 = head(plain.ctx, 1), h1 = head(ctx, 1);
  assert.ok(h1[1] < h0[1] - 2, `голова внизу: ${h1[1].toFixed(2)} против ${h0[1].toFixed(2)}`);
  // the body's look vector before the blow: the head lands behind where the actor faced
  const t0 = torso(plain.ctx, 1), look: [number, number] = [-t0[5], -t0[11]];
  const moved: [number, number] = [h1[0] - h0[0], h1[2] - h0[2]];
  assert.ok(moved[0] * look[0] + moved[1] * look[1] < -1, 'отлетел назад от того, куда смотрел');
});

test('a walk: from where the actor is along its path, facing the way, speeding up and stopping on the spot', () => {
  const keys = walkKeys([{ t: 0.5, walk: [0, -16], gait: 'run' }, { t: 0, pose: 'x' } as never], [0, 0, 0]);
  assert.deepEqual(keys, [{ t: 0.5, path: [[0, -16]], gait: 'run' }]);
  const k = keys[0];
  assert.deepEqual(walkAt(0.2, [0, 0, 30], k), { x: 0, z: 0, yaw: 30, dist: 0, pace: 0 }, 'до слова стоит');
  const dur = 16 / GAIT.run.speed, end = walkAt(0.5 + dur + 0.1, [0, 0, 30], k);
  assert.ok(Math.abs(end.x) < 1e-9 && Math.abs(end.z + 16) < 1e-9 && end.pace === 0, 'дошёл и стоит');
  const mid = walkAt(0.5 + dur / 2, [0, 0, 30], k);
  assert.ok(Math.abs(mid.yaw) < 1e-9, `смотрит по ходу (−Z это yaw 0): ${mid.yaw}`);
  assert.ok(mid.pace > 0.9 && walkAt(0.5 + 0.02, [0, 0, 0], k).pace < 0.5, 'разгоняется');
  // the steps go with the distance: one stride of the swing's reach for each half turn of the phase, nothing standing
  const legK = 1, reach = 2 * 2 * legK * Math.sin((GAIT.run.swing * Math.PI) / 180);
  const at = (d: number) => gaitOffsets(d, 1, 'run', legK).joints.rhip![0];
  assert.ok(Math.abs(at(0.5 * reach) - at(0.5 * reach + 2 * reach)) < 1e-9, 'шаг согласован с путём');
  assert.deepEqual(gaitOffsets(3, 0, 'walk', legK), { joints: {}, lift: 0 }, 'стоя ног не качает');
});

test('entering the frame: waits at its start off the frame, comes in to its place and turns to its own facing', () => {
  const k = walkKeys([{ t: 0.3, enter: [12, 0] }], [2, -3, 90])[0];
  const before = walkAt(0.1, [2, -3, 90], k), after = walkAt(5, [2, -3, 90], k);
  assert.deepEqual([before.x, before.z], [14, -3], 'ждёт за краем');
  assert.ok(Math.abs(before.yaw - 90) < 1e-9, 'лицом в сторону входа');
  assert.ok(Math.abs(after.x - 2) < 1e-9 && Math.abs(after.z + 3) < 1e-9 && Math.abs(after.yaw - 90) < 1e-9, 'на месте, лицом как задано');
  const { ctx, shot, hero } = context({ keys: [{ t: 0.1, enter: [10, 0], gait: 'walk' } as never] });
  const plain = context();
  const torso = (c: typeof ctx, u: number) => evaluate(c, shot.t0 + u).actors.find((x) => x.id === hero)!.parts!.Torso!;
  const far = torso(ctx, 0.05), home = torso(plain.ctx, 0.05);
  assert.ok(Math.hypot(far[0] - home[0], far[2] - home[2]) > 8, 'в начале далеко от своего места');
  const t1 = 0.1 + 10 / GAIT.walk.speed + 0.5;
  if (t1 < shot.t1 - shot.t0) { const a = torso(ctx, t1), b = torso(plain.ctx, t1); assert.ok(Math.hypot(a[0] - b[0], a[2] - b[2]) < 0.05, 'пришёл на своё место'); }
});

test('a whisper: the head turns to the partner, the body leans in, the hand on its side at the mouth, a nod on the words', () => {
  assert.ok(Math.abs(angleTo([0, 0], 0, [-1, 0]) - 90) < 1e-9, 'слева это +90');
  assert.ok(Math.abs(angleTo([0, 0], 0, [1, 0]) + 90) < 1e-9, 'справа это −90');
  assert.ok(Math.abs(angleTo([0, 0], 90, [-1, 0])) < 1e-9, 'прямо по взгляду это 0');
  const left = { do: 'whisper', t: 0, dur: 1.5, beats: [0, 0.6], rel: 60 };
  assert.deepEqual(actionOffsets(1.6, [left]), {}, 'после шёпота ничего');
  const mid = actionOffsets(0.4, [left]);
  assert.ok(mid.neck![1] > 30 && mid.torso![1] > 10 && mid.torso![0] > 10, 'голова и корпус к собеседнику, наклон к уху');
  assert.ok(mid.lshoulder![0] > 100 && !mid.rshoulder, 'ладонь у рта со стороны собеседника');
  const right = actionOffsets(0.4, [{ ...left, rel: -60 }]);
  assert.ok(right.neck![1] < -30 && right.rshoulder![0] > 100 && !right.lshoulder, 'собеседник справа: правая рука');
  assert.ok(actionOffsets(0.69, [left]).neck![0] > actionOffsets(0.5, [left]).neck![0], 'кивок на слове');
});

test('poof: a burst around the feet and behind the hero from the lens, below the waist, gone in about half a second', () => {
  const { ctx, shot, hero } = context();
  (shot as { fx?: unknown[] }).fx = [{ type: 'poof', on: hero, t: 0.1 }];
  const st = evaluate(ctx, shot.t0 + 0.1 + 0.3);
  const cloud = st.fx.find((f) => f.id.startsWith('poof'))!.instances!;
  assert.ok(cloud.length >= 10, 'клуб, а не пара шаров');
  const torso = st.actors.find((a) => a.id === hero)!.parts!.Torso!;
  assert.ok(cloud.every((p) => p.cf[1] < torso[1]), 'ниже середины торса: не диск на груди');
  const eye = st.camera.cf;
  const flat = (x: number, z: number) => Math.hypot(x - eye[0], z - eye[2]);
  const mx = cloud.reduce((s, p) => s + p.cf[0], 0) / cloud.length, mz = cloud.reduce((s, p) => s + p.cf[2], 0) / cloud.length;
  assert.ok(flat(mx, mz) > flat(torso[0], torso[2]), 'середина облака за героем от камеры');
  assert.equal(evaluate(ctx, shot.t0 + 0.1 + 0.6).fx.find((f) => f.id.startsWith('poof'))?.instances?.length ?? 0, 0, 'через 0,6 с облака нет');
});

test('eyelids: open unless the plan closes them; closed from a word, a blink on a word, shut while snoring', () => {
  assert.equal(eyesAt(1, undefined, 3), 0);
  assert.equal(eyesAt(1, { act: [{ t: 0.5 }] }, 3), 0, 'действия без глаз веки не трогают');
  assert.equal(eyesAt(0, { eyes: 'closed' }, 3), 1, 'закрыты с начала плана');
  // from a word on: the lids go down in EYES_MOVE and stay; `open` brings them back
  const act = [{ t: 1, eyes: 'closed' }, { t: 2, eyes: 'open' }];
  assert.equal(eyesAt(0.99, { act }, 3), 0);
  assert.ok(Math.abs(eyesAt(1 + EYES_MOVE / 2, { act }, 3) - 0.5) < 1e-9, 'на полпути');
  assert.equal(eyesAt(1.5, { act }, 3), 1);
  assert.ok(Math.abs(eyesAt(2 + EYES_MOVE / 2, { act }, 3) - 0.5) < 1e-9);
  assert.equal(eyesAt(2.5, { act }, 3), 0);
  assert.equal(eyesAt(0.5, { eyes: 'closed', act: [{ t: 1, eyes: 'open' }] }, 3), 1);
  assert.equal(eyesAt(1.5, { eyes: 'closed', act: [{ t: 1, eyes: 'open' }] }, 3), 0);
  // a blink: down, a short hold, up, and nothing after it
  const blink = { act: [{ t: 1, do: 'blink' }] };
  assert.equal(eyesAt(1, blink, 3), 0);
  assert.ok(Math.abs(eyesAt(1 + BLINK_DOWN / 2, blink, 3) - 0.5) < 1e-9);
  assert.equal(eyesAt(1 + BLINK_DOWN + BLINK_HOLD / 2, blink, 3), 1);
  assert.equal(eyesAt(1 + BLINK_LEN, blink, 3), 0);
  assert.ok(BLINK_LEN < 0.25, 'моргание короткое');
  assert.equal(eyesAt(1 + BLINK_DOWN, { eyes: 'closed', act: [{ t: 1, do: 'blink' }] }, 3), 1, 'моргание закрытых глаз их не открывает');
  // a snoring actor sleeps with its eyes shut; when the snore ends inside the shot they open again
  assert.equal(eyesAt(1.5, { act: [{ t: 1, do: 'snore' }] }, 3), 1);
  assert.equal(eyesAt(0.5, { act: [{ t: 1, do: 'snore' }] }, 3), 0);
  assert.equal(eyesAt(2.9, { act: [{ t: 1, do: 'snore', ddur: 1 }] }, 3), 0);
  for (let u = 0; u < 3; u += 0.01) { const v = eyesAt(u, { act: [...act, { t: 0.3, do: 'blink' }] }, 3); assert.ok(v >= 0 && v <= 1); }
});

test('eyelids reach the frame: absent when open, 1 on closed eyes, a blink passes, the body stays as it was', () => {
  const plain = context();
  const closed = context({ keys: [{ t: 0.2, eyes: 'closed' } as never] });
  const blink = context({ keys: [{ t: 0.2, do: 'blink' } as never] });
  const actor = (c: ReturnType<typeof context>, u: number) => evaluate(c.ctx, c.shot.t0 + u).actors.find((a) => a.id === c.hero)!;
  assert.equal(actor(plain, 0.5).eyes, undefined, 'открытые глаза в состоянии не пишутся');
  assert.equal(actor(closed, 0.1).eyes, undefined);
  assert.equal(actor(closed, 0.2 + 0.2).eyes, 1);
  assert.equal(actor(blink, 0.2 + BLINK_DOWN + 0.01).eyes, 1);
  assert.equal(actor(blink, 0.2 + BLINK_LEN + 0.01).eyes, undefined);
  const { eyes: _e, ...withLids } = actor(closed, 0.4);
  assert.deepEqual(withLids, actor(plain, 0.4), 'веки не меняют ни позу, ни лицо');
});
