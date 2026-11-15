// Folders of the product on each system. Three kinds:
//  - the program itself (appRoot): the source tree in development, Resources/app inside the installed program;
//  - bundled programs and models (vendorDir): .cache/vendor/<target> in development, Resources/vendor when installed;
//  - the user's places: settings and logs (configDir), the working folder with projects, episodes, library and cache
//    (chosen at first start, kept in settings).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentOs, target, type Os } from './os.ts';
import { systemTool } from './programs.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Folder that holds packages/: the repository in development, Resources/app in the installed program. */
export function appRoot(): string {
  return path.resolve(HERE, '../../..');
}

/** What the installer staging wrote about this build; null in a source tree. */
export interface BuildStamp { product: string; version: string; commit: string; electron: string; chrome: string; node: string; target: string; builtAt: string }

export function buildStamp(root = appRoot()): BuildStamp | null {
  const f = path.join(root, 'build.json');
  if (!fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, 'utf8')) as BuildStamp;
}

/** Installed program (true) or source tree (false). SANCHO_PACKAGED=1 or 0 overrides it for tests. */
export function isPackaged(): boolean {
  const env = process.env.SANCHO_PACKAGED;
  if (env === '1' || env === '0') return env === '1';
  return buildStamp() !== null;
}

/** The user's home folder: the screens write it as «~» so no path of this machine is shown in full. */
export function homeDir(): string {
  return os.homedir();
}

/** Bundled programs (bin/), models (models/) and their list with hashes (vendor.json). */
export function vendorDir(): string {
  if (process.env.SANCHO_VENDOR) return path.resolve(process.env.SANCHO_VENDOR);
  if (isPackaged()) return path.resolve(appRoot(), '..', 'vendor');
  return path.join(appRoot(), '.cache', 'vendor', target());
}

/** Settings and logs of the user, outside the working folder. SANCHO_CONFIG_DIR overrides it (tests, portable runs). */
export function configDir(sys: Os = currentOs()): string {
  if (process.env.SANCHO_CONFIG_DIR) return path.resolve(process.env.SANCHO_CONFIG_DIR);
  if (sys === 'mac') return path.join(os.homedir(), 'Library', 'Application Support', 'Sancho Engine');
  if (sys === 'win') return path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'Sancho Engine');
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), 'sancho-engine');
}

export function logsDir(): string {
  return path.join(configDir(), 'logs');
}

/** Where the first start suggests the working folder: Documents/Sancho Engine on both systems. */
export function suggestedWorkspace(sys: Os = currentOs()): string {
  const home = os.homedir();
  const docs = sys === 'win' && process.env.USERPROFILE ? path.join(process.env.USERPROFILE, 'Documents') : path.join(home, 'Documents');
  return path.join(docs, 'Sancho Engine');
}

/** Temporary folder for one job, removed by the caller. */
export function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `sancho-${prefix}-`));
}

/** Write a file through a temporary neighbour and a rename: a crash never leaves half a file (DEFECTS E2). */
export function writeFileAtomic(file: string, data: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/** Free and total space of the disk that holds a folder, in GB; null when the folder is not reachable. */
export function diskSpace(dir: string): { freeGB: number; totalGB: number } | null {
  let d = path.resolve(dir);
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  try {
    const s = fs.statfsSync(d);
    return { freeGB: (s.bavail * s.bsize) / 2 ** 30, totalGB: (s.blocks * s.bsize) / 2 ** 30 };
  } catch {
    return null;
  }
}

/** Copy a folder tree to a new place that must not exist yet. On a Mac the copy is an APFS clone (`cp -c`: the files
 *  share their blocks until one side changes, so a 150 MB library snapshot costs nothing); Node itself cannot clone
 *  there (copyFile with FICLONE_FORCE gives ENOSYS, cpSync copies fully). Elsewhere, and on a Mac volume that cannot
 *  clone, a plain copy. The tree appears at dst whole or not at all (copy beside, then rename). */
export function cloneTree(src: string, dst: string): { cloned: boolean } {
  const from = path.resolve(src), to = path.resolve(dst);
  if (!fs.statSync(from).isDirectory()) throw new Error(`${from} не папка`);
  if (fs.existsSync(to)) throw new Error(`${to} уже есть: клон делается только в новое место`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const tmp = `${to}.part-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  let cloned = false;
  try {
    if (currentOs() === 'mac' && systemTool('cp', ['-c', '-R', from, tmp]) !== null) cloned = true;
    else {
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.cpSync(from, tmp, { recursive: true, verbatimSymlinks: true });
    }
    fs.renameSync(tmp, to);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return { cloned };
}
