// DEFECTS E19 (desktop, 14 Nov): the installed program has its working folder and the asset library, nothing of the
// project. Every data file a build reads is taken from the library first; a source tree falls back to the project folder;
// with neither, a 4.2 error names both. The shot rules and the caption font come with the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataFile, DATA_FILES, SHOT_RULES_FILE, CAPTION_FONT } from '@sancho/pipeline';

test('a data file comes from the library first, then the project, else a 4.2 error naming both', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'proj-'));
  const was = process.env.SANCHO_LIBRARY;
  process.env.SANCHO_LIBRARY = lib;
  try {
    fs.mkdirSync(path.join(proj, 'library/cast'), { recursive: true });
    fs.writeFileSync(path.join(proj, DATA_FILES.emotions[1]), '{}');
    assert.equal(dataFile('emotions', proj), path.join(proj, DATA_FILES.emotions[1]), 'a source tree: the project');
    fs.mkdirSync(path.join(lib, 'cast'), { recursive: true });
    fs.writeFileSync(path.join(lib, DATA_FILES.emotions[0]), '{}');
    assert.equal(dataFile('emotions', proj), path.join(lib, DATA_FILES.emotions[0]), 'the library wins');
    assert.throws(() => dataFile('facesExtra', proj), /4\.2: нет данных facesExtra: ни .* в библиотеке ассетов, ни /);
  } finally {
    if (was === undefined) delete process.env.SANCHO_LIBRARY; else process.env.SANCHO_LIBRARY = was;
    fs.rmSync(lib, { recursive: true, force: true }); fs.rmSync(proj, { recursive: true, force: true });
  }
});

test('the shot rules and the caption font are files of the code', () => {
  const R = JSON.parse(fs.readFileSync(SHOT_RULES_FILE, 'utf8'));
  for (const k of ['camera', 'emo', 'words', 'frame', 'hook']) assert.ok(k in R, k);
  assert.ok(fs.statSync(CAPTION_FONT).size > 100_000);
});
