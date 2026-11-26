// The rules of the owner's notes of 26 Nov 2026 about the beach: #309 «стоят все друг в друге» (bodies in each other),
// #308 «jj пропадает» and #311 «персонажи, которые копают, пропадают» (a hero gone from a place the frame holds).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, R6Part, SceneState, Vec3 } from '@sancho/schema';
import { STOPS_BODY, STOPS_SIGHT, Solids } from '@sancho/assets/blocky-solid';
import { bodiesMeet, ghostSeen, hiddenByBody, obbDepth, pickAddressee, spotInFrame } from '../src/plan-checks.ts';

const at = (x: number, y: number, z: number): CFrame => [x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1];
/** a frame at a point whose long way (its own Y) lies along the world's Z: an arm stretched forward */
const forward = (x: number, y: number, z: number): CFrame => [x, y, z, 1, 0, 0, 0, 0, -1, 0, 1, 0];
const HALF: Partial<Record<R6Part, Vec3>> = { Head: [0.6, 0.6, 0.6], Torso: [0.6, 0.9, 0.3], 'Right Arm': [0.3, 0.9, 0.3], 'Left Arm': [0.3, 0.9, 0.3], 'Right Leg': [0.3, 0.9, 0.3], 'Left Leg': [0.3, 0.9, 0.3] };
const half = () => HALF;
/** a body that stands at (x, z) on the height 0, 2.4 studs wide with its arms down */
const body = (id: string, x: number, z: number, parts: Record<string, CFrame> = {}) => ({
  id, character: 'a', outfit: '1', root: at(x, 2.7, z), scale: 1, joints: {}, face: 'calm', visible: true,
  parts: { Torso: at(x, 2.7, z), Head: at(x, 4.2, z), 'Right Arm': at(x + 0.9, 2.7, z), 'Left Arm': at(x - 0.9, 2.7, z), 'Right Leg': at(x + 0.3, 0.9, z), 'Left Leg': at(x - 0.3, 0.9, z), ...parts },
}) as never;
const scene = (eye: CFrame, actors: unknown[]): SceneState => ({ camera: { cf: eye, fovY: 40 }, actors, props: [], fx: [] }) as unknown as SceneState;

test('how deep two boxes sit in each other: the shortest way that takes them apart', () => {
  const box = (cf: CFrame, h: Vec3 = [1, 1, 1]) => ({ cf, half: h });
  assert.equal(obbDepth(box(at(0, 0, 0)), box(at(3, 0, 0))), 0, 'врозь');
  assert.equal(obbDepth(box(at(0, 0, 0)), box(at(2, 0, 0))), 0, 'касаются гранью');
  assert.ok(Math.abs(obbDepth(box(at(0, 0, 0)), box(at(1.6, 0, 0))) - 0.4) < 1e-9, 'зашли на 0,4');
  assert.ok(Math.abs(obbDepth(box(at(0, 0, 0)), box(at(1.6, 0.5, 1.2))) - 0.4) < 1e-9, 'самый короткий выход из трёх');
  assert.ok(Math.abs(obbDepth(box(at(0, 0, 0), [2, 2, 2]), box(at(0.5, 0, 0), [0.5, 0.5, 0.5])) - 2) < 1e-9, 'коробка целиком внутри другой: путь наружу');
  // a box turned by 45 degrees about Y reaches 1.414 along X
  const c = Math.SQRT1_2, turned: CFrame = [2.2, 0, 0, c, 0, c, 0, 1, 0, -c, 0, c];
  assert.ok(Math.abs(obbDepth(box(at(0, 0, 0)), box(turned)) - (1 + Math.SQRT2 - 2.2)) < 1e-9, 'повёрнутая коробка');
  assert.equal(obbDepth(box(at(0, 0, 0)), box([2.5, 0, 0, c, 0, c, 0, 1, 0, -c, 0, c])), 0, 'повёрнутая коробка врозь');
});

