// The villager of the game as a prop (ADR 0012, decision 56): its parts in the game's numbers (a head 8x10x8 with a nose,
// a robe grown by half a pixel, crossed arms turned 0.75 radians, legs), a mirrored cube's picture turned over, the
// biome's clothes laid over its texture, the seller's cap painted into the free island of the hat's rim.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENTITY_MODELS, SELLER_MODEL, VILLAGER_MODEL, entityMesh, isMobKind, type EntityModel } from '../src/blocky-entity.ts';
import { writeBlockyLibrary } from '../src/blocky-library.ts';
import { decodePng, encodePng } from '../src/png.ts';

const flat = (w: number, h: number, c: number[], a = 255) => { const d = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) d.set([...c, a], i * 4); return encodePng({ width: w, height: h, channels: 4, data: d }); };
const extent = (m: { positions: number[] }, axis: number) => { const v = m.positions.filter((_, i) => i % 3 === axis); return [Math.min(...v), Math.max(...v)]; };

test('the villager: the game\'s parts, a robe grown by half a pixel, crossed arms in front, a nose; standing on its feet', () => {
  assert.ok(isMobKind('villager') && isMobKind('villager_seller') && isMobKind('villager_look'));
  const m = entityMesh(VILLAGER_MODEL, {}, { scale: 1, origin: 'ground' });
  // 6 faces a cube: head, hat, nose, body, robe, three of the arms, two legs
  assert.equal(m.quads, 6 * 10);
  const [y0, y1] = extent(m, 1), [z0] = extent(m, 2), [x0, x1] = extent(m, 0);
  // from the ground to the top of the hat layer (a head of 10 over a body of 12 over legs of 12, the hat 0.51 more)
  assert.ok(Math.abs(y0) < 1e-6 && Math.abs(y1 - 34.51) < 1e-6, `рост ${y0}..${y1}`);
  // the nose sticks out in front of the face (6 pixels from the axis, at the eyes' height), the crossed arms further
  // still (turned down over the chest), and they are the widest (8 a side)
  let nose = 0;
  for (let i = 0; i < m.positions.length; i += 3) if (Math.abs(m.positions[i + 2] + 6) < 1e-6 && m.positions[i + 1] > 22.9 && m.positions[i + 1] < 27.1) nose++;
  assert.ok(nose >= 4, `нос: ${nose} вершин`);
  assert.ok(z0 < -6, `руки впереди ${z0}`);
  assert.ok(Math.abs(x0 + 8) < 0.01 && Math.abs(x1 - 8) < 0.01, `ширина ${x0}..${x1}`);
  // a pose turns the head further: its look to the left moves the nose
  const look = entityMesh(VILLAGER_MODEL, ENTITY_MODELS.villager.frames.look_left.pose, { scale: 1, origin: 'ground' });
  assert.notDeepEqual(look.positions, m.positions);
});

test('a mirrored cube shows its island turned over; an inflated cube is larger with the same island', () => {
  const cube = (o: { mirror?: boolean; inflate?: number }): EntityModel => ({ id: 't', texture: 't', size: [64, 64], parts: [{ name: 'a', offset: [0, 0, 0], cubes: [{ tex: [0, 0], from: [0, 0, 0], size: [4, 8, 2], ...o }] }] });
  const plain = entityMesh(cube({}), {}, { scale: 1, origin: 'ground' }), mir = entityMesh(cube({ mirror: true }), {}, { scale: 1, origin: 'ground' });
  assert.deepEqual(mir.positions, plain.positions);
  const us = (m: typeof plain) => m.uvs.filter((_, i) => i % 2 === 0);
  assert.notDeepEqual(us(mir), us(plain));
  assert.deepEqual([...us(mir)].sort(), [...us(plain)].sort(), 'те же столбцы картинки');
  const big = entityMesh(cube({ inflate: 0.5 }), {}, { scale: 1, origin: 'ground' });
  assert.deepEqual(big.uvs, plain.uvs);
  assert.ok(Math.abs(extent(big, 0)[1] - extent(big, 0)[0] - 5) < 1e-6 && Math.abs(extent(big, 1)[1] - extent(big, 1)[0] - 9) < 1e-6);
});

test('a library makes the villager and the seller: the biome\'s clothes over the texture, the cap painted, the game\'s pixels elsewhere', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-villager-'));
  try {
    const tex = path.join(tmp, 'block'), ent = path.join(tmp, 'entity', 'villager', 'type');
    fs.mkdirSync(tex, { recursive: true }); fs.mkdirSync(ent, { recursive: true });
    for (const n of ['dirt', 'grass_block_top', 'grass_block_side', 'grass_block_side_overlay', 'cake_top', 'cake_side', 'cake_bottom', 'cake_inner']) fs.writeFileSync(path.join(tex, `${n}.png`), flat(16, 16, [120, 120, 120]));
    fs.writeFileSync(path.join(tmp, 'entity', 'villager', 'villager.png'), flat(64, 64, [150, 110, 90]));
    // the plains clothes: a robe colour on the robe's island only, clear elsewhere
    const plains = new Uint8Array(64 * 64 * 4);
    for (let y = 38; y < 64; y++) for (let x = 0; x < 28; x++) plains.set([110, 80, 60, 255], (y * 64 + x) * 4);
    fs.writeFileSync(path.join(ent, 'plains.png'), encodePng({ width: 64, height: 64, channels: 4, data: plains }));
    const out = path.join(tmp, 'lib');
    writeBlockyLibrary({ out, textures: tex, scenes: [{ id: 'yard', props: { v: { entity: 'villager', frame: 'stand' }, s: { entity: 'villager_seller', frame: 'nod' } }, steps: [{ ground: { area: [-2, -2, 2, 2] } }] }] });
    const img = (n: string) => decodePng(fs.readFileSync(path.join(out, 'images', `blocky_entity_${n}.png`)));
    const at = (i: ReturnType<typeof img>, x: number, y: number) => [...i.data.subarray((y * 64 + x) * i.channels, (y * 64 + x) * i.channels + 3)];
    const v = img('villager'), s = img('villager_seller');
    assert.deepEqual(at(v, 10, 50), [110, 80, 60], 'одежда равнин поверх');
    assert.deepEqual(at(v, 40, 10), [150, 110, 90], 'остальное из текстуры игры');
    // the cap's front (island at 30, 47: the front of an 8x6x8 cube is 8..15 of it from row 8): cream on orange
    assert.deepEqual(at(s, 30 + 8 + 3, 47 + 8), [250, 250, 240]);
    assert.deepEqual(at(s, 30 + 8, 47 + 8), [246, 186, 40]);
    assert.deepEqual(at(s, 30, 47 + 13), [60, 154, 44], 'зелёная полоса внизу');
    assert.deepEqual(at(v, 30 + 8 + 3, 47 + 8), [150, 110, 90], 'у простого жителя кепки нет');
    const p = JSON.parse(fs.readFileSync(path.join(out, 'props', 's.json'), 'utf8'));
    assert.equal(p.entity.model, 'villager_seller'); assert.equal(p.entity.frame, 'nod');
    assert.equal(SELLER_MODEL.parts.find((x) => x.name === 'head')!.children!.some((c) => c.name === 'cap'), true);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
