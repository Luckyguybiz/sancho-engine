// The items of the game as props (ADR 0014; the owner of 25 Nov 2026: «Лопату и все предметы должны держать как в
// майнкрафте»): the item's model and its parents read from the game's files, the display merged child over parent, the
// picture of its tinted layers pressed out one pixel thick, a block item a cube about its middle; the metrics carry the
// display the core holds it by.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodePng } from '../src/png.ts';
import { zip } from '../src/pack.ts';
import { itemMesh, readGameItem } from '../src/blocky-item.ts';
import { unpackBlockTextures, writeBlockyLibrary } from '../src/blocky-library.ts';

const PX = 5 / 32;
const picture = (n: number, solid: (u: number, v: number) => number[] | null) => {
  const d = new Uint8Array(n * n * 4);
  for (let v = 0; v < n; v++) for (let u = 0; u < n; u++) { const c = solid(u, v); if (c) d.set([...c, 255], (v * n + u) * 4); }
  return d;
};

test('a picture pressed out: a square front and back for every pixel drawn, a side only against a clear pixel', () => {
  // two pixels side by side at (3, 13) and (4, 13)
  const d = picture(16, (u, v) => (v === 13 && (u === 3 || u === 4) ? [200, 200, 200] : null));
  const m = itemMesh(d, 16);
  assert.equal(m.quads, 2 * 2 + 6);
  // one pixel thick about the middle, x to the picture's right, y to its top
  const xs = m.positions.filter((_, i) => i % 3 === 0), ys = m.positions.filter((_, i) => i % 3 === 1), zs = m.positions.filter((_, i) => i % 3 === 2);
  assert.ok(Math.abs(Math.min(...xs) - (3 - 8) * PX) < 1e-6 && Math.abs(Math.max(...xs) - (5 - 8) * PX) < 1e-6);
  assert.ok(Math.abs(Math.min(...ys) - (2 - 8) * PX) < 1e-6 && Math.abs(Math.max(...ys) - (3 - 8) * PX) < 1e-6);
  assert.ok(Math.abs(Math.min(...zs) + 0.5 * PX) < 1e-6 && Math.abs(Math.max(...zs) - 0.5 * PX) < 1e-6);
  // every square goes round counter-clockwise seen from where its normal points; its colour is its pixel's middle
  for (let q = 0; q < m.quads; q++) {
    const p = (i: number) => [0, 1, 2].map((k) => m.positions[(q * 4 + i) * 3 + k]);
    const a = p(0), b = p(1), c = p(2), e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], n = [0, 1, 2].map((k) => m.normals[q * 12 + k]);
    assert.ok(cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] > 0, `квадрат ${q}`);
    const u = m.uvs[q * 8], v = m.uvs[q * 8 + 1];
    assert.ok([3.5 / 16, 4.5 / 16].some((x) => Math.abs(u - x) < 1e-9) && Math.abs(v - 13.5 / 16) < 1e-9);
  }
  assert.equal(itemMesh(picture(16, () => null), 16).quads, 0);
});

