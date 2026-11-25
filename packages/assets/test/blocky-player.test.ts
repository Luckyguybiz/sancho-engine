// The blocky player (ADR 0012): the proportions of the body, the skin's islands, the heroes painted by code with
// their faces and extra boxes, the library of a block world written whole (several scenes, props, a skin from a file),
// the PNG reader with the transparent colour the game's grey textures use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import type { CFrame, R6Part } from '../src/contract.ts';
import { R6_PARTS } from '../src/contract.ts';
import { partCFrames } from '../src/r6.ts';
import { verifyLibrary, zip } from '../src/pack.ts';
import { decodePng, encodePng } from '../src/png.ts';
import { BLOCK, BOX_FACES, PLAYER_PIVOT, PLAYER_PX, PLAYER_REST, PLAYER_SIZE, PLAYER_TORSO_Y, SKIN_PX, boxRect, extraBox, facePlane, playerMotors, playerRigMetrics, skinBox, skinHalfBox, skinRect } from '../src/blocky-player.ts';
import { FACE_NAMES, FACE_SIZE, FACE_SPECS, HEART_EYE, blockyHeroes, faceKeys, faceTone, heroFaces, paintFace } from '../src/blocky-skins.ts';
import { BLOCKY_POSES, CARRY_ARM, atlasImage, unpackBlockTextures, writeBlockyLibrary } from '../src/blocky-library.ts';
import { atlasLayout } from '../src/blocky-mesh.ts';

const I: CFrame = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const near = (a: number, b: number, e = 1e-9) => Math.abs(a - b) <= e;

test('the body: 32 pixels and five studs tall, two blocks; its motors put the limbs where they rest', () => {
  assert.equal(PLAYER_PX.Head[1] + PLAYER_PX.Torso[1] + PLAYER_PX['Left Leg'][1], 32);
  assert.ok(near(32 * SKIN_PX, 5) && near(BLOCK, 2.5) && near(2 * BLOCK, 5));
  assert.deepEqual(PLAYER_SIZE.Head, [1.25, 1.25, 1.25]);
  assert.deepEqual(PLAYER_SIZE.Torso, [1.25, 1.875, 0.625]);
  // forward kinematics with no joint turned: every part at its rest place over the torso
  const torso: CFrame = [3, PLAYER_TORSO_Y, -2, 1, 0, 0, 0, 1, 0, 0, 0, 1];
  const parts = partCFrames(torso, {}, 1, playerMotors());
  for (const p of R6_PARTS) {
    const r = PLAYER_REST[p];
    assert.ok(near(parts[p][0], 3 + r[0]) && near(parts[p][1], PLAYER_TORSO_Y + r[1]) && near(parts[p][2], -2 + r[2]), `${p}: ${parts[p].slice(0, 3)}`);
    for (let k = 3; k < 12; k++) assert.ok(near(parts[p][k], I[k]), `${p} повернут`);
  }
  // feet on the ground, the head's top at five studs; the same body twice as large
  assert.ok(near(parts['Left Leg'][1] - PLAYER_SIZE['Left Leg'][1] / 2, 0) && near(parts.Head[1] + PLAYER_SIZE.Head[1] / 2, 5));
  const big = partCFrames([0, 2 * PLAYER_TORSO_Y, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], {}, 2, playerMotors());
  assert.ok(near(big.Head[1] + PLAYER_SIZE.Head[1], 10));
  // pivots: the neck on top of the body, the shoulders inside the arm two pixels under its top, the hips on top of the legs
  assert.ok(near(PLAYER_PIVOT.Head[1], PLAYER_SIZE.Torso[1] / 2));
  assert.ok(near(PLAYER_PIVOT['Right Arm'][0], PLAYER_REST['Right Arm'][0]) && near(PLAYER_SIZE['Right Arm'][1] / 2 - PLAYER_PIVOT['Right Arm'][1], 2 * SKIN_PX));
  assert.ok(near(PLAYER_PIVOT['Left Leg'][1], -PLAYER_SIZE.Torso[1] / 2));
  const m = playerRigMetrics();
  assert.deepEqual([m.torso_size, m.head_size, m.arm_size], [PLAYER_SIZE.Torso, PLAYER_SIZE.Head, PLAYER_SIZE['Right Arm']]);
  assert.ok(near(m.torso_rel[1], PLAYER_TORSO_Y) && near(m.half.Torso![1], PLAYER_SIZE.Torso[1] / 2) && m.pivots['Right Arm']![0] > 0);
});

