// audit K1, DEFECTS E6 and B1: a finished build becomes a release only with every frame recorded, every gate passed
// and not as a draft; the gate report names the hash of the file it judged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseBlocked } from '../../packages/pipeline/src/build.ts';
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
