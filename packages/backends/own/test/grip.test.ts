// The rule `grip` (ADR 0014; the owner's notes of 25 Nov 2026 #133-#135, #137: «лопаты не в руках, они в спинах у
// людей», «у персонажа в голове предмет»): a thing held where the game's hand holds it passes; one in the body, in
// another's head, behind the back, away from the fist or along the forearm does not. An arm turned out of the torso
// takes what it holds with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAME_DISPLAY, angles, at, chain, gameHold, inv, mul, rad } from '@sancho/core';
import type { CFrame, R6Part, SceneState, Vec3 } from '@sancho/schema';
import { itemMesh } from '@sancho/assets/blocky-item';
import { ThingSolid, armPitch, gripIssues, lensJumps, longAxis, type GripThing } from '../src/plan-checks.ts';
import { armsOutOfTorso } from '../src/arms.ts';

const PX = 5 / 32;
/** the blocky player's half sizes, studs */
const HALF: Partial<Record<R6Part, Vec3>> = { Head: [4 * PX, 4 * PX, 4 * PX], Torso: [4 * PX, 6 * PX, 2 * PX], 'Right Arm': [2 * PX, 6 * PX, 2 * PX], 'Left Arm': [2 * PX, 6 * PX, 2 * PX], 'Right Leg': [2 * PX, 6 * PX, 2 * PX], 'Left Leg': [2 * PX, 6 * PX, 2 * PX] };
const Y = 18 * PX;
/** a body standing at x, looking to -Z, its arms hanging */
const body = (id: string, x: number, parts: Partial<Record<R6Part, CFrame>> = {}) => ({
  id, character: 'a', outfit: '1', root: at([x, Y, 0]), scale: 1, joints: {}, face: 'calm', visible: true,
  parts: { Torso: at([x, Y, 0]), Head: at([x, Y + 10 * PX, 0]), 'Right Arm': at([x + 6 * PX, Y, 0]), 'Left Arm': at([x - 6 * PX, Y, 0]), 'Right Leg': at([x + 2 * PX, Y - 12 * PX, 0]), 'Left Leg': at([x - 2 * PX, Y - 12 * PX, 0]), ...parts },
}) as never as { id: string; parts: Record<R6Part, CFrame>; scale: number };
// a shovel: a diagonal of pixels from the handle (bottom left) to the blade (top right), pressed out as the game does
const pic = new Uint8Array(16 * 16 * 4);
for (let u = 1; u < 16; u++) pic.set([200, 200, 200, 255], ((16 - u) * 16 + u) * 4);
const mesh = itemMesh(pic, 16);
const plates: [Vec3, Vec3][] = [];
for (let q = 0; q < mesh.quads; q++) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) { const v = mesh.positions[(q * 4 + i) * 3 + k]; lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }
  plates.push([lo as unknown as Vec3, hi as unknown as Vec3]);
}
const solid = new ThingSolid(plates), axis = longAxis(plates);
const MB = plates.reduce((b, [lo, hi]) => ({ lo: b.lo.map((v, i) => Math.min(v, lo[i])), hi: b.hi.map((v, i) => Math.max(v, hi[i])) }), { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] });
/** the shovel with its model at the frame `cf` and the scale `k` */
const shovel = (cf: CFrame, k = 0.85): GripThing => {
  const c = MB.lo.map((v, i) => (v + MB.hi[i]) / 2), h = MB.lo.map((v, i) => (MB.hi[i] - v) / 2);
  return { kind: 'spade', box: { cf: mul(cf, at([c[0] * k, c[1] * k, c[2] * k])), half: [h[0] * k, h[1] * k, h[2] * k] }, solid, at: cf, k, axis };
};
const N = { depth: 0.1, back: 0.3, reach: 0.15, along: 0.7 };
const halfOf = () => HALF;
const hows = (x: { how: string }[]) => x.map((i) => i.how).sort();

test('the long way of a shovel is its diagonal from the handle to the blade', () => {
  const [p, q] = axis!;
  assert.ok(Math.abs(Math.abs(q[0] - p[0]) - Math.abs(q[1] - p[1])) <= 1.5 * PX && Math.abs(q[0] - p[0]) > 12 * PX, `${p} ${q}`);
});