test('the skin: the islands of all parts and both layers lie inside 64x64 and never overlap', () => {
  const seen = new Uint8Array(64 * 64);
  for (const p of R6_PARTS) for (const layer of ['base', 'over'] as const) for (const f of BOX_FACES) {
    const [x, y, w, h] = skinRect(p, f, layer);
    assert.ok(x >= 0 && y >= 0 && x + w <= 64 && y + h <= 64, `${p} ${f} ${layer} вне скина`);
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) { assert.equal(seen[j * 64 + i], 0, `${p} ${f} ${layer} перекрывает другую грань`); seen[j * 64 + i] = 1; }
  }
  assert.deepEqual(skinRect('Head', 'front'), [8, 8, 8, 8]);
  assert.deepEqual(skinRect('Torso', 'front'), [20, 20, 8, 12]);
  assert.deepEqual(skinRect('Right Arm', 'right'), [40, 20, 4, 12]);
  assert.deepEqual(skinRect('Left Leg', 'front', 'over'), [4, 52, 4, 12]);
  // the island of a box of any size: 2 * (depth + width) wide, depth + height tall
  assert.deepEqual(boxRect([10, 11, 3], [0, 0], 'back'), [16, 3, 10, 11]);
  assert.deepEqual(boxRect([10, 11, 3], [0, 0], 'top'), [3, 0, 10, 3]);
});

test('an arm in two halves: together they are the arm, each with its half of the skin on the sides', () => {
  const whole = skinBox('Right Arm'), up = skinHalfBox('Right Arm', 'upper'), low = skinHalfBox('Right Arm', 'lower');
  const ys = (m: { positions: number[] }) => m.positions.filter((_, i) => i % 3 === 1);
  const h = PLAYER_SIZE['Right Arm'][1] / 2;
  assert.ok(near(Math.min(...ys(up)), 0) && near(Math.max(...ys(up)), h), 'верхняя половина от локтя до плеча');
  assert.ok(near(Math.min(...ys(low)), -h) && near(Math.max(...ys(low)), 0), 'нижняя половина от кисти до локтя');
  // the front face: 6 rows of the arm's 12 each, the upper rows above
  const front = (m: { uvs: number[] }, face: number) => m.uvs.slice(face * 8, face * 8 + 8);
  const fi = BOX_FACES.indexOf('front');
  const [x, y, w, hh] = skinRect('Right Arm', 'front');
  assert.deepEqual(front(up, fi).map((v) => Math.round(v * 64)), [x, y, x + w, y, x + w, y + hh / 2, x, y + hh / 2]);
  assert.deepEqual(front(low, fi).map((v) => Math.round(v * 64)), [x, y + hh / 2, x + w, y + hh / 2, x + w, y + hh, x, y + hh]);
  assert.deepEqual(front(whole, fi).map((v) => Math.round(v * 64)), [x, y, x + w, y, x + w, y + hh, x, y + hh]);
  // the ends: the shoulder and the hand keep their pictures, the cut ends carry the top's (a sleeve at the elbow)
  const top = skinRect('Right Arm', 'top'), bottom = skinRect('Right Arm', 'bottom');
  const corner = (m: { uvs: number[] }, face: number) => [Math.round(m.uvs[face * 8] * 64), Math.round(m.uvs[face * 8 + 1] * 64)];
  assert.deepEqual(corner(up, BOX_FACES.indexOf('top')), [top[0], top[1]]);
  assert.deepEqual(corner(up, BOX_FACES.indexOf('bottom')), [top[0], top[1]], 'срез верхней половины');
  assert.deepEqual(corner(low, BOX_FACES.indexOf('top')), [top[0], top[1]], 'срез нижней половины');
  assert.deepEqual(corner(low, BOX_FACES.indexOf('bottom')), [bottom[0], bottom[1]]);
  // the second layer has no cut end: five faces a half
  assert.equal(skinHalfBox('Left Arm', 'upper', 'over', 0.25).indices.length, 5 * 6);
  assert.equal(skinHalfBox('Left Arm', 'lower', 'over', 0.25).indices.length, 5 * 6);
  assert.equal(up.indices.length, 6 * 6);
});

