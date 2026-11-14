// Roblox Studio folders the asset tools read on the asset factory (the Mac that exports the library). The program
// that makes videos never needs Studio. Moved from packages/assets/src/platform.ts.

import os from 'node:os';
import path from 'node:path';
import { currentOs, type Os } from './os.ts';

/** Roblox Studio download cache: SQLite index, small bodies inside it, large bodies as files under the system temp
 *  folder (<tmp>/Roblox/rbx-storage/<first two hex>/<id>) or, for older entries, next to the index. Read-only for us. */
export function robloxStorage(sys: Os = currentOs()): { db: string; dirs: string[] } | null {
  const tmp = path.join(os.tmpdir(), 'Roblox', 'rbx-storage');
  if (sys === 'mac') {
    const base = path.join(os.homedir(), 'Library', 'Roblox');
    return { db: path.join(base, 'rbx-storage.db'), dirs: [tmp, path.join(base, 'rbx-storage')] };
  }
  if (sys === 'win') {
    const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
    const base = path.join(local, 'Roblox');
    return { db: path.join(base, 'rbx-storage.db'), dirs: [tmp, path.join(base, 'rbx-storage')] };
  }
  return null;
}

/** Built-in Studio content (fonts, particle textures). */
export function studioResources(sys: Os = currentOs()): string | null {
  if (sys === 'mac') return '/Applications/RobloxStudio.app/Contents/Resources';
  if (sys === 'win') {
    const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
    return path.join(local, 'Roblox', 'Versions'); // the newest version-* folder holds content/; resolved by the caller
  }
  return null;
}
