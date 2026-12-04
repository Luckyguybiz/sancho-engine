// A library for a world of blocks (ADR 0012): scenes as merged meshes with one atlas, the blocky heroes with their
// skins, faces and extra boxes, the body metrics and props the core poses them with, a day and a sunset. The block
// textures come from a folder the caller names (unpacked from the user's own copy of the game into a local cache,
// never into Git or an installer); the heroes are painted by code, and a skin file of the caller's takes the place of
// a painted one without a change of code.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { CharacterAsset, LightState, PartRecord, R6Part, ZoneChunk } from './contract.ts';
import { angles, type CFrame } from './cframe.ts';
import { libraryKey } from './keys.ts';
import { writeManifest } from './manifest.ts';
import { decodePng, encodePng, type Image } from './png.ts';
import { BLOCK, PLAYER_SIZE, SKIN_PX, SKIN_SIZE, playerMotors, playerRigMetrics, playerSize, skinModel, skinShellCells, type BodyModel } from './blocky-player.ts';
import { BlockGrid, atlasLayout, gridTiles, groundRects, meshGrid, parseTileKey, type AtlasLayout, type BlockMesh, type Tint } from './blocky-mesh.ts';
import { solidBoxes, type ZoneSolids } from './blocky-solid.ts';
import { lightField, lightVolume, type GameMoment } from './blocky-light.ts';
import { buildScene, cloudBoxes, isEntityProp, isItemProp, type BlockPropSpec, type EntityPropSpec, type ItemPropSpec, type SceneDescription, type ScenePropSpec } from './blocky-scene.ts';
import { itemMesh, itemPicture, readGameItem, type GameItem, type ItemDisplayRecord } from './blocky-item.ts';
import { ENTITY_MODELS, entityMesh } from './blocky-entity.ts';
import { EMOTE_ICONS, blockyHeroes, heroFaces, legacySkin, paintEmote, skinHair, type Bitmap, type BlockyFaceLook, type BlockyHero, type ExtraBox } from './blocky-skins.ts';

/** Colours the game multiplies its grey grass and leaves by in the plains. */
export const TINTS: Record<Tint, [number, number, number]> = { grass: [145, 189, 89], foliage: [119, 171, 47], spruce: [97, 153, 97], birch: [128, 167, 85] };

const BLOCK_DIR = 'assets/minecraft/textures/block/';
/** What leaves a game archive, and into which folder of the cache: the pictures of its blocks, of its particles (the
 *  effects of a film are the game's own), of its things (the crumbs of what is eaten, the clock of a deadline), the
 *  page of its font and the bars of a boss (the words and the counters over the frame are the game's own too). */
export const GAME_DIRS: readonly [string, string, RegExp][] = [
  [BLOCK_DIR, 'block', /^[a-z0-9_]+\.png$/],
  ['assets/minecraft/textures/particle/', 'particle', /^[a-z0-9_]+\.png$/],
  ['assets/minecraft/textures/item/', 'item', /^[a-z0-9_]+\.png$/],
  ['assets/minecraft/textures/font/', 'font', /^ascii\.png$/],
  ['assets/minecraft/textures/gui/sprites/boss_bar/', 'boss_bar', /^[a-z0-9_]+\.png$/],
  // the square sun and the moon of the game's sky
  ['assets/minecraft/textures/environment/', 'environment', /^(sun|moon_phases)\.png$/],
  // the creatures a library makes props of (blocky-entity.ts, decision 52): their own textures
  ['assets/minecraft/textures/entity/', 'entity', /^(bat|villager\/villager|villager\/type\/[a-z]+|villager\/profession\/[a-z_]+|wolf\/wolf[a-z_]*|chicken\/chicken_temperate|panda\/[a-z_]+|parrot\/parrot_[a-z_]+|turtle\/turtle[a-z_]*)\.png$/],
  // the items of the game held and worn as the game holds them (ADR 0014): their definitions and the models of items
  // and blocks (the display transforms, the layers of a picture)
  ['assets/minecraft/items/', 'items', /^[a-z0-9_]+\.json$/],
  ['assets/minecraft/models/item/', 'models/item', /^[a-z0-9_]+\.json$/],
  ['assets/minecraft/models/block/', 'models/block', /^[a-z0-9_]+\.json$/],
];

/** The pictures of a game archive, unpacked once into `cacheDir` (a marker keeps the archive's size and time and the
 *  version of GAME_DIRS): the folders of GAME_DIRS and nothing else. A cache of an older GAME_DIRS gets what it lacks: a
 *  file already there with its size in the archive is not written again (a build that reads the cache meanwhile never
 *  sees half a file). Returns the folder with the block textures; the others lie beside it. */
export function unpackBlockTextures(jar: string, cacheDir: string): string {
  const st = fs.statSync(jar);
  const mark = `${path.basename(jar)}|${st.size}|${Math.round(st.mtimeMs)}|7`;
  const out = path.join(cacheDir, 'block'), marker = path.join(cacheDir, 'source.txt');
  if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === mark) return out;
  const buf = fs.readFileSync(jar);
  const endAt = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) throw new Error(`архив игры ${jar}: нет каталога zip`);
  const n = buf.readUInt16LE(endAt + 10);
  if (n === 0xffff) throw new Error(`архив игры ${jar}: каталог zip64 не поддержан`);
  // the folders the library reads always; the sky's pictures only when the archive has them
  for (const [, dir] of GAME_DIRS) if (dir !== 'environment') fs.mkdirSync(path.join(cacheDir, dir), { recursive: true });
  let p = buf.readUInt32LE(endAt + 16), count = 0;
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24), nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    const into = GAME_DIRS.find(([from, , ok]) => name.startsWith(from) && ok.test(name.slice(from.length)));
    if (!into) continue;
    if (into[1] === 'block') count++;
    const dest = path.join(cacheDir, into[1], name.slice(into[0].length));
    if (fs.existsSync(dest) && fs.statSync(dest).size === usize) continue;
    const lnlen = buf.readUInt16LE(lo + 26), lelen = buf.readUInt16LE(lo + 28);
    const body = buf.subarray(lo + 30 + lnlen + lelen, lo + 30 + lnlen + lelen + csize);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, method === 0 ? body : inflateRawSync(body));
  }
  if (!count) throw new Error(`архив игры ${jar}: в нём нет ${BLOCK_DIR}`);
  fs.writeFileSync(marker, mark);
  return out;
}

/** A 16x16 RGBA tile of a texture (the first frame of an animated strip; 32x32/64x64 HD resource-pack tiles are
 *  cleanly box-sampled to 16x16 so any standard Minecraft pack loads without error), tinted when the key says so. */
function tile(dir: string, tex: string, tint?: Tint, fallbackDir?: string): Uint8Array {
  let f = path.join(dir, `${tex}.png`);
  if (!fs.existsSync(f) && fallbackDir) f = path.join(fallbackDir, `${tex}.png`);
  if (!fs.existsSync(f)) throw new Error(`текстуры блоков: нет ${tex}.png в ${dir}`);
  const img = decodePng(fs.readFileSync(f));
  if (img.width < 16 || img.height < img.width || img.width % 16 !== 0) {
    throw new Error(`текстура ${tex}: ${img.width}x${img.height}, ожидалась кратная 16 px плитка`);
  }
  const scale = img.width / 16;
  const out = new Uint8Array(16 * 16 * 4), t = tint ? TINTS[tint] : null;
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      const n = scale * scale;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const idx = ((y * scale + sy) * img.width + (x * scale + sx)) * img.channels;
          r += img.data[idx];
          g += img.data[idx + 1];
          b += img.data[idx + 2];
          a += img.channels === 4 ? img.data[idx + 3] : 255;
        }
      }
      const rgb = [r / n, g / n, b / n];
      const o = (y * 16 + x) * 4;
      for (let k = 0; k < 3; k++) out[o + k] = t ? Math.round((rgb[k] * t[k]) / 255) : Math.round(rgb[k]);
      out[o + 3] = Math.round(a / n);
    }
  }
  return out;
}

/** the 16 px picture of a tile of the atlas: its texture tinted, its overlay laid over */
function tilePixels(texDir: string, key: string, fallbackDir?: string): Uint8Array {
  const k = parseTileKey(key);
  const px = tile(texDir, k.tex, k.tint, fallbackDir);
  if (k.overlay) {
    const ov = tile(texDir, k.overlay, k.overlayTint, fallbackDir);
    for (let i = 0; i < 256; i++) {
      const a = ov[i * 4 + 3] / 255;
      for (let c = 0; c < 3; c++) px[i * 4 + c] = Math.round(px[i * 4 + c] * (1 - a) + ov[i * 4 + c] * a);
    }
  }
  return px;
}

/** Where the tiles lie in the atlas of a library built before (atlasLayout's `prior`), read from its picture alone:
 *  a tile is found by its 16 px picture among the atlas's cells, so no file beside the library has to remember the
 *  layout and a library of any age gives it. Two tiles of one picture take the cells in the order of their names, as
 *  the first layout gave them. A tile the old atlas does not hold is not in the answer. */
export function atlasLayoutOf(atlas: Image, keys: readonly string[], texDir: string, fallbackDir?: string): AtlasLayout {
  const cell = 32, pad = 8, per = Math.floor(atlas.width / cell);
  const text = (px: Uint8Array) => Buffer.from(px.buffer, px.byteOffset, px.byteLength).toString('latin1');
  const cells = new Map<string, [number, number][]>();
  if (atlas.channels === 4 && atlas.width === atlas.height) for (let i = 0; i < per * per; i++) {
    const x0 = (i % per) * cell + pad, y0 = Math.floor(i / per) * cell + pad, px = new Uint8Array(16 * 16 * 4);
    for (let y = 0; y < 16; y++) px.set(atlas.data.subarray(((y0 + y) * atlas.width + x0) * 4, ((y0 + y) * atlas.width + x0 + 16) * 4), y * 64);
    const k = text(px);
    (cells.get(k) ?? cells.set(k, []).get(k)!).push([x0, y0]);
  }
  const tiles: Record<string, [number, number]> = {};
  for (const key of [...new Set(keys)].sort()) {
    let px: Uint8Array;
    try { px = tilePixels(texDir, key, fallbackDir); } catch { continue; }
    const at = cells.get(text(px))?.shift();
    if (at) tiles[key] = at;
  }
  return { size: atlas.width, cell, pad, tiles };
}

/** The atlas picture of a layout: every tile with its overlay and tints baked in, wrapped around itself in its cell. */
export function atlasImage(layout: AtlasLayout, texDir: string, fallbackDir?: string): Image {
  const { size, cell, pad } = layout;
  const data = new Uint8Array(size * size * 4);
  for (const [key, [tx, ty]] of Object.entries(layout.tiles)) {
    const px = tilePixels(texDir, key, fallbackDir);
    const cx = tx - pad, cy = ty - pad;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const s = ((((y - pad) % 16) + 16) % 16) * 16 + ((((x - pad) % 16) + 16) % 16);
      data.set(px.subarray(s * 4, s * 4 + 4), ((cy + y) * size + cx + x) * 4);
    }
  }
  return { width: size, height: size, channels: 4, data };
}