test('the box of a part: six faces out, the front picture with the actor\'s right on its left, the second layer larger', () => {
  const b = skinBox('Head');
  assert.equal(b.positions.length, 6 * 4 * 3);
  // the front face (normal -Z): its first corner is the top left of the picture and lies on the actor's right (+X), at the top
  const fi = b.normals.findIndex((_, i) => i % 3 === 2 && b.normals[i] === -1) - 2;
  assert.deepEqual([b.positions[fi], b.positions[fi + 1], b.positions[fi + 2]], [0.625, 0.625, -0.625]);
  assert.deepEqual([b.uvs[(fi / 3) * 2], b.uvs[(fi / 3) * 2 + 1]], [8 / 64, 8 / 64]);
  for (const box of [b, extraBox([10, 11, 3])]) for (let t = 0; t < box.indices.length; t += 3) {
    const [p, q, r] = [box.indices[t], box.indices[t + 1], box.indices[t + 2]].map((i) => [box.positions[i * 3], box.positions[i * 3 + 1], box.positions[i * 3 + 2]]);
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const i = box.indices[t] * 3;
    assert.ok(n[0] * box.normals[i] + n[1] * box.normals[i + 1] + n[2] * box.normals[i + 2] > 0, 'грань смотрит внутрь');
  }
  const over = skinBox('Head', 'over', 0.5);
  assert.ok(near(Math.max(...over.positions), 4.5 * SKIN_PX));
  // an extra box: its own picture from corner to corner
  const shell = extraBox([10, 11, 3]);
  assert.ok(near(Math.max(...shell.positions), 5.5 * SKIN_PX) && near(Math.max(...shell.uvs), 1) && near(Math.min(...shell.uvs), 0));
  const f = facePlane();
  assert.ok(f.positions.every((v, i) => (i % 3 === 2 ? v < -4 * SKIN_PX && v > -4.5 * SKIN_PX : Math.abs(v) === 4 * SKIN_PX)), 'лицо между головой и её вторым слоем');
});

test('the heroes: four skins with every base face painted, the boxes they wear, the same bytes each time', () => {
  const heroes = blockyHeroes();
  assert.deepEqual(heroes.map((h) => h.id), ['jj', 'mikey', 'jj_sister', 'love_curse']);
  for (const h of heroes) {
    assert.equal(h.skin.data.length, 64 * 64 * 4);
    for (const p of R6_PARTS) for (const f of BOX_FACES) {
      const [x, y, w, hh] = skinRect(p, f);
      for (let j = y; j < y + hh; j++) for (let i = x; i < x + w; i++) assert.equal(h.skin.data[(j * 64 + i) * 4 + 3], 255, `${h.id}: ${p} ${f} не закрашена`);
    }
    // an extra box: its picture is the island of its size, painted whole
    for (const e of h.extras) {
      assert.deepEqual([e.image.width, e.image.height], [2 * (e.size[2] + e.size[0]), e.size[2] + e.size[1]], `${h.id}/${e.name}`);
      for (const f of BOX_FACES) { const [x, y, w, hh] = boxRect(e.size, [0, 0], f); for (let j = y; j < y + hh; j++) for (let i = x; i < x + w; i++) assert.equal(e.image.data[(j * e.image.width + i) * 4 + 3], 255, `${h.id}/${e.name}: ${f} не закрашена`); }
    }
  }
  const by = (id: string) => heroes.find((h) => h.id === id)!;
  // JJ's hoodie is red with a white stripe, Mikey is green with a yellow belly and a shell on his back, the sister's
  // second layer of the head is a red hood with white, Love Curse has pink hair, two tails of it and a skirt
  const at = (id: string, p: R6Part, f: 'front' | 'back' | 'top', x: number, y: number, layer: 'base' | 'over' = 'base') => { const [rx, ry] = skinRect(p, f, layer); const o = ((ry + y) * 64 + rx + x) * 4; return [...by(id).skin.data.subarray(o, o + 4)]; };
  const jj = at('jj', 'Torso', 'front', 1, 5), stripe = at('jj', 'Torso', 'front', 3, 5), mk = at('mikey', 'Head', 'front', 2, 2), belly = at('mikey', 'Torso', 'front', 2, 2);
  assert.ok(jj[0] > 170 && jj[1] < 70 && stripe[0] > 220 && stripe[1] > 220 && mk[1] > 160 && mk[0] < 130);
  assert.ok(belly[0] > 200 && belly[1] > 180 && belly[2] < 150, `живот ${belly}`);
  const hood = at('jj_sister', 'Head', 'back', 3, 3, 'over'), trim = at('jj_sister', 'Head', 'front', 3, 0, 'over'), hole = at('jj_sister', 'Head', 'front', 3, 4, 'over');
  assert.ok(hood[0] > 170 && hood[1] < 70 && trim[0] > 220 && trim[2] > 220 && hole[3] === 0);
  const pink = at('love_curse', 'Head', 'top', 3, 3);
  assert.ok(pink[0] > 220 && pink[2] > 150 && pink[1] < 170, `волосы ${pink}`);
  assert.deepEqual(by('mikey').extras.map((e) => [e.name, e.attach]), [['shell', 'Torso']]);
  assert.ok(by('mikey').extras[0].offset[2] > 2, 'панцирь за спиной');
  assert.deepEqual(by('love_curse').extras.map((e) => e.name), ['skirt', 'tail_r', 'tail_l', 'bow']);
  assert.ok(by('jj_sister').extras.some((e) => e.name === 'skirt'));
  assert.deepEqual(blockyHeroes().map((h) => Buffer.from(h.skin.data).toString('base64')), heroes.map((h) => Buffer.from(h.skin.data).toString('base64')));
});

