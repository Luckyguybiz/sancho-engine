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

test('the episode look comes from the episode folder, else from the library luts by its name, the sum checked either way', async () => {
  const { episodeLook } = await import('@sancho/pipeline');
  const crypto = await import('node:crypto');
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
  const ep = fs.mkdtempSync(path.join(os.tmpdir(), 'ep-'));
  const was = process.env.SANCHO_LIBRARY;
  process.env.SANCHO_LIBRARY = lib;
  const cube = 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n';
  const sha256 = crypto.createHash('sha256').update(cube).digest('hex');
  const L = (s = sha256) => ({ script: { look: { lut: 'engine/look/own-look-v2.cube', sha256: s } }, scriptPath: path.join(ep, 'script.json') }) as never;
  try {
    assert.throws(() => episodeLook(L()), /вид эпизода: нет .*engine[\\/]look[\\/]own-look-v2\.cube.* ни .*luts[\\/]own-look-v2\.cube/);
    fs.mkdirSync(path.join(lib, 'luts'), { recursive: true });
    fs.writeFileSync(path.join(lib, 'luts/own-look-v2.cube'), cube);
    assert.equal(episodeLook(L()), path.join(lib, 'luts/own-look-v2.cube'), 'the installed program: the library');
    assert.throws(() => episodeLook(L('0'.repeat(64))), /сумма own-look-v2\.cube не совпадает/);
    fs.mkdirSync(path.join(ep, 'engine/look'), { recursive: true });
    fs.writeFileSync(path.join(ep, 'engine/look/own-look-v2.cube'), cube);
    assert.equal(episodeLook(L()), path.join(ep, 'engine/look/own-look-v2.cube'), 'the episode folder wins');
  } finally {
    if (was === undefined) delete process.env.SANCHO_LIBRARY; else process.env.SANCHO_LIBRARY = was;
    fs.rmSync(lib, { recursive: true, force: true }); fs.rmSync(ep, { recursive: true, force: true });
  }
});
