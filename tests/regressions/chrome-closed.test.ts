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
import { launch } from '@sancho/render/node/chrome';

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
// (the test takes the profile away by moving its folder; Windows does not let a folder in use be moved)
test('a Chrome whose profile was removed says so', { skip: !haveChrome ? 'нет Chrome' : process.platform === 'win32' ? 'Windows не даёт убрать папку, которую держит Chrome' : false, timeout: 120000 }, async () => {
  const p = await launch({ width: 64, height: 64 });
  let gone = '';
  try {
    assert.equal(p.lost(), null, 'профиль на месте');
    // its own profile, from its own command line (other tests run their Chromes beside this one)
    const dir = p.proc.spawnargs.find((a) => a.startsWith('--user-data-dir='))!.slice('--user-data-dir='.length);
    assert.ok(path.basename(dir).startsWith('sancho-chrome-') && fs.existsSync(dir));
    // taken away in one step: a running Chrome still writes into its profile, and deleting it file by file failed now
    // and then with ENOTEMPTY (desktop's landing, 15 Nov); the moved folder is removed once Chrome is gone
    gone = `${dir}.gone-${process.pid}`;
    fs.renameSync(dir, gone);
    assert.match(p.lost() ?? '', /профиль Chrome .* пропал во время работы/);
  } finally {
    await p.close();
    if (gone) fs.rmSync(gone, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('a renderer whose page lost its profile refuses the next frame', { skip: haveChrome ? false : 'нет Chrome', timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-lost-'));
  try {
    const { zone, state } = testScene();
    fs.mkdirSync(path.join(dir, 'zones'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'zones', `${zone.id}.json`), JSON.stringify(zone));
    fs.writeFileSync(path.join(dir, 'library.json'), '{}');
    const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480 });
    try {
      await r.render(state);
      // the page reports the loss (the launch test above shows the real one); the renderer must not take another frame
      (r as unknown as { page: { lost(): string | null } }).page.lost = () => 'профиль Chrome /tmp/x пропал во время работы';
      await assert.rejects(() => r.render(state), (e: Error) => e instanceof RenderHostLostError && /профиль Chrome .* пропал/.test(e.message));
    } finally { await r.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