const meshJson = (m: BlockMesh) => JSON.stringify({ positions: m.positions, normals: m.normals, uvs: m.uvs.map((v) => Math.round(v * 1e6) / 1e6), colors: m.colors, indices: m.indices, ...(m.light ? { light: m.light } : {}) });
/** the level a lamp of a scene gives in the game's light (the game's invisible light block at its cell) */
const SCENE_LAMP = 14;
const png = (b: Bitmap) => encodePng({ width: b.width, height: b.height, channels: 4, data: b.data });
const I: CFrame = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (x: number, y: number, z: number): CFrame => [x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1];

/** `game`: the moment of the game's own light (lighting "game"): its time in ticks, the sky's share, the share of the
 *  light's grade and the brightness setting in the shots it lights; without them the moment comes from clockTime and
 *  the look from the film (the render's tune: grade 0.5, brightness 1) */
type Sky = LightState & { skyGradient: number[][]; sunDisc: { radius: number; edge: number; color: number[] }; game?: GameMoment };

/** The day of a block world: a high sun, a blue sky paling to the horizon, a light haze, no bloom. */
export const BLOCKY_DAY: Sky = {
  preset: 'blocky-day', sunDirection: [-0.5, 0.62, 0.6], brightness: 3, ambient: [216, 222, 232], outdoorAmbient: [176, 196, 224], exposure: 0,
  envDiffuse: 0, envSpecular: 0, shadowSoftness: 0.3, clockTime: 13,
  colorCorrection: [{ brightness: 0, contrast: 0.06, saturation: 0.12, tint: [255, 255, 255] }],
  atmosphere: { density: 0.16, offset: 0, color: [196, 218, 255], decay: [196, 218, 255], glare: 0, haze: 0 },
  skyGradient: [[-10, 196, 218, 255], [0, 196, 218, 255], [8, 170, 202, 255], [25, 138, 180, 255], [55, 120, 167, 255], [90, 112, 160, 252]],
  sunDisc: { radius: 2.6, edge: 0.5, color: [255, 252, 236] },
};

/** The day of the reference cartoons made from skins (measured on Takuto, «Dark JJ Sister Is Marrying JJ?!», 23 Nov
 *  2026): the light is white, so a colour of a skin comes out on a lit side as it is drawn (the skin of a face
 *  255, 188, 153 gave 254, 188, 153; under the day above 233, 163, 129, and its white went blue). The same sun and
 *  sky as the day; no grade. It wants the picture without tone mapping (the library's `tune`, toneMapping 'none'). */
export const BLOCKY_PLAIN: Sky = { ...BLOCKY_DAY, preset: 'blocky-plain', ambient: [255, 255, 255], outdoorAmbient: [255, 255, 255], colorCorrection: [] };

/** The sunset: a low sun from the west, long shadows, a warm picture under an orange sky that turns violet above. */
export const BLOCKY_SUNSET: Sky = {
  preset: 'blocky-sunset', sunDirection: [-0.86, 0.26, 0.3], brightness: 2.5, ambient: [236, 200, 176], outdoorAmbient: [210, 160, 176], exposure: 0,
  envDiffuse: 0, envSpecular: 0, shadowSoftness: 0.3, clockTime: 18.5,
  colorCorrection: [{ brightness: 0, contrast: 0.08, saturation: 0.18, tint: [255, 226, 198] }],
  atmosphere: { density: 0.22, offset: 0, color: [255, 190, 150], decay: [255, 190, 150], glare: 0, haze: 0 },
  skyGradient: [[-10, 255, 196, 128], [0, 255, 190, 124], [5, 255, 166, 122], [14, 240, 138, 142], [30, 170, 118, 184], [55, 104, 96, 176], [90, 72, 78, 156]],
  sunDisc: { radius: 4, edge: 0.8, color: [255, 240, 190] },
  // in the game's light: the sunset's warm colour over the game's picture (21 Nov: the sunset read only at 2)
  game: { grade: 2 },
};

/** The steps of a day that runs out (a story with a deadline at sunset): the afternoon a shade pinker than the day, the
 *  golden hour, a pink sky before the sunset, and the dark of a pit after it. Each is a whole light of its own. */
export const BLOCKY_LATE: Sky = {
  preset: 'blocky-late', sunDirection: [-0.66, 0.5, 0.5], brightness: 2.9, ambient: [228, 216, 216], outdoorAmbient: [192, 186, 214], exposure: 0,
  envDiffuse: 0, envSpecular: 0, shadowSoftness: 0.3, clockTime: 16,
  colorCorrection: [{ brightness: 0, contrast: 0.06, saturation: 0.14, tint: [255, 244, 236] }],
  atmosphere: { density: 0.18, offset: 0, color: [226, 212, 236], decay: [226, 212, 236], glare: 0, haze: 0 },
  skyGradient: [[-10, 244, 214, 222], [0, 240, 212, 226], [8, 214, 204, 240], [25, 164, 184, 248], [55, 132, 164, 244], [90, 118, 152, 238]],
  sunDisc: { radius: 3, edge: 0.6, color: [255, 248, 222] },
  game: { grade: 0.8 },
};
export const BLOCKY_GOLDEN: Sky = {
  preset: 'blocky-golden', sunDirection: [-0.8, 0.36, 0.4], brightness: 2.7, ambient: [240, 212, 180], outdoorAmbient: [214, 178, 170], exposure: 0,
  envDiffuse: 0, envSpecular: 0, shadowSoftness: 0.3, clockTime: 17.5,
  colorCorrection: [{ brightness: 0, contrast: 0.07, saturation: 0.16, tint: [255, 234, 204] }],
  atmosphere: { density: 0.2, offset: 0, color: [255, 208, 164], decay: [255, 208, 164], glare: 0, haze: 0 },
  skyGradient: [[-10, 255, 216, 150], [0, 255, 212, 152], [6, 255, 198, 162], [16, 242, 182, 182], [32, 186, 162, 220], [55, 134, 142, 224], [90, 106, 124, 212]],
  sunDisc: { radius: 3.4, edge: 0.7, color: [255, 244, 200] },
  game: { grade: 1.2 },
};
export const BLOCKY_PINK: Sky = {
  preset: 'blocky-pink', sunDirection: [-0.84, 0.3, 0.34], brightness: 2.6, ambient: [244, 202, 208], outdoorAmbient: [224, 166, 198], exposure: 0,
  envDiffuse: 0, envSpecular: 0, shadowSoftness: 0.3, clockTime: 18,
  colorCorrection: [{ brightness: 0, contrast: 0.08, saturation: 0.2, tint: [255, 222, 228] }],
  atmosphere: { density: 0.22, offset: 0, color: [255, 172, 198], decay: [255, 172, 198], glare: 0, haze: 0 },
  skyGradient: [[-10, 255, 180, 172], [0, 255, 172, 178], [6, 255, 152, 192], [16, 246, 132, 202], [32, 204, 118, 212], [55, 142, 102, 198], [90, 98, 86, 172]],
  sunDisc: { radius: 3.8, edge: 0.8, color: [255, 232, 214] },
  game: { grade: 1.5 },
};
export const BLOCKY_DARK: Sky = {
  preset: 'blocky-dark', sunDirection: [-0.3, 0.7, 0.3], brightness: 0.55, ambient: [84, 86, 124], outdoorAmbient: [58, 62, 104], exposure: 0,
  envDiffuse: 0, envSpecular: 0, shadowSoftness: 0.3, clockTime: 20,
  colorCorrection: [{ brightness: 0, contrast: 0.1, saturation: 0.1, tint: [206, 210, 255] }],
  atmosphere: { density: 0.3, offset: 0, color: [34, 30, 62], decay: [34, 30, 62], glare: 0, haze: 0 },
  skyGradient: [[-10, 66, 44, 86], [0, 60, 42, 88], [20, 38, 32, 74], [90, 18, 18, 46]],
  sunDisc: { radius: 1.6, edge: 0.6, color: [220, 224, 255] },
  game: { grade: 1 },
};
/** A hall at night (ADR 0012, decision 51): outside the windows the night of blocky-dark, inside the warm air of the
 *  chandeliers and candles strong enough that faces and colours read on a phone. The night is held by colour, not by
 *  darkness: the night sky in the windows, a cold moon from the west, a violet sky hemisphere and a bluish tint over an
 *  even rosy fill, the lamps of the place 2.8 times as strong (`lamps`). Measured on six shots of act 3 of episode 2:
 *  the mean brightness of a frame (ffmpeg signalstats YAVG) not under 45 (blocky-dark gave 25-36). */
export const BLOCKY_NIGHT_HALL: Sky & { lamps: number } = {
  preset: 'blocky-night-hall', sunDirection: [-0.62, 0.62, 0.3], brightness: 0.7, ambient: [218, 194, 202], outdoorAmbient: [132, 122, 196], exposure: 0,
  envDiffuse: 0, envSpecular: 0, shadowSoftness: 0.3, clockTime: 21,
  colorCorrection: [{ brightness: 0.01, contrast: 0.08, saturation: 0.14, tint: [240, 236, 255] }],
  atmosphere: { density: 0.3, offset: 0, color: [34, 30, 62], decay: [34, 30, 62], glare: 0, haze: 0 },
  skyGradient: [[-10, 52, 38, 78], [0, 48, 36, 80], [20, 30, 28, 66], [90, 14, 14, 40]],
  sunDisc: { radius: 1.6, edge: 0.6, color: [220, 224, 255] },
  lamps: 2.8,
  game: { grade: 1 },
};
/** A night of the reference cartoons made from skins (Takuto, 7:23-7:56 and 10:30): the sky near black, the trees dark,
 *  but the heroes and the ground near them lit almost as by day by a white moon, their colours whole. Measured: the mean
 *  brightness of a frame 40 to 80 of 255 (blocky-dark gave 31, its blue light took the colours). Brighter since 24.11
 *  (the owner: «освещения не хватает»): the heroes' faces read in every shot of the night. */
export const BLOCKY_MOON: Sky = {
  preset: 'blocky-moon', sunDirection: [-0.45, 0.75, 0.45], brightness: 1.85, ambient: [168, 174, 208], outdoorAmbient: [126, 134, 178], exposure: 0,
  envDiffuse: 0, envSpecular: 0, shadowSoftness: 0.3, clockTime: 22,
  colorCorrection: [{ brightness: 0, contrast: 0.08, saturation: -0.02, tint: [222, 228, 255] }],
  atmosphere: { density: 0.35, offset: 0, color: [10, 12, 24], decay: [10, 12, 24], glare: 0, haze: 0 },
  skyGradient: [[-10, 16, 18, 34], [0, 14, 16, 32], [20, 8, 10, 22], [90, 4, 5, 12]],
  sunDisc: { radius: 1.4, edge: 0.5, color: [236, 240, 255] },
  game: { grade: 1 },
};
/** Under the ground: no sun and no sky, a warm dim air; the lamps of the place (torches) do the rest. */
export const BLOCKY_CAVE: Sky = {
  preset: 'blocky-cave', sunDirection: [0.1, 0.9, 0.4], brightness: 0.25, ambient: [176, 148, 122], outdoorAmbient: [150, 122, 100], exposure: 0,
  envDiffuse: 0, envSpecular: 0, shadowSoftness: 0.3, clockTime: 12,
  colorCorrection: [{ brightness: 0, contrast: 0.08, saturation: 0.1, tint: [255, 232, 206] }],
  atmosphere: { density: 0.3, offset: 0, color: [30, 20, 14], decay: [30, 20, 14], glare: 0, haze: 0 },
  skyGradient: [[-10, 34, 22, 16], [0, 30, 20, 14], [90, 20, 14, 10]],
  sunDisc: { radius: 0.1, edge: 0.1, color: [40, 30, 20] },
  // in the game's light: no sky at all, only what shines
  game: { sky: 0 },
};

