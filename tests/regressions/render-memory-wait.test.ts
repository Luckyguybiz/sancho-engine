// DEFECTS E28 · the first whole build of granny-loud waited 26 minutes for its turn and died at the start of the
// picture: with 2.0 GB free the page budget said zero and renderVideo threw. One page runs from 1.5 GB on; under that
// the render waits for memory and says so, up to an hour; a roll that stops half way keeps its finished segments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SceneState } from '@sancho/schema';
import { hasProgram } from '@sancho/platform';
import { budget, waitForBudget, ONE_PAGE_GB } from '@sancho/render/node/resources';
import { testScene } from '@sancho/render/node/selftest';
import { renderVideo } from '@sancho/backend-own/video';

test('one page runs from 1.5 GB of free memory; under it the budget is zero and names what a page needs', () => {
  assert.equal(budget({ freeGB: () => 2.0 }).workers, 1, 'с 2 ГБ свободных одна страница работает');
  assert.equal(budget({ freeGB: () => ONE_PAGE_GB }).workers, 1);
  const none = budget({ freeGB: () => 1.2 });
  assert.deepEqual([none.workers, none.short], [0, 'memory']);
  assert.match(none.reason, /память 1\.2 из \d+ ГБ.*одной странице рендера нужно 1\.5 ГБ/);
  assert.equal(budget({ freeGB: () => 3.5 }).workers, 1, 'вторая страница только сверх запаса');
  assert.ok(budget({ freeGB: () => 6, maxWorkers: 6 }).workers >= 2);
  assert.equal(budget({ freeGB: () => 6, want: 1 }).workers, 1);
});

test('too little memory is a wait with a clear line, then the pages start; an hour without memory is an error', async () => {
  const mem = [1.0, 1.0, 1.1, 2.4];
  const said: string[] = [];
  let asked = 0;
  const b = await waitForBudget({ freeGB: () => mem[Math.min(asked++, mem.length - 1)], pollMs: 2, onWait: (w) => said.push(w) });
  assert.equal(b.workers, 1);
  assert.equal(asked, 4, 'спрашивал память, пока её не стало хватать');
  assert.equal(said[0], 'жду память: свободно 1.0 ГБ, одной странице рендера нужно 1.5');
  assert.equal(said.length, 1, 'строка в журнале не повторяется каждый опрос');
  await assert.rejects(() => waitForBudget({ freeGB: () => 0.8, pollMs: 2, waitMs: 20 }), /не хватает памяти для рендера: за 1 мин ожидания свободно 0\.8 ГБ, одной странице нужно 1\.5/);
  assert.equal((await waitForBudget({ freeGB: () => 8 })).short, null, 'памяти хватает: без ожидания');
});

test('a stopped wait for memory ends at once with the caller\'s reason', async () => {
  const stop = new AbortController();
  const t0 = Date.now();
  setTimeout(() => stop.abort(new Error('остановлено кнопкой')), 30);
  await assert.rejects(() => waitForBudget({ freeGB: () => 0.5, pollMs: 60_000, signal: stop.signal }), /остановлено кнопкой/);
  assert.ok(Date.now() - t0 < 2000, 'не ждал следующего опроса');
  const before = new AbortController();
  before.abort(new Error('уже остановлено'));
  await assert.rejects(() => waitForBudget({ freeGB: () => 8, signal: before.signal }), /уже остановлено/);
});

// the renders of this file use a heavy slot of their own: a real build on the machine must not hold a test for an hour
process.env.SANCHO_LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-test-locks-'));

