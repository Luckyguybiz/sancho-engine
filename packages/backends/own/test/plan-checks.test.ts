// The checks of a plan that need no picture (ADR 0012, decisions 26-28): a body in a wall, a lens in a block or behind
// one, the soles of a body, how much a body and a lens moved, the longest run of quiet frames.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, R6Part, SceneState, Vec3 } from '@sancho/schema';
import { STOPS_BODY, STOPS_SIGHT, Solids } from '@sancho/assets/blocky-solid';
import { bodyBlocks, bodyBoxes, bodyHits, bodyMotion, faceCovered, forearmBoxes, foreground, headOverTop, headVeiled, lensIssues, lensMotion, longestRun, sightOf, soles } from '../src/plan-checks.ts';

const at = (x: number, y: number, z: number): CFrame => [x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const HALF: Partial<Record<R6Part, Vec3>> = { Head: [0.6, 0.6, 0.6], Torso: [0.6, 0.9, 0.3], 'Right Arm': [0.3, 0.9, 0.3], 'Left Arm': [0.3, 0.9, 0.3], 'Right Leg': [0.3, 0.9, 0.3], 'Left Leg': [0.3, 0.9, 0.3] };
/** a body that stands at (x, z) on the height 0 */
const body = (id: string, x: number, z: number, o: Record<string, unknown> = {}) => ({
  id, character: 'a', outfit: '1', root: at(x, 2.7, z), scale: 1, joints: {}, face: 'calm', visible: true,
  parts: { Torso: at(x, 2.7, z), Head: at(x, 4.2, z), 'Right Arm': at(x + 0.9, 2.7, z), 'Left Arm': at(x - 0.9, 2.7, z), 'Right Leg': at(x + 0.3, 0.9, z), 'Left Leg': at(x - 0.3, 0.9, z) }, ...o,
}) as never;
// the ground and a wall 2 studs thick along x at z = -6..-4, 6 studs tall
const world = new Solids([{ block: 1, origin: [0, 0, 0], boxes: [[-50, -2, -50, 50, 0, 50, STOPS_BODY | STOPS_SIGHT], [-10, 0, -6, 10, 6, -4, STOPS_BODY | STOPS_SIGHT]] }]);
const scene = (eye: CFrame, actors: unknown[]): SceneState => ({ camera: { cf: eye, fovY: 40 }, actors, props: [], fx: [] }) as unknown as SceneState;

test('a body and a wall: on the ground and beside the wall nothing, in the wall its parts with their depth', () => {
  assert.deepEqual(bodyHits(world, body('A', 0, 0), HALF), []);
  assert.deepEqual(bodyHits(world, body('A', 0, -3.6), HALF), [], 'у стены, рука касается');
  const hits = bodyHits(world, body('A', 0, -5), HALF);
  assert.deepEqual(hits.map((h) => h.part).sort(), ['Head', 'Left Arm', 'Left Leg', 'Right Arm', 'Right Leg', 'Torso']);
  assert.ok(hits.every((h) => h.depth > 0.5));
  // a bent knee is two boxes: the lower half turns back. Facing the wall it goes away from it; with the back to the
  // wall it goes into it
  const facing = body('A', 0, -3.6, { bend: { 'Right Leg': 90 } });
  assert.equal(bodyBoxes(facing, HALF).length, 7);
  assert.deepEqual(bodyHits(world, facing, HALF), []);
  const parts = (body('A', 0, -3.6) as { parts: Record<string, CFrame> }).parts;
  const away = body('A', 0, -3.6, { parts: { ...parts, 'Right Leg': [0.3, 0.9, -3.6, -1, 0, 0, 0, 1, 0, 0, 0, -1] }, bend: { 'Right Leg': 90 } });
  assert.deepEqual(bodyHits(world, away, HALF).map((h) => h.part), ['Right Leg'], 'голень ушла в стену');
});

test('the lens: inside a block, its subject behind a wall, a free sight', () => {
  const south = at(0, 3, 10); // looks to -Z
  assert.deepEqual(lensIssues(world, scene(south, [body('A', 0, 0)]), 16 / 9, 'A'), []);
  assert.deepEqual(lensIssues(world, scene(south, [body('A', 0, -9)]), 16 / 9, 'A'), ['sight A'], 'герой за стеной');
  assert.equal(sightOf(world, scene(south, [body('A', 30, 0)]), body('A', 30, 0), 16 / 9), 'out', 'вне кадра');
  // nobody named: everyone the frame holds is behind blocks
  assert.deepEqual(lensIssues(world, scene(south, [body('A', -2, -9), body('B', 2, -9)]), 16 / 9), ['sight A+B']);
  assert.deepEqual(lensIssues(world, scene(south, [body('A', -2, -9), body('B', 2, 0)]), 16 / 9), []);
  assert.deepEqual(lensIssues(world, scene(at(0, 3, -5), [body('A', 0, -12)]), 16 / 9, 'A'), ['lens в блоке', 'sight A']);
});

test('the soles, the motion of a body and of a lens, the longest quiet run', () => {
  const a = body('A', 0, 0);
  const s = soles(a, HALF);
  assert.deepEqual(s.map((x) => [x.side, x.at, x.low]), [['Right', [0.3, 0, 0], 0], ['Left', [-0.3, 0, 0], 0]]);
  // a knee bent a quarter turn: the lower half lies back, its sole behind the knee and standing upright
  const bent = soles(body('A', 0, 0, { bend: { 'Right Leg': 90 } }), HALF)[0];
  assert.ok(Math.abs(bent.at[1] - 0.9) < 1e-9 && Math.abs(bent.at[2] - 0.9) < 1e-9 && Math.abs(bent.low - 0.6) < 1e-9, JSON.stringify(bent));
  assert.equal(bodyMotion(a, a, HALF), 0);
  assert.ok(Math.abs(bodyMotion(a, body('A', 0.5, 0), HALF) - 0.5) < 1e-9);
  assert.ok(bodyMotion(a, body('A', 0, 0, { bend: { 'Right Arm': 30 } }), HALF) > 0.3, 'согнутый локоть это движение');
  const cam = scene(at(0, 3, 10), []);
  assert.equal(lensMotion(cam, cam), 0);
  assert.ok(lensMotion(cam, scene(at(0.2, 3, 10), [])) > 0.19);
  assert.deepEqual(longestRun([false, true, true, false, true, true, true, false]), { from: 4, frames: 3 });
  assert.equal(longestRun([false, false]), null);
});

test('the hero of a frame behind a body: a back between the lens and its head, a lens inside a body; a hug does not count', () => {
  const south = at(0, 4.2, 10), half = () => HALF; // the lens at the height of a head, looks to -Z
  assert.equal(bodyBlocks(scene(south, [body('A', 0, 0), body('B', 3, 0)]), half, 'A'), null, 'другой стоит рядом');
  assert.equal(bodyBlocks(scene(south, [body('A', 0, 0), body('B', 0, 5)]), half, 'A'), 'B', 'другой стоит между объективом и героем');
  assert.equal(bodyBlocks(scene(south, [body('A', 0, 0), body('B', 0, 9.8)]), half, 'A'), 'B', 'объектив в чужой голове');
  assert.equal(bodyBlocks(scene(south, [body('A', 0, 0), body('B', 0, 1)]), half, 'A'), null, 'вплотную к герою: объятие, руки у щёк');
  assert.equal(bodyBlocks(scene(south, [body('A', 0, 0), body('B', 0, 5, { visible: false })]), half, 'A'), null, 'кого нет в кадре, тот не закрывает');
  assert.equal(bodyBlocks(scene(south, [body('B', 0, 5)]), half, 'A'), null, 'героя нет');
});


test('the face of the hero of a frame: a forearm or a thing between it and the lens covers its share; the eyes over the top of the frame', () => {
  // the body faces -Z (the front of its head looks to -Z); the lens stands before it at the height of the head
  const front = at(0, 4.2, -10), half = () => HALF, turned: CFrame = [0, 4.2, -10, -1, 0, 0, 0, 1, 0, 0, 0, -1]; // looks to +Z
  const lens = (cf: CFrame, actors: unknown[]) => ({ camera: { cf, fovY: 40 }, actors, props: [], fx: [] }) as never;
  void front;
  assert.deepEqual(faceCovered(lens(turned, [body('A', 0, 0)]), half, 'A', 16 / 9), { share: 0, by: '' });
  // its own arm raised before the face: the forearm (the lower half of the arm) lies over a part of it
  const parts = (body('A', 0, 0) as { parts: Record<string, CFrame> }).parts;
  const raised = body('A', 0, 0, { parts: { ...parts, 'Right Arm': at(0.3, 4.9, -0.9) } });
  assert.equal(forearmBoxes(raised, HALF).length, 2);
  const c = faceCovered(lens(turned, [raised]), half, 'A', 16 / 9)!;
  assert.ok(c.share > 0.1 && c.by === 'A Right Arm', JSON.stringify(c));
  // a thing before the face covers it too; one behind the head does not
  assert.ok(faceCovered(lens(turned, [body('A', 0, 0)]), half, 'A', 16 / 9, [{ name: 'cake', box: { cf: at(0, 4.2, -2), half: [1, 1, 0.3] } }])!.share > 0.9);
  assert.equal(faceCovered(lens(turned, [body('A', 0, 0)]), half, 'A', 16 / 9, [{ name: 'cake', box: { cf: at(0, 4.2, 3), half: [1, 1, 0.3] } }])!.share, 0);
  // a thing with its faces covers only where a face of it is: an umbrella's canopy over the head and its handle beside
  // the face, whose box round them holds the whole face (decision 51)
  const umbrella = { name: 'umbrella', box: { cf: at(0.4, 5, -0.9), half: [1.2, 1.6, 1.2] as Vec3 }, faces: [{ cf: at(0.2, 6.2, -0.4), half: [1.2, 0.01, 1.2] as Vec3 }, { cf: at(1.3, 4.6, -0.9), half: [0.1, 1.4, 0.1] as Vec3 }] };
  assert.equal(faceCovered(lens(turned, [body('A', 0, 0)]), half, 'A', 16 / 9, [umbrella])!.share, 0, 'купол над головой, ручка сбоку');
  assert.ok(faceCovered(lens(turned, [body('A', 0, 0)]), half, 'A', 16 / 9, [{ name: 'umbrella', box: umbrella.box }])!.share > 0.9, 'та же вещь коробкой закрывала лицо');
  assert.ok(faceCovered(lens(turned, [body('A', 0, 0)]), half, 'A', 16 / 9, [{ ...umbrella, faces: [{ cf: at(0, 4.2, -1.5), half: [0.8, 0.8, 0.01] as Vec3 }] }])!.share > 0.5, 'грань перед лицом закрывает');
  // seen from behind the face is not in the frame at all: nothing to cover
  assert.equal(faceCovered(lens(at(0, 4.2, 10), [body('A', 0, 0)]), half, 'A', 16 / 9), null);
  // the eyes: in the frame at the height of the lens, over its top when the lens stands so near and low that they leave it
  assert.equal(headOverTop(lens(turned, [body('A', 0, 0)]), half, 'A'), 0);
  assert.ok(headOverTop(lens([0, 3.4, -1.6, -1, 0, 0, 0, 1, 0, 0, 0, -1], [body('A', 0, 0)]), half, 'A')! > 0.2);
  assert.equal(headOverTop(lens(turned, [body('A', 0, -20)]), half, 'A'), null, 'голова за объективом');
});

// ---------------------------------------------------------------- decision 53 (the owner's remarks of 22 Nov 2026)
import { GAME_HELD, ThingSolid, boxCover, faceSeen, fistBox, frameFilled, handTouches, headAngle, heldIssues, insideBox, obbOverlap, palmShift, screenBox } from '../src/plan-checks.ts';

test('a thing in a hand: smaller than a hand of the game holds one, or with its middle in the fist, is a miss; one sunk in the fist goes to the palm', () => {
  const a = body('A', 0, 0) as { parts: Record<string, CFrame> };
  // the right arm hangs: its end at the height 1.8, x 0.9; the fist is the cube of its width there
  const fist = fistBox(a as never, HALF, 'Right')!;
  assert.ok(Math.abs(fist.cf[1] - 2.1) < 1e-9 && fist.half[0] === 0.3);
  // the garlic of 0:24: 0.7 studs long, its middle in the fist
  const garlic = { cf: at(0.9, 1.95, -0.1), half: [0.35, 0.1, 0.17] as Vec3 };
  assert.deepEqual(heldIssues(a as never, HALF, 'Right', garlic, 0.6), [`размер 0.70 стада, в руке игры от ${(0.6 * GAME_HELD).toFixed(2)}`, 'серединой в кулаке']);
  // a loaf of the game's size in front of the palm holds the rule
  const loaf = { cf: at(0.9, 2.0, -0.95), half: [0.6, 0.15, 0.6] as Vec3 };
  assert.deepEqual(heldIssues(a as never, HALF, 'Right', loaf, 0.6), []);
  // the palm: a thing sunk in the fist goes out to the front of it, a thing held by its end stays
  const shift = palmShift(a as never, HALF, 'Right', garlic)!;
  const moved: Vec3 = [garlic.cf[0] + shift[0], garlic.cf[1] + shift[1], garlic.cf[2] + shift[2]];
  assert.ok(!insideBox(moved, fist) && moved[2] < -0.3 && Math.abs(moved[0] - 0.9) < 1e-9, `${moved}`);
  assert.equal(palmShift(a as never, HALF, 'Right', loaf), null);
});

test('the things of a place are solid: a body through a door, a lens inside a thing, a frame filled by a wall', () => {
  // a door leaf: a slab 2 wide, 4 tall, 0.4 thick, its faces as plates of its model
  const door = new ThingSolid([
    [[-1, 0, -0.2], [1, 4, -0.2]], [[-1, 0, 0.2], [1, 4, 0.2]], [[-1, 0, -0.2], [-1, 4, 0.2]], [[1, 0, -0.2], [1, 4, 0.2]], [[-1, 0, -0.2], [1, 0, 0.2]], [[-1, 4, -0.2], [1, 4, 0.2]],
  ]);
  const place = at(0, 0, -3), torso = (z: number) => ({ cf: at(0, 2.7, z), half: [0.6, 0.9, 0.3] as Vec3 });
  assert.equal(door.depth(torso(0), place, 1), 0, 'стоит перед дверью');
  assert.ok(door.depth(torso(-3), place, 1) > 0.25, 'проходит сквозь створку');
  assert.ok(door.depth(torso(-3.4), place, 2) > 0.25, 'и у двери вдвое крупнее');
  assert.ok(door.inside([0, 2, -3], place, 1) && !door.inside([0, 2, 0], place, 1), 'объектив внутри створки');
  // a glass face stops a body, not a look
  const glass = new ThingSolid([[[-1, 0, 0], [1, 4, 0], true]]);
  assert.ok(glass.depth(torso(0), at(0, 0, 0), 1) > 0.25);
  assert.equal(glass.segment([0, 2, 5], [0, 2, -5], at(0, 0, 0), 1), null);
  assert.ok(Math.abs(door.segment([0, 2, 5], [0, 2, -5], place, 1)! - 7.8) < 0.05);
  // the frame: a wall right before the lens fills it, a far one does not
  const lens = scene(at(0, 3, 0), []);
  assert.equal(frameFilled(lens, 16 / 9, (a, b) => door.segment(a, b, at(0, 0, -1), 4)), 1);
  assert.equal(frameFilled(lens, 16 / 9, (a, b) => door.segment(a, b, at(0, 0, -30), 1)), 0);
});

test('a face on the screen, its box under a plate, a head turned to a point, a hand on another', () => {
  const front: CFrame = [0, 4.2, -10, -1, 0, 0, 0, 1, 0, 0, 0, -1]; // looks to +Z at the face of a body that faces -Z
  const s = scene(front, [body('A', 0, 0)]);
  assert.ok(faceSeen(s, body('A', 0, 0), 16 / 9));
  assert.ok(!faceSeen(scene(at(0, 4.2, 10), [body('A', 0, 0)]), body('A', 0, 0), 16 / 9), 'со спины лица нет');
  const b = screenBox(s, { cf: at(0, 4.2, 0), half: [0.6, 0.6, 0.6] }, 1920, 1080)!;
  assert.ok(Math.abs((b.x0 + b.x1) / 2 - 960) < 1 && Math.abs((b.y0 + b.y1) / 2 - 540) < 1);
  assert.equal(boxCover(b, { x0: 0, y0: 0, x1: 100, y1: 100 }), 0);
  assert.ok(Math.abs(boxCover(b, { x0: 0, y0: 0, x1: 960, y1: 1080 }) - 0.5) < 1e-6);
  // the face looks to -Z: a point ahead is 0 degrees off, one behind 180, one to the side 90
  assert.ok(headAngle(body('A', 0, 0), [0, 4.2, -10])! < 1e-6);
  assert.ok(Math.abs(headAngle(body('A', 0, 0), [0, 4.2, 10])! - 180) < 1e-6);
  assert.ok(Math.abs(headAngle(body('A', 0, 0), [10, 4.2, 0], true)! - 90) < 1e-6);
  // a hand on another's body is a touch; arms that hang side by side are not
  const parts = (body('A', 0, 0) as { parts: Record<string, CFrame> }).parts;
  const reach = body('A', 0, 0, { parts: { ...parts, 'Right Arm': [0.9, 2.7, -0.9, 1, 0, 0, 0, 0, -1, 0, 1, 0] } });
  assert.deepEqual(handTouches([reach, body('B', 0.9, -1.9)] as never, () => HALF), [{ who: 'A', side: 'Right', to: 'B' }]);
  assert.deepEqual(handTouches([body('A', 0, 0), body('B', 2.6, 0)] as never, () => HALF), []);
  assert.ok(obbOverlap({ cf: at(0, 0, 0), half: [1, 1, 1] }, { cf: at(1.5, 0, 0), half: [1, 1, 1] }) && !obbOverlap({ cf: at(0, 0, 0), half: [1, 1, 1] }, { cf: at(2.5, 0, 0), half: [1, 1, 1] }));
});

test('the foreground: a back or a block near the lens fills the frame before the hero; the floor and a body far behind do not', () => {
  const south = at(0, 4.2, 10), half = () => HALF; // the lens at the height of a head, 10 studs before the hero, looks to -Z
  const hit = (from: Vec3, to: Vec3) => world.segment(from, to, STOPS_SIGHT);
  const free = foreground(scene(south, [body('A', 0, 0)]), half, 'A', 16 / 9, hit);
  assert.ok(free && free.share === 0, `свободный кадр: ${free?.share}`);
  // another hero 1.5 studs before the lens: its back fills most of the frame (a shot over the shoulder gone too near)
  const back = foreground(scene(south, [body('A', 0, 0), body('B', 0.6, 8.5)]), half, 'A', 16 / 9, hit);
  assert.ok(back && back.share > 0.33 && back.by === 'B', `спина у объектива: ${JSON.stringify(back)}`);
  // the same hero standing beside the hero (as far as it) and one behind it do not count
  const beside = foreground(scene(south, [body('A', 0, 0), body('B', 3, 0), body('C', 0, -4)]), half, 'A', 16 / 9, hit);
  assert.ok(beside && beside.share === 0, `рядом и позади: ${JSON.stringify(beside)}`);
  // a wall between the lens and the hero (the wall of the world at z -6..-4, the lens behind it looking at a hero beyond)
  const wall = foreground(scene(at(0, 4.2, 2), [body('A', 0, -12)]), half, 'A', 16 / 9, hit);
  assert.ok(wall && wall.share > 0.33 && wall.by === 'блок', `стена: ${JSON.stringify(wall)}`);
  // a lens looking down at a hero far away sees the floor before it: the floor does not count
  const down: CFrame = [0, 12, 12, 1, 0, 0, 0, 0.8, 0.6, 0, -0.6, 0.8];
  const floor = foreground(scene(down, [body('A', 0, 0)]), half, 'A', 16 / 9, hit);
  assert.ok(floor && floor.share === 0, `пол: ${JSON.stringify(floor)}`);
  assert.equal(foreground(scene(south, [body('B', 0, 5)]), half, 'A', 16 / 9, hit), null, 'героя нет');
});

test('the head of the hero behind a block: a wall between the lens and the head; a free way, a head out of the frame', () => {
  const hit = (from: Vec3, to: Vec3) => world.segment(from, to, STOPS_SIGHT);
  assert.equal(headVeiled(scene(at(0, 4.2, 10), [body('A', 0, 0)]), 'A', 16 / 9, hit), false, 'свободно');
  assert.equal(headVeiled(scene(at(0, 4.2, 2), [body('A', 0, -12)]), 'A', 16 / 9, hit), true, 'стена между объективом и головой');
  assert.equal(headVeiled(scene(at(0, 4.2, 2), [body('A', 40, -12)]), 'A', 16 / 9, hit), false, 'голова вне кадра');
});

test('a creature of the game: a figure that stands, a crab gone in the middle of a shot, a crab that comes from the edge (#273, #276, #277)', async () => {
  const { mobTrack, creatureOf } = await import('../src/plan-checks.ts');
  assert.deepEqual(['crab_step1', 'chicken', 'shark_fin', 'fin_helmet', 'fishing_rod', 'catapult'].map(creatureOf), ['crab', 'chicken', 'shark', undefined, undefined, undefined]);
  const at = (sig: string, inside = true) => ({ sig, inside });
  // a figure: one frame of the model in one place for 40 frames
  assert.deepEqual(mobTrack(Array.from({ length: 40 }, () => at('crab 1 0 2'))).still, { from: 1, frames: 39 });
  // frames of the model in turn, every 5 frames: no run longer than 4
  assert.equal(mobTrack(Array.from({ length: 40 }, (_, i) => at(`crab_walk${Math.floor(i / 5) % 2} 1 0 2`))).still!.frames, 4);
  // out of sight a figure is nobody's trouble
  assert.equal(mobTrack(Array.from({ length: 40 }, () => at('crab 1 0 2', false))).still, null);
  // gone in the middle of a shot inside the frame, and back
  const gone = mobTrack([at('a'), at('b'), null, null, at('c'), at('d')]);
  assert.deepEqual([gone.out, gone.in], [[2], [4]]);
  // there from the first frame of the shot (a cut), walks out past the edge, then its record ends: no pop
  const walked = mobTrack([at('a'), at('b'), at('c', false), null, null]);
  assert.deepEqual([walked.in, walked.out], [[], []]);
  // comes in from outside the frame: first shown out of the frame, then inside
  const came = mobTrack([undefined, undefined, at('a', false), at('b')]);
  assert.deepEqual([came.in, came.out], [[], []]);
});

test('the line of the eyes behind a thing: asked over the middle of the head, in the frame only (#270)', async () => {
  const { headVeiled } = await import('../src/plan-checks.ts');
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const s = { camera: { cf: [0, 5, 20, ...I], fovY: 40 }, actors: [{ id: 'A', visible: true, scale: 1, parts: { Head: [0, 5, 0, ...I] } }] } as never;
  const asked: number[][] = [];
  // a wall five studs before the head hides it; the ray goes to the point asked
  assert.equal(headVeiled(s, 'A', 16 / 9, (from, to) => { asked.push([...to]); return 15; }), true);
  assert.equal(headVeiled(s, 'A', 16 / 9, (from, to) => { asked.push([...to]); return 15; }, 0.25), true);
  assert.deepEqual(asked, [[0, 5, 0], [0, 5.25, 0]]);
  // nothing in the way, or a thing at the head itself (nearer than 0.6 to it)
  assert.equal(headVeiled(s, 'A', 16 / 9, () => null, 0.25), false);
  assert.equal(headVeiled(s, 'A', 16 / 9, () => 19.7, 0.25), false);
  // a head out of the frame is not asked
  assert.equal(headVeiled({ camera: { cf: [0, 5, 20, ...I], fovY: 40 }, actors: [{ id: 'A', visible: true, scale: 1, parts: { Head: [60, 5, 0, ...I] } }] } as never, 'A', 16 / 9, () => 5, 0.25), false);
});

test('the head behind a thing of the place: two bars over the line of the eyes (#117, #124), an umbrella before one who lies (#235, #272)', async () => {
  const { headVeiled } = await import('../src/plan-checks.ts');
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const one = (head: number[], eye: number[]) => ({ camera: { cf: eye, fovY: 40 }, actors: [{ id: 'MIK', visible: true, scale: 1, parts: { Head: head } }] }) as never;
  // the arm rests of the judge's tower: two thin bars across the frame, ten studs before the one who sits, a hair over
  // the middle of his head. The way to the middle of the head goes under them; the way to his eyes does not.
  const bars = new ThingSolid([[[-2, 5.1, 0], [2, 5.2, 0]], [[-2, 5.6, 0], [2, 5.7, 0]]]);
  const sits = one([0, 5, 0, ...I], [0, 5, 20, ...I]), toBars = (a: Vec3, b: Vec3) => bars.segment(a, b, at(0, 0, 10), 1);
  assert.equal(headVeiled(sits, 'MIK', 16 / 9, toBars), false, 'до середины головы путь свободен: так правка и прошла мимо проверки');
  assert.equal(headVeiled(sits, 'MIK', 16 / 9, toBars, 0.25), true, 'перекладина на линии глаз');
  // turned to the court, the bars are behind him: nothing between the lens and his eyes
  assert.equal(headVeiled(sits, 'MIK', 16 / 9, (a, b) => bars.segment(a, b, at(0, 0, -10), 1), 0.25), false);
  // the night on the beach: Mikey sleeps on his towel, the umbrella stands between him and the lens
  const umbrella = new ThingSolid([[[-3, 0.2, 0], [3, 3, 0]]]), toUmbrella = (a: Vec3, b: Vec3) => umbrella.segment(a, b, at(0, 0, 6), 1);
  const lies = [0, 0.6, 0, ...I];
  assert.equal(headVeiled(one(lies, [0, 1, 20, ...I]), 'MIK', 16 / 9, toUmbrella, 0.25), true, 'зонтик закрывает спящего');
  // the same night from the side of the sea (the lens turned round): the umbrella is behind him
  assert.equal(headVeiled(one(lies, [0, 1, -20, -1, 0, 0, 0, 1, 0, 0, 0, -1]), 'MIK', 16 / 9, toUmbrella, 0.25), false, 'со стороны моря он виден');
});

test('a thing of a hand gone for a shot and back is a gap; put down, given, or after another place it is not (the notes «пропал предмет»)', async () => {
  const { heldGaps } = await import('../src/plan-checks.ts');
  const A = (kinds: string[]) => ({ props: kinds.map((kind) => ({ kind })) });
  const shot = (jj: string[] | null, o: Record<string, unknown> = {}) => ({ dur: 2, at: [0, 0, 0], actors: { ...(jj ? { JJ: A(jj) } : {}), MIK: A([]) }, ...o });
  assert.deepEqual(heldGaps([shot(['spade']), shot([]), shot(['spade'])] as never), [{ who: 'JJ', kind: 'spade', shot: 1, gone: [2], back: 3 }]);
  assert.deepEqual(heldGaps([shot(['spade']), shot(['spade']), shot(['spade'])] as never), []);
  // put down between: the spade is a prop of the place
  assert.deepEqual(heldGaps([shot(['spade']), shot([], { props: [{ kind: 'spade' }] }), shot(['spade'])] as never), []);
  // given: in the other hero's hand between
  assert.deepEqual(heldGaps([shot(['spade']), { dur: 2, at: [0, 0, 0], actors: { JJ: A([]), MIK: A(['spade']) } }, shot(['spade'])] as never), []);
  // the hero is not in the shot between: nothing to see
  assert.deepEqual(heldGaps([shot(['spade']), shot(null), shot(['spade'])] as never), []);
  // another place between (another scene, another time)
  assert.deepEqual(heldGaps([shot(['spade']), shot([], { at: [50, 0, 0] }), shot(['spade'])] as never), []);
  // dropped for good, or gone longer than three shots: the plan's own story
  assert.deepEqual(heldGaps([shot(['spade']), shot([]), shot([])] as never), []);
  assert.deepEqual(heldGaps([shot(['spade']), shot([]), shot([]), shot([]), shot([]), shot(['spade'])] as never), []);
  // let go inside the first shot (t1): it was not in the hand at the cut
  assert.deepEqual(heldGaps([{ dur: 2, at: [0, 0, 0], actors: { JJ: { props: [{ kind: 'spade', t1: 1 }] } } }, shot([]), shot(['spade'])] as never), []);
});

test('a thing of the place that touches nothing hangs in the air: a slice beside a hand that moved away, at the end of its flight (#302); on the ground, in a hand, on another thing it does not', async () => {
  const { thingTouches } = await import('../src/plan-checks.ts');
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const box = (x: number, y: number, z: number, h: [number, number, number]) => ({ cf: [x, y, z, ...I], half: h }) as never;
  const slice = box(0, 4.4, 0, [0.3, 0.3, 0.05]);
  // the ground is at 0: a box is in the blocks by how far its bottom is under it
  const blocks = (g: { cf: number[]; half: number[] }) => Math.max(0, g.half[1] - g.cf[1]);
  const arm = (x: number) => box(x, 4.4, 0, [0.3, 0.9, 0.3]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const none: any = { blocks, bodies: [], others: [] };
  assert.equal(thingTouches(slice, none), false, 'ломтик на высоте груди, рядом никого');
  assert.equal(thingTouches(slice, { ...none, bodies: [arm(1.6)] }), false, 'рука ушла на стад в сторону: висит');
  assert.equal(thingTouches(slice, { ...none, bodies: [arm(0.5)] }), true, 'в руке');
  assert.equal(thingTouches(box(0, 0.3, 0, [0.3, 0.3, 0.05]), none), true, 'лежит на земле');
  assert.equal(thingTouches(box(0, 0.5, 0, [0.3, 0.3, 0.05]), none), false, 'две десятых над землёй: уже висит');
  assert.equal(thingTouches(box(0, 0.38, 0, [0.3, 0.3, 0.05]), none), true, 'восемь сотых над землёй: поставлен на неё');
  // on a table: another thing whose model the box is in
  const table = { box: box(0, 2, 0, [1, 2, 1]), depth: (g: { cf: number[]; half: number[] }) => Math.max(0, 4 - (g.cf[1] - g.half[1])) };
  assert.equal(thingTouches(box(0, 4.35, 0, [0.3, 0.3, 0.05]), { ...none, others: [table as never] }), true, 'на столе');
  assert.equal(thingTouches(box(0, 6, 0, [0.3, 0.3, 0.05]), { ...none, others: [table as never] }), false, 'над столом');
});

test('a knee thrown for one frame is a spike; a knee that bends and stays, a step of a walk, the first frames of a shot are not (#258, #264)', async () => {
  const { kneeSpikes } = await import('../src/plan-checks.ts');
  assert.deepEqual(kneeSpikes([0, 0, 0, 0, 38, 0, 0, 0], 4), [{ frame: 4, by: 38 }]);
  assert.deepEqual(kneeSpikes([0, 0, 10, 20, 30, 30, 30, 20, 10, 0], 4), [], 'a bend that rises, holds and falls');
  assert.deepEqual(kneeSpikes([35, 63, 84, 100, 112, 101, 42, 0, 18, 35], 4), [], 'the top of the cycle of a run: out of a rise, into a fall');
  assert.deepEqual(kneeSpikes([0, 0, 0, 0, 0, 0, 0, 41, 0, 0, 0, 52, 115, 144, 96, 26, 0], 4), [{ frame: 7, by: 41 }], 'a knee thrown before the run begins');
  assert.deepEqual(kneeSpikes([0, 0, 0, 3, 0, 3, 0], 4), [], 'under the norm');
  assert.deepEqual(kneeSpikes([0, 40, 0, 0, 0], 4), [], 'the first frame after a cut is not asked');
  assert.deepEqual(kneeSpikes([0, 0, 0, undefined, 30, 0, 0], 4), [{ frame: 4, by: 30 }].filter(() => false), 'a frame the body was not in sight');
});

test('two who talk close are not shot over a shoulder; who hides is not seen by who looks for it', async () => {
  const { overShoulder, seesHead } = await import('../src/plan-checks.ts');
  const N = { near: 12.5, deg: 20 };
  // the lens 8 studs before the hero, the listener 4 studs before the hero a little to the side: his head is in the way
  assert.equal(overShoulder([0, 4.5, 8], [0, 4.5, 0], [{ id: 'B', head: [0.8, 4.5, 4] }], N), 'B');
  // the listener beside the hero, no nearer to the lens: both faces are seen
  assert.equal(overShoulder([0, 4.5, 8], [0, 4.5, 0], [{ id: 'B', head: [4, 4.5, 0] }], N), null);
  // nearer to the lens but far off the line (the edge of a wide shot), or a passer-by 20 studs from the hero
  assert.equal(overShoulder([0, 4.5, 8], [0, 4.5, 0], [{ id: 'B', head: [5, 4.5, 4] }], N), null);
  assert.equal(overShoulder([0, 4.5, 30], [0, 4.5, 0], [{ id: 'B', head: [0.5, 4.5, 20] }], N), null);
  const S = { far: 40, deg: 60 }, open = () => null, wall = () => 3;
  assert.equal(seesHead([0, 4.5, 0], [0, 0, -1], [2, 4.5, -10], open, S), true, 'looks that way, nothing between');
  assert.equal(seesHead([0, 4.5, 0], [0, 0, -1], [2, 4.5, -10], wall, S), false, 'a wall on the line');
  assert.equal(seesHead([0, 4.5, 0], [0, 0, 1], [2, 4.5, -10], open, S), false, 'looks the other way');
  assert.equal(seesHead([0, 4.5, 0], [0, 0, -1], [0, 4.5, -60], open, S), false, 'too far');
});