test('grip: the game\'s hold passes; in the body, in another head, behind the back, off the fist, along the forearm do not', () => {
  const a = body('A', 0), arm = a.parts['Right Arm'], torso = a.parts.Torso;
  const hold = gameHold(arm, 'Right', GAME_DISPLAY.handheld, 12 * PX, 1);
  assert.deepEqual(gripIssues(a as never, HALF, 'Right', shovel(hold.cf), [], halfOf, N), []);
  // with the arm raised as the game raises it, and in the left hand
  const raised = body('A', 0, { 'Right Arm': mul(at([6 * PX, Y + 4 * PX, 0]), mul(angles(rad(18), 0, 0), at([0, -4 * PX, 0]))) });
  assert.deepEqual(gripIssues(raised as never, HALF, 'Right', shovel(gameHold(raised.parts['Right Arm'], 'Right', GAME_DISPLAY.handheld, 12 * PX, 1).cf), [], halfOf, N), []);
  assert.deepEqual(gripIssues(a as never, HALF, 'Left', shovel(gameHold(a.parts['Left Arm'], 'Left', GAME_DISPLAY.handheld, 12 * PX, 1).cf), [], halfOf, N), []);
  // a metre forward of the hand: not in it
  assert.deepEqual(hows(gripIssues(a as never, HALF, 'Right', shovel(mul(at([0, 0, -1]), hold.cf)), [], halfOf, N)), ['hand']);
  // through the torso (#133: the spades in the backs)
  const inBody = gripIssues(a as never, HALF, 'Right', shovel(chain(torso, angles(0, rad(90), 0))), [], halfOf, N);
  assert.ok(hows(inBody).includes('body') && inBody.find((x) => x.how === 'body')!.what === 'spade в теле', JSON.stringify(inBody));
  // behind the back at the shoulders, a pose that puts the hand there on purpose lets it be
  const back = shovel(chain(torso, at([0, 0.7, 1.2]), angles(0, rad(90), rad(45))));
  assert.ok(hows(gripIssues(a as never, HALF, 'Right', back, [], halfOf, N)).includes('back'));
  assert.ok(!hows(gripIssues(a as never, HALF, 'Right', back, [], halfOf, N, { back: true })).includes('back'));
  // along the forearm, its handle by the fist
  const along = gripIssues(a as never, HALF, 'Right', shovel(chain(arm, at([0, -0.9, -0.45]), angles(0, rad(90), rad(45)))), [], halfOf, N);
  assert.ok(hows(along).includes('along'), JSON.stringify(along));
  // in the head of another hero (#135)
  const c = hold.cf, other = body('B', 3, { Head: at([c[0], c[1], c[2]]) });
  const inHead = gripIssues(a as never, HALF, 'Right', shovel(hold.cf), [a as never, other as never], halfOf, N);
  assert.deepEqual(inHead.map((x) => x.what), ['spade в голове B']);
});

test('the arm of an item: raised 18 degrees forward reads 18; one turned out of the torso carries what its hand holds', () => {
  const raised = body('A', 0, { 'Right Arm': mul(at([6 * PX, Y, 0]), angles(rad(18), 0, 0)) });
  assert.ok(Math.abs(armPitch(raised as never, 'Right')! - 18) < 1e-9);
  assert.ok(Math.abs(armPitch(body('A', 0) as never, 'Right')!) < 1e-9);
  // the right arm turned in about its shoulder, its hand in the torso: turned out, and the shovel in its hand with it
  const a = body('A', 0, { 'Right Arm': mul(at([6 * PX, Y + 4 * PX, 0]), mul(mul(angles(rad(12), 0, 0), angles(0, 0, rad(-25))), at([0, -4 * PX, 0]))) }), arm = a.parts['Right Arm'];
  const hold = gameHold(arm, 'Right', GAME_DISPLAY.handheld, 12 * PX, 1);
  const s = { camera: { cf: at([0, 0, 0]), fovY: 40 }, actors: [a], props: [{ id: 'A1spade', asset: 'wh:spade', cf: hold.cf, scale: hold.scale, visible: true }, { id: 'B1spade', asset: 'wh:spade', cf: hold.cf, scale: 1, visible: true }], fx: [] } as unknown as SceneState;
  const out = armsOutOfTorso(s, halfOf, (id) => (id === 'A' ? [{ id: 'A1spade', side: 'Right' }] : []));
  const arm2 = (out.actors[0] as unknown as { parts: Record<R6Part, CFrame> }).parts['Right Arm'];
  assert.notDeepEqual(arm2, arm, 'рука вынута из тела');
  const rel0 = mul(inv(arm), hold.cf), rel1 = mul(inv(arm2), out.props[0].cf);
  assert.ok(rel0.every((v, i) => Math.abs(v - rel1[i]) < 1e-9), 'лопата в той же руке');
  assert.deepEqual(out.props[1].cf, hold.cf, 'чужое не тронуто');
  // without the list the props stay (the old call)
  assert.deepEqual(armsOutOfTorso(s, halfOf).props[0].cf, hold.cf);
});

