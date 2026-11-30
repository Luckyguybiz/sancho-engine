// 6.1: lost frames are recorded again only in their shots and spliced frame for frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lostFrames, repairRanges, frameMap, repairDriver } from '../src/index.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));

test('lost frames become whole shots, merged, in one frame map', () => {
  const arrival = Array.from({ length: 100 }, (_, f) => [f, f / 30] as [number, number]).filter(([f]) => ![12, 13, 40, 99].includes(f));
  const lost = lostFrames(arrival, 100);
  assert.deepEqual(lost, [12, 13, 40, 99]);
  const shots = [{ t0: 0, t1: 0.5 }, { t0: 0.5, t1: 1.2 }, { t0: 1.2, t1: 1.5 }, { t0: 1.5, t1: 100 / 30 }];
  // shots by frames: 1 is 0..14, 2 is 15..35, 3 is 36..44, 4 is 45..99; shots 3 and 4 touch and merge
  assert.deepEqual(repairRanges([12, 13], shots, 30, 100), [[0, 14]]); // shot 1 is frames 0..14
  assert.deepEqual(repairRanges([40], shots, 30, 100), [[36, 44]]);
  assert.deepEqual(repairRanges([40, 99], shots, 30, 100), [[36, 99]]);
  assert.deepEqual(frameMap([[3, 5], [9, 9]]), [3, 4, 5, 9]);
  const lua = repairDriver([3, 4, 5, 9], 30);
  assert.ok(lua.includes('local M = {3,4,5,9}') && lua.includes('duration = #M / 30') && lua.includes('M[i + 1] / 30'));
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
// (on Windows the program is `python`; `python3` there is the shop's stub that prints one word and fails)
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
test('splice puts the re-recorded frames in their places and keeps the rest', { skip: !hasFfmpeg && 'no ffmpeg' }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'splice-'));
  const W = 64, H = 64, size = W * H * 3 / 2;
  const make = (file: string, levels: number[]) => {
    const raw = Buffer.alloc(size * levels.length);
    levels.forEach((v, i) => { raw.fill(v, i * size, i * size + W * H); raw.fill(128, i * size + W * H, (i + 1) * size); });
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${W}x${H}`, '-r', '30', '-i', '-', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p', file], { input: raw });
  };
  make(path.join(d, 'pic.mp4'), Array.from({ length: 20 }, (_, i) => 20 + i * 5));   // frame i: level 20 + 5 i
  make(path.join(d, 'rep.mp4'), [250, 240, 230, 220]);                              // re-recorded frames 6, 7, 8, 15
  fs.writeFileSync(path.join(d, 'map.json'), JSON.stringify({ frames: [6, 7, 8, 15], use: [0, 1, 3] })); // frame 8 was lost again
  const r = JSON.parse(execFileSync(PYTHON, [path.join(HERE, '../tools/splice.py'), path.join(d, 'pic.mp4'), path.join(d, 'rep.mp4'), path.join(d, 'map.json'), path.join(d, 'out.mp4'), '--crf', '0'], { encoding: 'utf8' }));
  assert.equal(r.frames, 20);
  assert.deepEqual(r.replaced, [6, 7, 15]);
  const out = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', path.join(d, 'out.mp4'), '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], { maxBuffer: 1 << 26 });
  const level = (i: number) => out[i * size + (W * H) / 2];
  assert.equal(out.length, 20 * size);
  for (const [f, v] of [[5, 45], [6, 250], [7, 240], [8, 60], [15, 220], [19, 115]]) assert.ok(Math.abs(level(f) - v) <= 2, `frame ${f}: ${level(f)} vs ${v}`);
  fs.rmSync(d, { recursive: true });
});
