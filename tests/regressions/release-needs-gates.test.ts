// audit K1, DEFECTS E6 and B1: a finished build becomes a release only with every frame recorded, every gate passed
// and not as a draft; the gate report names the hash of the file it judged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { releaseBlocked, releaseSidecars, acceptFindings } from '../../packages/pipeline/src/build.ts';
import { finalFindings } from '../../packages/pipeline/src/media.ts';

test('no release without passed gates, with lost frames, or for a draft', () => {
  assert.equal(releaseBlocked({ draft: false, lost: [], pass: true, counts: {} }), null);
  assert.match(releaseBlocked({ draft: false, lost: [], pass: false, counts: { '5.1': 3 } }) as string, /ворота не пройдены: 5\.1 3/);
  assert.match(releaseBlocked({ draft: false, lost: [984], pass: true, counts: {} }) as string, /потеряно кадров 1/);
  assert.equal(releaseBlocked({ draft: true, lost: [], pass: true, counts: {} }), 'черновик');
  // a departure from the channel rule (the voice of granny-loud) waits for Nikita's word: a draft builds, a release does not
  assert.match(releaseBlocked({ draft: false, lost: [], pass: true, counts: {}, needsWord: ['голос эпизода: stability 0.38'] }) as string, /нужно слово Никиты: голос эпизода/);
  assert.equal(releaseBlocked({ draft: true, lost: [], pass: true, counts: {}, needsWord: ['голос'] }), 'черновик');
});

test('the finished file: frames, size, sound as long as the picture, loudness and peak', () => {
  const ok = { frames: 2100, width: 1080, height: 1920, fps: 30, videoS: 70, audioS: 70 };
  assert.deepEqual(finalFindings(ok, { frames: 2100, fps: 30 }, { lufs: -15.1, tp: -1.4 }), []);
  const req = (f: { requirement: string }[]) => f.map((x) => x.requirement).sort();
  assert.deepEqual(req(finalFindings({ ...ok, frames: 2094 }, { frames: 2100, fps: 30 }, null)), ['6.1']);
  assert.deepEqual(req(finalFindings({ ...ok, audioS: 69.8 }, { frames: 2100, fps: 30 }, null)), ['3.7']);
  assert.deepEqual(req(finalFindings({ ...ok, audioS: null }, { frames: 2100, fps: 30 }, null)), ['3.7']);
  assert.deepEqual(req(finalFindings(ok, { frames: 2100, fps: 30 }, { lufs: -18, tp: -0.2 })), ['3.5', '3.5']);
});

// Coordinator, 15 Nov: the publish plan takes only a release whose gates passed; a release is made exactly when the gates
// and the acceptance next to the reference are clean, and beside it lie the gate report that passed those bytes and its
// sha256.
test('a release only with clean gates and acceptance; beside it its sha256 and the report that passed it', () => {
  // a corridor of the acceptance missed is an error of 1.2, so the release waits
  const acc = acceptFindings({ checks: [{ key: 'cuts_per_min', name: 'склеек в минуту', ref: 63.8, ours: 76.6, rule: 'в пределах 20%', pass: false }] });
  assert.ok(acc.some((f) => f.severity === 'error' && f.requirement === '1.2'));
  assert.match(String(releaseBlocked({ draft: false, lost: [], pass: false, counts: { '1.2': 1 } })), /ворота не пройдены: 1\.2 1/);
  assert.equal(releaseBlocked({ draft: false, lost: [], pass: true, counts: {} }), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
  try {
    const file = path.join(dir, 'granny-v1.mp4');
    fs.writeFileSync(file, 'the final');
    const sha = crypto.createHash('sha256').update('the final').digest('hex');
    const report = path.join(dir, 'gates.json');
    fs.writeFileSync(report, JSON.stringify({ sha256: sha, pass: true, range: { shots: null } }));
    const side = releaseSidecars(file, report, sha);
    assert.equal(fs.readFileSync(side.sha256, 'utf8'), `${sha}  granny-v1.mp4\n`);
    assert.equal(JSON.parse(fs.readFileSync(side.gates, 'utf8')).sha256, sha);
    // a report that did not pass the file, or passed only a range of shots, never stands beside a release
    fs.writeFileSync(report, JSON.stringify({ sha256: sha, pass: false }));
    assert.throws(() => releaseSidecars(file, report, sha), /не пропускает этот файл целиком/);
    fs.writeFileSync(report, JSON.stringify({ sha256: sha, pass: true, range: { shots: [1, 12] } }));
    assert.throws(() => releaseSidecars(file, report, sha), /не пропускает/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
