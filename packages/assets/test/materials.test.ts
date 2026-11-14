// Material samples: a capture of a fixed number of studs is made seamless when it repeats (the grass of an 8-stud
// capture showed lines at every tile), its middle stays the capture; a capture of a few materials keeps the others in
// the index.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodePng } from '../src/png.ts';
import { importMaterials, makeSeamless } from '../src/import-studio.ts';

function noise(W: number, H: number, seed = 1): Uint8Array {
  const d = new Uint8Array(W * H * 3);
  let s = seed;
  for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = s % 256; }
  return d;
}
const at = (d: Uint8Array, W: number, x: number, y: number, c: number) => d[(y * W + x) * 3 + c];
const colDiff = (d: Uint8Array, W: number, H: number, a: number, b: number) => { let s = 0; for (let y = 0; y < H; y++) for (let c = 0; c < 3; c++) s += Math.abs(at(d, W, a, y, c) - at(d, W, b, y, c)); return s / (H * 3); };

test('a seamless tile: its edges meet when it repeats, its middle is the capture', () => {
  const W = 64, H = 64, d = noise(W, H), s = makeSeamless(d, W, H);
  // noise has no seam to keep: across the wrap the result is as continuous as the shifted copy's neighbours
  assert.ok(colDiff(s, W, H, W - 1, 0) <= colDiff(d, W, H, W / 2 - 1, W / 2) + 1, `шов ${colDiff(s, W, H, W - 1, 0).toFixed(1)}`);
  assert.ok(Math.abs(at(s, W, 32, 32, 0) - at(d, W, 32, 32, 0)) <= 1, 'середина это сам снимок');
});

test('a capture of a few materials keeps the others in the index and records its own studs', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-mat-lib-')), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-mat-'));
  try {
    fs.mkdirSync(path.join(lib, 'materials'), { recursive: true });
    fs.writeFileSync(path.join(lib, 'materials', 'index.json'), JSON.stringify({ Brick: { studs: 16 }, Grass: { studs: 16 } }));
    const W = 32, png = (v: number) => encodePng({ width: W, height: W, channels: 3, data: new Uint8Array(W * W * 3).fill(v) });
    fs.writeFileSync(path.join(dir, 'SmoothPlastic.png'), png(200));
    fs.writeFileSync(path.join(dir, 'Grass.png'), png(100));
    fs.writeFileSync(path.join(dir, 'materials.json'), JSON.stringify({ studs: 8, px: W }));
    assert.deepEqual(importMaterials(lib, dir), ['Grass']);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(lib, 'materials', 'index.json'), 'utf8')), { Brick: { studs: 16 }, Grass: { studs: 8 } });
  } finally { fs.rmSync(lib, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); }
});
