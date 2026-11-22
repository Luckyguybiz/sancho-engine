// The game's own light (ADR 0012, decision 47): faces by their way, the darkness of a corner, the flood of a torch's
// light and of the sky under a roof, the light map of the time of day, the light baked into a place's mesh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BlockGrid, atlasLayout, gridTiles, meshGrid } from '../src/blocky-mesh.ts';
import { AO_SHUT, FACE_LIGHT, cornerOcclusion, emission, entityShade, gameLook, gameSky, levelsAt, lightField, lightVolume, lightmap, lightmapAt, lightmapTable, ticksOf } from '../src/blocky-light.ts';
import { BLOCKY_DAY, BLOCKY_SUNSET } from '../src/blocky-library.ts';
import { parseBlock } from '../src/blocky-mesh.ts';

const grid = (cells: [number, number, number, string][]): BlockGrid => { const g = new BlockGrid(); for (const [x, y, z, b] of cells) g.set(x, y, z, b); return g; };
const near = (a: number, b: number, e = 1e-6) => Math.abs(a - b) <= e;

test('a face is as bright as the way it looks: top 1, bottom 0.5, north and south 0.8, east and west 0.6', () => {
  assert.deepEqual(FACE_LIGHT, { up: 1, down: 0.5, north: 0.8, south: 0.8, east: 0.6, west: 0.6 });
});

test('a corner is darker by the blocks around it; both sides shut shut the corner too', () => {
  assert.equal(cornerOcclusion(false, false, false), 1);
  assert.ok(near(cornerOcclusion(true, false, false), (3 + AO_SHUT) / 4));
  assert.ok(near(cornerOcclusion(false, false, true), (3 + AO_SHUT) / 4));
  assert.ok(near(cornerOcclusion(true, false, true), (2 + 2 * AO_SHUT) / 4));
  // two sides shut: the diagonal counts as shut whether it is there or not
  assert.equal(cornerOcclusion(true, true, false), cornerOcclusion(true, true, true));
  assert.ok(near(cornerOcclusion(true, true, false), (1 + 3 * AO_SHUT) / 4));
});

test('what shines: the game\'s levels; a candle and a furnace only lit', () => {
  assert.deepEqual(['torch', 'lantern', 'lantern[hanging=true]', 'soul_lantern', 'glowstone', 'jack_o_lantern', 'furnace[lit=true]', 'furnace', 'candle', 'candle[lit=true]', 'red_candle[candles=2,lit=true]', 'candle[lit=false]', 'stone'].map((b) => emission(parseBlock(b))),
    [14, 15, 15, 10, 15, 15, 13, 0, 0, 3, 6, 0, 0]);
  // a lantern's light reaches fifteen steps: 15 in its cell, 1 fourteen blocks away along a floor
  const cells: [number, number, number, string][] = [[0, 1, 0, 'lantern']];
  for (let x = -1; x <= 16; x++) cells.push([x, 0, 0, 'stone'], [x, 2, 0, 'stone'], [x, 1, -1, 'stone'], [x, 1, 1, 'stone']);
  cells.push([-1, 1, 0, 'stone']);
  const f = lightField(grid(cells));
  assert.deepEqual([0, 1, 7, 14, 15].map((x) => f.raw(x, 1, 0)[1]), [15, 14, 8, 1, 0]);
});

test('a torch lights a closed room one level less a block; the walls stop it', () => {
  // a stone box 7x7, three high inside, a torch in the middle of its floor
  const cells: [number, number, number, string][] = [];
  for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) for (let y = 0; y <= 4; y++) {
    const wall = Math.abs(x) === 4 || Math.abs(z) === 4 || y === 0 || y === 4;
    if (wall) cells.push([x, y, z, 'stone']);
  }
  cells.push([0, 1, 0, 'torch']);
  const f = lightField(grid(cells));
  assert.deepEqual([0, 1, 2, 3].map((x) => f.raw(x, 1, 0)[1]), [14, 13, 12, 11]);
  assert.equal(f.raw(2, 2, 2)[1], 14 - 5);
  // no sky in a closed room, the open sky outside it; a wall holds no light, its faces see the room's
  assert.equal(f.raw(0, 2, 0)[0], 0);
  assert.deepEqual(f.raw(5, 1, 0), [15, 0]);
  assert.equal(f.opaque(4, 1, 0), true);
  assert.deepEqual(f.at(4, 1, 0), [14, 10]);
});

