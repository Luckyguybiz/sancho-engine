// The project data a build reads, carried inside the asset library (ADR 0009): poses, the cast's emotions and characters,
// the warehouse's extra faces and the sound catalog with the sound and music files it names. The installed program then
// builds an episode from the library alone (pipeline dataFile() looks in the library first). Paths of this machine never
// go in: catalog paths under library/audio become paths relative to the catalog, every other absolute path is dropped.
//
//   node packages/assets/src/project-data.ts --lib DIR --project DIR    (then manifest and `pack.ts lock DIR`)

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** project path -> library path */
export const PROJECT_DATA: readonly [string, string][] = [
  ['orchestration/sancho-engine/tools/staging-lib/poses/poses.json', 'poses/poses.json'],
  ['orchestration/sancho-engine/tools/staging-lib/poses.json', 'poses/engine-poses.json'],
  ['library/cast/emotions.json', 'cast/emotions.json'],
  ['library/cast/characters.json', 'cast/characters.json'],
  ['orchestration/sancho-engine/tools/warehouse/faces-extra.json', 'warehouse/faces-extra.json'],
];
export const AUDIO_CATALOG = 'audio/sources-catalog.json';
const PROJECT_AUDIO = 'library/audio';

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const isAbsolute = (v: string) => path.isAbsolute(v) || /^[A-Za-z]:[\\/]/.test(v);

/** Copy the project data into the library. Returns the library paths written and the catalog fields dropped (absolute
 *  paths outside the project's sound folder, or files that are not there). A sound whose sha256 does not match its
 *  catalog entry stops the copy. */
export function addProjectData(lib: string, project: string): { files: string[]; bytes: number; dropped: string[] } {
  const files: string[] = [], dropped: string[] = [];
  let bytes = 0;
  const put = (rel: string, data: Buffer) => {
    const to = path.join(lib, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data);
    files.push(rel); bytes += data.length;
  };
  for (const [from, to] of PROJECT_DATA) {
    const p = path.join(project, from);
    if (!fs.existsSync(p)) throw new Error(`4.2: нет данных проекта ${from}`);
    put(to, fs.readFileSync(p));
  }
  // the sound catalog: each file it names under the project's sound folder goes in beside it, its path relative to the
  // catalog; sha256 of the sound (and of its wav) checked against the entry
  const audioRoot = path.join(project, PROJECT_AUDIO);
  const cat = JSON.parse(fs.readFileSync(path.join(audioRoot, 'sources-catalog.json'), 'utf8')) as Record<string, unknown> & { assets: Record<string, unknown>[] };
  const copied = new Map<string, string>();
  const portable = (where: string, v: unknown): unknown => {
    if (typeof v !== 'string' || !isAbsolute(v)) return v;
    const rel = path.relative(audioRoot, v);
    if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(v) || !fs.statSync(v).isFile()) { dropped.push(where); return undefined; }
    const r = rel.split(path.sep).join('/');
    if (!copied.has(r)) { put(`audio/${r}`, fs.readFileSync(v)); copied.set(r, v); }
    return r;
  };
  const clean = (o: Record<string, unknown>, where: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) {
      const x = portable(`${where}.${k}`, v);
      if (x !== undefined) out[k] = x;
    }
    return out;
  };
  const assets = cat.assets.map((a, i) => {
    const c = clean(a, `assets[${i}]${a.id ? `(${String(a.id)})` : ''}`);
    for (const [f, h] of [['path', 'sha256'], ['wav_path', 'wav_sha256']] as const) {
      if (typeof c[f] === 'string' && typeof a[h] === 'string') {
        const got = sha256(fs.readFileSync(path.join(lib, 'audio', c[f] as string)));
        if (got !== a[h]) throw new Error(`звук ${String(a.id)}: sha256 ${f} ${got.slice(0, 12)} не сходится с каталогом ${String(a[h]).slice(0, 12)}`);
      }
    }
    return c;
  });
  const top = clean(Object.fromEntries(Object.entries(cat).filter(([k]) => k !== 'assets')), 'catalog');
  put(AUDIO_CATALOG, Buffer.from(JSON.stringify({ ...top, assets }, null, 1) + '\n'));
  return { files, bytes, dropped };
}

/** What the library lacks of the project data: a missing file, a sound the catalog names that is not in the library, an
 *  absolute path left in the catalog. Empty for a library a build can run from. */
export function dataGaps(lib: string): string[] {
  const gaps: string[] = [];
  for (const [, to] of PROJECT_DATA) if (!fs.existsSync(path.join(lib, to))) gaps.push(`4.2: в библиотеке нет ${to}`);
  const cf = path.join(lib, AUDIO_CATALOG);
  if (!fs.existsSync(cf)) return [...gaps, `4.2: в библиотеке нет ${AUDIO_CATALOG}`];
  const cat = JSON.parse(fs.readFileSync(cf, 'utf8')) as { assets: Record<string, unknown>[] };
  // fields that name a file (archive_member is a name inside the original download, not a file of the library)
  const FILE_FIELDS = new Set(['path', 'wav_path', 'license_file', 'source_page_file', 'original_download']);
  const look = (k: string, v: unknown, where: string) => {
    if (typeof v !== 'string') return;
    if (isAbsolute(v)) gaps.push(`${where}: путь этой машины в каталоге звуков`);
    else if (FILE_FIELDS.has(k) && !fs.existsSync(path.join(path.dirname(cf), v))) gaps.push(`${where}: нет файла ${v}`);
  };
  cat.assets.forEach((a, i) => { for (const [k, v] of Object.entries(a)) look(k, v, `звук ${String(a.id ?? i)}.${k}`); });
  return gaps;
}

if (import.meta.main) {
  const arg = (n: string) => { const i = process.argv.indexOf(n); if (i < 0) throw new Error('нужен ' + n); return process.argv[i + 1]; };
  const r = addProjectData(path.resolve(arg('--lib')), path.resolve(arg('--project')));
  console.log(`данные проекта в библиотеке: ${r.files.length} файлов, ${(r.bytes / 2 ** 20).toFixed(1)} МБ; убраны пути этой машины: ${r.dropped.length}`);
  for (const d of r.dropped.slice(0, 20)) console.log('  ', d);
}