/** Look constants of the render for this library (World Tune): the light of three.js as it is, without the factors
 *  fitted to Roblox, a wide shadow area for an open scene, the lamps of a scene as they are written. */
export const BLOCKY_TUNE = { sun: 2.0, hemi: 1.0, ambient: 1.4, env: 0, bg: 1, exposure: 1, toneMapping: 'neutral', bloomScale: 0, fog: 0.0016, shadowRadius: 90, shadowMap: 4096, maxLights: 4, localLight: 1, materialDetail: 0 };

/** The look of the cartoons made from skins (measured on Takuto, «Dark JJ Sister Is Marrying JJ?!», 23 Nov 2026), with
 *  the white day (BLOCKY_PLAIN): the colours of a skin as drawn (no tone curve), a shadow on the ground about 0.7 of the
 *  lit ground (the reference: 94-110 against 130-160; the engine's day gave 0.8), and the shadow starting at the sole
 *  (a depth bias of 0.04 studs along the light: the engine's own, 0.36 studs, left the ground beside a foot lit), and
 *  the background of a close shot blurred by a depth of field focused on the hero (dof 4: a house behind a hero in a
 *  medium shot is soft, a wide shot nearly sharp, as in the reference). */
export const REFERENCE_TUNE = {
  toneMapping: 'none', exposure: 1, sun: 3.0, ambient: 1.0, hemi: 0.85, shadowBias: 0.04, shadowNormalBias: 0.03,
  dof: 2, bloomScale: 0, bloomBase: 0, aoBoost: 0, blockRoughness: 0.98, floorRoughness: 0.98, floorSheen: 0,
  playerRoughness: 0.95, rimLight: 0, vignette: 0, chroma: 0,
} as const;

/** Engine v2 shader look (measured on Ligabka 8PRytF9rUuQ, 28 Nov 2026): AgX filmic tone curve, strong corner AO,
 *  semi-glossy tiled floors with grazing sheen, soft studio character rim light, gentle halation bloom, DOF, subtle
 *  cinema vignette & radial chromatic aberration. Switchable with v1 (REFERENCE_TUNE) at any time! */
export const V2_SHADER_TUNE = {
  toneMapping: 'agx', exposure: 1.24, sun: 2.85, ambient: 1.22, hemi: 0.98, shadowBias: 0.04, shadowNormalBias: 0.03,
  dof: 3.2, bloomScale: 0.70, bloomBase: 0.28, bloomThreshold: 0.78, bloomRadius: 0.66,
  aoBoost: 2.5, blockRoughness: 0.50, floorRoughness: 0.20, floorSheen: 0.22,
  playerRoughness: 0.70, rimLight: 0.18, vignette: 0.22, chroma: 0.0020,
} as const;

/** The clear noon of the reference (the owner, 3 Dec 2026, after compare.mp4: «освещение хорошее»; Takuto's Vd2wj48og08
 *  measured by studio/tools/light-ref.py over its day frames: brightness 114, saturation 0.51, 4% of the frame dark):
 *  a deep blue sky (the reference's 121, 178, 246) under white clouds, an even light with lifted shadows, no dark
 *  corners, saturated colours. Fitted on the test minute m01: its frames of the ground in the band, its frames of the
 *  sky brighter (the reference seldom fills a frame with sky). The clouds of the library must be white
 *  (series/tools/cloud-tone.mjs <lib> --color 255,255,255) after a library toned for the night. */
export const BLOCKY_NOON: Sky = {
  ...BLOCKY_DAY, preset: 'blocky-noon', brightness: 2.6, ambient: [236, 238, 244], outdoorAmbient: [200, 214, 236],
  colorCorrection: [{ brightness: -0.1, contrast: -0.04, saturation: 0.55, tint: [255, 255, 255] }],
  skyGradient: [[-10, 128, 178, 250], [0, 128, 178, 250], [8, 116, 170, 248], [25, 106, 160, 244], [55, 96, 150, 240], [90, 90, 144, 236]],
};

/** Crisp Ligabka / Blender-style daylight & interior lighting preset paired with V2_SHADER_TUNE. */
export const BLOCKY_V2: Sky = {
  ...BLOCKY_DAY, preset: 'blocky-v2', brightness: 2.9, ambient: [232, 236, 246], outdoorAmbient: [204, 218, 242],
  colorCorrection: [{ brightness: 0.01, contrast: 0.05, saturation: 0.09, tint: [252, 253, 255] }],
};

export interface BlockyLibraryOptions {
  /** a library built before this one: the tiles of its atlas keep their cells (atlasLayout's `prior`), so the meshes
   *  of what did not change stay the same bytes. Default: the folder built over, when it holds an atlas. */
  atlasFrom?: string;
  out: string;
  scenes: SceneDescription[];
  /** folder with the block textures (unpackBlockTextures); the game's other pictures (particle, item, font,
   *  boss_bar) are looked for beside it and go into the library when they are there */
  textures: string;
  /** optional vanilla fallback folder when `textures` is a custom resource pack overriding only block PNGs */
  texturesFallback?: string;
  /** the things whose crumbs fly when they are eaten or broken (pictures of textures/item), besides every block of
   *  the scenes */
  crumbs?: string[];
  /** a library to take the pose files and the caption font from (the locked library of the engine) */
  from?: string;
  /** folder with skins of the caller's own: <hero>.png (64x64) takes the place of the painted skin; <hero>.json may
   *  also lay the skin's own hair over the drawn face (hairOver), start the eyes lower (eyeY) and name the colours of
   *  the face (look: iris, irisDark, lash, brow ...);
   *  say { "faceTop": rows of 32 from where the faces cover the skin's own face, "extras": false }; a <hero>.json with
   *  `hero` makes a new hero of a skin the engine does not paint, `boxes` gives a hero boxes drawn in files (SkinConfig) */
  skins?: string;
  /** the light a shot has when it names none: a lighting of the library (blocky-day unless said; blocky-plain is the
   *  white day of the reference) */
  lighting?: string;
  /** the look of the library over its own (BLOCKY_TUNE): toneMapping 'none' keeps the colours of the skins as drawn */
  tune?: Partial<Record<keyof typeof BLOCKY_TUNE, unknown>> & { shadowBias?: number; shadowNormalBias?: number; [k: string]: unknown };
}

export interface BlockyZoneSummary { zone: string; blocks: number; quads: number; ground: number; bounds: ZoneChunk['bounds'] }
export interface BlockyLibrarySummary { out: string; zones: BlockyZoneSummary[]; atlas: number; tiles: number; heroes: { id: string; skin: 'painted' | 'file'; faces: number }[]; props: string[]; game: GamePictures }
/** the game's own pictures a library carries besides its atlas: how many of each kind */
export interface GamePictures { particles: number; crumbs: number; ui: number }

/** the library image of a picture of the game: `blocky/particle/heart`, `blocky/ui/font`, `blocky/crumb/dirt/2`,
 *  `blocky/entity/bat` (the texture of a creature) */
export const gameImage = (kind: 'particle' | 'ui' | 'crumb' | 'entity' | 'item', name: string): string => `blocky/${kind}/${name}`;
/** where the four crumbs of a 16 px picture are cut from (4x4 px each, as the game cuts the crumbs of a block) */
export const CRUMB_AT: readonly [number, number][] = [[2, 2], [9, 3], [4, 9], [10, 10]];

/** The angle the forearms are held forward at when they carry (pose carry_front); the cake is made level for it. */
export const CARRY_ARM = 55;
/** how far the upper arms go forward in the carry: the elbows bend the rest of CARRY_ARM */
const CARRY_UPPER = 18;

/** How far a body sits down onto the ground: the legs' length less half their thickness, studs at scale 1. */
const SIT_DROP = 10 * SKIN_PX;

const part = (p: Partial<PartRecord> & Pick<PartRecord, 'shape' | 'cf' | 'size'>): PartRecord => ({ color: [255, 255, 255], material: 'Fabric', transparency: 0, reflectance: 0, castShadow: true, ...p });