test('under a roof the sky\'s light falls one level a block from the nearest open place', () => {
  // a roof over a strip open at its east end: x 0..6 covered at y 3, open from x 7
  const cells: [number, number, number, string][] = [];
  for (let x = -1; x <= 10; x++) for (let z = -1; z <= 1; z++) cells.push([x, 0, z, 'grass_block']);
  for (let x = -1; x <= 6; x++) for (let z = -1; z <= 1; z++) cells.push([x, 3, z, 'oak_planks']);
  for (let x = -1; x <= 6; x++) { cells.push([x, 1, -1, 'oak_planks'], [x, 2, -1, 'oak_planks'], [x, 1, 1, 'oak_planks'], [x, 2, 1, 'oak_planks']); }
  for (let y = 1; y <= 2; y++) cells.push([-1, y, 0, 'oak_planks']);
  const f = lightField(grid(cells));
  assert.deepEqual([8, 7, 6, 5, 4, 3].map((x) => f.raw(x, 1, 0)[0]), [15, 15, 14, 13, 12, 11]);
  // leaves take a level: sky under a crown of leaves is 14
  const tree = lightField(grid([[0, 0, 0, 'grass_block'], [0, 3, 0, 'oak_leaves'], [1, 0, 0, 'grass_block']]));
  assert.equal(tree.raw(0, 2, 0)[0], 14);
  assert.equal(tree.raw(1, 2, 0)[0], 15);
});

test('the light map: dark is not black, the sky dims and turns blue at night and warm at sunset, block light does not change', () => {
  const day = gameSky({ clock: 13 }), sunset = gameSky({ clock: 18.5 }), night = gameSky({ clock: 20 }), cave = gameSky({ clock: 12, sky: 0 });
  assert.equal(ticksOf(13), 7000);
  assert.equal(day.skyDarken, 1);
  assert.ok(night.skyDarken < 0.25 && night.moon && !day.moon);
  const d = lightmap(15, 0, day), s = lightmap(15, 0, sunset), n = lightmap(15, 0, night);
  assert.ok(d.every((v) => v > 0.95), `день ${d}`);
  assert.ok(s[0] > s[2] && s[0] < d[0], `закат тёплый и темнее дня ${s}`);
  assert.ok(n[2] > n[0] + 0.1 && n[0] < 0.6, `ночь синеватая и тусклая ${n}`);
  const black = lightmap(0, 0, day);
  assert.ok(black[0] > 0.05 && black[0] < 0.4, `тёмное не чёрное ${black}`);
  // a torch's light is the same by day, at night and under the ground, and warm in its middle levels
  for (const sky of [day, night, cave]) assert.deepEqual(lightmap(0, 14, sky).map((v) => Math.round(v * 100)), lightmap(0, 14, day).map((v) => Math.round(v * 100)));
  const mid = lightmap(0, 8, day);
  assert.ok(mid[0] > mid[1] && mid[1] > mid[2], `свет блоков тёплый ${mid}`);
  // at the brightness 'Bright' a room lit by lamps stays warm: red holds, green and blue fall away; a room at level 9
  // of a lamp and 5 of the sky through a window is no grey
  for (const [sky, blk] of [[0, 9], [5, 9], [0, 12], [3, 6]] as const) {
    const c = lightmap(sky, blk, day, 1);
    assert.ok(c[0] > (blk >= 9 ? 0.85 : 0.6) && c[0] - c[2] > 0.12 && c[1] < c[0], `комната ${sky}/${blk}: ${c.map((v) => v.toFixed(2))}`);
  }
  assert.ok(lightmap(15, 0, cave).every((v, k) => near(v, lightmap(0, 0, cave)[k])), 'под землёй неба нет');
  // a level more is never darker
  for (let l = 1; l < 16; l++) assert.ok(lightmap(l, 0, day)[1] >= lightmap(l - 1, 0, day)[1] && lightmap(0, l, day)[1] >= lightmap(0, l - 1, day)[1]);
  // the picture the renderer samples gives the same numbers at whole levels
  const t = lightmapTable(day);
  assert.deepEqual(lightmapAt(t, 15, 0).map((v) => Math.round(v * 255)), d.map((v) => Math.round(v * 255)));
});

