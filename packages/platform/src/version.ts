// Version of the running code (DEFECTS E12): the build stamp of the installed program, Git in a source tree, the
// VERSION stamp that `git archive` fills in a release archive.

import fs from 'node:fs';
import path from 'node:path';
import { appRoot, buildStamp } from './paths.ts';
import { systemTool } from './programs.ts';

export interface CodeVersion { version: string; commit: string | null; from: 'build' | 'git' | 'archive' | 'none' }

export function codeVersion(root = appRoot()): CodeVersion {
  const b = buildStamp(root);
  if (b) return { version: b.version, commit: b.commit, from: 'build' };
  const pkg = path.join(root, 'package.json');
  const version = fs.existsSync(pkg) ? (JSON.parse(fs.readFileSync(pkg, 'utf8')) as { version?: string }).version ?? '?' : '?';
  if (fs.existsSync(path.join(root, '.git'))) {
    const c = systemTool('git', ['-C', root, 'rev-parse', '--short', 'HEAD']);
    if (c) return { version, commit: c.trim(), from: 'git' };
  }
  const stamp = fs.existsSync(path.join(root, 'VERSION')) ? fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim() : '';
  if (stamp && !stamp.includes('$Format')) return { version, commit: stamp.split(/\s+/)[0], from: 'archive' };
  return { version, commit: null, from: 'none' };
}
