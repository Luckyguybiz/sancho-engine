import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { SceneState } from '@sancho/schema';
import { machineInfo } from '@sancho/render/node/platform';
import { OwnBackend } from '../src/index.ts';
import { libraryDir } from '@sancho/assets/library-dir';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const lib = libraryDir();
const statePath = path.join(lib, 'states/hook-v18/state-2.700.json');
const skip = !fs.existsSync(statePath) ? 'нет библиотеки хука (.cache): npm run assets:hook' : !machineInfo().chrome ? 'нет Chrome' : false;

test('own backend: capabilities and frames of the right size in order', { skip, timeout: 120000 }, async () => {
  const golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/golden/hook-v18.json'), 'utf8')) as { accept: string[] };
  const b = new OwnBackend({ library: lib, accept: golden.accept });
  try {
    const cap = await b.capabilities();
    assert.equal(cap.id, 'own');
    assert.equal(cap.gpu.backend, 'webgpu');
    const s = JSON.parse(fs.readFileSync(statePath, 'utf8')) as SceneState;
    const seen: number[] = [];
    await b.render([s, s], { onFrame: (i, f) => { seen.push(i); assert.equal(f.rgba.length, 1080 * 1920 * 4); } });
    assert.deepEqual(seen, [0, 1]);
  } finally {
    await b.close();
  }
});
