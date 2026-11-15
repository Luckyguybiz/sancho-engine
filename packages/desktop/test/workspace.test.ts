// Working folder of the program: layout, refusal of a foreign folder, library installed only whole and only from an
// archive whose manifest matches its name (DEFECTS E2), episodes imported without renders and without touching the
// source, a second import copies nothing.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { zip } from '@sancho/assets/pack';
import { findEpisodes, importEpisodes, importPreview, initWorkspace, installLibrary, LAYOUT, workspaceState } from '../src/workspace.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-ws-test-'));
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** A tiny library archive: files plus a manifest of them; name carries the manifest hash unless told otherwise. */
function libraryZip(dir: string, o: { badHash?: boolean; corrupt?: boolean } = {}): string {
  const files = [{ name: 'zones/a.json', data: Buffer.from('{"id":"a"}') }, { name: 'library.json', data: Buffer.from('{}') }];
  const manifest = Buffer.from(JSON.stringify({ entries: files.map((f) => ({ path: f.name, bytes: f.data.length, sha256: sha(f.data) })) }));
  const inZip = o.corrupt ? [{ name: 'zones/a.json', data: Buffer.from('{"id":"b"}') }, files[1]] : files;
  const hash = o.badHash ? '000000000000' : sha(manifest).slice(0, 12);
  const f = path.join(dir, `sancho-assets-${hash}.zip`);
  fs.writeFileSync(f, zip([...inZip, { name: 'manifest.json', data: manifest }]));
  return f;
}

