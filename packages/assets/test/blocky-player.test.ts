// The blocky player (ADR 0012): the proportions of the body, the skin's islands, the heroes painted by code, the
// library of a block world written whole, the PNG reader with the transparent colour the game's grey textures use.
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
import { BLOCK, BOX_FACES, PLAYER_PIVOT, PLAYER_PX, PLAYER_REST, PLAYER_SIZE, PLAYER_TORSO_Y, SKIN_PX, facePlane, playerMotors, playerRigMetrics, skinBox, skinRect } from '../src/blocky-player.ts';
import { FACE_NAMES, FACE_SIZE, blockyHeroes } from '../src/blocky-skins.ts';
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
});

test('the box of a part: six faces out, the front picture with the actor\'s right on its left, the second layer larger', () => {
  const b = skinBox('Head');
  assert.equal(b.positions.length, 6 * 4 * 3);
  // the front face (normal -Z): its first corner is the top left of the picture and lies on the actor's right (+X), at the top
  const fi = b.normals.findIndex((_, i) => i % 3 === 2 && b.normals[i] === -1) - 2;
  assert.deepEqual([b.positions[fi], b.positions[fi + 1], b.positions[fi + 2]], [0.625, 0.625, -0.625]);
  assert.deepEqual([b.uvs[(fi / 3) * 2], b.uvs[(fi / 3) * 2 + 1]], [8 / 64, 8 / 64]);
  for (let t = 0; t < b.indices.length; t += 3) {
    const [p, q, r] = [b.indices[t], b.indices[t + 1], b.indices[t + 2]].map((i) => [b.positions[i * 3], b.positions[i * 3 + 1], b.positions[i * 3 + 2]]);
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const i = b.indices[t] * 3;
    assert.ok(n[0] * b.normals[i] + n[1] * b.normals[i + 1] + n[2] * b.normals[i + 2] > 0, 'грань смотрит внутрь');
  }
  const over = skinBox('Head', 'over', 0.5);
  assert.ok(near(Math.max(...over.positions), 4.5 * SKIN_PX));
  assert.ok(near(over.uvs[0], (32 + 8 + 0) / 64) || over.uvs.some((u) => near(u, 40 / 64)));
  const f = facePlane();
  assert.ok(f.positions.every((v, i) => (i % 3 === 2 ? v < -4 * SKIN_PX && v > -4.5 * SKIN_PX : Math.abs(v) === 4 * SKIN_PX)), 'лицо между головой и её вторым слоем');
});

test('the heroes: three skins with every base face painted, a face for every emotion, the same bytes each time', () => {
  const heroes = blockyHeroes();
  assert.deepEqual(heroes.map((h) => h.id), ['jj', 'mikey', 'jj_sister']);
  for (const h of heroes) {
    assert.equal(h.skin.data.length, 64 * 64 * 4);
    for (const p of R6_PARTS) for (const f of BOX_FACES) {
      const [x, y, w, hh] = skinRect(p, f);
      for (let j = y; j < y + hh; j++) for (let i = x; i < x + w; i++) assert.equal(h.skin.data[(j * 64 + i) * 4 + 3], 255, `${h.id}: ${p} ${f} не закрашена`);
    }
    const sums = new Set<string>();
    for (const n of FACE_NAMES) {
      const face = h.faces[n];
      assert.equal(face.data.length, FACE_SIZE * FACE_SIZE * 4);
      let drawn = 0;
      for (let i = 3; i < face.data.length; i += 4) if (face.data[i]) drawn++;
      assert.ok(drawn >= 8 && drawn < FACE_SIZE * FACE_SIZE / 2, `${h.id}/${n}: закрашено ${drawn}`);
      sums.add(Buffer.from(face.data).toString('base64'));
    }
    assert.equal(sums.size, FACE_NAMES.length, `${h.id}: лица эмоций различаются`);
    // tears: the crying faces carry the blue of a tear, the calm one does not
    const blue = (n: (typeof FACE_NAMES)[number]) => { let k = 0; const d = h.faces[n].data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i + 2] > 220 && d[i] < 190) k++; return k; };
    assert.ok(blue('cry') >= 8 && blue('cry2') >= 8 && blue('joy') === 0, `${h.id}: слёзы ${blue('cry')}, ${blue('cry2')}`);
  }
  // JJ's hoodie is red with a white stripe, Mikey is green, the sister's second layer of the head is a red hood with white
  const at = (id: string, p: R6Part, f: 'front' | 'back', x: number, y: number, layer: 'base' | 'over' = 'base') => { const h = heroes.find((q) => q.id === id)!; const [rx, ry] = skinRect(p, f, layer); const o = ((ry + y) * 64 + rx + x) * 4; return [...h.skin.data.subarray(o, o + 4)]; };
  const jj = at('jj', 'Torso', 'front', 1, 5), stripe = at('jj', 'Torso', 'front', 3, 5), mk = at('mikey', 'Head', 'front', 2, 2);
  assert.ok(jj[0] > 170 && jj[1] < 70 && stripe[0] > 220 && stripe[1] > 220 && mk[1] > 160 && mk[0] < 130);
  const hood = at('jj_sister', 'Head', 'back', 3, 3, 'over'), trim = at('jj_sister', 'Head', 'front', 3, 0, 'over'), hole = at('jj_sister', 'Head', 'front', 3, 4, 'over');
  assert.ok(hood[0] > 170 && hood[1] < 70 && trim[0] > 220 && trim[2] > 220 && hole[3] === 0);
  assert.deepEqual(blockyHeroes().map((h) => Buffer.from(h.skin.data).toString('base64')), heroes.map((h) => Buffer.from(h.skin.data).toString('base64')));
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
  oak_leaves: [130, 130, 130], dirt_path_top: [150, 120, 70], dirt_path_side: [140, 100, 60],
};