export function writeBlockyLibrary(o: BlockyLibraryOptions): BlockyLibrarySummary {
  const lib = path.resolve(o.out);
  for (const d of ['zones', 'meshes', 'images', 'characters', 'lighting', 'poses', 'props', 'fonts']) fs.mkdirSync(path.join(lib, d), { recursive: true });
  const write = (rel: string, body: string | Uint8Array) => fs.writeFileSync(path.join(lib, rel), body);
  const json = (rel: string, v: unknown) => write(rel, JSON.stringify(v));
  if (!o.scenes.length) throw new Error('библиотека блочного мира: нет ни одной сцены');
  const ids = new Set<string>();
  for (const s of o.scenes) {
    if (!/^[a-z0-9-]+$/.test(s.id)) throw new Error(`сцена: имя «${s.id}» должно быть из строчных букв, цифр и дефиса`);
    if (ids.has(s.id)) throw new Error(`сцена «${s.id}» названа дважды`);
    ids.add(s.id);
  }

  // every scene and every prop on one atlas
  const grids = o.scenes.map((s) => buildScene(s));
  const propSpecs: Record<string, BlockPropSpec> = { cake: { cells: [[0, 0, 0, 'cake']], origin: [0.5, 0.25, 0.5], carry: CARRY_ARM } };
  // the frames of a beat of the wings, in their order (blocky-entity.ts BAT_FRAMES)
  const FLAP = ['up', 'mid', 'down', 'rise'];
  // creatures of the game (decision 52): a model of blocky-entity.ts in a frame, not blocks
  const entitySpecs: Record<string, EntityPropSpec> = {};
  // items of the game (ADR 0014): a picture pressed out as the game presses it, or the block it is
  const itemSpecs: Record<string, ItemPropSpec> = {};
  for (const s of o.scenes) for (const [name, spec] of Object.entries(s.props ?? {}) as [string, ScenePropSpec][]) {
    if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`предмет: имя «${name}» должно быть из строчных букв, цифр и подчёркивания`);
    if (isEntityProp(spec)) {
      const m = ENTITY_MODELS[spec.entity];
      if (!m) throw new Error(`предмет ${name}: нет модели существа «${spec.entity}» (есть: ${Object.keys(ENTITY_MODELS).join(', ')})`);
      if (!m.frames[spec.frame]) throw new Error(`предмет ${name}: у модели ${spec.entity} нет кадра «${spec.frame}» (есть: ${Object.keys(m.frames).join(', ')})`);
      if (spec.grow !== undefined && !(spec.grow > 0 && spec.grow <= 8)) throw new Error(`предмет ${name}: grow ${spec.grow}, от 0 до 8`);
      entitySpecs[name] = spec; delete propSpecs[name]; delete itemSpecs[name];
      // a creature that flies (a frame of its flight) brings the frames of a beat of its wings beside it, `<name>_up`,
      // `_mid`, `_down`, `_rise` (a name the scene gives itself stays its own): the stager flaps a moving bat with them
      // (the owner after video 10, 2 Dec 2026: «мышь летит без анимации»; the scene named only the frame `spread`)
      if (FLAP.every((f) => m.frames[f]) && (spec.frame === 'spread' || FLAP.includes(spec.frame)) && !/_(up|mid|down|rise|hang|spread)$/.test(name)) {
        for (const f of FLAP) if (!(o.scenes.some((sc) => (sc.props ?? {})[`${name}_${f}`]))) entitySpecs[`${name}_${f}`] = { entity: spec.entity, frame: f };
      }
    } else if (isItemProp(spec)) {
      if (!/^[a-z0-9_]+$/.test(spec.item)) throw new Error(`предмет ${name}: item «${spec.item}» должен быть именем предмета игры (iron_shovel)`);
      if (spec.size !== undefined && !(spec.size > 0 && spec.size <= 4)) throw new Error(`предмет ${name}: size ${spec.size}, от 0 до 4`);
      itemSpecs[name] = spec; delete propSpecs[name]; delete entitySpecs[name];
    } else { propSpecs[name] = spec; delete entitySpecs[name]; delete itemSpecs[name]; }
  }
  const gameDir = fs.existsSync(path.join(path.dirname(o.textures), 'items')) ? path.dirname(o.textures) : o.texturesFallback ? path.dirname(o.texturesFallback) : path.dirname(o.textures);
  const items: Record<string, GameItem> = Object.fromEntries(Object.entries(itemSpecs).map(([name, spec]) => [name, readGameItem(gameDir, spec.item, spec.display)]));
  const propGrids = Object.fromEntries(Object.entries(propSpecs).map(([name, spec]) => { const g = new BlockGrid(); for (const [x, y, z, b] of spec.cells) g.set(x, y, z, b); return [name, g]; }));
  // (an item that is a block is that block's cube on the atlas)
  const itemGrids = Object.fromEntries(Object.entries(items).filter(([, it]) => it.block).map(([name, it]) => { const g = new BlockGrid(); g.set(0, 0, 0, it.block!); return [name, g]; }));
  const atlasId = 'blocky/atlas';
  const tileKeys = [...grids.flatMap((g) => gridTiles(g)), ...Object.values(propGrids).flatMap((g) => gridTiles(g)), ...Object.values(itemGrids).flatMap((g) => gridTiles(g))];
  // the atlas of the library built before this one (atlasFrom, or the very folder built over): its tiles keep their cells
  let prior: AtlasLayout | undefined;
  for (const dir of [o.atlasFrom, lib]) {
    const f = dir ? path.join(dir, 'images', `${libraryKey(atlasId)}.png`) : '';
    if (!f || !fs.existsSync(f)) continue;
    try { prior = atlasLayoutOf(decodePng(fs.readFileSync(f)), tileKeys, o.textures, o.texturesFallback); } catch { prior = undefined; }
    break;
  }
  const layout = atlasLayout(tileKeys, prior);
  write(`images/${libraryKey(atlasId)}.png`, encodePng(atlasImage(layout, o.textures, o.texturesFallback)));
  const grassTile = tile(o.textures, 'grass_block_top', 'grass', o.texturesFallback);
  const grass = [0, 1, 2].map((c) => { let s = 0; for (let i = 0; i < 256; i++) s += grassTile[i * 4 + c]; return Math.round(s / 256); }) as [number, number, number];

  const zones: BlockyZoneSummary[] = [], index: unknown[] = [];
  o.scenes.forEach((scene, si) => {
    const grid = grids[si], id = scene.id, [ox, oz] = scene.offset ?? [0, 0];
    const meshId = `blocky/zone-${id}`;
    // the game's light of the place: the sky, what shines, the scene's own lamps as the game's light blocks
    const field = lightField(grid, (scene.lights ?? []).map((l) => ({ at: [Math.floor(l.at[0]), Math.floor(l.at[1]), Math.floor(l.at[2])] as [number, number, number], level: SCENE_LAMP })));
    // the top of the ground (block y = 0) is the zero height of the zone; the scene's zero stands at its offset
    const mesh = meshGrid(grid, layout, { origin: [-ox, 1, -oz], light: field });
    write(`meshes/${libraryKey(meshId)}.json`, meshJson(mesh));
    const gb = grid.bounds();
    const min: [number, number, number] = [(gb.min[0] + ox) * BLOCK, (gb.min[1] - 1) * BLOCK, (gb.min[2] + oz) * BLOCK], max: [number, number, number] = [(gb.max[0] + ox) * BLOCK, (gb.max[1] - 1) * BLOCK, (gb.max[2] + oz) * BLOCK];
    const parts: PartRecord[] = [
      part({ path: `blocky.${id}.blocks`, shape: 'mesh', cf: I, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]], mesh: { id: meshId, scale: [1, 1, 1], offset: [0, 0, 0] }, textureId: atlasId }),
      // the far ground: the colour of the grass from under the scene's lowest blocks to the haze (lower than any pit)
      part({ path: `blocky.${id}.far`, shape: 'box', cf: at((min[0] + max[0]) / 2, min[1] - 1 + 0.02, (min[2] + max[2]) / 2), size: [8000, 2, 8000], color: grass, material: 'Grass', castShadow: false }),
    ];
    // where one can stand, for the ground check: thin boxes hidden inside the top of the blocks
    const rects = groundRects(grid);
    for (const r of rects) {
      const w = (r.x1 - r.x0 + 1) * BLOCK, d = (r.z1 - r.z0 + 1) * BLOCK;
      // a hair wider than its cells: a hero who stands exactly on the line between two blocks is on both
      parts.push(part({ path: `blocky.${id}.stand`, shape: 'box', cf: at((r.x0 + ox) * BLOCK + w / 2, r.top * BLOCK - 0.31, (r.z0 + oz) * BLOCK + d / 2), size: [w + 0.02, 0.5, d + 0.02], color: [134, 96, 67], castShadow: false }));
    }
    if (scene.clouds) for (const [i, [x, y, z, w, h, d]] of cloudBoxes(scene.clouds).entries()) {
      parts.push(part({ path: `blocky.${id}.cloud${i + 1}`, shape: 'box', cf: at((x + ox + w / 2) * BLOCK, (y + h / 2) * BLOCK, (z + oz + d / 2) * BLOCK), size: [w * BLOCK, h * BLOCK, d * BLOCK], color: [255, 255, 255], material: 'Neon', castShadow: false }));
    }
    const bounds = { min, max };
    const chunk: ZoneChunk = { id, source: { place: `blocky:${id}`, sha256: createHash('sha256').update(JSON.stringify(scene)).digest('hex') }, bounds, parts };
    json(`zones/${id}.json`, chunk);
    // what stops a body and the sight, for the check of a plan (a walk through a wall, a lens inside a block)
    json(`zones/${id}.solid.json`, { block: BLOCK, origin: [ox * BLOCK, -BLOCK, oz * BLOCK], boxes: solidBoxes(grid) } satisfies ZoneSolids);
    // the levels of light of the place for its heroes and things (the game's light)
    json(`zones/${id}.light.json`, lightVolume(field, BLOCK, [(field.min[0] + ox) * BLOCK, (field.min[1] - 1) * BLOCK, (field.min[2] + oz) * BLOCK]));
    if (scene.lights?.length) {
      json(`zones/${id}.lights.json`, scene.lights.map((l, i) => ({ kind: 'point', cf: at((l.at[0] + ox) * BLOCK, (l.at[1] - 1) * BLOCK, (l.at[2] + oz) * BLOCK), size: [0.5, 0.5, 0.5], color: l.color ?? [255, 200, 140], brightness: l.brightness ?? 10, range: l.range ?? 24, shadows: false, path: `blocky.${id}.light${i + 1}` })));
    }
    index.push({ id, chunk: id, center: [(min[0] + max[0]) / 2, 0, (min[2] + max[2]) / 2], bounds, parts: parts.length, kind: 'outdoor', light: 'blocky-day' });
    zones.push({ zone: id, blocks: grid.size, quads: mesh.quads, ground: rects.length, bounds });
  });
  json('zones/index.json', index);
  json('lighting/blocky-day.json', BLOCKY_DAY);
  json('lighting/blocky-sunset.json', BLOCKY_SUNSET);
  const skies = [BLOCKY_PLAIN, BLOCKY_NOON, BLOCKY_V2, BLOCKY_LATE, BLOCKY_GOLDEN, BLOCKY_PINK, BLOCKY_DARK, BLOCKY_MOON, BLOCKY_NIGHT_HALL, BLOCKY_CAVE];
  for (const sky of skies) json(`lighting/${sky.preset}.json`, sky);
  const lighting = o.lighting ?? 'blocky-day';
  if (![BLOCKY_DAY, BLOCKY_SUNSET, ...skies].some((sky) => sky.preset === lighting)) throw new Error(`свет библиотеки «${lighting}»: такого нет`);
  json('library.json', { zoneIndex: 'zones/index.json', lighting: `lighting/${lighting}.json`, look: { pixel: true, tune: o.tune ? { ...BLOCKY_TUNE, ...o.tune } : BLOCKY_TUNE } });

  // heroes: the skin (painted, or the caller's file), every face, the boxes the body wears, the body of the player
  const rigs: Record<string, ReturnType<typeof playerRigMetrics>> = {};
  const heroes: BlockyLibrarySummary['heroes'] = [];
  for (const h of [...blockyHeroes(), ...(o.skins ? fileHeroes(o.skins) : [])]) {
    let skin = h.skin, faces = h.faces, extras = h.extras, from: 'painted' | 'file' = 'painted';
    // the body of the skin: a painted one is drawn for wide arms, a file says by its own pixels (or its <hero>.json)
    let model: BodyModel = 'wide';
    let hat: { thick: number; cells: number[] } | undefined;
    const file = o.skins ? path.join(o.skins, `${h.id}.png`) : '';
    if (file && fs.existsSync(file)) {
      const img = decodePng(fs.readFileSync(file));
      // a skin of the game is 64x64, or 64x32 as before version 1.8 (one arm and one leg drawn, no second layer but the head's)
      const old = img.width === SKIN_SIZE && img.height === SKIN_SIZE / 2;
      if (img.width !== SKIN_SIZE || (img.height !== SKIN_SIZE && !old)) throw new Error(`скин ${file}: ${img.width}x${img.height}, нужен ${SKIN_SIZE}x${SKIN_SIZE} или ${SKIN_SIZE}x${SKIN_SIZE / 2}`);
      const n = img.width * img.height, data = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) data[i * 4 + k] = img.data[i * img.channels + k]; data[i * 4 + 3] = img.channels === 4 ? img.data[i * 4 + 3] : 255; }
      skin = old ? legacySkin({ width: img.width, height: img.height, data }) : { width: SKIN_SIZE, height: SKIN_SIZE, data };
      const cfg = skinConfig(o.skins!, h.id);
      model = cfg.model ?? skinModel(skin);
      if (cfg.hat) { if (!(cfg.hat > 0 && cfg.hat <= 2)) throw new Error(`скин ${file}: hat ${cfg.hat}, толщина второго слоя головы от 0 до 2 пикселей`); hat = { thick: cfg.hat, cells: skinShellCells(skin, 'Head', model).filter((c) => c.y >= 0).flatMap((c) => [c.x, c.y, c.z, c.u, c.v]) }; } // (the layer under the head would stand in the shoulders)
      // the file's skin has a face of its own drawn on the head: the faces cover it with the skin's tone. Its hair can
      // lie back over the drawn face (hairOver), the eyes start lower under a long fringe (eyeY), the colours of the
      // eyes and brows follow the skin (look)
      faces = heroFaces({ ...h.look, ...(cfg.look ?? {}), ...(cfg.eyeY !== undefined ? { eyeY: cfg.eyeY } : {}), ...(cfg.hairOver ? { hair: skinHair(skin) } : {}) }, { skin, top: cfg.faceTop });
      if (cfg.extras === false) extras = [];
      if (cfg.boxes) extras = fileBoxes(o.skins!, h.id, cfg.boxes);
      from = 'file';
    }
    const skinId = `blocky/skin-${h.id}`;
    write(`images/${libraryKey(skinId)}.png`, png(skin));
    const faceIds: Record<string, string> = {};
    for (const [n, b] of Object.entries(faces)) { faceIds[n] = `blocky/face-${h.id}-${n}`; write(`images/${libraryKey(faceIds[n])}.png`, png(b)); }
    const extraRecords = extras.map((e) => { const image = `blocky/extra-${h.id}-${e.name}`; write(`images/${libraryKey(image)}.png`, png(e.image)); return { name: e.name, attach: e.attach, size: e.size, offset: e.offset, image, ...(e.scale !== undefined && e.scale !== 1 ? { scale: e.scale } : {}), ...(e.rot ? { rot: e.rot } : {}) }; });
    const tone = [skin.data[(11 * 64 + 12) * 4], skin.data[(11 * 64 + 12) * 4 + 1], skin.data[(11 * 64 + 12) * 4 + 2]] as [number, number, number];
    const asset: CharacterAsset & { skin: { image: string; layout: 'player-64'; model?: BodyModel; hat?: { thick: number; cells: number[] } }; extras: typeof extraRecords; bodySizes: Record<R6Part, readonly number[]>; motors: ReturnType<typeof playerMotors> } = {
      id: h.id, name: h.name, rig: 'R6',
      bodyColors: { Head: tone, Torso: tone, 'Left Arm': tone, 'Right Arm': tone, 'Left Leg': tone, 'Right Leg': tone },
      head: { kind: 'classic', scale: [1.25, 1.25, 1.25] }, faces: faceIds, defaultFace: 'calm',
      outfits: { 1: { shirt: null, pants: null, tshirt: null, accessories: [] } },
      skin: { image: skinId, layout: 'player-64', ...(model === 'slim' ? { model } : {}), ...(hat ? { hat } : {}) }, extras: extraRecords, bodySizes: playerSize(model), motors: playerMotors(model),
    };
    json(`characters/${h.id}.json`, asset);
    rigs[`${h.id}__1`] = playerRigMetrics(model);
    heroes.push({ id: h.id, skin: from, faces: Object.keys(faces).length });
  }
  json('rigs.json', { _doc: 'Body metrics of the blocky heroes for the core (EvalContext.rigs), by role__outfit.', actors: rigs });

  // props of blocks. One that is carried is made level for the angle its arms are held at: its own up is the side of
  // the arm that looks up at that angle. The core puts a held prop past the hand along the arm (1 stud from the arm's
  // middle) and 0.2 in front of the palm; the grip moves it from there onto both forearms in the middle of the body,
  // or onto the one palm.
  const metrics: Record<string, { scale: number; box_center: number[]; box_size: number[]; grip: number[] | null; hold: boolean; display?: ItemDisplayRecord; item?: string; turn?: number[]; size?: number }> = {};
  for (const [name, spec] of Object.entries(propSpecs)) {
    const g = propGrids[name], b = g.bounds();
    const origin = spec.origin ?? [(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2];
    const meshId = `blocky/prop-${name}`;
    write(`meshes/${libraryKey(meshId)}.json`, meshJson(meshGrid(g, layout, { origin: origin as [number, number, number], shade: false })));
    const size = [(b.max[0] - b.min[0]) * BLOCK, (b.max[1] - b.min[1]) * BLOCK, (b.max[2] - b.min[2]) * BLOCK];
    const held = spec.carry ?? spec.hand;
    json(`props/${name}.json`, { id: name, parts: [part({ path: `blocky.props.${name}`, shape: 'mesh', cf: held === undefined ? I : angles((-held * Math.PI) / 180, 0, 0), size: size as [number, number, number], mesh: { id: meshId, scale: [1, 1, 1], offset: [0, 0, 0] }, textureId: atlasId })] });
    if (spec.carry !== undefined) {
      // the cake's model is 8 px tall around its middle: it rests on both forearms
      const half = 4 * SKIN_PX, onArms = 2 * SKIN_PX + half + 0.02;
      metrics[name] = { scale: 1, box_center: [0, 0, 0], box_size: [size[0], 0, size[2]], grip: [6 * SKIN_PX, -(1 - 6 * SKIN_PX), onArms - 0.2], hold: true };
    } else if (spec.hand !== undefined) {
      metrics[name] = { scale: 1, box_center: [0, 0, 0], box_size: [size[0], 0, size[2]], grip: [0, -(1 - 6 * SKIN_PX), -0.2], hold: true };
    }
  }

  // poses: the engine's own from the library it was made with, and the few this body adds
  json('poses/blocky-poses.json', BLOCKY_POSES);
  if (o.from) {
    for (const f of ['poses/poses.json', 'poses/engine-poses.json', 'fonts/Montserrat-Black.ttf']) {
      const src = path.join(o.from, f);
      if (!fs.existsSync(src)) throw new Error(`библиотека ${o.from}: нет ${f}`);
      fs.copyFileSync(src, path.join(lib, f));
    }
  }
  // the game's own pictures for what moves and is written over the frame: its particles, the crumbs of its blocks and
  // things, the page of its font, the bars of a boss, the clock
  const notes: Record<string, { source: string; how: string }> = { [`images/${libraryKey(atlasId)}.png`]: { source: 'textures/block of the user\'s own copy of the game', how: 'blocky-atlas' } };
  const game: GamePictures = { particles: 0, crumbs: 0, ui: 0 };
  const beside = (dir: string) => {
    const p = path.join(path.dirname(o.textures), dir);
    if (fs.existsSync(p)) return p;
    return o.texturesFallback ? path.join(path.dirname(o.texturesFallback), dir) : p;
  };
  const put = (kind: 'particle' | 'ui' | 'crumb', name: string, body: Uint8Array, source: string) => {
    const rel = `images/${libraryKey(gameImage(kind, name))}.png`;
    write(rel, body);
    notes[rel] = { source: `${source} of the user's own copy of the game`, how: `blocky-${kind}` };
    game[kind === 'particle' ? 'particles' : kind === 'crumb' ? 'crumbs' : 'ui']++;
  };
  // the emotes over a head (a bubble with a sign): the engine's own pictures, the game has none
  for (const icon of Object.keys(EMOTE_ICONS)) {
    const rel = `images/${libraryKey(`blocky/emote/${icon}`)}.png`;
    write(rel, png(paintEmote(icon)));
    notes[rel] = { source: 'the engine\'s own picture of a 2D emote (the reference cartoons draw them by hand, the game has none)', how: 'blocky-emote' };
  }
  if (fs.existsSync(beside('particle'))) for (const f of fs.readdirSync(beside('particle')).filter((x) => x.endsWith('.png')).sort()) put('particle', f.slice(0, -4), fs.readFileSync(path.join(beside('particle'), f)), 'textures/particle');
  if (fs.existsSync(path.join(beside('font'), 'ascii.png'))) put('ui', 'font', fs.readFileSync(path.join(beside('font'), 'ascii.png')), 'textures/font');
  // the square sun and the full moon (the first of the moon's eight phases) of the game's sky
  if (fs.existsSync(path.join(beside('environment'), 'sun.png'))) put('ui', 'sun', fs.readFileSync(path.join(beside('environment'), 'sun.png')), 'textures/environment');
  if (fs.existsSync(path.join(beside('environment'), 'moon_phases.png'))) {
    const m = decodePng(fs.readFileSync(path.join(beside('environment'), 'moon_phases.png'))), c = m.width / 4;
    const data = new Uint8Array(c * c * 4);
    for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) { const i = (y * m.width + x) * m.channels; data.set([m.data[i], m.data[i + 1], m.data[i + 2], m.channels === 4 ? m.data[i + 3] : 255], (y * c + x) * 4); }
    put('ui', 'moon', encodePng({ width: c, height: c, channels: 4, data }), 'textures/environment');
  }
  if (fs.existsSync(beside('boss_bar'))) for (const f of fs.readdirSync(beside('boss_bar')).filter((x) => /_(background|progress)\.png$/.test(x)).sort()) put('ui', `bossbar_${f.slice(0, -4)}`, fs.readFileSync(path.join(beside('boss_bar'), f)), 'textures/gui/sprites/boss_bar');
  if (fs.existsSync(beside('item'))) for (const f of fs.readdirSync(beside('item')).filter((x) => /^clock_\d\d\.png$/.test(x)).sort()) put('ui', f.slice(0, -4), fs.readFileSync(path.join(beside('item'), f)), 'textures/item');
  // crumbs: four pieces of 4x4 px of every picture the scenes are built of (tinted as the atlas tints it) and of the
  // things named
  const crumbOf = (name: string, px: Uint8Array, source: string) => {
    for (const [k, [cx, cy]] of CRUMB_AT.entries()) {
      const data = new Uint8Array(4 * 4 * 4);
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) data.set(px.subarray(((cy + y) * 16 + cx + x) * 4, ((cy + y) * 16 + cx + x) * 4 + 4), (y * 4 + x) * 4);
      // a crumb that is all air (a corner of a flower) would be nothing to see: take the picture's middle instead
      if (!data.some((v, i) => i % 4 === 3 && v > 0)) for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) data.set(px.subarray(((6 + y) * 16 + 6 + x) * 4, ((6 + y) * 16 + 6 + x) * 4 + 4), (y * 4 + x) * 4);
      put('crumb', `${name}/${k}`, encodePng({ width: 4, height: 4, channels: 4, data }), source);
    }
  };
  const crumbTex = new Map<string, Tint | undefined>();
  for (const key of Object.keys(layout.tiles)) { const [texs, tint] = key.split('#') as [string, Tint | undefined]; const tex = texs.split('+')[0]; if (!crumbTex.has(tex)) crumbTex.set(tex, tint); }
  for (const [tex, tint] of [...crumbTex].sort((p, q) => p[0].localeCompare(q[0]))) if (fs.existsSync(path.join(o.textures, `${tex}.png`))) crumbOf(tex, tile(o.textures, tex, tint), 'textures/block');
  // the crumbs of the cake, what `fx eat` throws when it names nothing (particles.ts): a film whose cake is an item of
  // the game had no cake block on its atlas, and the frames of video 4 s24 fell on blocky/crumb/cake_side (4 Dec 2026)
  for (const tex of ['cake_side', 'cake_top', 'cake_bottom']) if (!crumbTex.has(tex) && fs.existsSync(path.join(o.textures, `${tex}.png`))) crumbOf(tex, tile(o.textures, tex), 'textures/block');
  for (const name of o.crumbs ?? []) {
    const f = path.join(beside('item'), `${name}.png`);
    if (!fs.existsSync(f)) throw new Error(`крошки: в игре нет предмета ${name} (textures/item/${name}.png)`);
    const img = decodePng(fs.readFileSync(f));
    if (img.width !== 16 || img.height < 16) throw new Error(`крошки: картинка предмета ${name} не 16 px`);
    const px = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 256; i++) { const s = i * img.channels; px.set([img.data[s], img.data[s + 1], img.data[s + 2], img.channels === 4 ? img.data[s + 3] : 255], i * 4); }
    crumbOf(`item_${name}`, px, 'textures/item');
  }
  // creatures of the game: the mesh of the model in its frame (a pixel of the model is a cell, BLOCK studs at scale 1),
  // its picture the game's own texture of the creature, written once a model
  const entityImages = new Map<string, string>();
  for (const [name, spec] of Object.entries(entitySpecs)) {
    const { model, frames } = ENTITY_MODELS[spec.entity], frame = frames[spec.frame];
    // a frame may wear the game's other texture of the creature (an angry wolf); a model with layers keeps its own
    const texture = !model.layers && !model.paint && frame.texture ? frame.texture : model.texture;
    let image = entityImages.get(`${model.id}|${texture}`);
    if (!image) {
      const f = path.join(path.dirname(o.textures), 'entity', `${texture}.png`);
      if (!fs.existsSync(f)) throw new Error(`предмет ${name}: в распакованной игре нет textures/entity/${texture}.png (${f}); кэш текстур собран прежней версией, его допишет unpackBlockTextures`);
      const img = decodePng(fs.readFileSync(f));
      if (img.width !== model.size[0] || img.height !== model.size[1]) throw new Error(`предмет ${name}: текстура ${texture} ${img.width}x${img.height}, модели нужна ${model.size.join('x')}`);
      image = gameImage('entity', model.layers || model.paint ? model.id : texture);
      const rel = `images/${libraryKey(image)}.png`;
      if (!model.layers && !model.paint) write(rel, fs.readFileSync(f));
      else {
        // the texture with the game's layers over it (the clothes of a biome), then what the engine paints
        const [tw, th] = model.size, px = new Uint8Array(tw * th * 4);
        const over = (im: Image) => { for (let i = 0; i < tw * th; i++) { const s = i * im.channels, a = im.channels === 4 ? im.data[s + 3] : 255; if (a > 0) px.set([im.data[s], im.data[s + 1], im.data[s + 2], 255], i * 4); } };
        over(img);
        for (const l of model.layers ?? []) {
          const lf = path.join(path.dirname(o.textures), 'entity', `${l}.png`);
          if (!fs.existsSync(lf)) throw new Error(`предмет ${name}: в распакованной игре нет textures/entity/${l}.png`);
          const li = decodePng(fs.readFileSync(lf));
          if (li.width !== tw || li.height !== th) throw new Error(`предмет ${name}: слой ${l} ${li.width}x${li.height}, модели нужна ${tw}x${th}`);
          over(li);
        }
        if (model.paint) model.paint.rows.forEach((row, j) => [...row].forEach((ch, i) => { const c = model.paint!.palette[ch]; if (c) px.set([...c, 255], ((model.paint!.at[1] + j) * tw + model.paint!.at[0] + i) * 4); }));
        write(rel, encodePng({ width: tw, height: th, channels: 4, data: px }));
      }
      notes[rel] = { source: "textures/entity of the user's own copy of the game", how: model.paint ? 'blocky-entity, with a picture painted by the engine' : 'blocky-entity' };
      entityImages.set(`${model.id}|${texture}`, image);
    }
    const mesh = entityMesh(model, frame.pose, { scale: BLOCK * (spec.grow ?? 1), origin: frame.origin, root: frame.root, settle: frame.settle });
    const meshId = `blocky/prop-${name}`;
    write(`meshes/${libraryKey(meshId)}.json`, meshJson({ ...mesh }));
    const ext = [0, 1, 2].map((a) => { const v = mesh.positions.filter((_, i) => i % 3 === a); return Math.max(...v) - Math.min(...v); }) as [number, number, number];
    // a creature carried on both forearms or stood on a palm (a wolf in the arms) is held as a thing of blocks is
    const held = spec.carry ?? spec.hand;
    json(`props/${name}.json`, { id: name, entity: { model: model.id, frame: spec.frame, texture: image }, parts: [part({ path: `blocky.props.${name}`, shape: 'mesh', cf: held === undefined ? I : angles((-held * Math.PI) / 180, 0, 0), size: ext, mesh: { id: meshId, scale: [1, 1, 1], offset: [0, 0, 0] }, textureId: image })] });
    if (spec.carry !== undefined) metrics[name] = { scale: 1, box_center: [0, 0, 0], box_size: [ext[0], 0, ext[2]], grip: [6 * SKIN_PX, -(1 - 6 * SKIN_PX), 2 * SKIN_PX + 4 * SKIN_PX + 0.02 - 0.2], hold: true };
    else if (spec.hand !== undefined) metrics[name] = { scale: 1, box_center: [0, 0, 0], box_size: [ext[0], 0, ext[2]], grip: [0, -(1 - 6 * SKIN_PX), -0.2], hold: true };
  }
  // items of the game: the picture pressed out one pixel thick (its own texture, every square the colour of its pixel),
  // or the block's cube about its middle; held and worn by the display transforms of the game's model (core hold.ts)
  for (const [name, it] of Object.entries(items)) {
    const spec = itemSpecs[name], meshId = `blocky/prop-${name}`;
    let mesh: Parameters<typeof meshJson>[0], texture: string, size: [number, number, number];
    if (it.block) {
      mesh = meshGrid(itemGrids[name], layout, { origin: [0.5, 0.5, 0.5], shade: false });
      texture = atlasId; size = [BLOCK, BLOCK, BLOCK];
    } else {
      const pic = itemPicture(gameDir, it);
      texture = gameImage('item', name);
      const rel = `images/${libraryKey(texture)}.png`;
      write(rel, encodePng({ width: pic.n, height: pic.n, channels: 4, data: pic.data }));
      notes[rel] = { source: `textures/${it.layers.join(', textures/')} of the user's own copy of the game`, how: 'blocky-item' };
      mesh = itemMesh(pic.data, pic.n);
      if (!mesh.quads) throw new Error(`предмет ${name}: картинка ${it.layers.join(', ')} пустая`);
      size = [BLOCK, BLOCK, BLOCK / 16];
    }
    write(`meshes/${libraryKey(meshId)}.json`, meshJson(mesh));
    json(`props/${name}.json`, { id: name, item: { id: it.id, display: it.display.kind }, parts: [part({ path: `blocky.props.${name}`, shape: 'mesh', cf: I, size, mesh: { id: meshId, scale: [1, 1, 1], offset: [0, 0, 0] }, textureId: texture })] });
    metrics[name] = { scale: 1, box_center: [0, 0, 0], box_size: size, grip: null, hold: true, display: it.display, item: it.id, ...(spec.turn ? { turn: spec.turn } : {}), ...(spec.size !== undefined ? { size: spec.size } : {}) };
  }
  json('props/metrics.json', { _doc: 'Held props for the core (EvalContext.whProps); `display`: an item of the game, held as the game holds it (ADR 0014).', props: metrics });
  writeManifest(lib, notes);
  return { out: lib, zones, atlas: layout.size, tiles: Object.keys(layout.tiles).length, heroes, props: [...Object.keys(propSpecs), ...Object.keys(entitySpecs), ...Object.keys(items)], game };
}

