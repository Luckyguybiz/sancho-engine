// Libraries addressed by their hash. Every built library is kept as .cache/libraries/<hash> (the first 12 hex of the
// SHA-256 of its manifest, as in sancho-assets-<hash>.zip) and never written again; the code's lock
// (packages/assets/library.lock.json) picks the one it was made with. Worktrees with different locks share the cache
// without stepping on each other (DEFECTS E11). .cache/library stays the build area of the import tools only.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { libraryHash, lockedLibrary, verifyLibrary } from './pack.ts';

/** Root of the checkout this code lives in (packages/assets/src -> three levels up). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Folder of the library with this hash (default: the locked one); SANCHO_LIBRARY overrides it, for an installed copy. */
export function libraryDir(o: { root?: string; hash?: string } = {}): string {
  if (process.env.SANCHO_LIBRARY && !o.hash) return path.resolve(process.env.SANCHO_LIBRARY);
  return path.join(o.root ?? REPO_ROOT, '.cache', 'libraries', o.hash ?? lockedLibrary());
}

/** The locked library, or a 4.2 error naming the archive to install: never another library in its place. */
export function requireLibrary(o: { root?: string } = {}): string {
  const dir = libraryDir(o);
  if (!fs.existsSync(path.join(dir, 'manifest.json'))) {
    throw new Error(`4.2: нет библиотеки ассетов ${path.basename(dir)} (${dir}): поставь sancho-assets-${path.basename(dir)}.zip или собери её и запиши замок`);
  }
  return dir;
}

/** Keep a built library as .cache/libraries/<hash>: on a Mac the tree is cloned (cp -c, copy on write on APFS: no
 *  space until a file changes; Node's own copy cannot clone there), elsewhere copied; checked against the manifest.
 *  An existing snapshot is only verified, never overwritten. */
export function storeLibrary(src: string, o: { root?: string } = {}): { hash: string; dir: string; files: number; reused: boolean } {
  const problems = verifyLibrary(src);
  if (problems.length) throw new Error(`библиотека ${src} не цела: ${problems.slice(0, 3).join('; ')}`);
  const hash = libraryHash(src);
  const dir = libraryDir({ root: o.root, hash });
  if (fs.existsSync(path.join(dir, 'manifest.json'))) {
    const bad = verifyLibrary(dir);
    if (bad.length) throw new Error(`снимок ${dir} испорчен (${bad.slice(0, 3).join('; ')}): удали его вручную и сохрани заново`);
    return { hash, dir, files: 0, reused: true };
  }
  const tmp = `${dir}.part-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  if (process.platform === 'darwin') execFileSync('cp', ['-c', '-R', path.resolve(src), tmp]);
  else fs.cpSync(src, tmp, { recursive: true });
  let files = 0;
  const count = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (f.isDirectory()) count(path.join(d, f.name)); else files++; } };
  count(tmp);
  const bad = verifyLibrary(tmp);
  if (bad.length) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error(`снимок не сошёлся с манифестом: ${bad.slice(0, 3).join('; ')}`); }
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.renameSync(tmp, dir);
  return { hash, dir, files, reused: false };
}
