// The segments of a film are found again after an edit elsewhere in it (the studio of 25 Nov 2026: the owner sees a
// draft only after its render, and every edit redrew far more than the shot it touched). A shot's key is the same when
// its states differ only in the last bits of their floats (the seconds of a shot counted from another start of it), and
// a cached segment is checked by the count of frames its index names, without decoding it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SceneState } from '@sancho/schema';
import { countFrames } from '@sancho/render/node/encode';
import { hasProgram, runProgram } from '@sancho/platform';
import { framesOf, pageManifest, segmentFrames, shotKey } from '../../packages/backends/own/src/video.ts';

const ffmpeg = hasProgram('ffmpeg') && hasProgram('ffprobe');
const stateAt = (x: number) => ({ t: 0, frame: 0, actors: [{ id: 'a', root: [x, 1, 2] }] }) as unknown as SceneState;

test('a shot keeps its key through float noise and changes it for a real move', () => {
  const noisy = 122 / 30 - 3.5, clean = 107 / 30 - 3;
  assert.notEqual(noisy, clean, 'the two seconds differ in their last bits (the case of the beach)');
  const k = (x: number) => shotKey([stateAt(x)], 'base', 'extra');
  assert.equal(k(noisy), k(clean));
  assert.equal(k(0.1 + 0.2), k(0.3));
  assert.notEqual(k(0.3), k(0.3002), 'a move of two ten-thousandths of a stud is another picture');
});

test('the frames of a segment are read from its index and agree with a decoded count', { skip: ffmpeg ? false : 'нет ffmpeg' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-frames-'));
  try {
    const file = path.join(dir, 'seg.mp4');
    runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=64x36:rate=30', '-frames:v', '37', '-pix_fmt', 'yuv420p', file]);
    assert.equal(framesOf(file), 37);
    assert.equal(framesOf(file), countFrames(file));
    // a segment's count is kept beside it after the first look and read from there
    assert.equal(segmentFrames(file), 37);
    assert.equal(fs.readFileSync(file.replace(/[.]mp4$/, '.frames'), 'utf8'), '37');
    fs.writeFileSync(file.replace(/[.]mp4$/, '.frames'), '36');
    assert.equal(segmentFrames(file), 36, 'the count beside a segment is trusted while it is not older than the segment');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a library built again for a pose or a grip keeps the key of the render page; a new picture changes it', () => {
  const entry = (path: string, sha: string) => ({ path, sha256: sha, bytes: 1, kind: 'x' });
  const lib = (poses: string, metrics: string, image: string) => JSON.stringify({ version: 1, created: 'c', entries: [entry('poses/blocky-poses.json', poses), entry('props/metrics.json', metrics), entry('images/a.png', image), entry('props/chair.json', 'p')] });
  assert.equal(pageManifest(lib('1', '1', 'i')), pageManifest(lib('2', '3', 'i')));
  assert.notEqual(pageManifest(lib('1', '1', 'i')), pageManifest(lib('1', '1', 'j')));
  assert.equal(pageManifest('not json'), 'not json');
});
