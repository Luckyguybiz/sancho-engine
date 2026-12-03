// The block world's mesh (ADR 0012): hidden faces are dropped, every quad faces out, corners between blocks are
// shaded, textures stay inside their atlas cell, a scene description gives the same grid every time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK } from '../src/blocky-player.ts';
import { BlockGrid, CORNER_SHADE, atlasLayout, blockModel, gridTiles, groundRects, meshGrid, parseBlock, parseTileKey, tileKey, type BlockMesh } from '../src/blocky-mesh.ts';
import { buildScene, cloudBoxes, type SceneDescription } from '../src/blocky-scene.ts';
import { solidBoxes } from '../src/blocky-solid.ts';

const grid = (cells: [number, number, number, string][]): BlockGrid => { const g = new BlockGrid(); for (const [x, y, z, b] of cells) g.set(x, y, z, b); return g; };
const mesh = (g: BlockGrid, o: Parameters<typeof meshGrid>[2] = {}): BlockMesh => meshGrid(g, atlasLayout(gridTiles(g)), o);
const vert = (m: BlockMesh, i: number): [number, number, number] => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];

/** every triangle of the mesh winds counter-clockwise seen from its stated normal's side */
function windingErrors(m: BlockMesh): number {
  let bad = 0;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]].map((i) => vert(m, i));
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const i = m.indices[t] * 3;
    // a plant's plane stands upright and carries the ground's normal on purpose: it has no side to face
    if (m.normals[i + 1] === 1 && Math.abs(n[1]) < 1e-9) continue;
    if (n[0] * m.normals[i] + n[1] * m.normals[i + 1] + n[2] * m.normals[i + 2] <= 0) bad++;
  }
  return bad;
}

test('a block state is a name with properties; an unknown block is an error, never a stand-in', () => {
  assert.deepEqual(parseBlock('oak_stairs[facing=east,half=top]'), { name: 'oak_stairs', props: { facing: 'east', half: 'top' } });
  assert.deepEqual(parseBlock('dirt'), { name: 'dirt', props: {} });
  assert.throws(() => parseBlock('Oak Planks'), /не разобрать/);
  assert.throws(() => blockModel(parseBlock('unobtainium')), /нет модели/);
  assert.throws(() => grid([[0, 0, 0, 'unobtainium']]), /нет модели/);
});

test('faces between solid cubes are dropped; glass joins glass; a plant has two planes with both sides', () => {
  assert.equal(mesh(grid([[0, 0, 0, 'stone']])).quads, 6);
  assert.equal(mesh(grid([[0, 0, 0, 'stone'], [1, 0, 0, 'dirt']])).quads, 10);
  assert.equal(mesh(grid([[0, 0, 0, 'stone'], [0, 1, 0, 'stone'], [0, 2, 0, 'stone']])).quads, 14);
  // leaves are not solid: the stone keeps its face towards them; the leaves' own face on the stone is never seen
  assert.equal(mesh(grid([[0, 0, 0, 'stone'], [1, 0, 0, 'oak_leaves']])).quads, 11);
  assert.equal(mesh(grid([[0, 0, 0, 'oak_leaves'], [1, 0, 0, 'oak_leaves']])).quads, 12);
  assert.equal(mesh(grid([[0, 0, 0, 'glass'], [1, 0, 0, 'glass']])).quads, 10);
  const plant = mesh(grid([[0, 0, 0, 'poppy']]));
  assert.equal(plant.quads, 4);
  // a plant is lit as the ground it stands on: its normals look up
  for (let i = 1; i < plant.normals.length; i += 3) assert.equal(plant.normals[i], 1);
});

