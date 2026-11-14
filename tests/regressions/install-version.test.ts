// DEFECTS E12 · machines used to run different engine versions: the self-test (install.sh, install.ps1) names the code
// version and commit, from Git in a checkout and from the VERSION stamp in a release archive, and refuses an asset
// library other than the one this code was made with (packages/assets/library.lock.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { libraryHash, lockedLibrary } from '@sancho/assets/pack';
import { codeVersion } from '@sancho/render/node/selftest';

test('the commit comes from Git in a checkout and from the VERSION stamp in an archive', () => {
  const here = codeVersion();
  assert.match(here.commit ?? '', /^[0-9a-f]{7,}$/);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-version-'));
  try {
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ version: '0.3.0' }));
    fs.writeFileSync(path.join(d, 'VERSION'), 'abc1234 2026-11-14T18:00:00+03:00\n');
    assert.deepEqual(codeVersion(d), { version: '0.3.0', commit: 'abc1234' });
    fs.writeFileSync(path.join(d, 'VERSION'), '$Format:%h %cI$\n');
    assert.deepEqual(codeVersion(d), { version: '0.3.0', commit: null }, 'штамп без подстановки: версия неизвестна');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the release stamp is filled by git archive', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  assert.match(fs.readFileSync(path.join(root, '.gitattributes'), 'utf8'), /^VERSION export-subst$/m);
  assert.match(fs.readFileSync(path.join(root, 'VERSION'), 'utf8'), /^\$Format:%h %cI\$$/m);
});

const lib = path.resolve(import.meta.dirname, '../../.cache/library');
const haveLib = fs.existsSync(path.join(lib, 'manifest.json'));
if (!haveLib && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: the asset library is installed', () => assert.fail('нет .cache/library'));

test('the library on this machine is the one the code is locked to', { skip: haveLib ? false : 'нет библиотеки (.cache/library)' }, () => {
  assert.equal(libraryHash(lib), lockedLibrary(), 'библиотека изменилась: node packages/assets/src/pack.ts lock .cache/library и закоммить замок');
});
