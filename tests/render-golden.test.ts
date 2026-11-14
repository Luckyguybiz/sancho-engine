// Golden frames against Studio and determinism of the own renderer. Needs Chrome with WebGPU and the library built from
// the hook dump (`npm run assets:hook`); skips with a reason when either is missing (CI without production data), fails
// instead on the acceptance machine (SANCHO_ACCEPTANCE=1).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { SceneState } from '@sancho/assets/contract';
import { decodePng, toRgb } from '@sancho/assets/png';
import { ssim } from '@sancho/render/image/ssim';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { machineInfo } from '@sancho/render/node/platform';
import { libraryDir } from '@sancho/assets/library-dir';

const ROOT = path.resolve(import.meta.dirname, '..');
const golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/golden/hook-v18.json'), 'utf8')) as {
  library: string; pairs: { state: string; ref: string; min: number }[]; fonts: Record<string, string>; accept: string[];
};
// the library the code is locked to (.cache/libraries/<hash>), never whatever the build area holds right now
const lib = libraryDir();
const haveData = golden.pairs.every((p) => fs.existsSync(path.join(lib, p.state)) && fs.existsSync(path.join(ROOT, p.ref)));
const haveChrome = !!machineInfo().chrome;
const why = !haveData ? 'нет библиотеки или эталонов хука (.cache): npm run assets:hook' : !haveChrome ? 'нет Chrome' : '';
// on the acceptance machine (SANCHO_ACCEPTANCE=1) a render check without its data fails instead of skipping (audit В5)
const acceptance = process.env.SANCHO_ACCEPTANCE === '1';
const skip = why || false;
if (why && acceptance) test('acceptance: render checks have their data and Chrome', () => assert.fail(why));

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

test('golden: hook frames match Studio captures of the same states', { skip, timeout: 180000 }, async () => {
  const r = await HeadlessRenderer.start({ library: lib, fonts: golden.fonts, accept: golden.accept });
  try {
    assert.equal(r.info.backend, 'webgpu', 'рендер должен идти через WebGPU');
    for (const p of golden.pairs) {
      const state = JSON.parse(fs.readFileSync(path.join(lib, p.state), 'utf8')) as SceneState;
      const f = await r.render(state);
      const s = ssim(toRgb(decodePng(fs.readFileSync(path.join(ROOT, p.ref)))), toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba })).ssim;
      assert.ok(s >= p.min, `${p.state}: SSIM ${s.toFixed(4)} ниже порога ${p.min}`);
    }
  } finally {
    await r.close();
  }
});

test('determinism: the same state renders to the same bytes, in one page and in a fresh one', { skip, timeout: 180000 }, async () => {
  const state = JSON.parse(fs.readFileSync(path.join(lib, golden.pairs[2].state), 'utf8')) as SceneState;
  const a = await HeadlessRenderer.start({ library: lib, fonts: golden.fonts, accept: golden.accept });
  let h1 = '', h2 = '';
  try {
    h1 = sha((await a.render(state)).rgba);
    await a.render(JSON.parse(fs.readFileSync(path.join(lib, golden.pairs[0].state), 'utf8')) as SceneState);
    h2 = sha((await a.render(state)).rgba);
  } finally {
    await a.close();
  }
  // three fresh pages: the GPU mip pass differed in one fresh page out of four or five (DEFECTS B8)
  const fresh: string[] = [];
  for (let i = 0; i < 3; i++) {
    const b = await HeadlessRenderer.start({ library: lib, fonts: golden.fonts, accept: golden.accept });
    try { fresh.push(sha((await b.render(state)).rgba)); } finally { await b.close(); }
  }
  assert.equal(h2, h1, 'повтор в той же странице');
  for (const h3 of fresh) assert.equal(h3, h1, 'новая страница');
});
