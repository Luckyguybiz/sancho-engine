// DEFECTS E2 · audit K3: a stage output counts only with its manifest (same key, same size and hash). A crash in the
// middle of a write, a file without a manifest (the broken mp4 of 13 Nov) or one made for another key is made again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runStage, stageDone, manifestPath } from '../../packages/pipeline/src/stage.ts';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'stage-'));

test('a crash in the middle of a stage leaves nothing that counts as done', () => {
  const d = tmpDir(), out = path.join(d, 'picture.mp4');
  assert.throws(() => runStage('picture', 'k1', out, (tmp) => { fs.writeFileSync(tmp, 'half a file'); throw new Error('machine stopped'); }), /machine stopped/);
  assert.equal(fs.existsSync(out), false);
  assert.equal(stageDone(out, 'k1'), null);
  let made = 0;
  const r = runStage('picture', 'k1', out, (tmp) => { made++; fs.writeFileSync(tmp, 'whole file'); return { frames: 3 }; });
  assert.equal(made, 1); assert.equal(r.cached, false);
  assert.equal(fs.readFileSync(out, 'utf8'), 'whole file');
  assert.equal(runStage('picture', 'k1', out, () => { made++; return {}; }).cached, true);
  assert.equal(made, 1);
});

test('a file without a manifest, with another key, or changed after it was made is made again', () => {
  const d = tmpDir(), out = path.join(d, 'final.mp4');
  fs.writeFileSync(out, 'left by an old run'); // no manifest: the broken mp4 of 13 Nov
  let made = 0;
  const make = (tmp: string) => { made++; fs.writeFileSync(tmp, `made ${made}`); return {}; };
  runStage('finish', 'k1', out, make);
  assert.equal(made, 1);
  runStage('finish', 'k2', out, make); // the key changed (a source, a sound file, the LUT)
  assert.equal(made, 2);
  fs.appendFileSync(out, 'damage'); // the file changed under its manifest
  runStage('finish', 'k2', out, make);
  assert.equal(made, 3);
  assert.equal(JSON.parse(fs.readFileSync(manifestPath(out), 'utf8')).key, 'k2');
});
