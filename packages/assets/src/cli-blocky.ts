// Builds a library of a block world (ADR 0012) from scene descriptions.
//
//   node packages/assets/src/cli-blocky.ts --scene SCENE.json [--scene MORE.json ...] --out LIB_DIR
//        (--textures DIR | --jar GAME.jar [--cache DIR]) [--from LIB] [--skins DIR] [--crumbs cake,bread] [--atlas-from LIB]
//
// --jar is the user's own copy of the game: its block textures are unpacked once into --cache (default: .cache/blocky
// of the checkout, never Git or an installer) and only the tiles the scenes use go into the atlas. --from is a library
// to take the engine's poses and the caption font from (default: the locked library, when it is installed). --skins is
// a folder with skins of the caller's own: <hero>.png (64x64) takes the place of the painted skin of that hero.
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, libraryDir } from './library-dir.ts';
import { REFERENCE_TUNE, V2_SHADER_TUNE, unpackBlockTextures, writeBlockyLibrary } from './blocky-library.ts';
import type { SceneDescription } from './blocky-scene.ts';

const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const all = (n: string) => a.flatMap((x, i) => (x === n && a[i + 1] ? [a[i + 1]] : []));
const scenes = all('--scene'), out = opt('--out');
if (!scenes.length || !out || (!opt('--textures') && !opt('--jar'))) {
  console.log('cli-blocky.ts --scene SCENE.json [--scene MORE.json ...] --out LIB_DIR (--textures DIR | --jar GAME.jar [--cache DIR]) [--textures-base DIR] [--from LIB] [--skins DIR] [--look reference|v1|v2] [--light NAME] [--tone none|neutral|agx]');
  process.exit(2);
}
const textures = opt('--textures') ? path.resolve(opt('--textures')!) : unpackBlockTextures(path.resolve(opt('--jar')!), path.resolve(opt('--cache') ?? path.join(REPO_ROOT, '.cache', 'blocky', 'textures')));
const defaultBase = path.join(REPO_ROOT, '.cache', 'blocky', 'textures-26.3', 'block');
const texturesFallback = opt('--textures-base') ? path.resolve(opt('--textures-base')!) : (fs.existsSync(defaultBase) && path.resolve(defaultBase) !== textures ? defaultBase : undefined);
let from = opt('--from') ? path.resolve(opt('--from')!) : undefined;
if (!from) { try { const d = libraryDir(); if (fs.existsSync(path.join(d, 'poses', 'poses.json'))) from = d; } catch { /* no locked library here */ } }
// --atlas-from: the library built before this one, whose atlas the new one only adds to (the tiles keep their cells,
// so the meshes of what did not change stay the same bytes and the film's cache holds). Default: the library beside
// `<out>` when `--out` ends with -new (the way a library in use is replaced), else `<out>` itself.
const beside = path.resolve(out).replace(/-new$/, '');
const atlasFrom = opt('--atlas-from') ? path.resolve(opt('--atlas-from')!) : beside !== path.resolve(out) && fs.existsSync(path.join(beside, 'manifest.json')) ? beside : undefined;
const lookMode = opt('--look');
const baseTune = lookMode === 'v2' || lookMode === 'v2-shader' ? V2_SHADER_TUNE : (lookMode === 'reference' || lookMode === 'v1') ? REFERENCE_TUNE : undefined;
const defaultLight = lookMode === 'v2' || lookMode === 'v2-shader' ? 'blocky-v2' : (lookMode === 'reference' || lookMode === 'v1') ? 'blocky-plain' : undefined;
const s = writeBlockyLibrary({
  out: path.resolve(out), scenes: scenes.map((f) => JSON.parse(fs.readFileSync(path.resolve(f), 'utf8')) as SceneDescription), textures, texturesFallback, from,
  skins: opt('--skins') ? path.resolve(opt('--skins')!) : undefined,
  atlasFrom,
  crumbs: opt('--crumbs') ? opt('--crumbs')!.split(',').filter(Boolean) : undefined,
  lighting: opt('--light') ?? defaultLight,
  tune: baseTune || opt('--tone') ? { ...(baseTune ?? {}), ...(opt('--tone') ? { toneMapping: opt('--tone')! } : {}) } : undefined,
});
console.log(JSON.stringify(s, null, 1));
