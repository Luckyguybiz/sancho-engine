// The water of a place: who is on its surface (the rule `water`; src/water.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onWater } from '../src/water.ts';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const actor = (id: string, x: number, footY: number, z: number, scale = 1) => ({ id, scale, visible: true, root: [x, footY + 3 * scale, z, ...I], parts: {
  Torso: [x, footY + 3 * scale, z, ...I], Head: [x, footY + 4.5 * scale, z, ...I], 'Left Leg': [x - 0.5 * scale, footY + 1 * scale, z, ...I], 'Right Leg': [x + 0.5 * scale, footY + 1 * scale, z, ...I],
  'Left Arm': [x - 1.5 * scale, footY + 3 * scale, z, ...I], 'Right Arm': [x + 1.5 * scale, footY + 3 * scale, z, ...I] } }) as never;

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
