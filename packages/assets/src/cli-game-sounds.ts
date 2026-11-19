// The sounds of the user's own copy of the block game into the local cache (ADR 0012, decision 30): steps on grass,
// wood and stone, eating, a pop, a door, a chest, a hit. Like the block textures: read from the installed game,
// written only to a cache folder (never to Git or an installer), the path to the game given by the caller.
//
//   node packages/assets/src/cli-game-sounds.ts --assets "<game>/assets" --out .cache/blocky/sounds
//        [--index 29] [--pick step/grass --pick random/eat ...] [--list step/]
//
// --pick takes every sound whose name starts with the prefix (names as the game's index has them under
// minecraft/sounds/, without the extension). --list prints the names under a prefix and copies nothing.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const a = process.argv.slice(2);
const one = (k: string) => { const i = a.indexOf(`--${k}`); return i >= 0 ? a[i + 1] : undefined; };
const many = (k: string) => a.flatMap((x, i) => (x === `--${k}` && a[i + 1] ? [a[i + 1]] : []));
const assets = one('assets'), out = one('out'), list = one('list');
if (!assets || (!out && list === undefined)) { console.log('cli-game-sounds.ts --assets ПАПКА_ИГРЫ/assets --out КЭШ [--index N] [--pick ПРЕФИКС ...] [--list ПРЕФИКС]'); process.exit(2); }
const indexes = fs.readdirSync(path.join(assets, 'indexes')).filter((f) => f.endsWith('.json')).sort((p, q) => parseFloat(p) - parseFloat(q));
const indexFile = one('index') ? `${one('index')}.json` : indexes[indexes.length - 1];
const objects = (JSON.parse(fs.readFileSync(path.join(assets, 'indexes', indexFile), 'utf8')) as { objects: Record<string, { hash: string; size: number }> }).objects;
const PRE = 'minecraft/sounds/';
const sounds = Object.entries(objects).filter(([k]) => k.startsWith(PRE) && k.endsWith('.ogg')).map(([k, v]) => ({ name: k.slice(PRE.length, -4), ...v })).sort((p, q) => p.name.localeCompare(q.name));
if (list !== undefined) { console.log(sounds.filter((s) => s.name.startsWith(list)).map((s) => s.name).join('\n')); process.exit(0); }
const picks = many('pick');
const chosen = sounds.filter((s) => picks.some((p) => s.name.startsWith(p)));
const written: { name: string; file: string; sha1: string; bytes: number }[] = [];
for (const s of chosen) {
  const src = path.join(assets, 'objects', s.hash.slice(0, 2), s.hash), dst = path.join(out!, `${s.name}.ogg`);
  const body = fs.readFileSync(src);
  if (createHash('sha1').update(body).digest('hex') !== s.hash) throw new Error(`звук ${s.name}: файл игры не сходится со своим отпечатком`);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, body);
  written.push({ name: s.name, file: dst, sha1: s.hash, bytes: body.length });
}
fs.writeFileSync(path.join(out!, 'index.json'), JSON.stringify({ source: 'звуки установленной игры пользователя, только локальный кэш', index: indexFile, sounds: written }, null, 1));
console.log(`звуки игры: ${written.length} файлов в ${out} (индекс ${indexFile}); префиксы без файлов: ${picks.filter((p) => !chosen.some((s) => s.name.startsWith(p))).join(', ') || 'нет'}`);
