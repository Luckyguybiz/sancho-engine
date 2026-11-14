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

test('acceptance SSIM at 135 x 240: brick phase does not count, a moved silhouette does', async () => {
  const { acceptanceSsim, ssim: full } = await import('../src/image/ssim.ts');
  const W = 1080, H = 1920;
  const make = (phase: number, boxX: number) => {
    const data = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const brick = (Math.floor((x + phase) / 6) + Math.floor(y / 3)) % 2 ? 150 : 110; // fine pattern, 6 px bricks
      const inBox = x > boxX && x < boxX + 300 && y > 700 && y < 1400;
      const v = inBox ? 30 : brick;
      data.set([v, v, v], (y * W + x) * 3);
    }
    return { width: W, height: H, channels: 3, data } as Image;
  };
  const a = make(0, 300), shifted = make(3, 300), moved = make(0, 520);
  assert.equal(acceptanceSsim(a, a), 1);
  assert.ok(full(a, shifted).ssim < 0.5, 'полный кадр видит фазу узора');
  assert.ok(acceptanceSsim(a, shifted) > 0.95, `фаза узора на 135x240: ${acceptanceSsim(a, shifted)}`);
  assert.ok(acceptanceSsim(a, moved) < 0.9, `сдвиг силуэта: ${acceptanceSsim(a, moved)}`);
});