const can = hasProgram('chrome') && hasProgram('ffmpeg') && hasProgram('ffprobe');
if (!can && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: Chrome and ffmpeg for the memory wait', () => assert.fail('нет Chrome или ffmpeg'));

test('a render waits for memory and then draws; a roll that failed half way keeps its finished segments', { skip: can ? false : 'нет Chrome или ffmpeg', timeout: 240000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-memwait-'));
  try {
    const lib = path.join(dir, 'lib'), cache = path.join(dir, 'segments');
    const { zone, state } = testScene();
    fs.mkdirSync(path.join(lib, 'zones'), { recursive: true });
    fs.writeFileSync(path.join(lib, 'zones', `${zone.id}.json`), JSON.stringify(zone));
    fs.writeFileSync(path.join(lib, 'library.json'), '{}');
    fs.writeFileSync(path.join(lib, 'manifest.json'), JSON.stringify({ version: 1, created: 'test', entries: [] }));
    const shots = [{ id: 'a', start: 0, end: 2 }, { id: 'b', start: 2, end: 4 }, { id: 'c', start: 4, end: 6 }];
    const frame = (f: number, bad = false): SceneState => ({
      ...state, frame: f, t: f / 30, shot: shots.find((s) => f >= s.start && f < s.end)!.id, camera: { ...state.camera, fovY: state.camera.fovY + f },
      // the third shot asks for a character the library does not have: a final render stops there (4.2)
      actors: bad && f >= 4 ? [{ id: 'X', character: 'nobody', outfit: '1', face: 'calm', scale: 1, visible: true, joints: {}, root: [0, 3, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] as never }] : state.actors,
    });
    const job = (bad: boolean, freeGB?: () => number, said?: string[]) => ({
      library: lib, out: path.join(dir, 'out.mp4'), cacheDir: cache, frames: 6, fps: 30, shots, width: 270, height: 480, fonts: {}, workers: 1,
      state: (f: number) => frame(f, bad), freeGB, onWait: (w: string) => said?.push(w),
    });
    // 1. the roll fails on its third shot: the first two segments are in the cache
    const mem = [0.9, 0.9, 3];
    let asked = 0;
    const said: string[] = [];
    await assert.rejects(() => renderVideo({ ...job(true, () => mem[Math.min(asked++, mem.length - 1)], said), memoryWaitMs: 60_000 } as never), /4\.2/);
    assert.match(said[0] ?? '', /^жду память: свободно 0\.9 ГБ/, 'рендер ждал память и сказал об этом');
    assert.equal(fs.readdirSync(cache).filter((f) => /^[0-9a-f]+\.mp4$/.test(f)).length, 2, 'готовые сегменты остались');
    // 2. the same roll with the third shot mended: two segments from the cache, one drawn
    const r = await renderVideo(job(false, () => 8) as never);
    assert.deepEqual(r.shots.map((s) => s.cached), [true, true, false]);
    assert.equal(r.frames, 6);
    // 3. «Остановить»: a new roll (another size) stopped after its first segment rejects with the button's reason, keeps
    //    that segment and no temporary file; a rerun draws the rest
    const stop = new AbortController();
    const cache2 = path.join(dir, 'segments2');
    const small = { ...job(false, () => 8), cacheDir: cache2, width: 180, height: 320, signal: stop.signal,
      onProgress: (p: { done: number }) => { if (p.done === 2) stop.abort(new Error('сборка остановлена')); } };
    await assert.rejects(() => renderVideo(small as never), /сборка остановлена/);
    const kept = fs.readdirSync(cache2);
    assert.equal(kept.filter((f) => /^[0-9a-f]+\.mp4$/.test(f)).length, 1, `после остановки в кэше: ${kept.join(', ')}`);
    assert.equal(kept.filter((f) => f.includes('.part-')).length, 0, 'временного файла сегмента нет');
    const again = await renderVideo({ ...small, signal: undefined, onProgress: undefined } as never);
    assert.deepEqual(again.shots.map((s) => s.cached), [true, false, false]);
    const dead = new AbortController();
    dead.abort(new Error('остановлено до старта'));
    await assert.rejects(() => renderVideo({ ...small, cacheDir: path.join(dir, 'segments3'), signal: dead.signal } as never), /остановлено до старта/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
