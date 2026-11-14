// A closed renderer leaves no pipe of Chrome's open in node: Chrome's crashpad handler outlives it and held the stderr
// pipe, so node could not exit for minutes after close (app's v9 build hung until it was stopped, 15 Nov).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasProgram } from '@sancho/platform';
import { HeadlessRenderer } from '@sancho/render/node/headless';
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
