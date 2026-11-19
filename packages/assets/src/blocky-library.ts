// A library for a world of blocks (ADR 0012): one scene as a merged mesh with its atlas, the blocky heroes with their
// skins and faces, the body metrics and props the core poses them with, a day light. The block textures come from a
// folder the caller names (unpacked from the user's own copy of the game into a local cache, never into Git or an
// installer); the heroes are painted by code.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { CharacterAsset, LightState, PartRecord, R6Part, ZoneChunk } from './contract.ts';
import { angles, type CFrame } from './cframe.ts';
import { libraryKey } from './keys.ts';
import { writeManifest } from './manifest.ts';
import { decodePng, encodePng, type Image } from './png.ts';
import { BLOCK, PLAYER_SIZE, SKIN_PX, playerMotors, playerRigMetrics } from './blocky-player.ts';
import { BlockGrid, atlasLayout, gridTiles, meshGrid, parseTileKey, type AtlasLayout, type BlockMesh, type Tint } from './blocky-mesh.ts';
import { buildScene, cloudBoxes, type SceneDescription } from './blocky-scene.ts';
import { blockyHeroes, FACE_NAMES, type Bitmap } from './blocky-skins.ts';

/** Colours the game multiplies its grey grass and leaves by in the plains. */
export const TINTS: Record<Tint, [number, number, number]> = { grass: [145, 189, 89], foliage: [119, 171, 47] };

const BLOCK_DIR = 'assets/minecraft/textures/block/';

/** The block textures of a game archive, unpacked once into `cacheDir` (a marker keeps the archive's size and time).
 *  Only the pictures of textures/block leave the archive. Returns the folder with the PNG files. */
export function unpackBlockTextures(jar: string, cacheDir: string): string {
  const st = fs.statSync(jar);
  const mark = `${path.basename(jar)}|${st.size}|${Math.round(st.mtimeMs)}`;
  const out = path.join(cacheDir, 'block'), marker = path.join(cacheDir, 'source.txt');
  if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === mark) return out;
  const buf = fs.readFileSync(jar);
  const endAt = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) throw new Error(`архив игры ${jar}: нет каталога zip`);
  const n = buf.readUInt16LE(endAt + 10);
  if (n === 0xffff) throw new Error(`архив игры ${jar}: каталог zip64 не поддержан`);
  fs.mkdirSync(out, { recursive: true });
  let p = buf.readUInt32LE(endAt + 16), count = 0;
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (!name.startsWith(BLOCK_DIR) || !name.endsWith('.png')) continue;
    const stem = name.slice(BLOCK_DIR.length);
    if (!/^[a-z0-9_]+\.png$/.test(stem)) continue;
    const lnlen = buf.readUInt16LE(lo + 26), lelen = buf.readUInt16LE(lo + 28);
    const body = buf.subarray(lo + 30 + lnlen + lelen, lo + 30 + lnlen + lelen + csize);
    fs.writeFileSync(path.join(out, stem), method === 0 ? body : inflateRawSync(body));
    count++;
  }
  if (!count) throw new Error(`архив игры ${jar}: в нём нет ${BLOCK_DIR}`);
  fs.writeFileSync(marker, mark);
  return out;
}

/** A 16x16 RGBA tile of a texture (the first frame of an animated strip), tinted when the key says so. */
function tile(dir: string, tex: string, tint?: Tint): Uint8Array {
  const f = path.join(dir, `${tex}.png`);
  if (!fs.existsSync(f)) throw new Error(`текстуры блоков: нет ${tex}.png в ${dir}`);
  const img = decodePng(fs.readFileSync(f));
  if (img.width !== 16 || img.height < 16) throw new Error(`текстура ${tex}: ${img.width}x${img.height}, ожидалась плитка 16 px`);
  const out = new Uint8Array(16 * 16 * 4), t = tint ? TINTS[tint] : null;
  for (let i = 0; i < 256; i++) {
    for (let k = 0; k < 3; k++) out[i * 4 + k] = t ? Math.round((img.data[i * img.channels + k] * t[k]) / 255) : img.data[i * img.channels + k];
    out[i * 4 + 3] = img.channels === 4 ? img.data[i * 4 + 3] : 255;
  }
  return out;
}

/** The atlas picture of a layout: every tile with its overlay and tints baked in, wrapped around itself in its cell. */
export function atlasImage(layout: AtlasLayout, texDir: string): Image {
  const { size, cell, pad } = layout;
  const data = new Uint8Array(size * size * 4);
  for (const [key, [tx, ty]] of Object.entries(layout.tiles)) {
    const k = parseTileKey(key);
    const px = tile(texDir, k.tex, k.tint);
    if (k.overlay) {
      const ov = tile(texDir, k.overlay, k.overlayTint);
      for (let i = 0; i < 256; i++) {
        const a = ov[i * 4 + 3] / 255;
        for (let c = 0; c < 3; c++) px[i * 4 + c] = Math.round(px[i * 4 + c] * (1 - a) + ov[i * 4 + c] * a);
      }
    }
    const cx = tx - pad, cy = ty - pad;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const s = ((((y - pad) % 16) + 16) % 16) * 16 + ((((x - pad) % 16) + 16) % 16);
      data.set(px.subarray(s * 4, s * 4 + 4), ((cy + y) * size + cx + x) * 4);
    }
  }
  return { width: size, height: size, channels: 4, data };
}