import { gameItemFor, legacyHeldItems } from '../src/library-checks.ts';
test('minecraft hold of the library: a spade of cells held by an angle on the palm is a miss, an item of the game and the cake are not', () => {
  assert.equal(gameItemFor('spade_gold'), 'golden_shovel');
  assert.equal(gameItemFor('diamond_sword'), 'diamond_sword');
  assert.equal(gameItemFor('megaphone'), null);
  const metrics = { spade: { grip: [0, -0.06, -0.2] }, shovel: { grip: null, display: { kind: 'handheld' } }, cake: { grip: [0.94, -0.06, 0.76] }, megaphone: { grip: [0, -0.06, -0.2] } };
  assert.deepEqual(legacyHeldItems(['spade', 'spade', 'shovel', 'cake', 'megaphone'], metrics), ['minecraft hold spade: предмет собран из клеток с углом hand и держится не как в игре, нужен предмет игры {"item": "iron_shovel"} в библиотеке']);
  assert.deepEqual(legacyHeldItems(['spade'], metrics, (gap) => gap === 'minecraft hold spade'), []);
});

import { faceSeen, headInFrame } from '../src/plan-checks.ts';
test('back: a head in the frame with its face turned away is told from a face seen and from a head out of the frame', () => {
  const a = body('A', 0), shot = (eye: CFrame) => ({ camera: { cf: eye, fovY: 40 }, actors: [a], props: [], fx: [] }) as unknown as SceneState;
  const front = mul(at([0, 3, -10]), angles(0, Math.PI, 0)), behind = at([0, 3, 10]), away = mul(at([0, 3, 10]), angles(0, Math.PI, 0));
  assert.ok(headInFrame(shot(front), a as never, 16 / 9) && faceSeen(shot(front), a as never, 16 / 9), 'лицом к объективу');
  assert.ok(headInFrame(shot(behind), a as never, 16 / 9) && !faceSeen(shot(behind), a as never, 16 / 9), 'спиной: голова в кадре, лица нет');
  assert.ok(!headInFrame(shot(away), a as never, 16 / 9), 'объектив смотрит прочь');
});

import { blinks, lensStep, tPose } from '../src/plan-checks.ts';
test('pose, camera, lost: a T-pose, a lens that jumps, a thing that blinks', () => {
  const N = { arm: 80, side: 0.9, elbow: 15 };
  const arms = (deg: number) => body('A', 0, { 'Right Arm': mul(at([6 * PX, Y, 0]), angles(0, 0, rad(deg))), 'Left Arm': mul(at([-6 * PX, Y, 0]), angles(0, 0, rad(-deg))) });
  assert.ok(tPose(arms(90) as never, N), 'руки в стороны');
  assert.ok(!tPose(arms(40) as never, N) && !tPose(arms(160) as never, N), 'руки ниже и над головой');
  assert.ok(!tPose({ ...arms(90), bend: { 'Right Arm': 40 } } as never, N), 'согнутый локоть');
  assert.ok(!tPose(body('A', 0) as never, N));
  const cam = (yaw: number, z = 10, fovY = 40) => ({ cf: mul(at([0, 3, z]), angles(0, rad(yaw), 0)), fovY });
  const st = lensStep(cam(0), cam(8), [0, 3, 0]);
  assert.ok(Math.abs(st.deg - 8) < 1e-6 && st.move === 0 && st.fov === 0);
  assert.ok(Math.abs(lensStep(cam(0), cam(0, 9), [0, 3, 0]).move - 1 / 9) < 1e-9);
  assert.ok(Math.abs(lensStep(cam(0), cam(0, 10, 44), null).fov - 0.1) < 1e-9);
  const f = false, T = true;
  assert.deepEqual(blinks([T, T, f, f, T, f, T, f, f, f, f, f, f, f, T], 2, 5), [{ from: 2, frames: 2 }]);
  assert.deepEqual(blinks([f, f, T, T, f, f], 2, 5), [], 'вход и уход не мигание');
});