/** A box of a skin file's hero (`boxes` of <hero>.json): as ExtraBox, its picture a file of the skins folder unwrapped
 *  as boxRect lays it (2 depth + 2 width wide, depth + height tall). */
export interface SkinBoxSpec { name: string; attach: R6Part; size: [number, number, number]; offset: [number, number, number]; image: string; scale?: number; rot?: [number, number, number] }
/** What <hero>.json beside a skin file says. `hero` makes a hero of a skin the engine does not paint (a new hero of a
 *  series: its name; the role is the file's name); `boxes` gives it boxes beside its six (buns of hair, a cape). */
export interface SkinConfig {
  faceTop?: number; extras?: boolean; hairOver?: boolean; eyeY?: number; look?: Partial<BlockyFaceLook>; hero?: { name: string }; boxes?: SkinBoxSpec[];
  /** the body the skin is drawn for, when its pixels do not say it right (skinModel): arms four pixels wide or three */
  model?: BodyModel;
  /** the head's second layer as blocks this many skin pixels deep (1 in the reference: a hood with a rim, a fringe
   *  that stands off the face); without it the layer is the thin sheet of the game */
  hat?: number;
}

function skinConfig(dir: string, id: string): SkinConfig {
  const f = path.join(dir, `${id}.json`);
  return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as SkinConfig) : {};
}

