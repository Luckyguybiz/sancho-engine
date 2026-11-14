// Where the pinned Electron of the source tree is: .cache/desktop-build (shared by worktrees), installed from
// packages/desktop/build/package.json by tools/setup.ts. Not a workspace dependency, so other worktrees never fetch it.

import fs from 'node:fs';
import path from 'node:path';
import { appRoot, currentOs } from '@sancho/platform';

export const buildDir = () => path.join(appRoot(), '.cache', 'desktop-build');

export function electronDist(): string {
  return path.join(buildDir(), 'node_modules', 'electron', 'dist');
}

/** The Electron executable, or null when the shell is not set up here. */
export function electronPath(): string | null {
  const d = electronDist();
  const p = currentOs() === 'mac' ? path.join(d, 'Electron.app', 'Contents', 'MacOS', 'Electron') : currentOs() === 'win' ? path.join(d, 'electron.exe') : path.join(d, 'electron');
  return fs.existsSync(p) ? p : null;
}

export function electronBinary(): string {
  const p = electronPath();
  if (!p) throw new Error('оболочка не установлена в этом дереве: node packages/desktop/tools/setup.ts');
  return p;
}

/** Version of the installed Electron (dist/version). */
export function electronVersion(): string | null {
  const f = path.join(electronDist(), 'version');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : null;
}
