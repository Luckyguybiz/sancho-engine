// The checks of a plan that need no picture (ADR 0012, decisions 26-28): a body in a wall, a lens in a block or behind
// one, the soles of a body, how much a body and a lens moved, the longest run of quiet frames.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, R6Part, SceneState, Vec3 } from '@sancho/schema';
import { STOPS_BODY, STOPS_SIGHT, Solids } from '@sancho/assets/blocky-solid';
import { bodyBlocks, bodyBoxes, bodyHits, bodyMotion, lensIssues, lensMotion, longestRun, sightOf, soles } from '../src/plan-checks.ts';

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
