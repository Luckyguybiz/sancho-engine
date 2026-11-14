// Audit К2, DEFECTS E13 · the own renderer's segment cache: the key changes with Chrome, ffmpeg, the encoder settings and
// the library manifest, a library without a manifest is refused, and segments of different encoders never join by
// stream copy (VideoToolbox next to NVENC used to be possible).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rendererKey, rendererSources } from '@sancho/backend-own/video';
import { concat } from '@sancho/render/node/encode';
import { hasProgram, programPath } from '@sancho/platform';

const lib = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-key-'));
  fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify({ version: 1, entries: { 'a.json': { sha256: 'x' } } }));
  return d;
};

test('the segment key follows Chrome, ffmpeg, the encoder and the library manifest', () => {
  const d = lib();
  try {
    const v = { browser: 'HeadlessChrome/157.0.1', ffmpeg: 'ffmpeg version 8.0', encoder: '-c:v h264_videotoolbox -b:v 12M', three: '0.187.0' };
    const k = rendererKey(d, v);
    assert.equal(rendererKey(d, v), k, 'тот же вход, тот же ключ');
    assert.notEqual(rendererKey(d, { ...v, browser: 'HeadlessChrome/158.0.1' }), k, 'Chrome');
    assert.notEqual(rendererKey(d, { ...v, ffmpeg: 'ffmpeg version 8.1' }), k, 'ffmpeg');
    assert.notEqual(rendererKey(d, { ...v, encoder: '-c:v h264_nvenc -preset p5' }), k, 'кодек');
    assert.notEqual(rendererKey(d, { ...v, three: '0.188.0' }), k, 'three');
    fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify({ version: 1, entries: { 'a.json': { sha256: 'y' } } }));
    assert.notEqual(rendererKey(d, v), k, 'манифест библиотеки');
    fs.rmSync(path.join(d, 'manifest.json'));
    assert.throws(() => rendererKey(d, v), /manifest\.json/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

const haveFfmpeg = hasProgram('ffmpeg') && hasProgram('ffprobe');
test('the segment key takes the sources that make pixels, not the tools around them', () => {
  const rel = rendererSources().map((p) => p.split('packages/')[1]);
  for (const f of ['render/src/browser/world.ts', 'render/src/browser/materials.ts', 'render/src/node/headless.ts', 'render/src/node/encode.ts', 'render/src/node/server.ts', 'assets/src/keys.ts']) assert.ok(rel.includes(f), `в ключе ${f}`);
  for (const f of ['render/src/node/compare-videos.ts', 'render/src/node/motion-strip.ts', 'render/src/node/runs.ts', 'render/src/node/chrome.ts', 'backends/own/src/video.ts', 'backends/own/src/stills.ts']) assert.ok(!rel.includes(f), `не в ключе ${f}`);
});

test('segments of different encoders do not join by stream copy', { skip: haveFfmpeg ? false : 'нет ffmpeg' }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-concat-'));
  try {
    const seg = (name: string, args: string[]) => {
      const f = path.join(d, name);
      execFileSync(programPath('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=0.2', ...args, '-pix_fmt', 'yuv420p', f]);
      return f;
    };
    const a = seg('a.mp4', ['-c:v', 'libx264', '-profile:v', 'high']);
    const b = seg('b.mp4', ['-c:v', 'libx264', '-profile:v', 'high']);
    const c = seg('c.mp4', ['-c:v', 'mpeg4']);
    concat([a, b], path.join(d, 'ok.mp4'), path.join(d, 'list1.txt'));
    assert.ok(fs.existsSync(path.join(d, 'ok.mp4')));
    assert.throws(() => concat([a, c], path.join(d, 'bad.mp4'), path.join(d, 'list2.txt')), /разного формата/);
    assert.ok(!fs.existsSync(path.join(d, 'bad.mp4')), 'файл склейки не появился');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
