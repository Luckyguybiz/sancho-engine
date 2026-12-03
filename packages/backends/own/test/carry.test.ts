// The owner after video 10, 2 Dec 2026: «переноска с воздухом между героями», «мышь летит без анимации», «персонажи
// балуются». A held body is put into the holder's grip with no air; a flying bat beats its wings; the calm manner holds
// a pose instead of springing on every word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignTurn, carryGap, carryShift, closeArms, heldPoint, holdPoint, moved, turnedAbout } from '../src/carry.ts';
import { flapping, FLAP_FRAMES } from '../src/stager.ts';
import { STYLES, listenActs, speakActs } from '../src/gestures.ts';
import type { CFrame, Vec3 } from '@sancho/schema';

const cf = (x: number, y: number, z: number): CFrame => [x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1] as unknown as CFrame;
const half = { Torso: [1, 1, 0.5] as Vec3, 'Right Arm': [0.5, 1, 0.5] as Vec3, 'Left Arm': [0.5, 1, 0.5] as Vec3 };
const body = (x: number, y: number, z: number, arms = 1.5) => ({ scale: 1, parts: { Torso: cf(x, y, z), 'Right Arm': cf(x + arms, y, z - 1), 'Left Arm': cf(x - arms, y, z - 1) } });
const near = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9;
const shiftBody = (b: ReturnType<typeof body>, d: Vec3) => ({ ...b, parts: Object.fromEntries(Object.entries(b.parts).map(([k, c]) => [k, moved(c, d)])) as typeof b.parts });

test('a held body lands in the grip of who holds it, with no air between the hands and its torso', () => {
  const holder = body(0, 3, 0), held = body(5, 3, 5);
  for (const grip of ['under_arms', 'arms', 'back', 'hand'] as const) {
    const d = carryShift(holder, half, held, half, grip)!;
    const after = shiftBody(held, d);
    // (a hand in a hand: the held fist right under the holder's, a fist's height lower: 0.5 + 0.5 studs here)
    const want = holdPoint(holder, half, grip)!, got = heldPoint(after, half, grip)!;
    assert.ok(near(got, grip === 'hand' ? [want[0], want[1] - 1, want[2]] : want), `${grip}: хват на месте`);
  }
  const d = carryShift(holder, half, held, half, 'under_arms')!;
  assert.equal(carryGap(holder, half, shiftBody(held, d), half, 'under_arms'), 0, 'ладони на теле');
  // hands held wide apart: air on both sides, the check names it
  const wide = body(0, 3, 0, 3), d2 = carryShift(wide, half, held, half, 'under_arms')!;
  assert.ok(carryGap(wide, half, shiftBody(held, d2), half, 'under_arms')! > 1, 'руки шире тела: воздух');
});

test('the big heads of the game stand clear of each other: the held body goes forward (or back, on the back) till they do', async () => {
  const { HEAD_CLEAR } = await import('../src/carry.ts');
  const H = { ...half, Head: [1.2, 1.2, 1.2] as Vec3 };
  // both face -Z (look vector of an unturned part); a head 1.2 over the torso's top
  const withHead = (x: number, y: number, z: number, arms = 1) => { const b = body(x, y, z, arms); return { ...b, parts: { ...b.parts, Head: cf(x, y + 2.2, z) } }; };
  const holder = withHead(0, 3, 0), held = withHead(5, 3, 5);
  for (const grip of ['under_arms', 'arms', 'back'] as const) {
    const d = carryShift(holder, H, held, H, grip)!, hd = moved(held.parts.Head, d), hh = holder.parts.Head;
    const along = grip === 'back' ? hd[2] - hh[2] : hh[2] - hd[2];
    assert.ok(along >= 2.4 + HEAD_CLEAR - 1e-9 || Math.abs(hd[1] - hh[1]) >= 2.4 - 1e-9, `${grip}: головы врозь (${along.toFixed(2)})`);
  }
});

test('lift: the held body hangs under the holder by both hands, fist in fist', () => {
  // the holder's arms hang down (its fists under its shoulders), the held one's arms up (fists over its head)
  const down = (x: number, y: number, z: number) => ({ scale: 1, parts: { Torso: cf(x, y, z), 'Right Arm': cf(x + 1.5, y - 0.5, z), 'Left Arm': cf(x - 1.5, y - 0.5, z) } });
  const up = (x: number, y: number, z: number) => ({ scale: 1, parts: { Torso: cf(x, y, z), 'Right Arm': cf(x + 1.5, y + 2, z), 'Left Arm': cf(x - 1.5, y + 2, z) } });
  const holder = down(0, 10, 0), held = up(4, 1, 4);
  const d = carryShift(holder, half, held, half, 'lift')!, after = shiftBody(held as never, d);
  assert.ok(after.parts.Torso[1] < holder.parts.Torso[1], 'висит ниже');
  assert.equal(carryGap(holder, half, after, half, 'lift'), 0, 'ладонь в ладони');
});

