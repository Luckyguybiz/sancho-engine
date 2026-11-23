// What the second film of the series added to the block world (ADR 0012): the blocks of a castle, heroes of a series
// that the engine does not paint (a skin file, its boxes and its faces), fangs on the faces, the poses of a vampire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BlockGrid, atlasLayout, blockModel, gridTiles, groundRects, meshGrid, parseBlock } from '../src/blocky-mesh.ts';
import { solidBoxes, STOPS_BODY, STOPS_SIGHT } from '../src/blocky-solid.ts';
import { BLOCKY_POSES, fileHeroes, writeBlockyLibrary } from '../src/blocky-library.ts';
import { FACE_SIZE, GLOW_EYE, SICK_GREEN, SICK_MIX, SICK_TURTLE, heroFaces, paintFace } from '../src/blocky-skins.ts';
import { BLOCK, PLAYER_SIZE, boxRect } from '../src/blocky-player.ts';
import { encodePng } from '../src/png.ts';

const model = (s: string) => blockModel(parseBlock(s));
const grid = (cells: [number, number, number, string][]) => { const g = new BlockGrid(); for (const [x, y, z, b] of cells) g.set(x, y, z, b); return g; };
const flat = (w: number, h: number, c: number[]) => { const d = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) d.set([...c, 255], i * 4); return encodePng({ width: w, height: h, channels: 4, data: d }); };

test('the blocks of a castle: dark stone and wood cubes, logs on their axis, panes, lanterns, candles, trapdoors, doors', () => {
  for (const b of ['deepslate_bricks', 'polished_deepslate', 'chiseled_stone_bricks', 'mossy_stone_bricks', 'dark_oak_planks', 'polished_blackstone_bricks', 'crimson_planks']) assert.ok(model(b).solid, b);
  assert.deepEqual(model('deepslate').elements![0].faces.up, { tex: 'deepslate_top' });
  assert.deepEqual(model('dark_oak_log[axis=x]').elements![0].faces.east, { tex: 'dark_oak_log_top' });
  assert.deepEqual(model('stripped_dark_oak_log').elements![0].faces.up, { tex: 'stripped_dark_oak_log_top' });
  assert.equal(model('deepslate_tile_stairs[facing=south]').stand, 16);
  assert.equal(model('dark_oak_slab[type=top]').stand, 16);
  assert.ok(model('red_stained_glass').joins && !model('red_stained_glass').solid);
  // a pane is a sheet two sixteenths thick along its axis
  const pane = model('glass_pane[axis=z]').elements![0];
  assert.deepEqual([pane.from, pane.to], [[7, 0, 0], [9, 16, 16]]);
  assert.deepEqual(model('purple_stained_glass_pane').elements![0].faces.north, { tex: 'purple_stained_glass' });
  // a lantern hangs one sixteenth higher on its chain; a candle stands in the middle of its block
  assert.equal(model('lantern').elements!.length, 2);
  assert.equal(model('lantern[hanging=true]').elements!.length, 3);
  assert.deepEqual(model('red_candle').elements![0].from, [7, 0, 7]);
  // a shut trapdoor at the top of its block is a floor; an open one stands against the side opposite to its facing
  assert.equal(model('dark_oak_trapdoor[half=top]').stand, 16);
  assert.deepEqual(model('dark_oak_trapdoor[open=true,facing=north]').elements![0].from, [0, 0, 13]);
  assert.equal(model('dark_oak_trapdoor[open=true]').stand, undefined);
  assert.deepEqual(model('dark_oak_door[half=upper,facing=north]').elements![0].faces.north, { tex: 'dark_oak_door_top', uv: [0, 0, 16, 16] });
  assert.ok(model('cobweb').cross && model('dark_oak_fence').elements);
  // (birch and cherry woods came with the village of the next series, decision 58: an acacia still has no model)
  assert.throws(() => model('acacia_log'), /нет модели/);
  assert.throws(() => model('acacia_door'), /нет модели/);
  // a castle of these blocks has a mesh, a floor of trapdoors and a hall one can stand in
  const g = grid([[0, 0, 0, 'deepslate_bricks'], [1, 0, 0, 'dark_oak_trapdoor[half=top]'], [0, 1, 0, 'lantern[hanging=true]'], [2, 1, 0, 'glass_pane'], [3, 1, 0, 'red_candle']]);
  assert.ok(meshGrid(g, atlasLayout(gridTiles(g))).quads > 10);
  assert.ok(groundRects(g).some((r) => r.x0 <= 1 && r.x1 >= 1 && r.top === 0));
});