test('the faces: every emotion with its mouths of speech and its blink, eyes as hearts, tears that run', () => {
  const keys = faceKeys();
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(['calm', 'calm.m1', 'calm.m2', 'calm.blink', 'calm.blink.m2', 'love', 'love.m1', 'cry2.m2'].every((k) => keys.includes(k)));
  // eyes that are shut already have no blink
  assert.ok(!keys.includes('joy.blink') && !keys.includes('cry.blink') && !keys.includes('love.blink') && !keys.includes('closed.blink'));
  for (const h of blockyHeroes()) {
    assert.deepEqual(Object.keys(h.faces).sort(), [...keys].sort(), h.id);
    const sums = new Map<string, string>();
    for (const [n, face] of Object.entries(h.faces)) {
      assert.equal(face.data.length, FACE_SIZE * FACE_SIZE * 4);
      let drawn = 0;
      for (let i = 3; i < face.data.length; i += 4) if (face.data[i]) drawn++;
      // a face covers less than half of the head; the sick one tints the whole skin under it (decision 52)
      assert.ok(drawn >= 20 && (n.startsWith('sick') || drawn < FACE_SIZE * FACE_SIZE * 0.5), `${h.id}/${n}: закрашено ${drawn}`);
      sums.set(n, Buffer.from(face.data).toString('base64'));
    }
    // the emotions differ, a mouth of speech differs from the mouth at rest, a blink from open eyes
    assert.equal(new Set(FACE_NAMES.map((n) => sums.get(n))).size, FACE_NAMES.length, `${h.id}: лица эмоций различаются`);
    for (const n of FACE_NAMES) {
      assert.notEqual(sums.get(`${n}.m1`), sums.get(`${n}.m2`), `${h.id}/${n}: рты речи`);
      if (FACE_SPECS[n].blink) assert.notEqual(sums.get(`${n}.blink`), sums.get(n), `${h.id}/${n}: моргание`);
    }
    const count = (n: string, test: (r: number, g: number, b: number) => boolean) => { let k = 0; const d = h.faces[n].data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] && test(d[i], d[i + 1], d[i + 2])) k++; return k; };
    // tears: the crying faces carry the blue of a tear in another place each, the happy one none
    const blue = (r: number, g: number, b: number) => b > 220 && r < 200;
    assert.ok(count('cry', blue) >= 30 && count('cry2', blue) >= 30 && count('joy', blue) === 0, `${h.id}: слёзы`);
    assert.notEqual(sums.get('cry'), sums.get('cry2'));
    // eyes as hearts
    const heart = (r: number, g: number, b: number) => r === HEART_EYE[0] && g === HEART_EYE[1] && b === HEART_EYE[2];
    assert.ok(count('love', heart) >= 50 && count('calm', heart) === 0, `${h.id}: глаза-сердца ${count('love', heart)}`);
    // an open eye has its white and a highlight
    assert.ok(count('calm', (r, g, b) => r > 245 && g > 245 && b > 245) >= 20, `${h.id}: белок и блик`);
  }
  // a skin from a file has a face of its own: the faces cover it from their top row down with the skin's tone
  const skin = blockyHeroes()[0].skin, tone = faceTone(skin);
  const covered = heroFaces(blockyHeroes()[0].look, { skin, top: 12 }).calm;
  assert.deepEqual([...covered.data.subarray((31 * 32 + 1) * 4, (31 * 32 + 1) * 4 + 4)], [...tone, 255]);
  assert.equal(covered.data[(5 * 32 + 16) * 4 + 3], 0, 'над лицом скин виден');
  assert.equal(paintFace('calm', blockyHeroes()[0].look).data[(31 * 32 + 1) * 4 + 3], 0, 'рисованный скин лицом не закрывается');
});

/** a 16x16 texture of one colour, or grey with the transparent colour of tRNS as the game stores its grass overlay */
function flat(rgb: [number, number, number]): Buffer {
  const data = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 256; i++) data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  return encodePng({ width: 16, height: 16, channels: 4, data });
}
function greyWithKey(top: number): Buffer {
  const chunk = (type: string, data: Uint8Array): Buffer => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); out.set(data, 8);
    let c = 0xffffffff;
    for (const b of out.subarray(4, 8 + data.length)) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
    out.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(16, 0); ihdr.writeUInt32BE(16, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc(17 * 16);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) raw[y * 17 + 1 + x] = y < 4 ? top : 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('tRNS', Uint8Array.from([0, 0])), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))]);
}

