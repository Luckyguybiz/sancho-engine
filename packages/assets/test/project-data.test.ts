// ADR 0009 · the project data a build reads goes into the library, with no path of this machine: the sounds the catalog
// names come along under paths relative to the catalog, other absolute paths are dropped, a wrong sha256 stops the copy,
// and a library without the data shows its gaps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AUDIO_CATALOG, PROJECT_DATA, addProjectData, dataGaps } from '../src/project-data.ts';

function project(): { root: string; lib: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-project-'));
  for (const [from] of PROJECT_DATA) { fs.mkdirSync(path.dirname(path.join(root, from)), { recursive: true }); fs.writeFileSync(path.join(root, from), `{"from":"${from}"}`); }
  const audio = path.join(root, 'library', 'audio');
  fs.mkdirSync(path.join(audio, 'sources', 'kit'), { recursive: true });
  const ogg = Buffer.from('OggS fake sound');
  fs.writeFileSync(path.join(audio, 'sources', 'kit', 'boom.ogg'), ogg);
  fs.writeFileSync(path.join(audio, 'LICENSES.md'), 'CC0');
  const sha = createHash('sha256').update(ogg).digest('hex');
  fs.writeFileSync(path.join(audio, 'sources-catalog.json'), JSON.stringify({
    revision: 'v2', note: path.join(os.homedir(), 'elsewhere', 'notes.md'),
    assets: [{ id: 'boom', path: path.join(audio, 'sources', 'kit', 'boom.ogg'), sha256: sha, license_file: path.join(audio, 'LICENSES.md'), provenance_path: '/Users/someone/Other/provenance/boom.json', title: 'Boom' }],
  }));
  return { root, lib: fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-lib-')) };
}

test('the project data goes into the library without a path of this machine', () => {
  const { root, lib } = project();
  try {
    assert.ok(dataGaps(lib).length >= PROJECT_DATA.length, 'пустая библиотека показывает пробелы');
    const r = addProjectData(lib, root);
    for (const [, to] of PROJECT_DATA) assert.ok(fs.existsSync(path.join(lib, to)), to);
    const cat = JSON.parse(fs.readFileSync(path.join(lib, AUDIO_CATALOG), 'utf8'));
    assert.deepEqual(cat.assets[0], { id: 'boom', path: 'sources/kit/boom.ogg', sha256: cat.assets[0].sha256, license_file: 'LICENSES.md', title: 'Boom' }, 'пути относительно каталога, чужой путь убран');
    assert.equal(cat.note, undefined, 'путь вне папки звуков убран и наверху');
    assert.equal(fs.readFileSync(path.join(lib, 'audio', 'sources', 'kit', 'boom.ogg'), 'utf8'), 'OggS fake sound');
    assert.ok(r.dropped.some((d) => d.includes('provenance_path')) && r.dropped.some((d) => d.includes('catalog.note')));
    assert.ok(!fs.readFileSync(path.join(lib, AUDIO_CATALOG), 'utf8').includes(os.homedir()), 'домашней папки в каталоге нет');
    assert.deepEqual(dataGaps(lib), []);
    fs.rmSync(path.join(lib, 'audio', 'sources', 'kit', 'boom.ogg'));
    assert.ok(dataGaps(lib).some((g) => g.includes('нет файла sources/kit/boom.ogg')), 'пропавший звук это пробел');
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(lib, { recursive: true, force: true }); }
});

test('a sound that does not match its sha256 stops the copy', () => {
  const { root, lib } = project();
  try {
    fs.writeFileSync(path.join(root, 'library', 'audio', 'sources', 'kit', 'boom.ogg'), 'changed');
    assert.throws(() => addProjectData(lib, root), /sha256 path .* не сходится/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(lib, { recursive: true, force: true }); }
});