test('the game\'s two lamps of its creatures: a top in full light, the sides by their angle, no face black', () => {
  assert.equal(entityShade([0, 1, 0]), 1);
  assert.ok(near(entityShade([0, 0, 1]), entityShade([0, 0, -1])) && entityShade([0, 0, 1]) > 0.7 && entityShade([0, 0, 1]) < 0.8);
  assert.ok(entityShade([1, 0, 0]) < entityShade([0, 0, 1]) && entityShade([0, -1, 0]) >= 0.4);
});

test('a place\'s mesh carries the game\'s light per vertex; its heroes read the levels where they stand', () => {
  // a floor with a wall on its north side and a lantern
  const cells: [number, number, number, string][] = [];
  for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) cells.push([x, 0, z, 'stone']);
  for (let x = -3; x <= 3; x++) for (let y = 1; y <= 3; y++) cells.push([x, y, -3, 'stone']);
  cells.push([0, 1, 0, 'lantern']);
  const g = grid(cells), f = lightField(g);
  const m = meshGrid(g, atlasLayout(gridTiles(g)), { light: f });
  assert.equal(m.light!.length, m.positions.length);
  // the floor's top: its corners against the wall are darker than its open corners; a side face is 0.6 or 0.8
  const tops: number[] = [], sides = new Set<number>();
  for (let i = 0; i < m.positions.length / 3; i++) {
    const ny = m.normals[i * 3 + 1], nx = m.normals[i * 3];
    if (ny === 1 && m.positions[i * 3 + 1] === 2.5 && m.positions[i * 3 + 2] === -2 * 2.5 && Math.abs(m.positions[i * 3]) < 7) tops.push(m.light![i * 3]);
    if (nx !== 0) sides.add(Math.round(m.light![i * 3] * 10) / 10);
  }
  assert.ok(tops.length && Math.max(...tops) < 1, `пол у стены ${tops}`);
  assert.ok([...sides].every((v) => v <= 0.6 + 1e-9), `бока ${[...sides]}`);
  // the lantern's own cell is 15, a cell beside it 14; the open sky over the floor 15
  let lamp = 0;
  for (let i = 0; i < m.positions.length / 3; i++) lamp = Math.max(lamp, m.light![i * 3 + 2]);
  assert.equal(lamp, 15);
  const v = lightVolume(f, 2.5, [f.min[0] * 2.5, (f.min[1] - 1) * 2.5, f.min[2] * 2.5]);
  const bytes = Uint8Array.from(Buffer.from(v.levels, 'base64'));
  assert.equal(bytes.length, v.size[0] * v.size[1] * v.size[2]);
  // a point in the middle of the cell beside the lantern, one block up: sky 15, block 14
  assert.deepEqual(levelsAt(v, bytes, [1.5 * 2.5, 0.5 * 2.5, 0.5 * 2.5]), [15, 14]);
  assert.deepEqual(levelsAt(v, bytes, [500, 0, 0]), [15, 0], 'вне места открытое небо');
  // without a light field the mesh is as it was: no light
  assert.equal(meshGrid(g, atlasLayout(gridTiles(g))).light, undefined);
});

test('the look of a shot: its light names it (a sunset its warm colour), else the film\'s', () => {
  const film = { grade: 0.5, brightness: 1 };
  assert.deepEqual(gameLook(undefined, film), film);
  assert.deepEqual(gameLook((BLOCKY_DAY as { game?: object }).game, film), film, 'день берёт значение фильма');
  assert.deepEqual(gameLook(BLOCKY_SUNSET.game, film), { grade: 2, brightness: 1 }, 'закат несёт свой тёплый оттенок');
  assert.deepEqual(gameLook({ brightness: 0.5 }, film), { grade: 0.5, brightness: 0.5 });
  assert.deepEqual(gameLook({ grade: 0 }, { grade: 0.5, brightness: 1 }), { grade: 0, brightness: 1 }, 'ноль это значение, а не пропуск');
});