test('a library makes the game\'s items props: the model chain and its display, the tinted picture, a block item; the metrics hold by the display', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-item-'));
  try {
    const png = (n: number, f: (u: number, v: number) => number[] | null) => encodePng({ width: n, height: n, channels: 4, data: picture(n, f) });
    const flat = (c: number[]) => png(16, () => c);
    const j = (o: unknown) => Buffer.from(JSON.stringify(o));
    const jar = path.join(tmp, 'game.jar');
    fs.writeFileSync(jar, zip([
      { name: 'assets/minecraft/textures/block/dirt.png', data: flat([134, 96, 67]) },
      { name: 'assets/minecraft/textures/block/grass_block_top.png', data: flat([150, 150, 150]) },
      { name: 'assets/minecraft/textures/block/grass_block_side.png', data: flat([134, 96, 67]) },
      { name: 'assets/minecraft/textures/block/grass_block_side_overlay.png', data: flat([150, 150, 150]) },
      { name: 'assets/minecraft/textures/block/cake_top.png', data: flat([250, 250, 250]) },
      { name: 'assets/minecraft/textures/block/cake_side.png', data: flat([180, 90, 40]) },
      { name: 'assets/minecraft/textures/block/cake_bottom.png', data: flat([150, 70, 30]) },
      { name: 'assets/minecraft/textures/block/cake_inner.png', data: flat([200, 110, 60]) },
      { name: 'assets/minecraft/textures/block/red_wool.png', data: flat([170, 40, 40]) },
      // a shovel: a diagonal of pixels from the handle at the bottom left to the blade at the top right
      { name: 'assets/minecraft/textures/item/iron_shovel.png', data: png(16, (u, v) => (u + v === 16 ? [210, 210, 210] : null)) },
      // a potion: a grey overlay the game tints, a bottle over it
      { name: 'assets/minecraft/textures/item/potion_overlay.png', data: png(16, (u, v) => (v > 8 && u > 5 && u < 10 ? [255, 255, 255] : null)) },
      { name: 'assets/minecraft/textures/item/potion.png', data: png(16, (u, v) => (v === 15 && u > 4 && u < 11 ? [90, 90, 120] : null)) },
      { name: 'assets/minecraft/items/iron_shovel.json', data: j({ model: { type: 'minecraft:model', model: 'minecraft:item/iron_shovel' } }) },
      { name: 'assets/minecraft/items/potion.json', data: j({ model: { type: 'minecraft:model', model: 'minecraft:item/potion', tints: [{ type: 'minecraft:potion', default: -13083194 }] } }) },
      { name: 'assets/minecraft/models/item/iron_shovel.json', data: j({ parent: 'minecraft:item/handheld', textures: { layer0: 'minecraft:item/iron_shovel' } }) },
      { name: 'assets/minecraft/models/item/potion.json', data: j({ parent: 'minecraft:item/generated', textures: { layer0: 'minecraft:item/potion_overlay', layer1: 'minecraft:item/potion' } }) },
      { name: 'assets/minecraft/models/item/handheld.json', data: j({ parent: 'item/generated', display: { thirdperson_righthand: { rotation: [0, -90, 55], translation: [0, 4.0, 0.5], scale: [0.85, 0.85, 0.85] }, thirdperson_lefthand: { rotation: [0, 90, -55], translation: [0, 4.0, 0.5], scale: [0.85, 0.85, 0.85] } } }) },
      { name: 'assets/minecraft/models/item/generated.json', data: j({ parent: 'builtin/generated', display: { thirdperson_righthand: { rotation: [0, 0, 0], translation: [0, 3, 1], scale: [0.55, 0.55, 0.55] }, head: { rotation: [0, 180, 0], translation: [0, 13, 7], scale: [1, 1, 1] } } }) },
      { name: 'assets/minecraft/models/item/red_wool.json', data: j({ parent: 'minecraft:block/red_wool' }) },
      { name: 'assets/minecraft/models/block/red_wool.json', data: j({ parent: 'minecraft:block/cube_all', textures: { all: 'minecraft:block/red_wool' } }) },
      { name: 'assets/minecraft/models/block/cube_all.json', data: j({ parent: 'block/cube', textures: { particle: '#all' } }) },
      { name: 'assets/minecraft/models/block/cube.json', data: j({ parent: 'block/block' }) },
      { name: 'assets/minecraft/models/block/block.json', data: j({ display: { thirdperson_righthand: { rotation: [75, 45, 0], translation: [0, 2.5, 0], scale: [0.375, 0.375, 0.375] } } }) },
    ]));
    const tex = unpackBlockTextures(jar, path.join(tmp, 'cache')), game = path.dirname(tex);
    // what the game's files say
    const shovel = readGameItem(game, 'iron_shovel');
    assert.deepEqual(shovel.display, { kind: 'handheld', right: { r: [0, -90, 55], t: [0, 4, 0.5], s: 0.85 }, left: { r: [0, 90, -55], t: [0, 4, 0.5], s: 0.85 }, head: { r: [0, 180, 0], t: [0, 13, 7], s: 1 } });
    assert.deepEqual(shovel.layers, ['item/iron_shovel']);
    const potion = readGameItem(game, 'potion');
    assert.equal(potion.display.kind, 'generated');
    assert.deepEqual(potion.display.left, potion.display.right, 'без левой руки берётся правая');
    assert.deepEqual(potion.tints, [[56, 93, 198], null]);
    const wool = readGameItem(game, 'red_wool');
    assert.deepEqual({ kind: wool.display.kind, head: wool.display.head, block: wool.block }, { kind: 'block', head: null, block: 'red_wool' });
    assert.deepEqual(readGameItem(game, 'potion', 'handheld').display.right.s, 0.85, 'display назван сценой');
    assert.throws(() => readGameItem(game, 'apple'), /нет модели item\/apple/);

    const out = path.join(tmp, 'lib');
    const s = writeBlockyLibrary({ out, textures: tex, scenes: [{ id: 'yard', steps: [{ ground: { area: [-2, -2, 2, 2] } }], props: { spade: { item: 'iron_shovel' }, potion: { item: 'potion', size: 1.2 }, wool: { item: 'red_wool' } } }] });
    assert.ok(['spade', 'potion', 'wool'].every((p) => s.props.includes(p)), s.props.join(','));
    const metrics = JSON.parse(fs.readFileSync(path.join(out, 'props', 'metrics.json'), 'utf8')).props;
    assert.deepEqual(metrics.spade.display, shovel.display);
    assert.equal(metrics.spade.grip, null);
    assert.equal(metrics.potion.size, 1.2);
    assert.equal(metrics.wool.display.kind, 'block');
    const spade = JSON.parse(fs.readFileSync(path.join(out, 'props', 'spade.json'), 'utf8'));
    assert.deepEqual(spade.item, { id: 'iron_shovel', display: 'handheld' });
    assert.equal(spade.parts[0].textureId, 'blocky/item/spade');
    // the shovel's 15 pixels, each a front and a back, and its sides
    const mesh = JSON.parse(fs.readFileSync(path.join(out, 'meshes', 'blocky_prop-spade.json'), 'utf8'));
    assert.equal(mesh.indices.length / 6, 15 * 2 + 15 * 4);
    // the potion's picture: the overlay tinted the game's default colour, the bottle over it
    const pic = fs.readFileSync(path.join(out, 'images', 'blocky_item_potion.png'));
    assert.ok(pic.length > 0);
    const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8')) as { entries: { path: string; source?: string }[] };
    assert.match(manifest.entries.find((e) => e.path === 'images/blocky_item_potion.png')!.source!, /^textures\/item\/potion_overlay, textures\/item\/potion of the user's own copy of the game$/);
    // a block item is the block's cube on the atlas, about its middle
    const wm = JSON.parse(fs.readFileSync(path.join(out, 'meshes', 'blocky_prop-wool.json'), 'utf8'));
    const ws = wm.positions.filter((_: number, i: number) => i % 3 === 1);
    assert.ok(Math.abs(Math.min(...ws) + 1.25) < 1e-6 && Math.abs(Math.max(...ws) - 1.25) < 1e-6);
    assert.throws(() => writeBlockyLibrary({ out, textures: tex, scenes: [{ id: 'yard', steps: [{ ground: { area: [-2, -2, 2, 2] } }], props: { spade: { item: 'Iron Shovel' } } }] }), /должен быть именем предмета игры/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