test('bodies in each other (#309): the trunks and the arms at the sides by their depth, hands that meet are not told', () => {
  const deepest = (a: unknown, b: unknown) => bodiesMeet(a as never, b as never, HALF, HALF)[0];
  assert.equal(deepest(body('A', 0, 0), body('B', 2.4, 0)), undefined, 'плечом к плечу, руки касаются');
  assert.equal(deepest(body('A', 0, 0), body('B', 9, 0)), undefined, 'далеко');
  const near = deepest(body('A', 0, 0), body('B', 2.2, 0));
  assert.ok(near && Math.abs(near.depth - 0.2) < 1e-9 && !near.arm, 'руки вдоль тела зашли на 0,2: меньше нормы 0,25');
  // the owner's frame: the bodies 1.5 studs apart, an arm at the side of one in the torso of the other
  const merged = deepest(body('A', 0, 0), body('B', 1.5, 0));
  assert.ok(merged && merged.depth > 0.25 && !merged.arm, `стоят друг в друге: ${JSON.stringify(merged)}`);
  assert.ok(merged.at[0] > 0 && merged.at[0] < 1.5 && Math.abs(merged.at[2]) < 1e-9, `место, где части сошлись, между телами: ${merged.at}`);
  // two who face each other 2.4 apart with their arms stretched to each other: the hands meet, the trunks do not
  const a = body('A', 0, 0, { 'Right Arm': forward(0.9, 3.3, -1.2), 'Left Arm': forward(-0.9, 3.3, -1.2) });
  const b = body('B', 0, -3, { 'Right Arm': forward(-0.9, 3.3, -1.8), 'Left Arm': forward(0.9, 3.3, -1.8) });
  assert.deepEqual(bodiesMeet(a, b, HALF, HALF), [], 'руки, которые тянутся, вместе: рукопожатие, перетягивание');
  // an arm stretched into the other's torso is told as an arm (its own, larger depth of the rule)
  const poke = bodiesMeet(body('A', 0, 0, { 'Right Arm': forward(0.9, 3.3, -1.2) }), body('B', 0.9, -1.8), HALF, HALF)[0];
  assert.ok(poke && poke.arm && poke.a === 'Right Arm' && poke.b === 'Torso', `рука в чужом торсе: ${JSON.stringify(poke)}`);
});

test('a hero gone from a place the frame holds (#308, #311): the place is seen, free and empty', () => {
  const eye = at(0, 3, 12), n = { tall: 0.12, near: 1.5 }, ghost = body('JJ', 0, 0);
  assert.equal(ghostSeen(null, scene(eye, []), ghost, half, 16 / 9, n), true, 'место в кадре, никого нет');
  assert.equal(ghostSeen(null, scene(eye, [body('SIS', 4, 1)]), ghost, half, 16 / 9, n), true, 'другой герой стоит рядом, место видно');
  assert.equal(ghostSeen(null, scene(eye, []), body('JJ', 30, 0), half, 16 / 9, n), false, 'место за краем кадра');
  assert.equal(ghostSeen(null, scene(at(0, 3, -12), []), ghost, half, 16 / 9, n), false, 'место за спиной объектива');
  assert.equal(ghostSeen(null, scene(at(0, 3, 200), []), ghost, half, 16 / 9, n), false, 'общий план издалека: тело меньше 12% высоты кадра');
  assert.equal(ghostSeen(null, scene(eye, [body('JJ2', 0.5, 0)]), ghost, half, 16 / 9, n), false, 'на месте стоит другой: костюм сменился или место занято');
  assert.equal(ghostSeen(null, scene(eye, [body('SIS', 0, 3)]), ghost, half, 16 / 9, n), false, 'место закрыто чужим телом у объектива');
  // the ground and a wall 2 studs thick along x at z = -6..-4, 6 studs tall
  const world = new Solids([{ block: 1, origin: [0, 0, 0], boxes: [[-50, -2, -50, 50, 0, 50, STOPS_BODY | STOPS_SIGHT], [-10, 0, -6, 10, 6, -4, STOPS_BODY | STOPS_SIGHT]] }]);
  assert.equal(ghostSeen(world, scene(eye, []), ghost, half, 16 / 9, n), true, 'перед стеной');
  assert.equal(ghostSeen(world, scene(eye, []), body('JJ', 0, -8), half, 16 / 9, n), false, 'за стеной');
  assert.equal(ghostSeen(null, scene(eye, []), ghost, half, 16 / 9, n, () => 5), false, 'за предметом места');
  assert.equal(ghostSeen(null, scene(eye, []), ghost, half, 16 / 9, n, () => 11.9), true, 'предмет места за героем');
  // the lens stands where the hero stood: the place is much nearer the lens than the hero of the shot
  const m = { ...n, front: 0.6 };
  assert.equal(ghostSeen(null, scene(eye, [body('SIS', 3, 0)]), body('JJ', 0.5, 8), half, 16 / 9, m, undefined, 'SIS'), false, 'объектив на месте героя');
  assert.equal(ghostSeen(null, scene(eye, [body('SIS', 3, 0)]), body('JJ', -2, 1), half, 16 / 9, m, undefined, 'SIS'), true, 'место рядом с героем плана');
});

