import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { exportHub, MATERIALS, sunDirection } from '../src/hub-export.ts';
import { readPlace, find, cframeOf, SPECIAL } from '../src/rbxl.ts';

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

test('a special CFrame rotation id names the first two columns, and the matrix is a rotation', () => {
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]];
  let n = 0;
  for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) {
    if (a % 3 === b % 3) continue;
    const r = SPECIAL[6 * a + b + 1];
    assert.deepEqual([r[0], r[3], r[6]], axes[a], `столбец 0 у ${6 * a + b + 1}`);
    assert.deepEqual([r[1], r[4], r[7]], axes[b], `столбец 1 у ${6 * a + b + 1}`);
    const det = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]);
    assert.equal(det, 1);
    n++;
  }
  assert.equal(n, 24);
  // 90 degrees about Y as Studio stores it: right (0, 0, -1), up (0, 1, 0) is id 6*5+1+1, look vector (-1, 0, 0)
  assert.deepEqual(SPECIAL[32], [0, 0, 1, 0, 1, 0, -1, 0, 0]);
});

test('rbxl: the paired marks of the hub face each other, as Studio reads them', { skip, timeout: 120000 }, () => {
  const p = readPlace(HUB);
  const marks: Record<string, number[]> = {};
  const walk = (x: (typeof p.roots)[number]) => { if (/^Mark_pair_[ab]$/.test(x.name) && !marks[x.name]) marks[x.name] = cframeOf(x.props.CFrame)!; for (const c of x.children) walk(c); };
  for (const r of p.roots) walk(r);
  const a = marks.Mark_pair_a, b = marks.Mark_pair_b;
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = Math.hypot(d[0], d[1], d[2]);
  const look = [-a[5], -a[8], -a[11]];
  assert.ok((look[0] * d[0] + look[1] * d[1] + look[2] * d[2]) / len > 0.99, 'Mark_pair_a смотрит на Mark_pair_b');
});

const HUB5 = '/Users/lucky/Roblox Истории Claude/library/scene/hub-v005.rbxl';
test('rbxl: a place saved with Content properties reads like the old one (hub-v005 against hub-v003)', { skip: fs.existsSync(HUB5) && !skip ? false : 'нет hub-v005 или hub-v003', timeout: 180000 }, () => {
  const p5 = readPlace(HUB5), p3 = readPlace(HUB);
  // no property type is left unread, and the old names answer
  assert.deepEqual([...p5.unknown.keys()].filter((k) => k.endsWith(':34')), []);
  const shirt = (p: typeof p5, n: string) => find(p, `ServerStorage.WH.Actors.${n}`)!.children.find((c) => c.cls === 'Shirt')!.props.ShirtTemplate;
  assert.equal(shirt(p5, 'dad__1'), shirt(p3, 'dad__1'));
  assert.match(String(shirt(p5, 'wd_police__1')), /id=\d+/);
  // the cast and the zones come out the same, the new roles on top
  const h3 = exportHub(p3, { place: HUB, prefix: 'hub-v003' }), h5 = exportHub(p5, { place: HUB5, prefix: 'hub-v003' });
  for (const c of h3.characters) assert.deepEqual(h5.characters.find((x) => x.id === c.id), c, c.id);
  assert.ok(h5.characters.filter((c) => c.id.startsWith('wd_')).every((c) => Object.values(c.outfits).every((o) => o.shirt?.image || o.pants?.image || o.tshirt)), 'у образов склада есть одежда');
  const zone = (h: typeof h3, id: string) => h.chunks.find((c) => c.id === id)!.parts;
  assert.deepEqual(zone(h5, 'hub-v003-kitchen'), zone(h3, 'hub-v003-kitchen'));
  assert.deepEqual(zone(h5, 'hub-v003-beach'), zone(h3, 'hub-v003-beach'), 'объединения находят свою сетку по Content');
});
