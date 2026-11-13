import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { exportHub, MATERIALS, sunDirection } from '../src/hub-export.ts';
import { readPlace, find, cframeOf } from '../src/rbxl.ts';

const HUB = '/Users/lucky/Roblox Истории Claude/library/scene/hub-v003.rbxl';
const skip = fs.existsSync(HUB) ? false : 'нет library/scene/hub-v003.rbxl';

test('rbxl: hub place reads whole, with lighting, WH data and dressed actors', { skip, timeout: 120000 }, () => {
  const p = readPlace(HUB);
  assert.ok(p.insts.size > 200000);
  const L = find(p, 'Lighting')!;
  assert.equal(L.props.Brightness !== undefined, true);
  const dad = find(p, 'ServerStorage.WH.Actors.dad__1')!;
  assert.ok(dad.child('Head') && dad.child('Torso'));
  assert.deepEqual(cframeOf(dad.child('Torso')!.props.CFrame)!.length, 12);
  const h = exportHub(p, { place: HUB, prefix: 'hub-v003' });
  assert.ok(h.index.some((z) => z.id === 'classroom') && h.index.some((z) => z.id === 'city-v003'));
  const dadAsset = h.characters.find((c) => c.id === 'dad')!;
  assert.equal(dadAsset.outfits['1'].shirt?.image, 'rbxassetid://18623419404');
  assert.equal(dadAsset.outfits['1'].accessories[0].mesh?.id, 'rbxassetid://126419857184288');
  assert.ok(Object.keys(dadAsset.faces).length >= 9);
  assert.ok(h.lighting.sky?.up);
});

test('materials and sun direction', () => {
  assert.equal(MATERIALS[1376], 'Asphalt');
  assert.equal(MATERIALS[848], 'Brick');
  const s = sunDirection('13:48:00', 30);
  const want = [-0.451, 0.885, 0.113];
  assert.ok(Math.hypot(s[0] - want[0], s[1] - want[1], s[2] - want[2]) < 0.06, String(s));
});
