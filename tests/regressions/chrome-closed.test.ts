// A closed renderer leaves no pipe of Chrome's open in node: Chrome's crashpad handler outlives it and held the stderr
// pipe, so node could not exit for minutes after close (app's v9 build hung until it was stopped, 15 Nov).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasProgram } from '@sancho/platform';
import { HeadlessRenderer, RenderHostLostError } from '@sancho/render/node/headless';
import { testScene } from '@sancho/render/node/selftest';

const haveChrome = hasProgram('chrome');
if (!haveChrome && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: Chrome for the close check', () => assert.fail('нет Chrome'));

test('closing a renderer leaves no pipe of Chrome open in node', { skip: haveChrome ? false : 'нет Chrome', timeout: 120000 }, async () => {
  const pipes = () => process.getActiveResourcesInfo().filter((x) => x === 'PipeWrap').length;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-closed-'));
  try {
    const { zone, state } = testScene();
    fs.mkdirSync(path.join(dir, 'zones'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'zones', `${zone.id}.json`), JSON.stringify(zone));
    fs.writeFileSync(path.join(dir, 'library.json'), '{}');
    const before = pipes();
    const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480 });
    await r.render(state);
    await r.close();
    await new Promise((res) => setTimeout(res, 300));
    assert.ok(pipes() <= before, `после close открыто каналов ${pipes()}, до запуска было ${before}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 15 Nov: a disk cleaner wiped the temporary folder under running renders, the profiles of their Chromes with it. A page
// without its profile is not trusted: its next frame is refused with a clear error, so nothing of it reaches a cache.
test('a page whose Chrome profile was removed refuses its frames', { skip: haveChrome ? false : 'нет Chrome', timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-lost-'));
  const profiles = () => new Set(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('sancho-chrome-')));
  try {
    const { zone, state } = testScene();
    fs.mkdirSync(path.join(dir, 'zones'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'zones', `${zone.id}.json`), JSON.stringify(zone));
    fs.writeFileSync(path.join(dir, 'library.json'), '{}');
    const before = profiles();
    const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480 });
    try {
      await r.render(state);
      const mine = [...profiles()].filter((n) => !before.has(n));
      assert.equal(mine.length, 1, 'профиль этой страницы');
      fs.rmSync(path.join(os.tmpdir(), mine[0]), { recursive: true, force: true });
      await assert.rejects(() => r.render(state), (e: Error) => e instanceof RenderHostLostError && /профиль Chrome .* пропал/.test(e.message));
    } finally { await r.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
