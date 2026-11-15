// Working folder of the program, chosen at first start: projects, episodes, the asset library, cache, exports.
//   <folder>/workspace.json   what this folder is and which layout it has
//   projects/                 projects of the studio (app)
//   episodes/                 episode folders, the same layout as production/ of the project (imported or new)
//   library/                  the asset library, installed from sancho-assets-<hash>.zip and checked by its manifest
//   cache/                    render segments, solved plans, stage outputs (can be deleted, rebuilt on demand)
//   exports/                  finished videos and their reports
// The library is installed beside the old one and swapped in only after its manifest checks out: a broken archive
// never leaves half a library (DEFECTS E2). Episodes are copied from the production folder, which is only read.

import fs from 'node:fs';
import path from 'node:path';
import { libraryHash, lockedLibrary, unpack, verifyLibrary } from '@sancho/assets/pack';
import { diskSpace, writeFileAtomic } from '@sancho/platform';

export const LAYOUT = ['projects', 'episodes', 'library', 'cache', 'exports'] as const;
export const MIN_FREE_GB = 8;

export interface WorkspaceInfo { version: 1; created: string; layout: readonly string[] }

export interface WorkspaceState {
  dir: string;
  ok: boolean;
  problems: string[];
  freeGB: number | null;
  library: LibraryState;
  episodes: number;
}

export interface LibraryState { installed: boolean; hash: string | null; locked: string; matchesCode: boolean; problems: string[] }

/** Create the folders of a working folder (idempotent); refuses a file in place of the folder and a folder that holds
 *  something else than a working folder or nothing. */
export function initWorkspace(dir: string): WorkspaceState {
  const abs = path.resolve(dir);
  if (fs.existsSync(abs) && !fs.statSync(abs).isDirectory()) throw new Error(`${abs} это файл, а не папка`);
  const marker = path.join(abs, 'workspace.json');
  if (fs.existsSync(abs) && !fs.existsSync(marker)) {
    const foreign = fs.readdirSync(abs).filter((n) => !n.startsWith('.') && !(LAYOUT as readonly string[]).includes(n));
    if (foreign.length) throw new Error(`в папке ${abs} уже лежит другое (${foreign.slice(0, 5).join(', ')}${foreign.length > 5 ? ', ...' : ''}): выбери пустую папку или создай новую`);
  }
  for (const d of LAYOUT) fs.mkdirSync(path.join(abs, d), { recursive: true });
  if (!fs.existsSync(marker)) writeFileAtomic(marker, JSON.stringify({ version: 1, created: new Date().toISOString(), layout: LAYOUT } satisfies WorkspaceInfo, null, 1) + '\n');
  return workspaceState(abs);
}

export function libraryState(lib: string): LibraryState {
  const locked = lockedLibrary();
  if (!fs.existsSync(path.join(lib, 'manifest.json'))) return { installed: false, hash: null, locked, matchesCode: false, problems: [] };
  const hash = libraryHash(lib);
  return { installed: true, hash, locked, matchesCode: hash === locked, problems: verifyLibrary(lib) };
}

export function workspaceState(dir: string): WorkspaceState {
  const problems: string[] = [];
  if (!fs.existsSync(path.join(dir, 'workspace.json'))) problems.push('нет workspace.json: папка не размечена как рабочая');
  for (const d of LAYOUT) if (!fs.existsSync(path.join(dir, d))) problems.push(`нет папки ${d}`);
  const disk = diskSpace(dir);
  if (disk && disk.freeGB < MIN_FREE_GB) problems.push(`на диске ${disk.freeGB.toFixed(1)} ГБ, нужно не меньше ${MIN_FREE_GB}`);
  const lib = libraryState(path.join(dir, 'library'));
  const episodesDir = path.join(dir, 'episodes');
  const episodes = fs.existsSync(episodesDir) ? findEpisodes(episodesDir).length : 0;
  return { dir, ok: problems.length === 0, problems, freeGB: disk ? Math.round(disk.freeGB * 10) / 10 : null, library: lib, episodes };
}

/** Install the asset library from sancho-assets-<hash>.zip: unpack beside, check every file against the manifest and
 *  the manifest against the hash in the name, then swap. Returns the new state; the old library stays on any error. */