test('the held body takes the heading of the holder first (b18 of video 10: JJ at -90 degrees, Mikey at -61)', () => {
  const yaw = (deg: number, x = 0, y = 3, z = 0): CFrame => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [x, y, z, c, 0, s, 0, 1, 0, -s, 0, c] as unknown as CFrame; };
  const holder = { scale: 1, parts: { Torso: yaw(-61) } }, held = { scale: 1, parts: { Torso: yaw(-90, 4, 1, 4) } };
  const t = alignTurn(holder, held, 'arms'), after = turnedAbout(held.parts.Torso, [4, 1, 4], t);
  const look = (c: CFrame) => Math.atan2(-c[5], -c[11]);
  assert.ok(Math.abs(look(after) - look(holder.parts.Torso)) < 1e-9, 'смотрит туда же');
  assert.deepEqual([after[0], after[1], after[2]], [4, 1, 4], 'поворот на месте');
  assert.equal(alignTurn(holder, held, 'hand'), 0, 'за руку: свой взгляд');
  // lifted by the hands: the nearer of the same way and the opposite one
  assert.ok(Math.abs(alignTurn({ scale: 1, parts: { Torso: yaw(0) } }, { scale: 1, parts: { Torso: yaw(170) } }, 'lift')) < Math.PI / 2);
});

test('a bat that flies beats its wings; a bat that hangs or has its own frames is left as it is', () => {
  assert.deepEqual(flapping({ kind: 'bat', at: [0, 2, 0] }).frames, FLAP_FRAMES.map((f) => `bat_${f}`));
  assert.deepEqual(flapping({ kind: 'bat_mail', at: [0, 2, 0], to: [5, 3, 0] }).frames, FLAP_FRAMES.map((f) => `bat_mail_${f}`));
  assert.equal(flapping({ kind: 'bat_mail', at: [0, 2, 0] }).frames, undefined, 'стоит на месте: свой кадр');
  assert.equal(flapping({ kind: 'bat_hang', at: [0, 2, 0], to: [1, 2, 0] }).frames, undefined, 'висит');
  assert.deepEqual(flapping({ kind: 'bat', at: [0, 2, 0], frames: ['bat_up'] }).frames, ['bat_up']);
  assert.equal(flapping({ kind: 'cake', at: [0, 0, 0], to: [1, 0, 0] }).frames, undefined);
});

test('a bat beats only the frames of its wings the library has (video 8, v15: only bat_mail_up)', () => {
  const fly = { kind: 'bat_mail', at: [0, 2, 0], to: [5, 3, 0] };
  const all = new Set(FLAP_FRAMES.map((f) => `bat_mail_${f}`)), three = new Set(['bat_mail_up', 'bat_mail_mid', 'bat_mail_down']);
  assert.deepEqual(flapping(fly, (k) => all.has(k)), flapping(fly), 'все кадры есть: как без библиотеки');
  assert.deepEqual(flapping(fly, (k) => three.has(k)).frames, ['bat_mail_up', 'bat_mail_mid', 'bat_mail_down']);
  assert.equal(flapping(fly, (k) => k === 'bat_mail_up'), fly, 'один кадр: летит своим');
  assert.equal(flapping(fly, () => false), fly);
});