/** the colours of a face a hero of a file starts from (its <hero>.json names its own over them) */
const FILE_LOOK: BlockyFaceLook = { iris: [90, 140, 220], irisDark: [30, 60, 130], lash: [48, 28, 16], brow: [70, 40, 22], mouth: [130, 46, 50], tongue: [236, 116, 120], blush: [244, 156, 156], white: [252, 252, 252] };

/** Heroes of a series the engine does not paint: every <id>.png of the folder whose <id>.json has `hero` (the id is the
 *  role a plan casts). Their skin, faces and boxes come from the files as for a painted hero's skin file. */
export function fileHeroes(dir: string): BlockyHero[] {
  const painted = new Set(blockyHeroes().map((h) => h.id));
  const out: BlockyHero[] = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const id = f.slice(0, -5), cfg = skinConfig(dir, id);
    if (!cfg.hero || painted.has(id)) continue;
    if (!/^[a-z0-9_]+$/.test(id)) throw new Error(`скин ${f}: имя героя «${id}» должно быть из строчных букв, цифр и подчёркивания`);
    if (!fs.existsSync(path.join(dir, `${id}.png`))) throw new Error(`скин ${f}: героя ${cfg.hero.name} назвали, а файла ${id}.png нет`);
    const blank = { width: SKIN_SIZE, height: SKIN_SIZE, data: new Uint8Array(SKIN_SIZE * SKIN_SIZE * 4) };
    out.push({ id, name: cfg.hero.name, skin: blank, extras: [], look: FILE_LOOK, faces: {} });
  }
  return out;
}