export function installLibrary(dir: string, zipFile: string): LibraryState & { replaced: string | null } {
  const m = /sancho-assets-([0-9a-f]{12})\.zip$/.exec(path.basename(zipFile));
  if (!m) throw new Error(`${path.basename(zipFile)}: имя архива библиотеки должно быть sancho-assets-<12 знаков хеша>.zip`);
  const lib = path.join(dir, 'library');
  const fresh = path.join(dir, `library.new-${process.pid}`);
  fs.rmSync(fresh, { recursive: true, force: true });
  try {
    const problems = unpack(zipFile, fresh);
    if (problems.length) throw new Error(`архив не сходится с манифестом (${problems.length}): ${problems.slice(0, 5).join('; ')}`);
    const hash = libraryHash(fresh);
    if (hash !== m[1]) throw new Error(`хеш манифеста ${hash}, а в имени архива ${m[1]}: архив подменён или переименован`);
    let replaced: string | null = null;
    if (fs.existsSync(lib) && fs.readdirSync(lib).length) {
      replaced = `${lib}.old-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      fs.renameSync(lib, replaced);
    } else fs.rmSync(lib, { recursive: true, force: true });
    fs.renameSync(fresh, lib);
    if (replaced) fs.rmSync(replaced, { recursive: true, force: true });
    return { ...libraryState(lib), replaced };
  } finally {
    fs.rmSync(fresh, { recursive: true, force: true });
  }
}

/** Folders that are episodes: they hold a plan, a script or an episode document. */
export function isEpisode(dir: string): boolean {
  return ['episode.json', 'script.json', 'SHOTS.json', 'shots'].some((n) => fs.existsSync(path.join(dir, n)));
}

/** Episode folders under a production folder, one or two levels deep (production/<ep>, production/<batch>/<ep>). */
export function findEpisodes(root: string): string[] {
  const out: string[] = [];
  const skip = (n: string) => n.startsWith('.') || n.startsWith('_');
  for (const a of fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }) : []) {
    if (!a.isDirectory() || skip(a.name)) continue;
    const p = path.join(root, a.name);
    if (isEpisode(p)) { out.push(a.name); continue; }
    for (const b of fs.readdirSync(p, { withFileTypes: true })) {
      if (b.isDirectory() && !skip(b.name) && isEpisode(path.join(p, b.name))) out.push(`${a.name}/${b.name}`);
    }
  }
  return out.sort();
}

/** What an import takes: documents, sound and the episode's look (the LUT script.json names), not renders, captures or
 *  builds of any plan variant (build-director/ too): they are made again from the documents. */
export const IMPORT = {
  // .pcm: the raw takes of the voice by block (engine/voice-ep/audio/voice/raw). Without them the voice step reads a
  // finished voice as not recorded and offers to record it again, which spends the service's characters (DEFECTS E31)
  ext: new Set(['.json', '.md', '.txt', '.sha256', '.srt', '.ass', '.vtt', '.csv', '.yaml', '.yml', '.wav', '.mp3', '.m4a', '.flac', '.ogg', '.aac', '.pcm', '.cube']),
  skipDirs: /^(build(-.*)?|release|qc|draft.*|stills.*|captures?|frames|renders?|segments|cache|node_modules|__pycache__|\..*)$/i,
  maxFileBytes: 200 * 2 ** 20,
};

export interface ImportResult { episodes: string[]; files: number; bytes: number; skipped: number; skippedBytes: number; unchanged: number }

/** Copy episodes from a production folder into the working folder's episodes/, keeping their relative paths (the
 *  pipeline finds plans the same way). Idempotent: a file with the same size and time is not copied again. */
export interface ImportChoice { episode: string; files: number; bytes: number; here: boolean }

/** What an import of a folder would bring, episode by episode: the files it takes and their size, and whether the
 *  episode is in the working folder already. A whole production folder is gigabytes of sound: the user picks. */
export function importPreview(source: string, dir: string): ImportChoice[] {
  const src = path.resolve(source);
  return findEpisodes(src).map((ep) => {
    let files = 0, bytes = 0;
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const abs = path.join(d, e.name);
        if (e.isDirectory()) { if (!IMPORT.skipDirs.test(e.name)) walk(abs); continue; }
        if (!e.isFile() || !IMPORT.ext.has(path.extname(e.name).toLowerCase())) continue;
        const size = fs.statSync(abs).size;
        if (size <= IMPORT.maxFileBytes) { files++; bytes += size; }
      }
    };
    walk(path.join(src, ep));
    return { episode: ep, files, bytes, here: fs.existsSync(path.join(dir, 'episodes', ep)) };
  });
}

export function importEpisodes(source: string, dir: string, only?: string[]): ImportResult {
  const src = path.resolve(source), dest = path.join(dir, 'episodes');
  if (dest === src || dest.startsWith(src + path.sep)) throw new Error('рабочая папка лежит внутри папки, из которой идёт импорт');
  const r: ImportResult = { episodes: [], files: 0, bytes: 0, skipped: 0, skippedBytes: 0, unchanged: 0 };
  const list = only ?? findEpisodes(src);
  for (const ep of list) {
    const from = path.join(src, ep);
    if (!isEpisode(from)) throw new Error(`${ep}: это не папка эпизода`);
    const walk = (rel: string) => {
      for (const e of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
        const r1 = path.join(rel, e.name), abs = path.join(from, r1);
        if (e.isDirectory()) { if (!IMPORT.skipDirs.test(e.name)) walk(r1); continue; }
        if (!e.isFile()) continue;
        const st = fs.statSync(abs);
        if (!IMPORT.ext.has(path.extname(e.name).toLowerCase()) || st.size > IMPORT.maxFileBytes) { r.skipped++; r.skippedBytes += st.size; continue; }
        const to = path.join(dest, ep, r1);
        if (fs.existsSync(to)) { const t = fs.statSync(to); if (t.size === st.size && Math.abs(t.mtimeMs - st.mtimeMs) < 2000) { r.unchanged++; continue; } }
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(abs, to);
        fs.utimesSync(to, st.atime, st.mtime);
        r.files++; r.bytes += st.size;
      }
    };
    walk('');
    writeFileAtomic(path.join(dest, ep, '.import.json'), JSON.stringify({ source: from, at: new Date().toISOString() }, null, 1) + '\n');
    r.episodes.push(ep);
  }
  return r;
}
