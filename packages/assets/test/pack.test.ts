import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pack, unpack, unzip, verifyLibrary, zip } from '../src/pack.ts';
import { AUDIO_CATALOG, PROJECT_DATA } from '../src/project-data.ts';

function lib(dir: string): void {
  // the archive refuses a library without its warehouse catalog: an empty catalog here
  const files: Record<string, string> = { 'zones/a.json': '{"parts":[]}', 'images/1.png': 'x'.repeat(5000), 'catalog/warehouse.json': '{"zones":[],"roles":[],"faces":[],"props":[]}',
    // and the project data a build reads (ADR 0009): poses, cast, faces, an empty sound catalog
    ...Object.fromEntries(PROJECT_DATA.map(([, to]) => [to, '{}'])), [AUDIO_CATALOG]: '{"assets":[]}' };
  const entries = Object.entries(files).map(([p, d]) => {
    fs.mkdirSync(path.join(dir, path.dirname(p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), d);
    return { path: p, sha256: createHash('sha256').update(d).digest('hex'), bytes: d.length, kind: 'zone' };
  });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: 1, created: '2026-11-13T00:00:00Z', entries }));
}

test('zip round trip and deterministic archive named by the manifest hash', () => {
  const files = [{ name: 'a.txt', data: Buffer.from('hello hello hello') }, { name: 'd/b.bin', data: Buffer.from([1, 2, 3]) }];
  assert.deepEqual(unzip(zip(files)).map((f) => [f.name, f.data.toString('hex')]), files.map((f) => [f.name, f.data.toString('hex')]));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-pack-'));
  try {
    lib(path.join(tmp, 'lib'));
    const a = pack(path.join(tmp, 'lib'), path.join(tmp, 'out1'));
    const b = pack(path.join(tmp, 'lib'), path.join(tmp, 'out2'));
    assert.equal(path.basename(a.file), path.basename(b.file));
    assert.equal(a.sha256, b.sha256);
    assert.match(path.basename(a.file), /^sancho-assets-[0-9a-f]{12}\.zip$/);
    assert.deepEqual(unpack(a.file, path.join(tmp, 'restored')), []);
    fs.writeFileSync(path.join(tmp, 'restored', 'zones/a.json'), 'changed');
    assert.equal(verifyLibrary(path.join(tmp, 'restored')).length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('library names: plain ids only, paths stay inside the root', async () => {
  const { safeId, inside } = await import('../src/safe-path.ts');
  assert.equal(safeId('hub-v003-city'), 'hub-v003-city');
  for (const bad of ['../x', 'a/b', '', '.hidden', 'a\\b', 'x'.repeat(200)]) assert.throws(() => safeId(bad));
  assert.throws(() => inside('/tmp/lib', '../etc/passwd'));
  assert.equal(inside('/tmp/lib', 'zones/a.json'), path.resolve('/tmp/lib/zones/a.json'));
});