test('the sight goes through panes, bars, fences and lanterns; walls of the castle stop both', () => {
  const flags = (b: string) => solidBoxes(grid([[0, 0, 0, b]]))[0]?.[6];
  for (const b of ['glass_pane', 'iron_bars', 'red_stained_glass', 'dark_oak_fence', 'lantern']) assert.equal(flags(b), STOPS_BODY, b);
  for (const b of ['deepslate_bricks', 'dark_oak_door[half=lower]']) assert.equal(flags(b), STOPS_BODY | STOPS_SIGHT, b);
  assert.equal(flags('candle'), undefined, 'свеча слишком тонкая, чтобы остановить');
});

test('fangs: two white teeth from the upper lip on every mouth, nothing else of the face changes', () => {
  const look = { iris: [170, 90, 230], irisDark: [90, 30, 150], lash: [30, 20, 40], brow: [40, 30, 50], mouth: [150, 50, 80], tongue: [230, 110, 140], blush: [250, 170, 200], white: [255, 255, 255] } as const;
  for (const name of ['calm', 'laugh', 'anger', 'surprise'] as const) {
    const plain = paintFace(name, look), fangs = paintFace(name, { ...look, fangs: true });
    const changed: number[] = [];
    for (let i = 0; i < FACE_SIZE * FACE_SIZE; i++) if (plain.data[i * 4] !== fangs.data[i * 4] || plain.data[i * 4 + 3] !== fangs.data[i * 4 + 3]) changed.push(i);
    assert.ok(changed.length >= 2 && changed.length <= 4, `${name}: ${changed.length}`);
    for (const i of changed) assert.ok([13, 18].includes(i % FACE_SIZE) && fangs.data[i * 4] > 220, `${name}: клык не на месте`);
  }
  assert.equal(Object.keys(heroFaces({ ...look, fangs: true })).length, 75);
});

test('a hero of the series the engine does not paint: its skin file, its boxes and its faces go into the library', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-ep2-'));
  try {
    const tex = path.join(tmp, 'block'), skins = path.join(tmp, 'skins');
    fs.mkdirSync(tex); fs.mkdirSync(path.join(skins, 'boxes'), { recursive: true });
    for (const t of ['grass_block_top', 'grass_block_side', 'dirt', 'deepslate_bricks', 'cake_top', 'cake_side', 'cake_bottom', 'cake_inner']) fs.writeFileSync(path.join(tex, `${t}.png`), flat(16, 16, [120, 120, 120]));
    fs.writeFileSync(path.join(tex, 'grass_block_side_overlay.png'), flat(16, 16, [0, 200, 0]));
    // a pale skin, a cape box of 10x14x1 (its picture 22x15), the colours of the eyes and fangs
    fs.writeFileSync(path.join(skins, 'vampire_girl.png'), flat(64, 64, [248, 234, 238]));
    fs.writeFileSync(path.join(skins, 'boxes', 'cape.png'), flat(2 * 1 + 2 * 10, 1 + 14, [30, 20, 50]));
    const cfg = { hero: { name: 'Mina' }, faceTop: 12, look: { iris: [176, 96, 236], fangs: true }, boxes: [{ name: 'cape', attach: 'Torso', size: [10, 14, 1], offset: [0, -0.8, 2.8], image: 'boxes/cape.png' }] };
    fs.writeFileSync(path.join(skins, 'vampire_girl.json'), JSON.stringify(cfg));
    // a skin's settings without `hero` is not a new hero (the file of a painted hero, or nothing)
    fs.writeFileSync(path.join(skins, 'nobody.json'), JSON.stringify({ faceTop: 10 }));
    assert.deepEqual(fileHeroes(skins).map((h) => [h.id, h.name]), [['vampire_girl', 'Mina']]);
    const out = path.join(tmp, 'lib');
    const s = writeBlockyLibrary({ out, textures: tex, skins, scenes: [{ id: 'hall', steps: [{ ground: { area: [-2, -2, 2, 2] } }, { set: [0, 1, 0], block: 'deepslate_bricks' }] }] });
    assert.deepEqual(s.heroes.map((h) => [h.id, h.skin]).at(-1), ['vampire_girl', 'file']);
    const ch = JSON.parse(fs.readFileSync(path.join(out, 'characters', 'vampire_girl.json'), 'utf8'));
    assert.equal(ch.name, 'Mina');
    assert.deepEqual(ch.extras.map((e: { name: string; attach: string }) => [e.name, e.attach]), [['cape', 'Torso']]);
    assert.equal(Object.keys(ch.faces).length, 75);
    const rigs = JSON.parse(fs.readFileSync(path.join(out, 'rigs.json'), 'utf8'));
    assert.ok(rigs.actors.vampire_girl__1);
    // a box whose picture does not fit its size, a hero named without its skin: errors, not a silent hero
    fs.writeFileSync(path.join(skins, 'vampire_girl.json'), JSON.stringify({ ...cfg, boxes: [{ ...cfg.boxes[0], size: [10, 12, 1] }] }));
    assert.throws(() => writeBlockyLibrary({ out, textures: tex, skins, scenes: [{ id: 'hall', steps: [{ ground: { area: [-2, -2, 2, 2] } }] }] }), /нужна 22x13/);
    fs.writeFileSync(path.join(skins, 'ghost.json'), JSON.stringify({ hero: { name: 'Ghost' } }));
    assert.throws(() => fileHeroes(skins), /файла ghost\.png нет/);
    assert.deepEqual(boxRect([10, 14, 1], [0, 0], 'back'), [12, 1, 10, 14]);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the poses of a vampire: each says what it is for; upside down the whole body turns over and hangs from three blocks', () => {
  const P = BLOCKY_POSES as unknown as Record<string, { use?: string; torso?: number[]; drop?: number; rshoulder?: number[] }>;
  for (const n of ['vampire_hiss', 'float_hover', 'bite_lunge', 'hang_upside_down']) assert.ok(P[n]?.use, n);
  // the torso rolls half a turn about the hips: the legs go up, the head down, the face stays to the front
  assert.deepEqual(P.hang_upside_down.torso, [0, 0, 180]);
  // a drop below zero lifts: the soles of a body at scale 1 end three blocks over the floor
  const unit = PLAYER_SIZE.Head[1] / 1.2, legs = PLAYER_SIZE['Right Leg'][1];
  assert.ok(Math.abs(2 * legs - P.hang_upside_down.drop! * unit - 3 * BLOCK) < 1e-9);
  assert.ok(Math.abs(-P.float_hover.drop! * unit - BLOCK / 2) < 1e-9);
  assert.ok(P.hang_upside_down.rshoulder![0] > 150, 'руки свисают к полу');
});