test('every quad faces out: cubes, slabs, stairs of every facing, doors, a cake, a path', () => {
  const g = grid([[0, 0, 0, 'grass_block'], [2, 0, 0, 'oak_slab'], [4, 0, 0, 'oak_slab[type=top]'], [6, 0, 0, 'dirt_path'], [8, 0, 0, 'cake[bites=2]'], [10, 0, 0, 'cake_smashed'],
    [0, 0, 2, 'oak_stairs[facing=north]'], [2, 0, 2, 'oak_stairs[facing=east]'], [4, 0, 2, 'oak_stairs[facing=south,half=top]'], [6, 0, 2, 'oak_stairs[facing=west]'],
    [0, 0, 4, 'oak_door[half=lower,facing=north]'], [2, 0, 4, 'oak_door[half=upper,facing=east]'], [4, 0, 4, 'oak_log[axis=x]'], [6, 0, 4, 'glass'],
    [8, 0, 4, 'oak_door[half=lower,facing=north,open=true]'], [0, 0, 6, 'red_carpet'], [2, 0, 6, 'pink_wool'], [4, 0, 6, 'furnace[facing=south,lit=true]'], [6, 0, 6, 'oak_fence'], [8, 0, 6, 'torch'], [10, 0, 6, 'cake_slice']]);
  const m = mesh(g);
  assert.ok(m.quads > 60);
  assert.equal(windingErrors(m), 0);
  assert.equal(m.positions.length / 3, m.quads * 4);
  assert.equal(m.indices.length, m.quads * 6);
});

test('stairs: the high half stands on the side they face; a door leaf is three sixteenths thick', () => {
  const high = (facing: string) => blockModel(parseBlock(`oak_stairs[facing=${facing}]`)).elements![1];
  assert.deepEqual([high('north').from, high('north').to], [[0, 8, 0], [16, 16, 8]]);
  assert.deepEqual([high('east').from, high('east').to], [[8, 8, 0], [16, 16, 16]]);
  assert.deepEqual([high('south').from, high('south').to], [[0, 8, 8], [16, 16, 16]]);
  assert.deepEqual([high('west').from, high('west').to], [[0, 8, 0], [8, 16, 16]]);
  const leaf = blockModel(parseBlock('oak_door[half=lower,facing=north]')).elements![0];
  assert.deepEqual([leaf.from, leaf.to], [[0, 0, 13], [16, 16, 16]]);
  const east = blockModel(parseBlock('oak_door[half=lower,facing=east]')).elements![0];
  assert.deepEqual([east.from, east.to], [[0, 0, 0], [3, 16, 16]]);
});

test('wool and carpets of any colour, a furnace that faces its side, an open door a quarter turn round', () => {
  const m = (b: string) => blockModel(parseBlock(b));
  assert.deepEqual([m('pink_wool').solid, m('pink_wool').elements![0].faces.up!.tex], [true, 'pink_wool']);
  const carpet = m('white_carpet').elements![0];
  assert.deepEqual([carpet.to, carpet.faces.up!.tex, m('white_carpet').solid], [[16, 1, 16], 'white_wool', undefined]);
  const f = m('furnace[facing=east,lit=true]').elements![0].faces;
  assert.deepEqual([f.east!.tex, f.west!.tex, f.up!.tex], ['furnace_front_on', 'furnace_side', 'furnace_top']);
  assert.equal(m('furnace').elements![0].faces.south!.tex, 'furnace_front');
  const shut = m('oak_door[half=lower,facing=north]').elements![0], open = m('oak_door[half=lower,facing=north,open=true]').elements![0];
  assert.deepEqual([shut.from, shut.to], [[0, 0, 13], [16, 16, 16]]);
  assert.deepEqual([open.from, open.to], [[0, 0, 0], [3, 16, 16]]);
  assert.deepEqual([m('oak_fence').elements![0].from, m('torch').elements![0].to], [[6, 0, 6], [9, 10, 9]]);
});

