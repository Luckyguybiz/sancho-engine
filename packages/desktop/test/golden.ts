// Whether the source tree has the Studio references of the hook (tests/golden/hook-v18.json and its .cache data):
// the same check the shell self-test makes, without loading Electron.

import fs from 'node:fs';
import path from 'node:path';

export function goldenSetPresent(root = path.resolve(import.meta.dirname, '../../..')): boolean {
  const f = path.join(root, 'tests', 'golden', 'hook-v18.json');
  if (!fs.existsSync(f)) return false;
  const g = JSON.parse(fs.readFileSync(f, 'utf8')) as { library: string; pairs: { state: string; ref: string }[] };
  return g.pairs.every((p) => fs.existsSync(path.join(root, g.library, p.state)) && fs.existsSync(path.join(root, p.ref)));
}
