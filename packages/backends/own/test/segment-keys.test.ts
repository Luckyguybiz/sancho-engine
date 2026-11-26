// The key of a segment and the accepted gaps of a plan (26 Nov 2026): a plan's list names the misses of the standard it
// explains beside the gaps a page can raise; every new one of the first kind changed the key of every shot of the plan
// and the whole part was drawn again. The key takes the page's gaps alone, and a segment kept under the key of the
// whole list is taken over without a render.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SceneState } from '@sancho/schema';
import { adoptSegment, pageGaps, shotKey, shotKeys } from '../src/video.ts';

const states = (n: number): SceneState[] => Array.from({ length: n }, (_, i) => ({ t: i / 30, zone: 'z', actors: [], props: [], labels: [] }) as unknown as SceneState);

test('the keys of a shot for several texts in one pass are the keys each text has alone', () => {
  const s = states(5);
  const [a, b] = shotKeys(s, 'base', ['1280x720|30|draft', '1280x720|30|draft|ground JJ|{}']);
  assert.equal(a, shotKey(s, 'base', '1280x720|30|draft'));
  assert.equal(b, shotKey(s, 'base', '1280x720|30|draft|ground JJ|{}'));
  assert.notEqual(a, b);
  assert.notEqual(a, shotKey(states(6), 'base', '1280x720|30|draft'));
});

test('the gaps a page can raise stay, the misses of the standard a plan explains do not enter the key', () => {
  assert.deepEqual(pageGaps(['frozen JJP', 'ground JJ', 'wall MIK', 'empty', 'slide JJ', 'mesh wh:bucket', 'idle SIS', 'image rbxassetid://1', 'prop wh:crab', 'groundless X']),
    ['ground JJ', 'mesh wh:bucket', 'image rbxassetid://1', 'prop wh:crab']);
  assert.deepEqual(pageGaps([]), []);
});

test('a segment kept under the key of the whole list is taken over under the new key without a render', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'segkeys-'));
  try {
    fs.writeFileSync(path.join(dir, 'old.mp4'), 'the picture');
    fs.writeFileSync(path.join(dir, 'old.frames'), '48');
    assert.equal(adoptSegment(dir, 'new', 'old'), true);
    assert.equal(fs.readFileSync(path.join(dir, 'new.mp4'), 'utf8'), 'the picture');
    assert.equal(fs.readFileSync(path.join(dir, 'new.frames'), 'utf8'), '48');
    assert.equal(fs.existsSync(path.join(dir, 'old.mp4')), true, 'the older name stays: another tree of the engine finds it');
    // a segment already under the new key is left as it is
    fs.writeFileSync(path.join(dir, 'kept.mp4'), 'mine');
    assert.equal(adoptSegment(dir, 'kept', 'old'), true);
    assert.equal(fs.readFileSync(path.join(dir, 'kept.mp4'), 'utf8'), 'mine');
    // nothing under either key: to be drawn
    assert.equal(adoptSegment(dir, 'none', 'gone'), false);
    assert.equal(fs.existsSync(path.join(dir, 'none.mp4')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
