// Builds a library of a block world (ADR 0012) from a scene description.
//
//   node packages/assets/src/cli-blocky.ts --scene SCENE.json --out LIB_DIR (--textures DIR | --jar GAME.jar [--cache DIR]) [--from LIB]
//
// --jar is the user's own copy of the game: its block textures are unpacked once into --cache (default: .cache/blocky
// of the checkout, never Git or an installer) and only the tiles the scene uses go into the atlas. --from is a library
// to take the engine's poses and the caption font from (default: the locked library, when it is installed).
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, libraryDir } from './library-dir.ts';
import { unpackBlockTextures, writeBlockyLibrary } from './blocky-library.ts';
import type { SceneDescription } from './blocky-scene.ts';

const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const scene = opt('--scene'), out = opt('--out');
if (!scene || !out || (!opt('--textures') && !opt('--jar'))) {
  console.log('cli-blocky.ts --scene SCENE.json --out LIB_DIR (--textures DIR | --jar GAME.jar [--cache DIR]) [--from LIB]');
  process.exit(2);
}
const textures = opt('--textures') ? path.resolve(opt('--textures')!) : unpackBlockTextures(path.resolve(opt('--jar')!), path.resolve(opt('--cache') ?? path.join(REPO_ROOT, '.cache', 'blocky', 'textures')));
let from = opt('--from') ? path.resolve(opt('--from')!) : undefined;
if (!from) { try { const d = libraryDir(); if (fs.existsSync(path.join(d, 'poses', 'poses.json'))) from = d; } catch { /* no locked library here */ } }
const s = writeBlockyLibrary({ out: path.resolve(out), scene: JSON.parse(fs.readFileSync(path.resolve(scene), 'utf8')) as SceneDescription, textures, from });
console.log(JSON.stringify(s, null, 1));