const meshJson = (m: BlockMesh) => JSON.stringify({ positions: m.positions, normals: m.normals, uvs: m.uvs.map((v) => Math.round(v * 1e6) / 1e6), colors: m.colors, indices: m.indices });
const png = (b: Bitmap) => encodePng({ width: b.width, height: b.height, channels: 4, data: b.data });
const I: CFrame = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];

/** The day of a block world: a high sun, a blue sky paling to the horizon, a light haze, no bloom. */
export const BLOCKY_DAY: LightState & { skyGradient: number[][]; sunDisc: { radius: number; edge: number; color: number[] } } = {
  preset: 'blocky-day', sunDirection: [-0.5, 0.62, 0.6], brightness: 3, ambient: [216, 222, 232], outdoorAmbient: [176, 196, 224], exposure: 0,
  envDiffuse: 0, envSpecular: 0, shadowSoftness: 0.3, clockTime: 13,
  colorCorrection: [{ brightness: 0, contrast: 0.06, saturation: 0.12, tint: [255, 255, 255] }],
  atmosphere: { density: 0.16, offset: 0, color: [196, 218, 255], decay: [196, 218, 255], glare: 0, haze: 0 },
  skyGradient: [[-10, 196, 218, 255], [0, 196, 218, 255], [8, 170, 202, 255], [25, 138, 180, 255], [55, 120, 167, 255], [90, 112, 160, 252]],
  sunDisc: { radius: 2.6, edge: 0.5, color: [255, 252, 236] },
};

/** Look constants of the render for this library (World Tune): the light of three.js as it is, without the factors
 *  fitted to Roblox, a wide shadow area for an open scene. */
export const BLOCKY_TUNE = { sun: 2.0, hemi: 1.0, ambient: 1.4, env: 0, bg: 1, exposure: 1, toneMapping: 'neutral', bloomScale: 0, fog: 0.0016, shadowRadius: 90, shadowMap: 4096, maxLights: 0, materialDetail: 0 };

export interface BlockyLibraryOptions {
  out: string;
  scene: SceneDescription;
  /** folder with the block textures (unpackBlockTextures) */
  textures: string;
  /** a library to take the pose files and the caption font from (the locked library of the engine) */
  from?: string;
}

export interface BlockyLibrarySummary { out: string; zone: string; blocks: number; quads: number; atlas: number; tiles: number; heroes: string[]; bounds: ZoneChunk['bounds'] }

