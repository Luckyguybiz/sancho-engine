// Ground under actors (coordinator 15 Nov): an actor over terrain the own renderer does not draw stands on nothing; a
// floor, a table, a jump, a knock and a hand that carries them are ground.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { groundBoxes, onWater, standsOnNothing } from '../src/ground.ts';
import { libraryDir } from '../src/library-dir.ts';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const part = (x: number, y: number, z: number, size: number[], extra = {}) => ({ cf: [x, y, z, ...I], size, transparency: 0, ...extra }) as never;
const actor = (id: string, x: number, footY: number, z: number, scale = 1) => ({ id, scale, visible: true, root: [x, footY + 3 * scale, z, ...I], parts: {
  Torso: [x, footY + 3 * scale, z, ...I], Head: [x, footY + 4.5 * scale, z, ...I], 'Left Leg': [x - 0.5 * scale, footY + 1 * scale, z, ...I], 'Right Leg': [x + 0.5 * scale, footY + 1 * scale, z, ...I],
  'Left Arm': [x - 1.5 * scale, footY + 3 * scale, z, ...I], 'Right Arm': [x + 1.5 * scale, footY + 3 * scale, z, ...I] } }) as never;

test('ground: a floor, a table top and a jump carry an actor; nothing under it is a gap', () => {
  const boxes = groundBoxes([part(0, -0.5, 0, [40, 1, 40]), part(30, 3, 0, [4, 0.5, 4]), part(60, 0, 0, [10, 1, 10], { transparency: 1 })]);
  assert.deepEqual(standsOnNothing(boxes, [actor('floor', 5, 0, 5), actor('jump', 8, 2.5, 0), actor('table', 30, 3.25, 0)]), []);
  assert.deepEqual(standsOnNothing(boxes, [actor('sky', 100, 0, 0), actor('glass', 60, 0.5, 0)]), ['sky', 'glass'], 'невидимая деталь землёй не считается');
  assert.deepEqual(standsOnNothing(boxes, [{ ...(actor('hidden', 100, 0, 0) as object), visible: false } as never]), []);
  // a body grown down to a speck (before a puff) with its feet a hair under the floor's top still stands on it
  assert.deepEqual(standsOnNothing(boxes, [actor('speck', 5, -0.1, 5, 0.05)]), []);
  // a rotated plank: its world box is what counts
  const turned = groundBoxes([{ cf: [0, 0, 0, 0, -1, 0, 1, 0, 0, 0, 0, 1], size: [1, 20, 1], transparency: 0 } as never]);
  assert.ok(turned[0].x1 - turned[0].x0 > 19 && turned[0].top < 1);
});

test('water: a body on the surface of a water of the place; in it, over it in a jump and carried are not', () => {
  // a river along z, 12.5 studs wide, its surface flush with the banks (video 3: solid light blue blocks)
  const river = [{ area: [0, -150, 12.5, 177.5] as const, name: 'река' }], N = { deep: 0.5, lift: 0.85 };
  const ids = (actors: never[]) => onWater(river, actors, N).map((x) => x.id);
  assert.deepEqual(ids([actor('walks', 6, 0, 20), actor('bank', 20, 0, 20), actor('knee', 6, -1.2, 40), actor('swims', 6, -4, 60), actor('jumps', 6, 2, 80)]), ['walks']);
  assert.equal(onWater(river, [actor('walks', 6, 0, 20)], N)[0].water.name, 'река');
  assert.deepEqual(ids([{ ...(actor('hidden', 6, 0, 20) as object), visible: false } as never]), []);
  // a child on a shoulder of who stands in the water to the waist
  assert.deepEqual(ids([actor('dad', 6, -2.5, 20), actor('child', 6, 2.4, 20, 0.5)]), []);
  // a pond higher than the ground: its own surface; corners given in any order
  const pond = [{ area: [40, 40, 30, 30] as const, top: 2.5 }];
  assert.deepEqual(onWater(pond, [actor('on', 35, 2.5, 35), actor('under', 31, 0, 31)], N).map((x) => x.id), ['on']);
  assert.deepEqual(onWater([], [actor('walks', 6, 0, 20)], N), [], 'a plan that names no water is asked nothing');
});

test('ground: an actor carried in a giant hand stands on that hand', () => {
  const giant = actor('giant', 0, 0, 0, 6), boxes = groundBoxes([part(0, -0.5, 0, [40, 1, 40])]);
  // in the hand: above the right arm of the giant, far from its root
  const hand = (giant as { parts: Record<string, number[]> }).parts['Right Arm'];
  assert.deepEqual(standsOnNothing(boxes, [giant, actor('lily', hand[0] + 2, hand[1] + 1.5, 0)]), []);
  assert.deepEqual(standsOnNothing(boxes, [giant, actor('lily', hand[0] + 30, hand[1] + 1.5, 0)]), ['lily'], 'далеко от руки уже пустота');
});

const lib = (() => { try { const d = libraryDir(); return fs.existsSync(path.join(d, 'zones', 'hub-v003-beach.json')) ? d : null; } catch { return null; } })();
test('ground in the hub: the city carries its marks, the beach of terrain does not', { skip: lib ? false : 'нет библиотеки по замку' }, () => {
  const zone = (id: string) => groundBoxes(JSON.parse(fs.readFileSync(path.join(lib!, 'zones', `hub-v003-${id}.json`), 'utf8')).parts);
  const idx = JSON.parse(fs.readFileSync(path.join(lib!, 'zones', 'index-hub-v003.json'), 'utf8')) as { id: string; marks?: Record<string, { pos: number[] }> }[];
  const at = (z: string, m: string) => idx.find((x) => x.id === z)!.marks![m].pos;
  const c = at('city', 'center'), b = at('beach', 'center');
  assert.deepEqual(standsOnNothing(zone('city'), [actor('a', c[0], c[1], c[2])]), []);
  assert.deepEqual(standsOnNothing(zone('beach'), [actor('b', b[0], b[1], b[2])]), ['b'], 'пляж из рельефа: под актёром пусто');
});
