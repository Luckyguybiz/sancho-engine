import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { SceneState } from '@sancho/schema';
import { MissingAssetsError } from '@sancho/render/node/headless';
import { machineInfo } from '@sancho/render/node/platform';
import { testScene } from '@sancho/render/node/selftest';
import { renderStills } from '../src/index.ts';

const skip = machineInfo().chrome ? false : 'нет Chrome';

function library(): { dir: string; state: SceneState } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-stills-'));
  const { zone, state } = testScene();
  fs.mkdirSync(path.join(dir, 'zones'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'library.json'), '{}');
  fs.writeFileSync(path.join(dir, 'zones', `${zone.id}.json`), JSON.stringify(zone));
  return { dir, state };
}

test('stills: one PNG per pick and a captioned sheet; a missing asset stops a final run and is listed in a preview', { skip, timeout: 120000 }, async () => {
  const { dir, state } = library();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-stills-out-'));
  try {
    const lost: SceneState = { ...state, actors: [{ id: 'X', character: 'ghost', outfit: '1', face: 'calm', scale: 1, visible: true, joints: {}, root: [0, 3, -5, -1, 0, 0, 0, 1, 0, 0, 0, -1] as unknown as SceneState['actors'][number]['root'] }] };
    const picks = [{ name: 'a', label: '1 · середина', state }, { name: 'b', label: '1 · ключ', state: lost }];
    await assert.rejects(renderStills(picks, out, { library: dir, width: 270, height: 480 }), /4\.2: нет шрифта SanchoBlack/);
    await assert.rejects(renderStills(picks, out, { library: dir, width: 270, height: 480, fonts: {} }), (e: unknown) => e instanceof MissingAssetsError && /^b \(1 · ключ\): 4\.2/.test(e.message));
    const r = await renderStills(picks, out, { library: dir, width: 270, height: 480, fonts: {}, preview: true, sheet: { cols: 2, title: 'проба' } });
    assert.deepEqual(r.files.map((f) => path.basename(f)), ['a.png', 'b.png']);
    assert.deepEqual(r.missing, { b: ['character ghost'] });
    assert.ok(r.sheet && fs.statSync(r.sheet).size > 1000);
    await assert.rejects(renderStills([{ name: '../x', label: '', state }], out, { library: dir, fonts: {} }), /недопустимое имя/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true }); }
});
