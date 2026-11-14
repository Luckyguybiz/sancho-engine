// Sets up the shell in a source tree: the pinned Electron and electron-builder (packages/desktop/build/package.json and
// its lock) into .cache/desktop-build, then the bundled programs of this system into .cache/vendor/<target>. Both
// live in the shared .cache, so a second worktree costs nothing. Electron is not a workspace dependency on purpose:
// `npm ci` of the other worktrees never downloads it.
//
//   node packages/desktop/tools/setup.ts [--no-vendor]

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { target } from '@sancho/platform';
import { buildDir, electronPath, electronVersion } from './electron.ts';

const here = path.resolve(import.meta.dirname, '..');
const dir = buildDir();
fs.mkdirSync(dir, { recursive: true });
for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(here, 'build', f), path.join(dir, f));

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (cmd: string, args: string[], cwd: string) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: код ${r.status}`);
};
run(npm, ['ci', '--no-audit', '--no-fund'], dir);
// Electron 45 fetches its binary on first use; do it now, checked against the SHA256 list of its package
if (!electronPath()) run(process.execPath, [path.join(dir, 'node_modules', 'electron', 'install.js')], dir);
console.log(`оболочка: Electron ${electronVersion()} в ${dir}`);

if (!process.argv.includes('--no-vendor')) run(process.execPath, ['--no-warnings', path.join(here, 'tools', 'vendor.ts'), 'fetch', '--target', target()], here);
console.log('готово: node packages/desktop/tools/run.ts (окно) или --selftest (самотест без окна)');
