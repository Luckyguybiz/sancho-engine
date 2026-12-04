// Checks of a library of a block world for the standard of a cartoon (ADR 0012, decision 52), as functions the rules
// of packages/backends/own can call on the library of a plan: "face art" (every hero's mouths move when it speaks, a
// sick face goes green all over) and "mob" (a creature of the game is the game's own model with its texture, not a
// lump of blocks). Each returns the problems in words; none is a pass.

import fs from 'node:fs';
import path from 'node:path';
import { libraryKey } from './keys.ts';
import { decodePng } from './png.ts';
import { faceArtProblems, type Bitmap } from './blocky-skins.ts';
import { ENTITY_MODELS, isMobKind } from './blocky-entity.ts';

function readImage(lib: string, id: string): Bitmap | null {
  const f = path.join(lib, 'images', `${libraryKey(id)}.png`);
  if (!fs.existsSync(f)) return null;
  const img = decodePng(fs.readFileSync(f)), data = new Uint8Array(img.width * img.height * 4);
  for (let i = 0; i < img.width * img.height; i++) { for (let k = 0; k < 3; k++) data[i * 4 + k] = img.data[i * img.channels + k]; data[i * 4 + 3] = img.channels === 4 ? img.data[i * 4 + 3] : 255; }
  return { width: img.width, height: img.height, data };
}

/** The rule "face art" on a library: for every blocky hero of characters/ (a record with a skin) the faces of its
 *  record read from images/ and checked by faceArtProblems over its skin (mouths that move, a sick face green all over
 *  without a border of the tone across it). `heroes`
 *  narrows it to the roles a plan casts. Each problem begins with the hero's id. */
export function libraryFaceArtProblems(lib: string, heroes?: string[]): string[] {
  const dir = path.join(lib, 'characters'), out: string[] = [];
  if (!fs.existsSync(dir)) return [`библиотека ${lib}: нет characters/`];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const id = f.slice(0, -5);
    if (heroes && !heroes.includes(id)) continue;
    const ch = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { skin?: { image: string }; faces?: Record<string, string> };
    if (!ch.skin || !ch.faces) continue;
    // the faces are seen over the skin's own face: the sick face is measured on what shows
    const skin = readImage(lib, ch.skin.image);
    if (!skin) out.push(`${id}: нет картинки скина ${ch.skin.image}`);
    const faces: Record<string, Bitmap> = {};
    for (const [n, image] of Object.entries(ch.faces)) { const b = readImage(lib, image); if (b) faces[n] = b; else out.push(`${id}: нет картинки лица ${n} (${image})`); }
    out.push(...faceArtProblems(faces, skin ?? undefined).map((p) => `${id}: ${p}`));
  }
  return out;
}

/** The rule "mob" on a library: every prop named as a creature of the game (isMobKind: bat, bat_up, bat_hang ...)
 *  among `kinds` (default: every prop of the library) is a model of ENTITY_MODELS in one of its frames, its picture is
 *  in the library and comes from textures/entity of the user's own copy of the game (the manifest says so). */
export function mobProblems(lib: string, kinds?: string[]): string[] {
  const dir = path.join(lib, 'props'), out: string[] = [];
  const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'metrics.json').map((x) => x.slice(0, -5)) : [];
  const mf = path.join(lib, 'manifest.json');
  const source = new Map<string, string | undefined>(fs.existsSync(mf) ? (JSON.parse(fs.readFileSync(mf, 'utf8')) as { entries: { path: string; source?: string }[] }).entries.map((e) => [e.path, e.source]) : []);
  for (const kind of (kinds ?? all).filter(isMobKind).sort()) {
    const f = path.join(dir, `${kind}.json`);
    if (!fs.existsSync(f)) { out.push(`mob ${kind}: в библиотеке нет предмета`); continue; }
    const p = JSON.parse(fs.readFileSync(f, 'utf8')) as { entity?: { model: string; frame: string; texture: string }; item?: unknown };
    // an item of the game named after a creature (wolf_hood, the coat of video 3) is a thing, not the creature
    if (p.item) continue;
    if (!p.entity) { out.push(`mob ${kind}: существо сложено из блоков, а не моделью игры (сцена должна назвать { entity, frame })`); continue; }
    const m = ENTITY_MODELS[p.entity.model];
    if (!m || !m.frames[p.entity.frame]) { out.push(`mob ${kind}: нет модели ${p.entity.model} с кадром ${p.entity.frame}`); continue; }
    const rel = `images/${libraryKey(p.entity.texture)}.png`;
    if (!fs.existsSync(path.join(lib, rel))) out.push(`mob ${kind}: нет текстуры ${p.entity.texture}`);
    else if (!source.get(rel)?.startsWith('textures/entity of the user\'s own copy of the game')) out.push(`mob ${kind}: текстура ${p.entity.texture} не из textures/entity копии игры пользователя`);
  }
  return out;
}