test('PNG: the transparent colour of a grey picture (tRNS) is read as no cover', () => {
  const img = decodePng(greyWithKey(200));
  assert.equal(img.channels, 4);
  assert.deepEqual([...img.data.subarray(0, 4)], [200, 200, 200, 255]);
  assert.deepEqual([...img.data.subarray(15 * 16 * 4, 15 * 16 * 4 + 4)], [0, 0, 0, 0]);
});

const TEXTURES: Record<string, [number, number, number]> = {
  dirt: [134, 96, 67], grass_block_top: [150, 150, 150], grass_block_side: [134, 96, 67], oak_planks: [162, 130, 78], oak_log: [102, 81, 51], oak_log_top: [150, 120, 70],
  glass: [200, 230, 240], poppy: [220, 30, 30], cake_top: [250, 250, 250], cake_side: [180, 90, 40], cake_bottom: [150, 70, 30], cake_inner: [200, 110, 60],
  oak_leaves: [130, 130, 130], dirt_path_top: [150, 120, 70], dirt_path_side: [140, 100, 60], red_wool: [170, 40, 40],
};

test('the library of a block world: scenes, meshes, atlas, heroes, props and poses, whole by its manifest', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-blocky-'));
  try {
    // the game's archive: only its pictures leave it (blocks, things, particles, the font page, the boss bars)
    const jar = path.join(tmp, 'game.jar');
    fs.writeFileSync(jar, zip([
      ...Object.entries(TEXTURES).map(([n, c]) => ({ name: `assets/minecraft/textures/block/${n}.png`, data: flat(c) })),
      { name: 'assets/minecraft/textures/block/grass_block_side_overlay.png', data: greyWithKey(180) },
      { name: 'assets/minecraft/textures/item/apple.png', data: flat([255, 0, 0]) },
      { name: 'assets/minecraft/textures/item/clock_00.png', data: flat([200, 160, 40]) },
      { name: 'assets/minecraft/textures/particle/heart.png', data: flat([220, 30, 60]) },
      { name: 'assets/minecraft/textures/font/ascii.png', data: flat([255, 255, 255]) },
      { name: 'assets/minecraft/textures/font/accented.png', data: flat([255, 255, 255]) },
      { name: 'assets/minecraft/textures/gui/sprites/boss_bar/yellow_progress.png', data: flat([230, 220, 40]) },
      { name: 'assets/minecraft/textures/gui/sprites/hud/heart/full.png', data: flat([255, 0, 0]) },
      { name: 'assets/minecraft/textures/block/water_still.png.mcmeta', data: Buffer.from('{}') },
      { name: 'net/minecraft/Main.class', data: Buffer.from('x') },
    ]));
    const tex = unpackBlockTextures(jar, path.join(tmp, 'cache'));
    assert.deepEqual(fs.readdirSync(tex).sort(), [...Object.keys(TEXTURES), 'grass_block_side_overlay'].map((n) => `${n}.png`).sort());
    // beside the blocks: the game's things, particles, font and boss bars, each in its folder; nothing else of the archive
    assert.deepEqual(fs.readdirSync(path.join(tmp, 'cache')).sort(), ['block', 'boss_bar', 'entity', 'font', 'item', 'items', 'models', 'particle', 'source.txt']);
    assert.deepEqual(fs.readdirSync(path.join(tmp, 'cache', 'item')).sort(), ['apple.png', 'clock_00.png']);
    assert.deepEqual([fs.readdirSync(path.join(tmp, 'cache', 'font')), fs.readdirSync(path.join(tmp, 'cache', 'boss_bar')), fs.readdirSync(path.join(tmp, 'cache', 'particle'))], [['ascii.png'], ['yellow_progress.png'], ['heart.png']]);
    const stamp = fs.statSync(path.join(tex, 'dirt.png')).mtimeMs;
    unpackBlockTextures(jar, path.join(tmp, 'cache'));
    assert.equal(fs.statSync(path.join(tex, 'dirt.png')).mtimeMs, stamp, 'the same archive is not unpacked again');
    // the atlas: grass tinted green over the grey tile, the overlay only where it is not transparent
    const layout = atlasLayout(['grass_block_top#grass', 'grass_block_side+grass_block_side_overlay#grass', 'dirt']);
    const atlas = atlasImage(layout, tex);
    const px = (key: string, x: number, y: number) => { const [tx, ty] = layout.tiles[key]; const o = ((ty + y) * layout.size + tx + x) * 4; return [...atlas.data.subarray(o, o + 4)]; };
    const top = px('grass_block_top#grass', 5, 5);
    assert.ok(top[1] > top[0] && top[1] > top[2] && top[3] === 255, `трава ${top}`);
    assert.ok(px('grass_block_side+grass_block_side_overlay#grass', 5, 1)[1] > 120, 'зелёная кромка сверху бока');
    assert.deepEqual(px('grass_block_side+grass_block_side_overlay#grass', 5, 12), [134, 96, 67, 255], 'ниже кромки земля, а не чёрное');
    assert.deepEqual(px('dirt', -3, -3), [134, 96, 67, 255], 'вокруг плитки она же');
    assert.throws(() => atlasImage(atlasLayout(['no_such_block']), tex), /нет no_such_block\.png/);

    // a skin of the caller's own for one hero: a blue 64x64 picture
    const skins = path.join(tmp, 'skins');
    fs.mkdirSync(skins);
    const blue = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) blue.set([30, 60, 200, 255], i * 4);
    fs.writeFileSync(path.join(skins, 'jj.png'), encodePng({ width: 64, height: 64, channels: 4, data: blue }));
    fs.writeFileSync(path.join(skins, 'jj.json'), JSON.stringify({ faceTop: 8, extras: false }));

    const out = path.join(tmp, 'lib');
    const s = writeBlockyLibrary({ out, textures: tex, skins, scenes: [
      { id: 'yard', steps: [
        { ground: { area: [-6, -6, 6, 6] } }, { path: { points: [[0, -4], [0, 4]], width: 1 } },
        { layers: { at: [2, 1, 2], palette: { P: 'oak_planks', G: 'glass' }, rows: [['PP', 'PP'], ['PG', 'PP']] } },
        { tree: [-3, 1, -3] }, { set: [3, 1, -2], block: 'poppy' },
        // a pit two blocks wide and three deep with its floor
        { fill: [-5, -3, 2, -2, -3, 5], block: 'dirt' }, { fill: [-4, -2, 3, -3, 0, 4], block: 'air' },
      ], clouds: { y: 30, area: [-20, -20, 20, 20], seed: 1, count: 2 },
        props: { trap_carpet: { cells: [[0, 0, 0, 'red_carpet'], [1, 0, 0, 'red_carpet']] }, cake_slice: { cells: [[0, 0, 0, 'cake_slice']], origin: [0.5, 0, 0.5], hand: 172 } } },
      // a room far to the east: a floor, a ceiling over it, a lamp
      { id: 'room', offset: [100, 0], steps: [{ ground: { area: [-3, -3, 3, 3], block: 'oak_planks' } }, { fill: [-3, 4, -3, 3, 4, 3], block: 'oak_planks' }], lights: [{ at: [0, 3, 0] }] },
    ] });
    assert.deepEqual(s.zones.map((z) => z.zone), ['yard', 'room']);
    assert.deepEqual(s.heroes.map((h) => [h.id, h.skin]), [['jj', 'file'], ['mikey', 'painted'], ['jj_sister', 'painted'], ['love_curse', 'painted']]);
    assert.deepEqual(s.props, ['cake', 'trap_carpet', 'cake_slice']);
    assert.ok(s.zones[0].quads > 300 && s.zones[0].blocks > 500 && s.zones[0].ground > 4);
    assert.deepEqual(verifyLibrary(out), []);
    const read = <T>(rel: string) => JSON.parse(fs.readFileSync(path.join(out, rel), 'utf8')) as T;
    const index = read<{ zoneIndex: string; lighting: string; look: { pixel: boolean; tune: Record<string, unknown> } }>('library.json');
    assert.ok(index.look.pixel && index.look.tune.toneMapping && fs.existsSync(path.join(out, index.zoneIndex)) && fs.existsSync(path.join(out, index.lighting)));
    assert.ok(fs.existsSync(path.join(out, 'lighting', 'blocky-sunset.json')));
    type Part = { shape: string; path: string; mesh?: { id: string }; textureId?: string; cf: number[]; size: number[] };
    const zone = read<{ id: string; bounds: { min: number[]; max: number[] }; parts: Part[] }>('zones/yard.json');
    // the top of the ground is the zero height; the blocks are one mesh, the far ground lies under the lowest of them
    assert.ok(near(zone.bounds.min[0], -6 * BLOCK) && zone.bounds.max[1] > 5 * BLOCK && near(zone.bounds.min[1], -4 * BLOCK));
    const blocks = zone.parts.find((p) => p.shape === 'mesh')!;
    assert.ok(fs.existsSync(path.join(out, 'meshes', 'blocky_zone-yard.json')) && fs.existsSync(path.join(out, 'images', 'blocky_atlas.png')));
    assert.deepEqual([blocks.mesh!.id, blocks.textureId], ['blocky/zone-yard', 'blocky/atlas']);
    const far = zone.parts.find((p) => p.path.endsWith('.far'))!;
    assert.ok(far.cf[1] + far.size[1] / 2 < -3 * BLOCK, 'дальняя земля ниже дна ямы');
    // where one can stand: the ground around the pit and the pit's floor, each just under the top of its blocks
    const stand = zone.parts.filter((p) => p.path.endsWith('.stand'));
    const topAt = (x: number, z: number) => stand.filter((p) => Math.abs(p.cf[0] - x) <= p.size[0] / 2 && Math.abs(p.cf[2] - z) <= p.size[2] / 2).map((p) => p.cf[1] + p.size[1] / 2);
    assert.ok(topAt(4.5 * BLOCK, -2.5 * BLOCK).some((y) => y < 0 && y > -0.2), 'земля на поляне');
    assert.ok(topAt(0.5 * BLOCK, -2.5 * BLOCK).some((y) => y < -BLOCK / 16 && y > -BLOCK / 16 - 0.2), 'тропинка держит на своей высоте');
    // on the line between two blocks one stands on both
    assert.ok(topAt(5 * BLOCK, -2.5 * BLOCK).length >= 1);
    assert.ok(topAt(-3 * BLOCK, 4 * BLOCK).every((y) => y < -3 * BLOCK + 0.01) && topAt(-3 * BLOCK, 4 * BLOCK).some((y) => y > -3 * BLOCK - 0.2), `дно ямы ${topAt(-3 * BLOCK, 4 * BLOCK)}`);
    assert.ok(zone.parts.filter((p) => p.path.includes('.cloud')).length >= 4);
    const mesh = read<{ positions: number[]; colors: number[]; uvs: number[] }>('meshes/blocky_zone-yard.json');
    assert.equal(mesh.positions.length, mesh.colors.length);
    assert.ok(Math.max(...mesh.positions.filter((_, i) => i % 3 === 1)) > 5 * BLOCK && mesh.uvs.every((v) => v >= 0 && v <= 1));
    // the second scene stands at its offset: its floor under its ceiling is ground too, its lamp hangs there
    const room = read<{ bounds: { min: number[] }; parts: Part[] }>('zones/room.json');
    assert.ok(near(room.bounds.min[0], 97 * BLOCK));
    const floors = room.parts.filter((p) => p.path.endsWith('.stand')).map((p) => p.cf[1] + p.size[1] / 2);
    assert.ok(floors.some((y) => y < 0 && y > -0.2) && floors.some((y) => y > 3 * BLOCK), `пол и потолок ${floors}`);
    const lamps = read<{ kind: string; cf: number[]; range: number }[]>('zones/room.lights.json');
    assert.deepEqual([lamps[0].kind, lamps[0].cf.slice(0, 3)], ['point', [100 * BLOCK, 2 * BLOCK, 0]]);
    assert.equal(read<unknown[]>('zones/index.json').length, 2);
    // a hero: a character asset with its skin, every face, the boxes it wears, the body's sizes
    type Hero = { rig: string; skin: { image: string }; faces: Record<string, string>; extras: { name: string; image: string; attach: string }[]; bodySizes: Record<string, number[]>; motors: Record<string, unknown>; outfits: Record<string, unknown> };
    const mikey = read<Hero>('characters/mikey.json');
    assert.deepEqual([mikey.rig, mikey.skin.image, Object.keys(mikey.faces).sort()], ['R6', 'blocky/skin-mikey', faceKeys().sort()]);
    assert.deepEqual(mikey.bodySizes.Torso, PLAYER_SIZE.Torso);
    assert.ok(mikey.motors.Neck && mikey.outfits['1']);
    assert.deepEqual(mikey.extras.map((e) => [e.name, e.attach, e.image]), [['shell', 'Torso', 'blocky/extra-mikey-shell']]);
    assert.ok(fs.existsSync(path.join(out, 'images', 'blocky_extra-mikey-shell.png')));
    for (const n of faceKeys()) assert.ok(fs.existsSync(path.join(out, 'images', `blocky_face-mikey-${n}.png`)), n);
    // the skin from the file took the painted one's place; its faces cover the skin's own face, its boxes are off
    const jj = read<Hero>('characters/jj.json');
    const jjSkin = decodePng(fs.readFileSync(path.join(out, 'images', 'blocky_skin-jj.png')));
    assert.deepEqual([jjSkin.width, ...jjSkin.data.subarray(0, 4)], [64, 30, 60, 200, 255]);
    const jjFace = decodePng(fs.readFileSync(path.join(out, 'images', 'blocky_face-jj-calm.png')));
    assert.deepEqual([...jjFace.data.subarray((31 * 32 + 1) * 4, (31 * 32 + 1) * 4 + 4)], [30, 60, 200, 255]);
    assert.equal(jjFace.data[(4 * 32 + 16) * 4 + 3], 0);
    assert.deepEqual(jj.extras, []);
    assert.throws(() => { fs.writeFileSync(path.join(skins, 'mikey.png'), flat([1, 2, 3])); writeBlockyLibrary({ out: path.join(tmp, 'bad'), textures: tex, skins, scenes: [{ id: 'x', steps: [{ ground: { area: [0, 0, 1, 1] } }] }] }); }, /нужен 64x64/);
    const rigs = read<{ actors: Record<string, { pivots: Record<string, number[]>; torso_size: number[] }> }>('rigs.json').actors;
    assert.deepEqual(Object.keys(rigs), ['jj__1', 'mikey__1', 'jj_sister__1', 'love_curse__1']);
    assert.ok(rigs.jj__1.pivots['Right Arm']);
    // the cake a hero carries: level when the arms are held at the carry pose's angle; a slice on a palm held up
    // the forearms are what carries: the upper arm's angle and the elbow's bend add up to the carry angle
    assert.equal(BLOCKY_POSES.carry_front.rshoulder[0] + BLOCKY_POSES.carry_front.relbow, CARRY_ARM);
    assert.equal(BLOCKY_POSES.carry_front.lshoulder[0] + BLOCKY_POSES.carry_front.lelbow, CARRY_ARM);
    const upOf = (name: string) => { const c = read<{ parts: { cf: number[] }[] }>(`props/${name}.json`).parts[0].cf; return [c[4], c[7], c[10]]; };
    const level = (name: string, deg: number) => { const a = (deg * Math.PI) / 180, up = upOf(name); return up[1] * Math.cos(a) - up[2] * Math.sin(a); };
    assert.ok(near(level('cake', CARRY_ARM), 1, 1e-6) && near(level('cake_slice', 172), 1, 1e-6));
    assert.deepEqual(upOf('trap_carpet'), [0, 1, 0], 'предмет места стоит как есть');
    const held = read<{ props: Record<string, { grip: number[]; hold: boolean }> }>('props/metrics.json').props;
    assert.deepEqual(Object.keys(held), ['cake', 'cake_slice']);
    assert.ok(held.cake.grip[0] > 0.9 && held.cake_slice.grip[0] === 0);
    const posesFile = read<Record<string, { drop?: number }>>('poses/blocky-poses.json');
    assert.ok(posesFile.sit_ground && near(posesFile.pit_fall.drop! * (PLAYER_SIZE.Head[1] / 1.2), 3 * BLOCK), 'падение в яму на три блока');
    // of the game the library carries its atlas, the crumbs of its blocks (4x4 px each), and the pictures of what moves
    // and is written over the frame (particles, the font page, a boss bar, the clock), each with its source in the
    // manifest; no block texture lies in it whole
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else files.push(path.relative(out, path.join(d, e.name)).split(path.sep).join('/')); } };
    walk(out);
    assert.deepEqual(files.filter((f) => /dirt|oak_planks|grass_block|red_wool/.test(f) && !/^images\/blocky_crumb_/.test(f)), []);
    const crumb = decodePng(fs.readFileSync(path.join(out, 'images', 'blocky_crumb_dirt_0.png')));
    assert.deepEqual([crumb.width, crumb.height], [4, 4]);
    assert.deepEqual(s.game, { particles: 1, crumbs: files.filter((f) => /^images\/blocky_crumb_/.test(f)).length, ui: 3 });
    assert.ok(s.game.crumbs >= 8 && s.game.crumbs % 4 === 0);
    for (const f of ['images/blocky_particle_heart.png', 'images/blocky_ui_font.png', 'images/blocky_ui_bossbar_yellow_progress.png', 'images/blocky_ui_clock_00.png', 'images/blocky_crumb_dirt_0.png'])
      assert.match(read<{ entries: { path: string; source?: string }[] }>('manifest.json').entries.find((e) => e.path === f)?.source ?? '', /of the user's own copy of the game$/, f);
    assert.throws(() => writeBlockyLibrary({ out, textures: tex, scenes: [{ id: 'Bad Name', steps: [] }] }), /имя/);
    assert.throws(() => writeBlockyLibrary({ out, textures: tex, scenes: [] }), /нет ни одной сцены/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