test('a working folder gets its layout once and refuses a folder that holds something else', () => {
  const d = tmp();
  try {
    const ws = path.join(d, 'Sancho Engine');
    const s = initWorkspace(ws);
    assert.equal(s.ok, true, s.problems.join('; '));
    for (const x of LAYOUT) assert.ok(fs.statSync(path.join(ws, x)).isDirectory());
    const marker = fs.readFileSync(path.join(ws, 'workspace.json'), 'utf8');
    initWorkspace(ws);
    assert.equal(fs.readFileSync(path.join(ws, 'workspace.json'), 'utf8'), marker, 'повторная разметка не трогает workspace.json');
    const foreign = path.join(d, 'photos');
    fs.mkdirSync(foreign);
    fs.writeFileSync(path.join(foreign, 'IMG_1.jpg'), 'x');
    assert.throws(() => initWorkspace(foreign), /уже лежит другое/);
    fs.writeFileSync(path.join(d, 'file'), 'x');
    assert.throws(() => initWorkspace(path.join(d, 'file')), /это файл/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the library goes in only whole: hash in the name, every file against the manifest, the old one kept on error', () => {
  const d = tmp();
  try {
    const ws = path.join(d, 'ws');
    initWorkspace(ws);
    const good = libraryZip(d);
    const r = installLibrary(ws, good);
    assert.equal(r.installed, true);
    assert.deepEqual(r.problems, []);
    assert.equal(r.hash, /sancho-assets-(\w+)\.zip/.exec(good)![1]);
    const before = fs.readFileSync(path.join(ws, 'library', 'zones', 'a.json'), 'utf8');

    const other = path.join(d, 'other');
    fs.mkdirSync(other);
    assert.throws(() => installLibrary(ws, libraryZip(other, { badHash: true })), /подменён или переименован/);
    fs.rmSync(other, { recursive: true }); fs.mkdirSync(other);
    assert.throws(() => installLibrary(ws, libraryZip(other, { corrupt: true })), /не сходится с манифестом/);
    assert.throws(() => installLibrary(ws, path.join(d, 'library.zip')), /имя архива библиотеки/);
    assert.equal(fs.readFileSync(path.join(ws, 'library', 'zones', 'a.json'), 'utf8'), before, 'старая библиотека осталась');
    assert.deepEqual(fs.readdirSync(ws).filter((n) => n.startsWith('library.')), [], 'не осталось временных папок');
    assert.equal(workspaceState(ws).library.installed, true);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('import takes documents and sound of episodes, not renders, keeps the source untouched and is idempotent', () => {
  const d = tmp();
  try {
    const prod = path.join(d, 'production');
    const put = (rel: string, data: string | Buffer) => { const f = path.join(prod, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
    put('price-009/episode.json', '{}');
    put('price-009/shots/full.json', '{"shots":[]}');
    put('price-009/audio/voice.wav', Buffer.alloc(1000));
    put('price-009/build/picture.mp4', Buffer.alloc(5000));
    put('price-009/release/final.mp4', Buffer.alloc(5000));
    put('price-009/story/notes.md', '# заметки');
    put('scripts-2026-11-13/granny-loud/script.json', '{}');
    put('scripts-2026-11-13/granny-loud/engine/draft-v1/a.mp4', Buffer.alloc(100));
    put('scripts-2026-11-13/granny-loud/engine/look/own-look-v2.cube', 'LUT_3D_SIZE 2');
    put('scripts-2026-11-13/granny-loud/engine/look/own-look-v2-sheet.jpg', Buffer.alloc(100));
    // a raw take of the voice: the voice step counts a block as recorded by it (E31)
    put('scripts-2026-11-13/granny-loud/engine/voice-ep/audio/voice/raw/en-A-ah5f8066ba.pcm', Buffer.alloc(300));
    put('scripts-2026-11-13/granny-loud/engine/build-director/gates-1.json', '{}');
    put('scripts-2026-11-13/README.md', 'партия');
    put('_rejected/old/script.json', '{}');
    put('not-an-episode/readme.txt', 'x');
    const snapshot = () => JSON.stringify(fs.readdirSync(prod, { recursive: true }).sort());
    const was = snapshot();

    assert.deepEqual(findEpisodes(prod), ['price-009', 'scripts-2026-11-13/granny-loud']);
    const ws = path.join(d, 'ws');
    initWorkspace(ws);
    // what the import would bring, before anything is copied: the user picks the episodes
    assert.deepEqual(importPreview(prod, ws), [{ episode: 'price-009', files: 4, bytes: 2 + 12 + 1000 + Buffer.byteLength('# заметки'), here: false }, { episode: 'scripts-2026-11-13/granny-loud', files: 3, bytes: 2 + Buffer.byteLength('LUT_3D_SIZE 2') + 300, here: false }]);
    const r = importEpisodes(prod, ws);
    assert.deepEqual(importPreview(prod, ws).map((c) => c.here), [true, true]);
    assert.deepEqual(r.episodes, ['price-009', 'scripts-2026-11-13/granny-loud']);
    const e = path.join(ws, 'episodes');
    for (const f of ['price-009/episode.json', 'price-009/shots/full.json', 'price-009/audio/voice.wav', 'price-009/story/notes.md', 'scripts-2026-11-13/granny-loud/script.json', 'scripts-2026-11-13/granny-loud/engine/look/own-look-v2.cube', 'scripts-2026-11-13/granny-loud/engine/voice-ep/audio/voice/raw/en-A-ah5f8066ba.pcm'])
      assert.ok(fs.existsSync(path.join(e, f)), f);
    for (const f of ['price-009/build', 'price-009/release', 'scripts-2026-11-13/granny-loud/engine/draft-v1', 'scripts-2026-11-13/granny-loud/engine/build-director', 'scripts-2026-11-13/granny-loud/engine/look/own-look-v2-sheet.jpg'])
      assert.ok(!fs.existsSync(path.join(e, f)), f);
    assert.equal(r.files, 7);
    assert.equal(snapshot(), was, 'источник не тронут');
    assert.equal(workspaceState(ws).episodes, 2);

    const again = importEpisodes(prod, ws);
    assert.equal(again.files, 0);
    assert.equal(again.unchanged, 7);
    assert.throws(() => importEpisodes(prod, ws, ['not-an-episode']), /не папка эпизода/);
    assert.throws(() => importEpisodes(d, path.join(d, 'inner')), /внутри папки/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
