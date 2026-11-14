// Worker threads of the program find @sancho/* without node_modules links, as in the installed program: pipeline's
// solve runs in workers, and module hooks of the main thread do not reach them (the first build from an installed
// program stopped on "Cannot find package '@sancho/core'" in the worker, 15 Nov). The worker file lives outside the
// source tree, so no node_modules can answer for it; only the resolver can.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const RESOLVE = path.join(ROOT, 'packages', 'desktop', 'src', 'resolve.ts');

function run(patch: boolean): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-worker-resolve-'));
  try {
    fs.writeFileSync(path.join(dir, 'w.mjs'), `import { parentPort } from 'node:worker_threads';\nimport * as s from '@sancho/schema';\nparentPort.postMessage(Object.keys(s).length);\n`);
    fs.writeFileSync(path.join(dir, 'main.mjs'), [
      `const r = await import(${JSON.stringify(new URL(`file://${RESOLVE}`).href)});`,
      `r.registerSanchoResolver(${JSON.stringify(ROOT)});`,
      patch ? 'r.resolverForWorkers();' : '',
      `const { Worker } = await import('node:worker_threads');`,
      `const w = new Worker(new URL('./w.mjs', import.meta.url));`,
      `w.on('message', (n) => { console.log('ok ' + n); w.terminate(); });`,
      `w.on('error', (e) => { console.log('fail ' + e.message); });`,
    ].join('\n'));
    return execFileSync(process.execPath, [path.join(dir, 'main.mjs')], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('a worker started by a package resolves @sancho/* only through the resolver given to workers', () => {
  assert.match(run(false), /^fail .*Cannot find package '@sancho\/schema'/, 'without it the worker cannot see the packages (the installed program)');
  assert.match(run(true), /^ok [1-9]\d*$/, 'with it the worker imports @sancho/schema');
});
