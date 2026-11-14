// The shell's own API over sancho://app/ in plain Node (no Electron): interface files with a content policy and no
// way out of the interface folder, first start without a working folder, keys that go in and never come back, and the
// resolver that maps @sancho/* without node_modules for the installed program.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { memoryStore } from '@sancho/platform';
import { appHandler, type ShellBridge } from '../src/api.ts';
import { packageMap, resolveSancho } from '../src/resolve.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');

function withConfig<T>(f: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-api-test-'));
  const old = { c: process.env.SANCHO_CONFIG_DIR, w: process.env.SANCHO_WORKSPACE };
  process.env.SANCHO_CONFIG_DIR = dir;
  delete process.env.SANCHO_WORKSPACE;
  return f(dir).finally(() => {
    if (old.c === undefined) delete process.env.SANCHO_CONFIG_DIR; else process.env.SANCHO_CONFIG_DIR = old.c;
    if (old.w !== undefined) process.env.SANCHO_WORKSPACE = old.w;
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

const store = memoryStore();
const bridge: ShellBridge = {
  pickFolder: async () => null, pickFile: async () => null, openPath: async () => {},
  secrets: () => ({ store }),
};
const h = appHandler(bridge);
const get = (p: string) => h(new Request('sancho://app' + p));
const post = (p: string, body: unknown) => h(new Request('sancho://app' + p, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));

test('interface files come with a content policy, nothing outside the interface folder', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type')!, /text\/html/);
  assert.match(r.headers.get('content-security-policy')!, /default-src 'self'/);
  assert.match(await r.text(), /Sancho Engine/);
  for (const bad of ['/../src/shell.ts', '/%2e%2e/package.json', '/..%2fpackage.json']) assert.equal((await get(bad)).status, 404, bad);
  assert.equal((await h(new Request('sancho://other/index.html'))).status, 404);
});

test('first start: no working folder, a suggestion, and the requests that need one say so', async () => {
  await withConfig(async () => {
    const s = await (await get('/api/desktop/status')).json() as { workspace: unknown; suggested: string };
    assert.equal(s.workspace, null);
    assert.match(s.suggested, /Sancho Engine$/);
    const lib = await post('/api/desktop/library', {});
    assert.equal(lib.status, 409);
    assert.match((await lib.json() as { error: string }).error, /рабочую папку/);
    assert.equal((await post('/api/desktop/workspace', { pick: true })).status, 200, 'отменённый выбор не ошибка');
  });
});

test('choosing a working folder lays it out and keeps it in the settings', async () => {
  await withConfig(async (dir) => {
    const ws = path.join(dir, 'ws');
    const r = await (await post('/api/desktop/workspace', { path: ws })).json() as { ok: boolean; dir: string };
    assert.equal(r.ok, true);
    const s = await (await get('/api/desktop/status')).json() as { workspace: { dir: string } };
    assert.equal(s.workspace.dir, ws);
    assert.ok(fs.existsSync(path.join(ws, 'workspace.json')));
  });
});

test('keys go in and never come back to the page', async () => {
  const value = 'test-secret-value-0123456789';
  assert.equal((await post('/api/desktop/secrets', { name: 'elevenlabs-api-key', value })).status, 200);
  const r = await get('/api/desktop/secrets');
  const text = await r.text();
  assert.ok(!text.includes(value), 'значение ключа вернулось в окно');
  const j = JSON.parse(text) as { keys: { name: string; set: boolean }[] };
  assert.deepEqual(j.keys.find((k) => k.name === 'elevenlabs-api-key'), { name: 'elevenlabs-api-key', title: 'ключ ElevenLabs (озвучка)', set: true });
  assert.equal((await post('/api/desktop/secrets', { name: 'anything-else', value })).status, 400);
  assert.equal((await h(new Request('sancho://app/api/desktop/secrets/elevenlabs-api-key', { method: 'DELETE' }))).status, 200);
  assert.equal(store.has('elevenlabs-api-key'), false);
});

test('unknown requests are refused with a reason', async () => {
  const r = await get('/api/desktop/nothing');
  assert.equal(r.status, 404);
  assert.match((await r.json() as { error: string }).error, /нет такого запроса/);
});

test('@sancho/* resolves to packages/*/src without node_modules, as in the installed program', () => {
  const map = packageMap(ROOT);
  for (const name of ['@sancho/platform', '@sancho/render', '@sancho/assets', '@sancho/schema', '@sancho/desktop']) assert.ok(map.has(name), name);
  const cases: [string, string][] = [
    ['@sancho/platform', 'packages/platform/src/index.ts'],
    ['@sancho/render/node/headless', 'packages/render/src/node/headless.ts'],
    ['@sancho/assets/pack', 'packages/assets/src/pack.ts'],
    ['@sancho/backend-own', 'packages/backends/own/src/index.ts'],
  ];
  for (const [spec, file] of cases) {
    const f = resolveSancho(spec, map);
    assert.equal(f, path.join(ROOT, file), spec);
    assert.ok(fs.existsSync(f!), spec);
  }
  assert.equal(resolveSancho('three', map), null);
  assert.equal(resolveSancho('@sancho/nothing/x', map), null);
});

const DASHES = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');

test('interface and its texts follow the house rules: no long or middle dashes', () => {
  const dir = path.join(ROOT, 'packages/desktop');
  const bad: string[] = [];
  for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
    if (!/\.(html|css|js|ts|json|md)$/.test(f) || f.includes('node_modules')) continue;
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    if (DASHES.test(s)) bad.push(f);
  }
  assert.deepEqual(bad, []);
});