/** the boxes a skin file's hero wears, their pictures read from the folder and checked against their sizes */
function fileBoxes(dir: string, id: string, specs: SkinBoxSpec[]): ExtraBox[] {
  return specs.map((b) => {
    const f = path.join(dir, b.image);
    if (!fs.existsSync(f)) throw new Error(`скин ${id}: нет картинки коробки ${b.image}`);
    const img = decodePng(fs.readFileSync(f));
    const [w, h, d] = b.size;
    if (img.width !== 2 * d + 2 * w || img.height !== d + h) throw new Error(`скин ${id}: картинка ${b.image} ${img.width}x${img.height}, коробке ${w}x${h}x${d} нужна ${2 * d + 2 * w}x${d + h}`);
    const data = new Uint8Array(img.width * img.height * 4);
    for (let i = 0; i < img.width * img.height; i++) { for (let k = 0; k < 3; k++) data[i * 4 + k] = img.data[i * img.channels + k]; data[i * 4 + 3] = img.channels === 4 ? img.data[i * 4 + 3] : 255; }
    if (b.scale !== undefined && !(b.scale > 0 && b.scale <= 4)) throw new Error(`скин ${id}: коробка ${b.name}, scale ${b.scale}: от 0 до 4`);
    if (b.rot !== undefined && !(Array.isArray(b.rot) && b.rot.length === 3 && b.rot.every((a) => Number.isFinite(a) && Math.abs(a) <= 180))) throw new Error(`скин ${id}: коробка ${b.name}, rot ${JSON.stringify(b.rot)}: три угла в градусах, от -180 до 180`);
    return { name: b.name, attach: b.attach, size: b.size, offset: b.offset, image: { width: img.width, height: img.height, data }, ...(b.scale !== undefined ? { scale: b.scale } : {}), ...(b.rot && b.rot.some((a) => a !== 0) ? { rot: b.rot } : {}) };
  });
}

const SIT = { rhip: [90, 0, 0], lhip: [90, 0, 0], drop: SIT_DROP };
/** The drop of a pose that takes a body from the ground to the bottom of a pit three blocks deep (the core lowers a
 *  body by drop times its head height over 1.2). */
const PIT_DROP = (3 * BLOCK) / (PLAYER_SIZE.Head[1] / 1.2);
/** the drop that takes a body into a hole three blocks deep (6.2 studs: the top of its head 1.2 under the ground), and
 *  how far it comes back up to show its head and shoulders */
const HOLE_DROP = 6.2 / (PLAYER_SIZE.Head[1] / 1.2), HOLE_PEEK = 3.3 / (PLAYER_SIZE.Head[1] / 1.2);
/** the drop of who sits on a chair with its shins down: half the legs' length */
const CHAIR_DROP = (6 * SKIN_PX) / (PLAYER_SIZE.Head[1] / 1.2);
/** the drop of who kneels: the shins lie back along the ground, the hips come down by their length less half a shin's thickness */
const KNEEL_DROP = (4 * SKIN_PX) / (PLAYER_SIZE.Head[1] / 1.2);
/** how far a carpet over a pit gives under a body before it falls through: 0.9 of a stud */
const PIT_SAG = 0.9 / (PLAYER_SIZE.Head[1] / 1.2);

/** a hover half a block over the floor: a drop below zero lifts a body */
const HOVER_DROP = -(BLOCK / 2) / (PLAYER_SIZE.Head[1] / 1.2);
/** Upside down: the torso turns half a turn about the point of the hips (the bottom of the torso), so the legs go up
 *  from there (their length over the hips) and the torso and the head hang under them. The lift puts the soles three
 *  blocks over the floor: feet at hips + legs, the hips at legs over the floor at rest. */
const HANG_DROP = -(3 * BLOCK - 2 * PLAYER_SIZE['Right Leg'][1]) / (PLAYER_SIZE.Head[1] / 1.2);

