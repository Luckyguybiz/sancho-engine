import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Image } from '@sancho/assets/png';
import { downscale, regionMean, sideBySide, ssim } from '../src/image/ssim.ts';

function pattern(w: number, h: number, shift = 0, noise = 0): Image {
  const data = new Uint8Array(w * h * 3);
  let s = 12345;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    s = (s * 1103515245 + 12345) >>> 0;
    const v = 128 + 90 * Math.sin((x + shift) / 7) * Math.cos(y / 11) + (noise ? ((s >>> 16) % (2 * noise)) - noise : 0);
    const i = (y * w + x) * 3;
    data[i] = data[i + 1] = data[i + 2] = Math.max(0, Math.min(255, Math.round(v)));
  }
  return { width: w, height: h, channels: 3, data };
}

test('SSIM of an image with itself is 1', () => {
  const a = pattern(64, 48);
  assert.ok(Math.abs(ssim(a, a).ssim - 1) < 1e-9);
});

test('SSIM drops with noise and with a shift, more for more damage', () => {
  const a = pattern(96, 64);
  const n1 = ssim(a, pattern(96, 64, 0, 10)).ssim, n2 = ssim(a, pattern(96, 64, 0, 40)).ssim;
  assert.ok(n1 < 1 && n2 < n1, `${n1} ${n2}`);
  assert.ok(ssim(a, pattern(96, 64, 6)).ssim < 0.9);
});

test('regions, downscale and side by side keep sizes', () => {
  const a = pattern(40, 30);
  const r = ssim(a, a);
  assert.ok(Math.abs(regionMean(r, 0, 0, 0.5, 0.5) - 1) < 1e-9);
  const d = downscale(a, 2);
  assert.equal(d.width, 20); assert.equal(d.height, 15);
  const s = sideBySide(a, a, 4);
  assert.equal(s.width, 84); assert.equal(s.height, 30);
});