test('the library of a block world: zone, mesh, atlas, heroes, body metrics, props and poses, whole by its manifest', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-blocky-'));
  try {
    // the game's archive: only the pictures of textures/block leave it
    const jar = path.join(tmp, 'game.jar');
    fs.writeFileSync(jar, zip([
      ...Object.entries(TEXTURES).map(([n, c]) => ({ name: `assets/minecraft/textures/block/${n}.png`, data: flat(c) })),
      { name: 'assets/minecraft/textures/block/grass_block_side_overlay.png', data: greyWithKey(180) },
      { name: 'assets/minecraft/textures/item/apple.png', data: flat([255, 0, 0]) },
      { name: 'assets/minecraft/textures/block/water_still.png.mcmeta', data: Buffer.from('{}') },
      { name: 'net/minecraft/Main.class', data: Buffer.from('x') },
    ]));
    const tex = unpackBlockTextures(jar, path.join(tmp, 'cache'));
    assert.deepEqual(fs.readdirSync(tex).sort(), [...Object.keys(TEXTURES), 'grass_block_side_overlay'].map((n) => `${n}.png`).sort());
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

    const out = path.join(tmp, 'lib');
    const s = writeBlockyLibrary({ out, textures: tex, scene: { id: 'yard', steps: [
      { ground: { area: [-6, -6, 6, 6] } }, { path: { points: [[0, -4], [0, 4]], width: 1 } },
      { layers: { at: [2, 1, 2], palette: { P: 'oak_planks', G: 'glass' }, rows: [['PP', 'PP'], ['PG', 'PP']] } },
      { tree: [-3, 1, -3] }, { set: [3, 1, -2], block: 'poppy' }, { set: [-2, 1, 2], block: 'cake_smashed' },
    ], clouds: { y: 30, area: [-20, -20, 20, 20], seed: 1, count: 2 } } });
    assert.deepEqual([s.zone, s.heroes], ['yard', ['jj', 'mikey', 'jj_sister']]);
    assert.ok(s.quads > 300 && s.blocks > 500);
    assert.deepEqual(verifyLibrary(out), []);
    const read = <T>(rel: string) => JSON.parse(fs.readFileSync(path.join(out, rel), 'utf8')) as T;
    const index = read<{ zoneIndex: string; lighting: string; look: { pixel: boolean; tune: Record<string, unknown> } }>('library.json');
    assert.ok(index.look.pixel && index.look.tune.toneMapping && fs.existsSync(path.join(out, index.zoneIndex)) && fs.existsSync(path.join(out, index.lighting)));
    const zone = read<{ id: string; bounds: { min: number[]; max: number[] }; parts: { shape: string; path: string; mesh?: { id: string }; textureId?: string; cf: number[]; size: number[] }[] }>('zones/yard.json');
    // the top of the ground is the zero height; the blocks are one mesh, the far ground lies under them, the clouds over
    assert.ok(near(zone.bounds.min[0], -6 * BLOCK) && zone.bounds.max[1] > 5 * BLOCK);
    const blocks = zone.parts.find((p) => p.shape === 'mesh')!;
    assert.ok(fs.existsSync(path.join(out, 'meshes', 'blocky_zone-yard.json')) && fs.existsSync(path.join(out, 'images', 'blocky_atlas-yard.png')));
    assert.deepEqual([blocks.mesh!.id, blocks.textureId], ['blocky/zone-yard', 'blocky/atlas-yard']);
    const ground = zone.parts.find((p) => p.path.endsWith('.ground'))!;
    assert.ok(ground.cf[1] + ground.size[1] / 2 < -BLOCK / 16 && ground.cf[1] + ground.size[1] / 2 > -1, 'дальняя земля под тропинкой, но рядом');
    assert.ok(zone.parts.filter((p) => p.path.includes('.cloud')).length >= 4);
    const mesh = read<{ positions: number[]; colors: number[]; uvs: number[] }>('meshes/blocky_zone-yard.json');
    assert.equal(mesh.positions.length, mesh.colors.length);
    assert.ok(Math.max(...mesh.positions.filter((_, i) => i % 3 === 1)) > 5 * BLOCK && mesh.uvs.every((v) => v >= 0 && v <= 1));
    // a hero: a character asset with its skin, faces by emotion, the body's sizes; the core's metrics by role and outfit
    const jj = read<{ rig: string; skin: { image: string }; faces: Record<string, string>; bodySizes: Record<string, number[]>; motors: Record<string, unknown>; outfits: Record<string, unknown> }>('characters/jj.json');
    assert.deepEqual([jj.rig, jj.skin.image, Object.keys(jj.faces)], ['R6', 'blocky/skin-jj', [...FACE_NAMES]]);
    assert.deepEqual(jj.bodySizes.Torso, PLAYER_SIZE.Torso);
    assert.ok(jj.motors.Neck && jj.outfits['1']);
    for (const n of FACE_NAMES) assert.ok(fs.existsSync(path.join(out, 'images', `blocky_face-jj-${n}.png`)));
    assert.deepEqual(decodePng(fs.readFileSync(path.join(out, 'images', 'blocky_skin-mikey.png'))).width, 64);
    const rigs = read<{ actors: Record<string, { pivots: Record<string, number[]>; torso_size: number[] }> }>('rigs.json').actors;
    assert.deepEqual(Object.keys(rigs), ['jj__1', 'mikey__1', 'jj_sister__1']);
    assert.ok(rigs.jj__1.pivots['Right Arm']);
    // the cake a hero carries: level when the arms are held at the carry pose's angle
    assert.deepEqual(BLOCKY_POSES.carry_front.rshoulder, [CARRY_ARM, 0, 0]);
    const cake = read<{ parts: { cf: number[]; mesh: { id: string } }[] }>('props/cake.json').parts[0];
    const a = (CARRY_ARM * Math.PI) / 180;
    // the cake's own up (the second column of its rotation), turned with the arm by the carry angle, looks up
    const up = [cake.cf[4], cake.cf[7], cake.cf[10]];
    assert.ok(near(up[1] * Math.cos(a) - up[2] * Math.sin(a), 1, 1e-6), `верх торта ${up}`);
    assert.ok(read<{ props: { cake: { grip: number[]; hold: boolean } } }>('props/metrics.json').props.cake.hold);
    assert.ok(read<Record<string, unknown>>('poses/blocky-poses.json').sit_ground);
    // nothing of the game but the atlas is in the library
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name)); else files.push(path.relative(out, path.join(d, e.name))); } };
    walk(out);
    assert.deepEqual(files.filter((f) => /dirt|oak_planks|grass_block/.test(f)), []);
    assert.throws(() => writeBlockyLibrary({ out, textures: tex, scene: { id: 'Bad Name', steps: [] } }), /имя/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