/** Poses this body adds to the engine's (same joints and signs as poses.json). */
export const BLOCKY_POSES = {
  _doc: 'Poses of the blocky player on top of the engine poses: joints and signs as in poses.json. A sitting pose names every joint it needs: a change of pose mixes all joints. back: the hand goes behind the back on purpose (the rule grip lets what it holds be there). tool: the pose needs a thing in the hand (shovel, food, any: the rule tool). wide: the arms out to the sides on purpose (no T-pose for the rule pose).',
  // a carried thing is made level for forearms at CARRY_ARM from straight down: the upper arm and the elbow add up to it
  carry_front: { rshoulder: [CARRY_UPPER, 0, 0], lshoulder: [CARRY_UPPER, 0, 0], relbow: CARRY_ARM - CARRY_UPPER, lelbow: CARRY_ARM - CARRY_UPPER, use: 'несёт перед собой на двух согнутых руках (торт)' },
  carry_shield: { rshoulder: [64, 0, 0], lshoulder: [64, 0, 0], relbow: 32, lelbow: 32, torso: [-6, 0, 0], use: 'выставил ношу перед собой как щит' },
  eat_bite: { rshoulder: [50, 0, 40], lshoulder: [10, 8, 0], relbow: 100, neck: [8, 0, 0], tool: 'food', use: 'подносит кусок ко рту согнутой рукой' },
  // an arm that wraps: raised to the side and turned forward (so the elbow folds the forearm across, level with the
  // chest, not up to the face); the other arm goes round the back of the one who is hugged
  hug_wrap: { rshoulder: [0, 76, 90], lshoulder: [0, 76, 90], relbow: 78, lelbow: 78, torso: [6, 0, 0], neck: [6, 0, 10], use: 'обнимает двумя согнутыми руками того, кто перед ним' },
  hug_side_r: { rshoulder: [0, 76, 90], relbow: 74, lshoulder: [34, 72, 0], torso: [4, 0, -4], neck: [4, 0, -12], use: 'обнимает стоящего слева от него: правая рука спереди согнута, левая за его спиной' },
  hug_side_l: { lshoulder: [0, 76, 90], lelbow: 74, rshoulder: [34, 72, 0], torso: [4, 0, 4], neck: [4, 0, 12], use: 'обнимает стоящего справа от него: левая рука спереди согнута, правая за его спиной' },
  hold_high: { rshoulder: [172, 0, 0], lshoulder: [14, 8, 0], tool: 'any', use: 'держит добычу в поднятой руке' },
  // a carry by both hands from above (the grip `lift` of carry.ts; the animator of video 10, 2 Dec 2026: with the arms
  // down at the sides the hands did not reach the one held, whose big head hangs in front of the holder's torso): the
  // arms held forward and a little down, straight, so the fists stand two studs before the chest
  lift_carry: { rshoulder: [78, 0, 0], lshoulder: [78, 0, 0], relbow: 0, lelbow: 0, use: 'держит другого героя за руки, руки вперёд и чуть вниз (полёт, вытащить из ямы)' },
  hang_arms_up: { rshoulder: [170, 0, 0], lshoulder: [170, 0, 0], relbow: 0, lelbow: 0, use: 'висит на поднятых руках (его несут хватом lift)' },
  // an umbrella over the head (decision 51): a thing held on the palm stands 70 degrees off the forearm, so the forearm
  // goes nearly level, forward and out from the side; the handle rises beside the face, leaning in by about 28 degrees,
  // and the canopy comes over the middle of the head (found by a search over the shoulder and the elbow, the hand check
  // from five sides)
  umbrella_up: { rshoulder: [70, 55, 20], relbow: 15, lshoulder: [8, 6, 0], use: 'держит зонт над головой (umbrella в правой руке): ручка сбоку от лица, купол над головой' },
  sit_ground: { ...SIT, rshoulder: [20, 0, 0], lshoulder: [20, 0, 0], use: 'сидит на земле, ноги вперёд' },
  sit_ground_sad: { ...SIT, rshoulder: [28, 0, 0], lshoulder: [28, 0, 0], torso: [6, 0, 0], neck: [8, 0, 0], use: 'сидит на земле понуро, руки на коленях' },
  sit_sob: { ...SIT, rshoulder: [36, 0, 0], lshoulder: [36, 0, 0], torso: [15, 0, 0], neck: [20, 0, 0], use: 'сидит и всхлипывает: корпус и голова вниз' },
  sit_cry_ground: { ...SIT, rshoulder: [150, 0, 34], lshoulder: [150, 0, 34], torso: [10, 0, 0], neck: [14, 0, 0], use: 'сидит на земле и плачет в ладони' },
  sit_look_left: { ...SIT, rshoulder: [26, 0, 0], lshoulder: [26, 0, 0], torso: [0, 14, 0], neck: [-14, 46, 0], use: 'сидя смотрит влево и вверх на подошедшего' },
  sit_look_right: { ...SIT, rshoulder: [26, 0, 0], lshoulder: [26, 0, 0], torso: [0, -14, 0], neck: [-8, -48, 0], use: 'сидя смотрит вправо' },
  sit_point: { ...SIT, rshoulder: [78, 34, 0], lshoulder: [24, 0, 0], torso: [4, -10, 0], neck: [8, -26, 0], use: 'сидя показывает рукой вправо вперёд' },
  sit_dizzy: { ...SIT, rshoulder: [30, 40, 0], lshoulder: [30, 40, 0], torso: [-12, 0, 6], neck: [-10, 0, 14], use: 'сидит оглушённый после падения' },
  look_down_left: { rshoulder: [6, 8, 0], lshoulder: [6, 8, 0], torso: [6, 8, 0], neck: [24, 22, 0], use: 'стоя смотрит вниз и влево' },
  look_down: { rshoulder: [8, 10, 0], lshoulder: [8, 10, 0], torso: [14, 0, 0], neck: [34, 0, 0], use: 'стоя смотрит вниз, в яму' },
  trance_walk: { rshoulder: [84, 0, 0], lshoulder: [84, 0, 0], neck: [-6, 0, 8], use: 'идёт как заколдованный, руки вперёд' },
  blow_kiss: { rshoulder: [112, 0, 30], lshoulder: [8, 14, 0], torso: [-4, 8, 0], neck: [-4, 0, -8], use: 'воздушный поцелуй: ладонь от губ вперёд' },
  cast_hearts: { rshoulder: [92, 20, 0], lshoulder: [92, 20, 0], torso: [-4, 0, 0], neck: [-4, 0, 0], use: 'пускает сердечки двумя руками вперёд' },
  hands_hips: { rshoulder: [10, 46, -30], lshoulder: [10, 46, -30], torso: [-4, 0, 0], use: 'руки в боки' },
  dig: { rshoulder: [70, 0, 10], lshoulder: [50, 0, 10], torso: [22, 0, 0], neck: [10, 0, 0], tool: 'shovel', use: 'копает: наклон вперёд, руки вниз' },
  sneak: { rshoulder: [30, 0, 0], lshoulder: [-20, 0, 0], torso: [20, 0, 0], neck: [-12, 0, 0], rhip: [20, 0, 0], lhip: [-14, 0, 0], use: 'крадётся, пригнувшись' },
  // the owner, 24.11: «крадётся красиво, как вампир»: bent forward, the hands up before her as claws, the chin up
  vamp_creep: { rshoulder: [76, 26, 0], lshoulder: [76, 26, 0], relbow: 38, lelbow: 38, torso: [16, 0, 0], neck: [-18, 0, 0], use: 'крадётся как вампир: пригнулась, руки-когти перед собой, подбородок вверх' },
  // the owner, 24.11: «с ноги надо, чтобы открыла, как в фильмах»: the leg drawn back, then the kick straight ahead (the
  // standing leg and the body stay upright: the sole on the ground does not slide)
  kick_wind: { rhip: [-34, 0, 0], rknee: 70, lhip: [0, 0, 0], torso: [0, 0, 0], rshoulder: [24, 34, 0], lshoulder: [24, 34, 0], neck: [-6, 0, 0], use: 'замах ногой перед ударом: нога назад, корпус вперёд' },
  kick_front: { rhip: [96, 0, 0], lhip: [0, 0, 0], torso: [0, 0, 0], rshoulder: [34, 52, 0], lshoulder: [34, 52, 0], neck: [-4, 0, 0], use: 'удар ногой вперёд: вышибает дверь, руки в стороны' },
  // the owner, 24.11: «лежит не до конца»: flat on the back, the arms along the body, the head straight
  sleep_back: { torso: [-90, 0, 0], rshoulder: [0, 4, 0], lshoulder: [0, 4, 0], neck: [0, 0, 0], drop: 1.5, use: 'спит на спине ровно, руки вдоль тела' },
  hug_tight: { rshoulder: [86, 0, 52], lshoulder: [86, 0, 52], torso: [6, 0, 0], neck: [6, 0, 10], use: 'обнимает (двое лицом друг к другу в 1,4 стада), голова к плечу' },
  // a pit three blocks deep: the shot stands on its bottom (the place's ground y), who is above stands 7.5 studs up
  pit_sag: { rshoulder: [10, 62, 0], lshoulder: [10, 62, 0], neck: [32, 0, 0], drop: PIT_SAG, wide: true, use: 'ковёр под ним просел: руки в стороны, смотрит вниз' },
  pit_fall: { rshoulder: [10, 150, 0], lshoulder: [10, 150, 0], rhip: [20, 0, 0], lhip: [-20, 0, 0], drop: PIT_DROP, use: 'падает в яму глубиной три блока, руки вверх' },
  pit_sit: { ...SIT, rshoulder: [30, 40, 0], lshoulder: [30, 40, 0], torso: [-12, 0, 6], neck: [-10, 0, 14], drop: PIT_DROP + SIT_DROP, use: 'сидит на дне ямы оглушённый' },
  pit_look_up: { rshoulder: [6, 10, 0], lshoulder: [6, 10, 0], neck: [-38, 0, 0], drop: PIT_DROP, use: 'стоит на дне ямы и смотрит вверх' },
  // a hole one block wide and three deep (a tunnel's end): the body stands in it whole, or with its head and shoulders out
  hole_in: { rshoulder: [4, 4, 0], lshoulder: [4, 4, 0], drop: HOLE_DROP, use: 'стоит в лазе глубиной три блока, снаружи не виден' },
  hole_peek: { rshoulder: [4, 4, 0], lshoulder: [4, 4, 0], neck: [-8, 0, 0], drop: HOLE_DROP - HOLE_PEEK, use: 'высунулся из лаза по плечи' },
  // a trench one block deep under a window (the shot stands on its bottom): hidden under the sill, the eyes over it
  duck_low: { rshoulder: [4, 4, 0], lshoulder: [4, 4, 0], neck: [10, 0, 0], drop: BLOCK / (PLAYER_SIZE.Head[1] / 1.2), use: 'стоит в канаве глубиной в блок: макушка под подоконником' },
  duck_peek: { rshoulder: [4, 4, 0], lshoulder: [4, 4, 0], neck: [-12, 0, 0], drop: 1.2 / (PLAYER_SIZE.Head[1] / 1.2), use: 'приподнялся из канавы: глаза над подоконником' },
  // the torso leans forward, so an arm level with the ground is raised by the lean more than a quarter turn
  reach_window: { rshoulder: [134, 0, 0], lshoulder: [30, 30, 0], torso: [30, 0, 0], neck: [-24, 0, 0], use: 'перегнулся через подоконник и тянет руку вперёд' },
  reach_table: { rshoulder: [120, 0, 0], lshoulder: [40, 30, 0], torso: [55, 0, 0], neck: [-42, 0, 0], use: 'стоя на приступке, перегнулся в окно и тянет руку вниз к столу' },
  sit_tied: { ...SIT, rshoulder: [-18, 0, 30], lshoulder: [-18, 0, 30], torso: [4, 0, 0], neck: [-8, 0, 0], use: 'сидит, руки связаны за спиной' },
  sit_tied_lean: { ...SIT, rshoulder: [-18, 0, 30], lshoulder: [-18, 0, 30], torso: [-8, 12, 0], neck: [-18, -14, 0], use: 'сидит связанный и отклоняется прочь' },
  // a chair whose seat is a shin's length less half a thigh over the ground: the thighs level, the shins down
  sit_chair: { rhip: [90, 0, 0], lhip: [90, 0, 0], rknee: 90, lknee: 90, rshoulder: [24, 0, 0], lshoulder: [24, 0, 0], drop: CHAIR_DROP, use: 'сидит на стуле: бёдра ровно, голени вниз' },
  sit_chair_tied: { rhip: [90, 0, 0], lhip: [90, 0, 0], rknee: 90, lknee: 90, rshoulder: [-16, 0, 26], lshoulder: [-16, 0, 26], torso: [2, 0, 0], neck: [-8, 0, 0], drop: CHAIR_DROP, use: 'сидит на стуле, руки связаны за спинкой' },
  sit_chair_struggle_l: { rhip: [78, 0, 0], lhip: [100, 0, 0], rknee: 70, lknee: 104, rshoulder: [-16, 0, 26], lshoulder: [-16, 0, 26], torso: [-6, 16, 8], neck: [-14, 18, 0], drop: CHAIR_DROP, use: 'рвётся со стула влево' },
  sit_chair_struggle_r: { rhip: [100, 0, 0], lhip: [78, 0, 0], rknee: 104, lknee: 70, rshoulder: [-16, 0, 26], lshoulder: [-16, 0, 26], torso: [-6, -16, -8], neck: [-14, -18, 0], drop: CHAIR_DROP, use: 'рвётся со стула вправо' },
  sit_wave: { ...SIT, rshoulder: [150, 0, 24], relbow: 30, lshoulder: [22, 0, 0], torso: [0, 12, 0], neck: [-6, 14, 0], use: 'сидя на земле машет рукой' },
  wave_walk: { rshoulder: [156, 0, 20], relbow: 24, lshoulder: [6, 6, 0], neck: [-6, 42, 0], torso: [0, 10, 0], use: 'идёт, машет правой рукой и смотрит влево, не вперёд' },
  look_back_run: { rshoulder: [172, 0, 0], lshoulder: [14, 8, 0], torso: [0, 24, 0], neck: [0, 60, 0], use: 'бежит с добычей в поднятой руке и оглядывается назад' },
  hand_behind: { rshoulder: [-62, 0, 34], relbow: 96, lshoulder: [14, 8, 0], torso: [2, -14, 0], neck: [4, -30, 0], back: true, use: 'заводит руку за спину, к панцирю' },
  flung_back: { rshoulder: [40, 80, 0], lshoulder: [40, 80, 0], rhip: [50, 0, 0], lhip: [30, 0, 0], rknee: 40, lknee: 20, torso: [-28, 0, 0], neck: [-20, 0, 0], wide: true, use: 'отлетает назад после удара: руки в стороны, ноги вперёд' },
  pull_back: { rshoulder: [84, 0, 0], lshoulder: [84, 0, 0], torso: [-22, 0, 0], neck: [14, 0, 0], use: 'тянет на себя двумя руками, отклонившись назад' },
  dizzy_sway: { rshoulder: [20, 50, 0], lshoulder: [20, 50, 0], torso: [4, 0, 12], neck: [-8, 0, -18], wide: true, use: 'шатается оглушённо, руки в стороны' },
  kneel_cry: { rhip: [0, 0, 0], lhip: [0, 0, 0], rknee: 104, lknee: 104, rshoulder: [150, 0, 34], lshoulder: [150, 0, 34], torso: [12, 0, 0], neck: [16, 0, 0], drop: KNEEL_DROP, use: 'упала на колени и плачет в ладони' },
  kneel_shout: { rhip: [0, 0, 0], lhip: [0, 0, 0], rknee: 104, lknee: 104, rshoulder: [20, 70, 0], lshoulder: [20, 70, 0], torso: [-8, 0, 0], neck: [-24, 0, 0], drop: KNEEL_DROP, wide: true, use: 'на коленях кричит в небо, руки в стороны' },
  cheeks_grab: { rshoulder: [92, 0, 16], lshoulder: [92, 0, 16], relbow: 20, lelbow: 20, torso: [8, 0, 0], neck: [-6, 0, 0], use: 'берёт стоящего напротив за щёки двумя руками' },
  squeezed: { rshoulder: [10, 30, 0], lshoulder: [10, 30, 0], torso: [-10, 0, 0], neck: [-14, 0, 0], use: 'его держат за щёки: отклонился, руки в стороны' },
  stuff_back: { rshoulder: [-50, 0, 60], relbow: 80, lshoulder: [14, 8, 0], torso: [4, 18, 0], neck: [0, 26, 0], back: true, use: 'суёт руку за спину, в панцирь' },
  // a vampire girl (episode 2): a hiss with the hands as claws, a hover half a block up, a lunge to bite
  vampire_hiss: { rshoulder: [80, 4, 0], lshoulder: [80, 4, 0], relbow: 62, lelbow: 62, torso: [18, 0, 0], neck: [-16, 0, 0], use: 'шипит: наклон вперёд, руки перед собой согнуты когтями' },
  float_hover: { rshoulder: [6, 78, 0], lshoulder: [6, 78, 0], relbow: 12, lelbow: 12, rhip: [-4, 0, 0], lhip: [-4, 0, 0], neck: [-4, 0, 0], drop: HOVER_DROP, wide: true, use: 'парит на полблока над полом: руки в стороны, ноги вместе (в проверке плана это задуманный случай «в воздухе»)' },
  bite_lunge: { rshoulder: [112, 26, 0], lshoulder: [112, 26, 0], relbow: 34, lelbow: 34, torso: [32, 0, 0], neck: [-30, 0, 0], rhip: [34, 0, 0], lhip: [-26, 0, 0], rknee: 22, use: 'бросок вперёд, чтобы укусить: корпус и руки к жертве, шаг вперёд' },
  // the whole body turned over about the hips (the torso rolls half a turn) and lifted so its feet are three blocks up,
  // under a beam or a ceiling of that height; the arms hang to the floor
  // a bow: the torso forward from the hips, the arms hanging at the sides (Mina greets the neighbours; Mikey bows too low)
  bow_low: { torso: [50, 0, 0], rshoulder: [36, 0, 6], lshoulder: [36, 0, 6], neck: [-8, 0, 0], use: 'низко кланяется: корпус вперёд от бёдер, руки свисают вдоль тела' },
  hang_upside_down: { torso: [0, 0, 180], rshoulder: [174, 0, 0], lshoulder: [174, 0, 0], rhip: [0, 0, 0], lhip: [0, 0, 0], neck: [0, 0, 0], drop: HANG_DROP, use: 'висит вниз головой, ступни на высоте трёх блоков (под балкой или потолком такой высоты); голова у пола, руки свисают' },
};