import { jerkRuns } from '../src/plan-checks.ts';
test('jerk: a 4 Hz lift train is a tremor, a 1.1 Hz sway and a smooth turn are not, a one-frame jump is a snap', () => {
  const fps = 30, n = { snap: 0.25, ratio: 3, eps: 0.006, swing: 0.03, flips: 3, window: 15, least: 0.4 * fps };
  const track = (f: (t: number) => number, frames = 60) => Array.from({ length: frames }, (_, i) => [0, f(i / fps), 0] as Vec3);
  // a body jolted up and down 0.08 four times a second (x08@16, #136: a train of short lifts)
  const lifts = jerkRuns(track((t) => 0.08 * (1 - Math.abs(((t * 8) % 2) - 1))), n, 1);
  assert.ok(lifts.tremors.length === 1 && lifts.tremors[0].frames > 0.4 * fps, JSON.stringify(lifts.tremors));
  assert.deepEqual(jerkRuns(track((t) => 0.2 * Math.sin(2 * Math.PI * 1.1 * t)), n, 1).tremors, [], 'качание на воде');
  assert.deepEqual(jerkRuns(track((t) => 0.02 * Math.sin(2 * Math.PI * 0.3 * t)), n, 1).tremors, [], 'дыхание');
  // hops of 0.6 every 0.4 s are jumps on purpose, not a tremor (the live plan of standard-plan.test.ts); without the
  // limit of a hop the same track reads as one
  const hops = track((t) => 0.6 * (1 - Math.abs(((t / 0.2) % 2) - 1)));
  assert.equal(jerkRuns(hops, n, 1).tremors.length, 1);
  assert.deepEqual(jerkRuns(hops, { ...n, most: 0.25 }, 1).tremors, [], 'прыжки');
  assert.equal(jerkRuns(track((t) => 0.08 * (1 - Math.abs(((t * 8) % 2) - 1))), { ...n, most: 0.25 }, 1).tremors.length, 1, 'дрожь остаётся дрожью');
  // a head that turns smoothly, then one that jumps 30 degrees in a frame (a point 1 stud ahead moves 0.5)
  const turn = (f: (i: number) => number) => Array.from({ length: 30 }, (_, i) => [Math.sin(f(i)), 0, -Math.cos(f(i))] as Vec3);
  assert.deepEqual(jerkRuns(turn((i) => (i / 29) * 1.2), { ...n, swing: 0.07 }).snaps, []);
  assert.deepEqual(jerkRuns(turn((i) => (i < 15 ? 0 : 0.52)), { ...n, swing: 0.07 }).snaps, [15]);
  // a gap (out of sight) breaks the track
  const gap = track((t) => 0.08 * (1 - Math.abs(((t * 8) % 2) - 1))).map((p, i) => (i % 5 === 0 ? null : p));
  assert.deepEqual(jerkRuns(gap, n, 1).tremors, []);
});