test('where one can stand: the ground around a pit and the pit\'s floor, a floor under its ceiling, merged into rectangles', () => {
  const g = new BlockGrid();
  for (let x = 0; x < 6; x++) for (let z = 0; z < 6; z++) { g.set(x, 0, z, 'grass_block'); g.set(x, -1, z, 'dirt'); g.set(x, -2, z, 'dirt'); }
  // a pit of one cell two blocks deep, a ceiling over a corner, a plant that carries nobody, a path a sixteenth lower
  g.set(2, 0, 2, null); g.set(2, -1, 2, null);
  g.set(5, 3, 5, 'oak_planks'); g.set(4, 1, 0, 'poppy'); g.set(0, 0, 5, 'dirt_path');
  const rects = groundRects(g);
  const at = (x: number, z: number) => rects.filter((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1).map((r) => r.y).sort((a, b) => a - b);
  assert.deepEqual(at(0, 0), [0]);
  assert.deepEqual(at(2, 2), [-2], 'дно ямы');
  assert.deepEqual(at(5, 5), [0, 3], 'пол и потолок над ним');
  assert.deepEqual(at(4, 0), [0], 'растение никого не держит');
  assert.deepEqual(at(0, 5), [0], 'тропинка держит сама');
  assert.deepEqual(rects.filter((r) => r.x0 === 0 && r.z0 === 5).map((r) => r.top), [-1 / 16], 'на своей высоте, на шестнадцатую ниже травы');
  assert.ok(rects.filter((r) => r.y === 0 && r.top === 0).length >= 1 && rects.every((r) => r.top <= r.y && r.top > r.y - 1));
  // every standable cell is in exactly one rectangle of its level, and the rectangles are few
  let cells = 0;
  for (const r of rects) cells += (r.x1 - r.x0 + 1) * (r.z1 - r.z0 + 1);
  assert.equal(cells, 36 + 1);
  assert.ok(rects.length <= 10, `прямоугольников ${rects.length}`);
});

test('the corner of a floor against a wall is shaded, an open face is not; the mesh is in studs from its origin', () => {
  const open = mesh(grid([[0, 0, 0, 'stone']]));
  assert.ok(open.colors.every((c) => c === 1));
  // a floor block with a wall block standing on its neighbour: the floor's top vertices on the wall's side are darker
  const m = mesh(grid([[0, 0, 0, 'stone'], [1, 0, 0, 'stone'], [1, 1, 0, 'stone']]));
  const shades = new Set<number>();
  for (let i = 0; i < m.positions.length / 3; i++) {
    const [x, y] = vert(m, i);
    const up = m.normals[i * 3 + 1] === 1;
    if (up && y === BLOCK && x === BLOCK) shades.add(m.colors[i * 3]);
    if (up && y === BLOCK && x === 0) assert.equal(m.colors[i * 3], 1);
  }
  assert.deepEqual([...shades], [CORNER_SHADE[2]]);
  assert.ok(m.colors.every((c) => (CORNER_SHADE as readonly number[]).includes(c)));
  // origin and scale: a block at (3, 2, 1) with the origin on (3, 2, 1) spans 0..BLOCK
  const o = mesh(grid([[3, 2, 1, 'stone']]), { origin: [3, 2, 1] });
  assert.equal(Math.min(...o.positions), 0);
  assert.equal(Math.max(...o.positions), BLOCK);
  assert.equal(Math.max(...mesh(grid([[0, 0, 0, 'stone']]), { scale: 1 }).positions), 1);
});

test('the atlas: a power of two, one cell a tile, every UV inside its own tile; a key keeps overlay and tints', () => {
  const g = grid([[0, 0, 0, 'grass_block'], [1, 0, 0, 'oak_slab'], [2, 0, 0, 'oak_leaves'], [3, 0, 0, 'short_grass'], [4, 0, 0, 'cake']]);
  const keys = gridTiles(g);
  assert.ok(keys.includes('grass_block_side+grass_block_side_overlay#grass') && keys.includes('grass_block_top#grass') && keys.includes('oak_leaves#foliage'));
  assert.deepEqual(parseTileKey('grass_block_side+grass_block_side_overlay#grass'), { tex: 'grass_block_side', overlay: 'grass_block_side_overlay', overlayTint: 'grass' });
  assert.deepEqual(parseTileKey(tileKey({ tex: 'a', tint: 'foliage' })), { tex: 'a', tint: 'foliage' });
  const a = atlasLayout(keys);
  assert.equal(Math.log2(a.size) % 1, 0);
  const cells = Object.values(a.tiles).map(([x, y]) => `${Math.floor(x / a.cell)},${Math.floor(y / a.cell)}`);
  assert.equal(new Set(cells).size, keys.length);
  for (const [x, y] of Object.values(a.tiles)) assert.ok(x % a.cell === a.pad && y % a.cell === a.pad && x + 16 + a.pad <= a.size && y + 16 + a.pad <= a.size);
  assert.equal(atlasLayout(Array.from({ length: 70 }, (_, i) => `t${i}`)).size, 512);
  const m = meshGrid(g, a);
  for (let q = 0; q < m.quads; q++) {
    const us = [0, 2, 4, 6].map((k) => m.uvs[q * 8 + k] * a.size), vs = [1, 3, 5, 7].map((k) => m.uvs[q * 8 + k] * a.size);
    const tx = Math.floor(Math.min(...us) / a.cell) * a.cell + a.pad, ty = Math.floor(Math.min(...vs) / a.cell) * a.cell + a.pad;
    assert.ok(Math.min(...us) >= tx - 1e-6 && Math.max(...us) <= tx + 16 + 1e-6 && Math.min(...vs) >= ty - 1e-6 && Math.max(...vs) <= ty + 16 + 1e-6, `грань ${q} вышла из своей плитки`);
  }
  assert.throws(() => meshGrid(g, atlasLayout(['dirt'])), /атлас: нет плитки/);
});

const SCENE: SceneDescription = {
  id: 'test-yard',
  steps: [
    { ground: { area: [-12, -12, 12, 12], hills: { from: 6, height: 4, seed: 2 } } },
    { path: { points: [[0, -5], [0, 5]], width: 3 } },
    { layers: { at: [2, 1, 2], palette: { P: 'oak_planks', G: 'glass' }, rows: [['PPP', 'P.P', 'PPP'], ['PGP', 'P.P', 'PPP']] } },
    { fill: [2, 3, 2, 4, 3, 4], block: 'oak_slab' },
    { tree: [-4, 1, -3], height: 5, seed: 1 },
    { scatter: { area: [-5, -5, 5, 5], blocks: ['poppy', 'dandelion'], chance: 0.2, seed: 9 } },
    { set: [-2, 1, 2], block: 'cake_smashed' },
  ],
  clouds: { y: 40, area: [-50, -50, 50, 50], seed: 3, count: 4 },
};

test('a scene from its description: ground with hills at the rim, a path, layers, a tree, plants; the same every time', () => {
  const g = buildScene(SCENE);
  assert.equal(g.get(0, 0, 0)?.name, 'dirt_path');
  assert.equal(g.get(-1, 0, 3)?.name, 'dirt_path');
  assert.equal(g.get(5, 0, 0)?.name, 'grass_block');
  assert.equal(g.get(0, -1, 0)?.name, 'dirt');
  // the middle is flat, the rim rises
  assert.equal(g.top(3, -3), 0);
  assert.ok(Math.max(...[[-12, -12], [12, 12], [-12, 12], [12, -12]].map(([x, z]) => g.top(x, z)!)) >= 2);
  assert.equal(g.get(3, 2, 2)?.name, 'glass');
  assert.equal(g.get(3, 1, 3), undefined, 'a dot leaves the cell');
  assert.equal(g.get(3, 3, 3)?.name, 'oak_slab');
  assert.equal(g.get(-4, 1, -3)?.name, 'oak_log');
  assert.equal(g.get(-4, 6, -3)?.name, 'oak_leaves');
  assert.equal(g.get(-2, 1, 2)?.name, 'cake_smashed');
  const plants = [...g.entries()].filter(([, , , s]) => s.name === 'poppy' || s.name === 'dandelion');
  assert.ok(plants.length > 5 && plants.length < 60, `растений ${plants.length}`);
  for (const [x, y, z] of plants) assert.equal(g.get(x, y - 1, z)?.name, 'grass_block', 'a plant stands on grass, not on the path');
  const again = buildScene(SCENE);
  assert.deepEqual([...again.entries()].map(([x, y, z, s]) => `${x},${y},${z},${s.name}`), [...g.entries()].map(([x, y, z, s]) => `${x},${y},${z},${s.name}`));
  const m = mesh(g);
  assert.equal(windingErrors(m), 0);
  assert.deepEqual(mesh(again), m);
  assert.deepEqual(cloudBoxes(SCENE.clouds!), cloudBoxes(SCENE.clouds!));
  assert.ok(cloudBoxes(SCENE.clouds!).length >= 8 && cloudBoxes(SCENE.clouds!).every((c) => c[1] === 40 && c[4] === 4 && c[3] % 12 === 0));
});

test('a letter without a block and an unknown step stop the scene', () => {
  assert.throws(() => buildScene({ id: 'x', steps: [{ layers: { at: [0, 0, 0], palette: {}, rows: [['Q']] } }] }), /буква «Q»/);
  assert.throws(() => buildScene({ id: 'x', steps: [{ spin: 1 } as never] }), /неизвестный шаг/);
});

test('the blocks of the places of the videos of events have models: ores, a bog, a witch, a mine, a river', () => {
  for (const n of ['coal_ore', 'iron_ore', 'gold_ore', 'diamond_ore', 'redstone_ore', 'copper_ore', 'lapis_ore', 'emerald_ore', 'coarse_dirt', 'mangrove_planks', 'podzol']) {
    assert.equal(blockModel(parseBlock(n)).solid, true, n);
  }
  assert.ok(blockModel(parseBlock('sugar_cane')).cross);
  for (const n of ['lily_pad', 'rail[shape=north_south]', 'cauldron', 'brewing_stand']) {
    const m = blockModel(parseBlock(n));
    assert.ok(m.elements?.length && !m.solid, n);
    for (const e of m.elements!) for (let k = 0; k < 3; k++) assert.ok(e.from[k] >= 0 && e.to[k] <= 16 && e.from[k] <= e.to[k], `${n}: ${e.from} ${e.to}`);
  }
  // the cauldron is hollow: its floor is three sixteenths up, inside four walls
  const c = blockModel(parseBlock('cauldron')).elements!;
  assert.equal(c.length, 5);
  assert.deepEqual(c[0].from, [2, 3, 2]);
});

test('a rail east to west is drawn of bars along x and sleepers across (its picture would run north to south)', () => {
  const m = blockModel(parseBlock('rail[shape=east_west]')).elements!;
  const bars = m.filter((e) => e.to[0] - e.from[0] === 16), sleepers = m.filter((e) => e.to[2] - e.from[2] === 14);
  assert.equal(bars.length, 2);
  assert.equal(sleepers.length, 4);
  assert.ok(m.every((e) => e.to[1] <= 1));
});

test('the jungle of video 4: jungle wood and leaves, bamboo and farmland are the game\'s blocks; bamboo with leaves stops no body', () => {
  const log = blockModel(parseBlock('jungle_log[axis=y]'));
  assert.equal(log.elements![0].faces.up!.tex, 'jungle_log_top');
  assert.equal(log.elements![0].faces.north!.tex, 'jungle_log');
  assert.equal(blockModel(parseBlock('jungle_leaves')).elements![0].faces.up!.tint, 'foliage');
  assert.equal(blockModel(parseBlock('jungle_planks')).elements![0].faces.up!.tex, 'jungle_planks');
  for (const b of ['jungle_fence', 'jungle_door[half=lower,facing=north]', 'jungle_trapdoor']) assert.ok(blockModel(parseBlock(b)).elements!.length > 0, b);
  const bare = blockModel(parseBlock('bamboo')), leafy = blockModel(parseBlock('bamboo[leaves=large]'));
  assert.equal(bare.cross, undefined);
  assert.equal(leafy.cross!.tex, 'bamboo_large_leaves');
  assert.deepEqual([bare.elements![0].from, bare.elements![0].to], [[6.5, 0, 6.5], [9.5, 16, 9.5]]);
  const farm = blockModel(parseBlock('farmland[moisture=7]'));
  assert.equal(farm.stand, 15);
  assert.equal(farm.elements![0].faces.up!.tex, 'farmland_moist');
  assert.equal(blockModel(parseBlock('farmland')).elements![0].faces.up!.tex, 'farmland');
  const g = new BlockGrid(); g.set(0, 0, 0, 'bamboo[leaves=small]'); g.set(1, 0, 0, 'fern'); g.set(2, 0, 0, 'short_grass');
  assert.equal(solidBoxes(g).length, 0);
});