export function writeBlockyLibrary(o: BlockyLibraryOptions): BlockyLibrarySummary {
  const lib = path.resolve(o.out);
  for (const d of ['zones', 'meshes', 'images', 'characters', 'lighting', 'poses', 'props', 'fonts']) fs.mkdirSync(path.join(lib, d), { recursive: true });
  const write = (rel: string, body: string | Uint8Array) => fs.writeFileSync(path.join(lib, rel), body);
  const json = (rel: string, v: unknown) => write(rel, JSON.stringify(v));
  const id = o.scene.id;
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`сцена: имя «${id}» должно быть из строчных букв, цифр и дефиса`);

  // the scene and the props share one atlas
  const grid = buildScene(o.scene);
  const cake = new BlockGrid();
  cake.set(0, 0, 0, 'cake');
  const layout = atlasLayout([...gridTiles(grid), ...gridTiles(cake)]);
  const atlasId = `blocky/atlas-${id}`, meshId = `blocky/zone-${id}`, cakeMesh = 'blocky/prop-cake';
  write(`images/${libraryKey(atlasId)}.png`, encodePng(atlasImage(layout, o.textures)));
  // the top of the ground (block y = 0) is the zero height of the zone
  const mesh = meshGrid(grid, layout, { origin: [0, 1, 0] });
  write(`meshes/${libraryKey(meshId)}.json`, meshJson(mesh));
  const gb = grid.bounds();
  const min: [number, number, number] = [gb.min[0] * BLOCK, (gb.min[1] - 1) * BLOCK, gb.min[2] * BLOCK], max: [number, number, number] = [gb.max[0] * BLOCK, (gb.max[1] - 1) * BLOCK, gb.max[2] * BLOCK];
  const part = (p: Partial<PartRecord> & Pick<PartRecord, 'shape' | 'cf' | 'size'>): PartRecord => ({ color: [255, 255, 255], material: 'Fabric', transparency: 0, reflectance: 0, castShadow: true, ...p });
  // the far ground: the colour of the grass from under the scene to the haze, and the ground the actors' check stands on
  const grassTile = tile(o.textures, 'grass_block_top', 'grass');
  const grass = [0, 1, 2].map((c) => { let s = 0; for (let i = 0; i < 256; i++) s += grassTile[i * 4 + c]; return Math.round(s / 256); }) as [number, number, number];
  const parts: PartRecord[] = [
    part({ path: `blocky.${id}.blocks`, shape: 'mesh', cf: I, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]], mesh: { id: meshId, scale: [1, 1, 1], offset: [0, 0, 0] }, textureId: atlasId }),
    part({ path: `blocky.${id}.ground`, shape: 'box', cf: [(min[0] + max[0]) / 2, -1 - FAR_GROUND, (min[2] + max[2]) / 2, 1, 0, 0, 0, 1, 0, 0, 0, 1], size: [8000, 2, 8000], color: grass, material: 'Grass', castShadow: false }),
  ];
  if (o.scene.clouds) for (const [i, [x, y, z, w, h, d]] of cloudBoxes(o.scene.clouds).entries()) {
    parts.push(part({ path: `blocky.${id}.cloud${i + 1}`, shape: 'box', cf: [(x + w / 2) * BLOCK, (y + h / 2) * BLOCK, (z + d / 2) * BLOCK, 1, 0, 0, 0, 1, 0, 0, 0, 1], size: [w * BLOCK, h * BLOCK, d * BLOCK], color: [255, 255, 255], material: 'Neon', castShadow: false }));
  }
  const bounds = { min, max };
  const chunk: ZoneChunk = { id, source: { place: `blocky:${id}`, sha256: createHash('sha256').update(JSON.stringify(o.scene)).digest('hex') }, bounds, parts };
  json(`zones/${id}.json`, chunk);
  json('zones/index.json', [{ id, chunk: id, center: [(min[0] + max[0]) / 2, 0, (min[2] + max[2]) / 2], bounds, parts: parts.length, kind: 'outdoor', light: 'blocky-day' }]);
  json('lighting/blocky-day.json', BLOCKY_DAY);
  json('library.json', { zoneIndex: 'zones/index.json', lighting: 'lighting/blocky-day.json', look: { pixel: true, tune: BLOCKY_TUNE } });

  // heroes: the skin, a face per emotion, the body of the player
  const rigs: Record<string, ReturnType<typeof playerRigMetrics>> = {};
  const heroes = blockyHeroes();
  for (const h of heroes) {
    const skin = `blocky/skin-${h.id}`;
    write(`images/${libraryKey(skin)}.png`, png(h.skin));
    const faces: Record<string, string> = {};
    for (const n of FACE_NAMES) { faces[n] = `blocky/face-${h.id}-${n}`; write(`images/${libraryKey(faces[n])}.png`, png(h.faces[n])); }
    const tone = [h.skin.data[(8 * 64 + 12) * 4], h.skin.data[(8 * 64 + 12) * 4 + 1], h.skin.data[(8 * 64 + 12) * 4 + 2]] as [number, number, number];
    const asset: CharacterAsset & { skin: { image: string; layout: 'player-64' }; bodySizes: Record<R6Part, readonly number[]>; motors: ReturnType<typeof playerMotors> } = {
      id: h.id, name: h.name, rig: 'R6',
      bodyColors: { Head: tone, Torso: tone, 'Left Arm': tone, 'Right Arm': tone, 'Left Leg': tone, 'Right Leg': tone },
      head: { kind: 'classic', scale: [1.25, 1.25, 1.25] }, faces, defaultFace: 'calm',
      outfits: { 1: { shirt: null, pants: null, tshirt: null, accessories: [] } },
      skin: { image: skin, layout: 'player-64' }, bodySizes: PLAYER_SIZE, motors: playerMotors(),
    };
    json(`characters/${h.id}.json`, asset);
    rigs[`${h.id}__1`] = playerRigMetrics();
  }
  json('rigs.json', { _doc: 'Body metrics of the blocky heroes for the core (EvalContext.rigs), by role__outfit.', actors: rigs });

  // a cake to carry on two arms held forward: its own up is the arm's side that looks up at CARRY_ARM degrees
  const cm = meshGrid(cake, layout, { origin: [0.5, 0.25, 0.5], shade: false });
  write(`meshes/${libraryKey(cakeMesh)}.json`, meshJson(cm));
  const cw = 14 * SKIN_PX, ch = 8 * SKIN_PX;
  json('props/cake.json', { id: 'cake', parts: [part({ path: 'blocky.props.cake', shape: 'mesh', cf: angles((-CARRY_ARM * Math.PI) / 180, 0, 0), size: [cw, ch, cw], mesh: { id: cakeMesh, scale: [1, 1, 1], offset: [0, 0, 0] }, textureId: atlasId })] });
  // where the core puts a held prop: past the hand along the arm (1 stud from the arm's middle) and 0.2 in front of
  // the palm; the grip moves the cake from there onto both forearms, in the middle of the body
  const armX = 6 * SKIN_PX, onArms = 2 * SKIN_PX + ch / 2 + 0.02;
  json('props/metrics.json', { _doc: 'Held props for the core (EvalContext.whProps).', props: { cake: { scale: 1, box_center: [0, 0, 0], box_size: [cw, 0, cw], grip: [armX, -(1 - 6 * SKIN_PX), onArms - 0.2], hold: true } } });

  // poses: the engine's own from the library it was made with, and the few this body adds
  json('poses/blocky-poses.json', BLOCKY_POSES);
  if (o.from) {
    for (const f of ['poses/poses.json', 'poses/engine-poses.json', 'fonts/Montserrat-Black.ttf']) {
      const src = path.join(o.from, f);
      if (!fs.existsSync(src)) throw new Error(`библиотека ${o.from}: нет ${f}`);
      fs.copyFileSync(src, path.join(lib, f));
    }
  }
  writeManifest(lib, { [`images/${libraryKey(atlasId)}.png`]: { source: 'textures/block of the user\'s own copy of the game', how: 'blocky-atlas' } });
  return { out: lib, zone: id, blocks: grid.size, quads: mesh.quads, atlas: layout.size, tiles: Object.keys(layout.tiles).length, heroes: heroes.map((h) => h.id), bounds };
}

