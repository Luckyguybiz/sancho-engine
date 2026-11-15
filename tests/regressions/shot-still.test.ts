// The still of a shot for the Plan screen (night plan 15 Nov): kept by the hash of what makes its pixels, so a table of
// stills fills from the cache without a page, and an edit of one shot draws one frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasProgram } from '@sancho/platform';
import { decodePng } from '@sancho/assets/png';
import { testScene } from '@sancho/render/node/selftest';
import { ShotStills, stillKey } from '@sancho/backend-own/shot-still';

test('the key of a still ignores the time, the frame and the shot id, and follows the picture', () => {
  const { state } = testScene();
  const k = stillKey(state, 'base', '270x480');
  assert.equal(stillKey({ ...state, t: state.t + 5, frame: state.frame + 150, shot: 'другой' }, 'base', '270x480'), k, 'сдвиг плана во времени кадр не меняет');
  const moved = { ...state, camera: { ...state.camera, fovY: state.camera.fovY + 1 } };
  assert.notEqual(stillKey(moved, 'base', '270x480'), k, 'камера');
  assert.notEqual(stillKey(state, 'base', '540x960'), k, 'размер');
  assert.notEqual(stillKey(state, 'другая библиотека', '270x480'), k, 'библиотека и рендер');
});

// a heavy slot of its own: a real build on the machine must not hold this test
process.env.SANCHO_LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-test-locks-'));

const haveChrome = hasProgram('chrome');
if (!haveChrome && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: Chrome for the shot stills', () => assert.fail('нет Chrome'));

test('stills come from the cache without a page; an edited shot draws one frame', { skip: haveChrome ? false : 'нет Chrome', timeout: 180000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-stills-'));
  const lib = path.join(dir, 'lib'), cache = path.join(dir, 'cache');
  const { zone, state } = testScene();
  fs.mkdirSync(path.join(lib, 'zones'), { recursive: true });
  fs.writeFileSync(path.join(lib, 'zones', `${zone.id}.json`), JSON.stringify(zone));
  fs.writeFileSync(path.join(lib, 'library.json'), '{}');
  fs.writeFileSync(path.join(lib, 'manifest.json'), JSON.stringify({ version: 1, created: 'test', entries: [] }));
  const second = { ...state, shot: 's2', camera: { ...state.camera, fovY: state.camera.fovY + 8 } };
  const s = new ShotStills({ library: lib, cacheDir: cache, idleMs: 30_000, fonts: {} });
  try {
    const seen: string[] = [];
    const a = await s.stills([{ id: '1', state }, { id: '2', state: second }], (x) => seen.push(x.id));
    assert.deepEqual(a.map((x) => x.cached), [false, false]);
    assert.deepEqual(seen, ['1', '2'], 'каждый кадр отдан по готовности');
    const png = decodePng(fs.readFileSync(a[0].file));
    assert.deepEqual([png.width, png.height], [270, 480]);
    assert.notEqual(a[0].key, a[1].key);
    assert.equal(s.opened, 1);
    // the same table again: nothing drawn; a shot that only moved in time is the same still
    const b = await s.stills([{ id: '1', state: { ...state, t: state.t + 3, frame: state.frame + 90 } }, { id: '2', state: second }]);
    assert.deepEqual(b.map((x) => x.cached), [true, true]);
    assert.deepEqual(b.map((x) => x.file), a.map((x) => x.file));
    // one shot edited: one frame drawn, in the page that stayed open
    const edited = { ...second, camera: { ...second.camera, fovY: second.camera.fovY + 4 } };
    const c = await s.stills([{ id: '1', state }, { id: '2', state: edited }]);
    assert.deepEqual(c.map((x) => x.cached), [true, false]);
    assert.equal(s.opened, 1, 'страница та же');
    assert.ok(c[1].ms > 0 && fs.existsSync(c[1].file));
  } finally { await s.close(); }
  try {
    // a fresh instance (the program restarted): the whole table from the cache, no page opened
    const again = new ShotStills({ library: lib, cacheDir: cache, fonts: {} });
    const d = await again.stills([{ id: '1', state }, { id: '2', state: second }]);
    assert.deepEqual(d.map((x) => x.cached), [true, true]);
    assert.equal(again.opened, 0);
    await again.close();
    assert.equal(fs.readdirSync(cache).filter((f) => f.includes('.part-')).length, 0, 'недописанных файлов нет');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