test('a face that goes green, the glowing eyes of a vampire and a low bow (episode 2: garlic, the sunset, the greeting)', () => {
  const look = { iris: [170, 90, 230], irisDark: [90, 30, 150], lash: [30, 20, 40], brow: [40, 30, 50], mouth: [150, 50, 80], tongue: [230, 110, 140], blush: [250, 170, 200], white: [255, 255, 255], cover: { top: 12, tone: [248, 234, 238] } } as const;
  const at = (b: { data: Uint8Array }, x: number, y: number) => [...b.data.subarray((y * FACE_SIZE + x) * 4, (y * FACE_SIZE + x) * 4 + 3)];
  const calm = paintFace('calm', look), sick = paintFace('sick', look), glow = paintFace('glow', look);
  // the whole skin goes a little green the same way (ADR 0012, decision 52 as redone on 23 November): the forehead
  // under the cover, the side of the face and the chin take the same mix of the tone towards the sick green, the cheeks
  // a little more; the eyes squint over it
  assert.deepEqual(at(calm, 4, 26), [248, 234, 238]);
  const mix = (t: number) => [0, 1, 2].map((c) => Math.round(look.cover.tone[c] + (SICK_GREEN[c] - look.cover.tone[c]) * t));
  for (const [x, y] of [[16, 12], [1, 20], [30, 31], [16, 31], [16, 22]]) assert.deepEqual(at(sick, x, y), mix(SICK_MIX.even), `${x},${y}`);
  assert.deepEqual(at(sick, 5, 27), mix(SICK_MIX.cheek), 'щека чуть глубже');
  assert.ok(at(sick, 16, 20)[1] > at(sick, 16, 20)[0], 'зеленее, чем красное');
  // a green turtle goes a pale yellow-green: its own green would not show the change
  const turtle = at(paintFace('sick', { ...look, round: true }), 16, 31);
  assert.deepEqual(turtle, [0, 1, 2].map((c) => Math.round(look.cover.tone[c] + (SICK_TURTLE[c] - look.cover.tone[c]) * SICK_MIX.even)));
  // the glowing eyes: red with a hot middle on both sides, no white of the eye left
  for (const x0 of [4, 20]) {
    assert.deepEqual(at(glow, x0 + 3, 14 + 5), [...GLOW_EYE[2]]);
    assert.deepEqual(at(glow, x0 + 1, 14 + 7), [...GLOW_EYE[1]]);
  }
  let white = 0;
  for (let i = 0; i < FACE_SIZE * FACE_SIZE; i++) if (glow.data[i * 4] === 255 && glow.data[i * 4 + 1] === 255 && glow.data[i * 4 + 2] === 255) white++;
  assert.equal(white, 0);
  // fangs still hang from the lip of the glowing face of a vampire
  assert.notDeepEqual(at(paintFace('glow', { ...look, fangs: true }), 13, 28), at(glow, 13, 28));
  const P = BLOCKY_POSES as unknown as Record<string, { use?: string; torso?: number[]; drop?: number }>;
  assert.ok(P.bow_low?.use && P.bow_low.torso![0] >= 40 && P.bow_low.drop === undefined, 'поклон: корпус вперёд, ступни на полу');
});
