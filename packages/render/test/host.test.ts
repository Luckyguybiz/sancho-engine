import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { renderHost, setRenderHost, type RenderHost } from '../src/node/host.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');

test('host: only chrome.ts talks to a browser; everything else goes through the render host', () => {
  const bad: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { if (f.name !== 'node_modules' && f.name !== 'test') walk(p); continue; }
      if (!f.name.endsWith('.ts') || p.endsWith(path.join('node', 'chrome.ts'))) continue;
      const s = fs.readFileSync(p, 'utf8');
      // a side-effect import of chrome.ts (the default host) is fine, anything taken from it is not
      if (/import\s*\{[^}]*\}\s*from\s*['"][^'"]*chrome(\.ts)?['"]/.test(s) || /'(Page|Emulation|Runtime)\.[a-zA-Z]+'/.test(s) || /\blaunch\(/.test(s)) bad.push(path.relative(ROOT, p));
    }
  };
  for (const pkg of ['packages/render/src', 'packages/backends/own/src', 'packages/backends/own/tools', 'packages/assets/src']) walk(path.join(ROOT, pkg));
  assert.deepEqual(bad, []);
});

test('host: a registered host (the packaged program) replaces the default', async () => {
  const fake: RenderHost = { name: 'fake', open: async () => { throw new Error('не открывается'); }, version: async () => 'Fake/1', available: () => ({ ok: true, detail: 'тест' }) };
  setRenderHost(fake);
  assert.equal(renderHost().name, 'fake');
  assert.equal(await renderHost().version(), 'Fake/1');
});
