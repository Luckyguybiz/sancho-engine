// Audit K-4 (15 Nov): on a clean install the build wrote only a note without the reference video, and the transcripts of
// the reference videos came from .cache/refs of the source tree only: the acceptance 1.2 and the originality check 2.5
// did not run and the journal stayed green. The reference (refs/reference.mp4) and the transcripts (refs/transcripts)
// come from the asset library first, a source tree falls back to the project; without them a release is refused (an
// error) and a draft carries a note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { referenceVideo, loadRefTranscripts, referenceFinding, transcriptsFinding, REF_LIBRARY } from '@sancho/pipeline';

const withLibrary = (fill: (lib: string) => void, run: () => void) => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-refs-'));
  const was = process.env.SANCHO_LIBRARY;
  process.env.SANCHO_LIBRARY = lib;
  try { fill(lib); run(); } finally {
    if (was === undefined) delete process.env.SANCHO_LIBRARY; else process.env.SANCHO_LIBRARY = was;
    fs.rmSync(lib, { recursive: true, force: true });
  }
};

test('the reference and the transcripts come from the asset library first', () => {
  withLibrary((lib) => {
    fs.mkdirSync(path.join(lib, REF_LIBRARY.transcripts), { recursive: true });
    fs.writeFileSync(path.join(lib, REF_LIBRARY.video), 'mp4');
    fs.writeFileSync(path.join(lib, REF_LIBRARY.transcripts, 'gneef.json'), JSON.stringify({ id: 'gneef', words: ['hi'] }));
  }, () => {
    assert.equal(referenceVideo('/nowhere'), path.join(process.env.SANCHO_LIBRARY!, REF_LIBRARY.video));
    assert.deepEqual(loadRefTranscripts().map((t) => (t as { id: string }).id), ['gneef']);
  });
});

test('without a reference or transcripts a release is refused, a draft carries a note', () => {
  assert.equal(referenceFinding(true).severity, 'error');
  assert.equal(referenceFinding(true).requirement, '1.2');
  assert.match(referenceFinding(true).text, /нет референса для приёмки/);
  assert.equal(referenceFinding(false).severity, 'warning');
  assert.equal(transcriptsFinding(true).severity, 'error');
  assert.equal(transcriptsFinding(true).requirement, '2.5');
  assert.equal(transcriptsFinding(false).severity, 'warning');
});