test('the place of a hero is seen with its head: a piece of a torso beside another head is not missed', () => {
  const eye = at(0, 3, 12), n = { tall: 0.12, near: 1.5 }, ghost = body('JJ', 0, 0);
  // (a thing of the place that stops every look aimed above the shoulders: the head is covered, the torso is not)
  assert.equal(ghostSeen(null, scene(eye, []), ghost, half, 16 / 9, n, (_from, to) => (to[1] > 3.5 ? 5 : null)), false, 'голова закрыта, торс виден');
  assert.equal(ghostSeen(null, scene(eye, []), ghost, half, 16 / 9, n, (_from, to) => (to[1] > 9 ? 5 : null)), true, 'голова и торс видны');
  // a low lens that cuts the head off by the top of the frame
  assert.equal(ghostSeen(null, scene(at(0, 1.2, 3.2), []), ghost, half, 16 / 9, n), false, 'голова за верхним краем кадра');
});

test('a meeting of two bodies behind a third part is hidden from the lens', () => {
  const eye = at(0, 3, 12), a = body('A', 0, 0), b = body('B', 0, 3);
  assert.equal(hiddenByBody(scene(eye, [a]), half, [0, 2.7, -2]), true, 'точка за телом');
  assert.equal(hiddenByBody(scene(eye, [a]), half, [3, 2.7, -2]), false, 'точка рядом с телом');
  assert.equal(hiddenByBody(scene(eye, [a]), half, [0, 2.7, 0], [{ id: 'A', part: 'Torso' }]), false, 'точка в самой части: часть не закрывает себя');
  assert.equal(hiddenByBody(scene(eye, [a, b]), half, [0, 2.7, 0], [{ id: 'A', part: 'Torso' }]), true, 'перед ней стоит другой');
  const sp = spotInFrame(scene(eye, []), [0, 3, 0], 16 / 9)!;
  assert.ok(Math.abs(sp.x) < 1e-9 && Math.abs(sp.y) < 1e-9 && Math.abs(5 * sp.tall - 5 / (2 * 12 * Math.tan((20 * Math.PI) / 180))) < 1e-9, 'рост тела в кадре: доля высоты кадра');
});

test('whom a line is said to: a bystander never takes the talk from whom the plan staged it with', () => {
  // (the beach, x05 shot 34: V1 speaks, the sister 7.1 studs away, V2 put back by the tool 3.4 studs away)
  assert.equal(pickAddressee([{ id: 'SIS', d: 7.1 }, { id: 'V2', d: 3.4 }], 12), 'V2', 'without the mark the nearest one takes the talk');
  assert.equal(pickAddressee([{ id: 'SIS', d: 7.1 }, { id: 'V2', d: 3.4, aside: true }], 12), 'SIS', 'who stands by is passed over');
  assert.equal(pickAddressee([{ id: 'SIS', d: 14 }, { id: 'V2', d: 3.4, aside: true }], 12), 'V2', 'nobody else in reach: the speaker does not talk past who stands by');
  assert.equal(pickAddressee([{ id: 'SIS', d: 14 }, { id: 'V2', d: 13, aside: true }], 12), null, 'nobody in reach');
  assert.equal(pickAddressee([{ id: 'A', d: 4 }, { id: 'B', d: 4 }], 12), 'B', 'two at one distance: the later one, as before the mark');
});
