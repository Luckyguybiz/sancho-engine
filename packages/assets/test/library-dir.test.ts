import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { libraryDir, requireLibrary, storeLibrary } from '../src/library-dir.ts';
import { libraryHash } from '../src/pack.ts';
import { writeManifest } from '../src/manifest.ts';

// E11 · trees with different locks share .cache: each built library is kept under its own hash and never rewritten
test('libraries by hash: stored once, reused, never overwritten, the lock picks the folder', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-libs-'));
  try {
    const build = path.join(root, '.cache', 'library');
    fs.mkdirSync(path.join(build, 'zones'), { recursive: true });
    fs.writeFileSync(path.join(build, 'zones', 'a.json'), '{"parts":[]}');
    writeManifest(build);
    const h1 = libraryHash(build);
    const a = storeLibrary(build, { root });
    assert.equal(a.dir, libraryDir({ root, hash: h1 }));
    assert.equal(a.reused, false);
    // on a Mac the snapshot is an APFS clone of the build area (platform cloneTree), elsewhere a copy
    if (process.platform === 'darwin') assert.equal(a.cloned, true, 'на Mac снимок клоном');
    assert.ok(fs.existsSync(path.join(a.dir, 'zones', 'a.json')));
    // the build area changes: a new hash, a new folder; the first snapshot stays as it was
    fs.writeFileSync(path.join(build, 'zones', 'a.json'), '{"parts":[1]}');
    writeManifest(build);
    const b = storeLibrary(build, { root });
    assert.notEqual(b.hash, h1);
    assert.equal(fs.readFileSync(path.join(a.dir, 'zones', 'a.json'), 'utf8'), '{"parts":[]}');
    assert.equal(storeLibrary(build, { root }).reused, true);
    // a spoiled snapshot is refused, not rewritten
    fs.writeFileSync(path.join(b.dir, 'zones', 'a.json'), 'spoiled');
    assert.throws(() => storeLibrary(build, { root }), /испорчен/);
    // a lock pointing at a library that is not there is a 4.2 error naming its archive
    assert.throws(() => requireLibrary({ root: path.join(root, 'nowhere') }), /4\.2: нет библиотеки ассетов [0-9a-f]{12}.*sancho-assets-/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
