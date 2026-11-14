// Region statistics: mean colour, luma, contrast and saturation of a band of an image, and the gain that brings one
// to another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareStats, regionStats } from '../src/image/stats.ts';

const img = (w: number, h: number, f: (x: number, y: number) => [number, number, number]) => {
  const data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 3);
  return { width: w, height: h, channels: 3 as const, data };
};

test('a flat band has its colour, no contrast; a checker has contrast; a grey has no saturation', () => {
  const two = img(10, 10, (_, y) => (y < 6 ? [200, 200, 200] : [40, 120, 20]));
  const top = regionStats(two, 0, 0.6), bottom = regionStats(two, 0.6, 1);
  assert.deepEqual(top.mean, [200, 200, 200]);
  assert.equal(top.contrast, 0);
  assert.equal(top.saturation, 0);
  assert.deepEqual(bottom.mean, [40, 120, 20]);
  assert.ok(bottom.saturation > 80);
  const checker = regionStats(img(8, 8, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0])));
  assert.ok(Math.abs(checker.contrast - 127.5) < 0.1);
});

test('the gain per channel brings the own mean to the reference', () => {
  const own = regionStats(img(4, 4, () => [50, 100, 25])), ref = regionStats(img(4, 4, () => [75, 110, 50]));
  const d = compareStats(own, ref);
  assert.deepEqual(d.gain, [1.5, 1.1, 2]);
  assert.ok(d.luma < 0);
});