import { STOPS_BODY as STOPS_BODY_F, Solids as SolidsF } from '@sancho/assets/blocky-solid';
import { boxTopUnder, postureOf, restPoints, supportGap } from '../src/plan-checks.ts';
test('float: a body standing, lifted, lying on a bed and sitting on a slab, measured over what carries it', () => {
  // the ground at 0, a bed block 0.5 high at x 5..7, a slab 1.25 high at x -7..-5
  const world = new SolidsF([{ block: 1, origin: [0, 0, 0], boxes: [[-50, -2, -50, 50, 0, 50, STOPS_BODY_F], [5, 0, -2, 7, 0.5, 2, STOPS_BODY_F], [-7, 0, -2, -5, 1.25, 2, STOPS_BODY_F]] }]);
  const top = (p: Vec3) => { const y = world.floor([p[0], p[1] + 0.3, p[2]], 0.6, 4); return y === null ? null : { y, what: 'блоком' }; };
  const up = (dy: number) => { const b = body('A', 0); return { ...b, parts: Object.fromEntries(Object.entries(b.parts).map(([k, c]) => [k, [c[0], c[1] + dy, ...c.slice(2)] as unknown as CFrame])) }; };
  assert.equal(postureOf(body('A', 0) as never), 'stand');
  assert.ok(Math.abs(supportGap(restPoints(body('A', 0) as never, HALF), top)!.gap) < 1e-9, 'стоит на земле');
  assert.ok(Math.abs(supportGap(restPoints(up(0.3) as never, HALF), top)!.gap - 0.3) < 1e-9, 'висит');
  // lying on its back on the bed: the torso turned a quarter about x, its back on the bed top, the head on it too
  const lay = (y: number) => { const R = angles(rad(-90), 0, 0); const parts = { Torso: mul(at([6, y, 0]), R), Head: mul(at([6, y, -10 * PX]), R), 'Right Arm': mul(at([6 + 6 * PX, y, 0]), R), 'Left Arm': mul(at([6 - 6 * PX, y, 0]), R), 'Right Leg': mul(at([6 + 2 * PX, y, 12 * PX]), R), 'Left Leg': mul(at([6 - 2 * PX, y, 12 * PX]), R) }; return { ...body('A', 6), parts }; };
  assert.equal(postureOf(lay(0.5 + 2 * PX) as never), 'lie');
  assert.ok(Math.abs(supportGap(restPoints(lay(0.5 + 2 * PX) as never, HALF), top)!.gap) < 1e-9, 'лежит на кровати');
  assert.ok(supportGap(restPoints(lay(0.5 + 2 * PX + 0.85) as never, HALF), top)!.gap > 0.46, 'висит над полотенцем (#97)');
  // a box under a point: the top of another body
  assert.ok(Math.abs(boxTopUnder([0, 6, 0], { cf: at([0, 4.2, 0]), half: [0.6, 0.6, 0.6] })! - 4.8) < 1e-9);
  assert.equal(boxTopUnder([5, 6, 0], { cf: at([0, 4.2, 0]), half: [0.6, 0.6, 0.6] }), null);
});

import { flightIssues } from '../src/plan-checks.ts';
test('flight: a thrown thing flies a parabola (linear ease with an arc); a smooth ease stops it in the air', () => {
  const n = { air: 0.3, hand: 0.5, join: 0.3 };
  assert.deepEqual(flightIssues([{ kind: 'vball', at: [0, 3, 0], to: [6, 3, 0], arc: 2, ease: 'linear' }], n), []);
  assert.deepEqual(flightIssues([{ kind: 'vball', at: [0, 3, 0], to: [6, 3, 0], arc: 2, ease: 'smooth' }], n), ['vball: полёт с ease smooth не дуга броска, висит в воздухе']);
  assert.deepEqual(flightIssues([{ kind: 'crab', at: [0, 0, 0], to: [2, 0, 0], ease: 'smooth' }], n), [], 'ползёт по земле');
  // a heap that grows out of the sand on its spot is a dig, not a throw (x05, shot 5)
  assert.deepEqual(flightIssues([{ kind: 'heap', at: [4, -1.8, 2], to: [4, 0, 2], ease: 'out' }], n), [], 'куча растёт на месте');
  assert.equal(flightIssues([{ kind: 'heap', at: [4, -1.8, 2], to: [6, 0, 2], ease: 'out' }], n).length, 1, 'вверх и в сторону: бросок');
});

test('camera: a jump is a step over the norm and well over the steps beside it; a fast move of many frames is not', () => {
  // (steps in shares of the norm) a lens that follows a runner: every frame over the norm
  assert.deepEqual(lensJumps([undefined, 1.3, 1.4, 1.3, 1.5, 1.4, 1.2], 3), []);
  // one frame that jumps in a quiet shot, and one at the start of a move
  assert.deepEqual(lensJumps([undefined, 0.1, 0.1, 2.4, 0.1, 0.1], 3), [3]);
  assert.deepEqual(lensJumps([undefined, 3.2, 0.2, 0.2], 3), [1]);
  // a small step is never a jump
  assert.deepEqual(lensJumps([undefined, 0, 0.9, 0], 3), []);
});