test('the calm manner: a line of plain words is a pose or two and no jumps; a word in capitals still jumps; a listener answers with a pose, not a jump', () => {
  const words = ['We', 'have', 'to', 'go', 'to', 'the', 'old', 'mine', 'right', 'now,', 'before', 'the', 'sun', 'goes', 'down'].map((text, i) => ({ text, t0: i * 0.3, t1: i * 0.3 + 0.25 }));
  const lively = speakActs(words, STYLES.plain, { base: 'rest', seed: 3, from: 0 }), calm = speakActs(words, STYLES.plain, { base: 'rest', seed: 3, from: 0, calm: true });
  assert.ok(lively.filter((a) => a.lift !== undefined).length >= 5, 'прежняя манера: пружинка на словах');
  assert.equal(calm.filter((a) => a.lift !== undefined).length, 0, 'спокойная: ни одного подскока');
  // (since the owner's test of 2 Dec 2026: one gesture a line, on its stressed word: «лишние поднятия рук»)
  const poses = calm.filter((a) => a.pose !== undefined && a.pose !== 'rest').map((a) => a.t);
  assert.equal(poses.length, 1, `один жест на реплику: ${poses}`);
  assert.ok(speakActs([{ text: 'STOP', t0: 0, t1: 0.4 }], STYLES.plain, { base: 'rest', seed: 3, from: 0, calm: true }).some((a) => a.lift !== undefined), 'слово заглавными: прыжок');
  assert.ok(listenActs(10, STYLES.plain, { base: 'rest', seed: 3, ends: [2, 6], mode: 'react', calm: true }).every((a) => a.lift === undefined), 'слушатель отвечает позой');
});

test('a big holder closes its arms in on a narrow held body (video 5: the golem 1.45 holds the baby 0.6 on its palms)', () => {
  // arms held forward (the arm's up axis to the back, +Z), fists as wide as the holder's shoulders
  const fwd = (x: number, y: number, z: number): CFrame => [x, y, z, 1, 0, 0, 0, 0, -1, 0, 1, 0] as unknown as CFrame;
  const big = (k: number) => ({ scale: k, parts: { Torso: cf(0, 3, 0), 'Right Arm': fwd(1.5 * k, 3 + 0.5 * k, -1 * k), 'Left Arm': fwd(-1.5 * k, 3 + 0.5 * k, -1 * k) } });
  const baby = { scale: 0.6, parts: { Torso: cf(5, 1, 5), 'Right Arm': cf(5.9, 1, 5), 'Left Arm': cf(4.1, 1, 5) } };
  for (const grip of ['arms', 'under_arms'] as const) {
    const g = big(1.45), before = shiftBody(baby as never, carryShift(g, half, baby, half, grip)!);
    assert.ok(carryGap(g, half, before, half, grip)! > 0.5, `${grip}: без правки воздух`);
    const parts = closeArms(g, half, baby, half, grip)!;
    assert.ok(parts, `${grip}: руки сведены`);
    const g2 = { ...g, parts: parts as typeof g.parts }, after = shiftBody(baby as never, carryShift(g2, half, baby, half, grip)!);
    assert.ok(carryGap(g2, half, after, half, grip)! < 0.1, `${grip}: ладони на теле (${carryGap(g2, half, after, half, grip)!.toFixed(2)})`);
    // the shoulders stay where they were: the arm turns about its shoulder
    for (const side of ['Right Arm', 'Left Arm'] as const) {
      const sh = (c: CFrame) => [c[0] + c[4] * 0.5 * 1.45, c[1] + c[7] * 0.5 * 1.45, c[2] + c[10] * 0.5 * 1.45] as Vec3;
      const a = sh(g.parts[side]), b = sh(g2.parts[side]);
      assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6, `${side}: плечо на месте`);
    }
  }
  // lift: the big holder's hands come over the small one's raised fists
  const down = { scale: 1.45, parts: { Torso: cf(0, 10, 0), 'Right Arm': cf(1.5 * 1.45, 10 - 0.5, 0), 'Left Arm': cf(-1.5 * 1.45, 10 - 0.5, 0) } };
  const up = { scale: 0.6, parts: { Torso: cf(4, 1, 4), 'Right Arm': cf(4.9, 2.2, 4), 'Left Arm': cf(3.1, 2.2, 4) } };
  const before = shiftBody(up as never, carryShift(down, half, up, half, 'lift')!);
  assert.ok(carryGap(down, half, before, half, 'lift')! > 0.5, 'lift: без правки мимо ладоней');
  const lifted = { ...down, parts: closeArms(down, half, up, half, 'lift') as typeof down.parts }, after = shiftBody(up as never, carryShift(lifted, half, up, half, 'lift')!);
  assert.ok(carryGap(lifted, half, after, half, 'lift')! < 0.1, `lift: ладонь в ладони (${carryGap(lifted, half, after, half, 'lift')!.toFixed(2)})`);
  // one of the held one's size: the plan's pose as it is (the carries of videos 6-10)
  assert.equal(closeArms(big(1), half, { ...baby, scale: 1 }, half, 'arms'), null);
  assert.equal(closeArms(big(1.45), half, baby, half, 'back'), null);
});