/** The angle the arms are held forward at when they carry (pose carry_front); the cake is made level for it. */
export const CARRY_ARM = 55;

/** How far a body sits down onto the ground: the legs' length less half their thickness, studs at scale 1. */
const SIT_DROP = 10 * SKIN_PX;

/** How far under the top of the blocks the far ground lies, studs: under a path (a sixteenth of a block lower than grass). */
export const FAR_GROUND = 0.3;

/** Poses this body adds to the engine's (same joints and signs as poses.json). */
export const BLOCKY_POSES = {
  _doc: 'Poses of the blocky player on top of the engine poses: joints and signs as in poses.json. A sitting pose names every joint it needs: a change of pose mixes all joints.',
  carry_front: { rshoulder: [CARRY_ARM, 0, 0], lshoulder: [CARRY_ARM, 0, 0], use: 'несёт перед собой на двух руках (торт)' },
  sit_ground: { rhip: [90, 0, 0], lhip: [90, 0, 0], rshoulder: [20, 0, 0], lshoulder: [20, 0, 0], drop: SIT_DROP, use: 'сидит на земле, ноги вперёд' },
  sit_ground_sad: { rhip: [90, 0, 0], lhip: [90, 0, 0], rshoulder: [28, 0, 0], lshoulder: [28, 0, 0], torso: [6, 0, 0], neck: [8, 0, 0], drop: SIT_DROP, use: 'сидит на земле понуро, руки на коленях' },
  sit_sob: { rhip: [90, 0, 0], lhip: [90, 0, 0], rshoulder: [36, 0, 0], lshoulder: [36, 0, 0], torso: [15, 0, 0], neck: [20, 0, 0], drop: SIT_DROP, use: 'сидит и всхлипывает: корпус и голова вниз' },
  sit_cry_ground: { rhip: [90, 0, 0], lhip: [90, 0, 0], rshoulder: [150, 0, 34], lshoulder: [150, 0, 34], torso: [10, 0, 0], neck: [14, 0, 0], drop: SIT_DROP, use: 'сидит на земле и плачет в ладони' },
  sit_look_left: { rhip: [90, 0, 0], lhip: [90, 0, 0], rshoulder: [26, 0, 0], lshoulder: [26, 0, 0], torso: [0, 14, 0], neck: [-14, 46, 0], drop: SIT_DROP, use: 'сидя смотрит влево и вверх на подошедшего' },
  sit_look_right: { rhip: [90, 0, 0], lhip: [90, 0, 0], rshoulder: [26, 0, 0], lshoulder: [26, 0, 0], torso: [0, -14, 0], neck: [-8, -48, 0], drop: SIT_DROP, use: 'сидя смотрит вправо' },
  sit_point: { rhip: [90, 0, 0], lhip: [90, 0, 0], rshoulder: [78, 34, 0], lshoulder: [24, 0, 0], torso: [4, -10, 0], neck: [8, -26, 0], drop: SIT_DROP, use: 'сидя показывает рукой вправо вперёд' },
  look_down_left: { rshoulder: [6, 8, 0], lshoulder: [6, 8, 0], torso: [6, 8, 0], neck: [24, 22, 0], use: 'стоя смотрит вниз и влево' },
};
