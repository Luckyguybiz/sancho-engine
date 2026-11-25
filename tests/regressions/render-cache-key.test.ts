// Audit К2 and К-5, DEFECTS E13 · the own renderer's segment cache: the key changes with Chrome, ffmpeg, the encoder settings and
// the library manifest and every module the render page loads (followed along its imports, assets/r6 included), a library
// without a manifest is refused, and segments of different encoders never join by
// stream copy (VideoToolbox next to NVENC used to be possible).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rendererKey, rendererSources, shotKey } from '@sancho/backend-own/video';
import { pageModules } from '@sancho/render/node/server';
import { Encoder, codecArgs, concat } from '@sancho/render/node/encode';
import { encodePng } from '@sancho/assets/png';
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

test('an edit to a module the page imports from assets changes the key (К-5: assets/r6 was outside the folder list)', () => {
  const d = lib();
  try {
    const v = { browser: 'HeadlessChrome/157.0.1', ffmpeg: 'ffmpeg version 8.0', encoder: '-c:v libx264', three: '0.187.0' };
    const k = rendererKey(d, v);
    for (const mod of ['assets/src/r6.ts', 'assets/src/cframe.ts', 'schema/src/scene-state.ts']) {
      const edited = rendererKey(d, v, (f) => (f.replace(/\\/g, '/').endsWith(mod) ? Buffer.concat([fs.readFileSync(f), Buffer.from('\n// edit')]) : fs.readFileSync(f)));
      assert.notEqual(edited, k, mod);
    }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the page graph refuses an import the import map does not know', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-graph-'));
  try {
    fs.writeFileSync(path.join(d, 'main.ts'), "import { a } from './b.ts';\nexport const x = a;\n");
    fs.writeFileSync(path.join(d, 'b.ts'), "import type { Vec3 } from '@sancho/schema/geometry';\nimport { sh } from '@sancho/platform';\nexport const a: Vec3 = [0, 0, sh];\n");
    assert.throws(() => pageModules(path.join(d, 'main.ts')), /@sancho\/platform.*карта импортов его не знает/);
    fs.writeFileSync(path.join(d, 'b.ts'), "import type { Vec3 } from '@sancho/schema/geometry';\nexport const a: Vec3 = [0, 0, 0];\n");
    assert.deepEqual(pageModules(path.join(d, 'main.ts')).map((f) => path.basename(f)), ['b.ts', 'main.ts'], 'импорт типа в граф не входит: браузер его не получает');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

const haveFfmpeg = hasProgram('ffmpeg') && hasProgram('ffprobe');
test('the segment key takes the sources that make pixels, not the tools around them', () => {
  const rel = rendererSources().map((p) => p.replace(/\\/g, '/').split('packages/')[1]);
  for (const f of ['render/src/browser/world.ts', 'render/src/browser/materials.ts', 'render/src/node/headless.ts', 'render/src/node/encode.ts', 'render/src/node/server.ts', 'assets/src/keys.ts', 'assets/src/r6.ts', 'assets/src/cframe.ts', 'assets/src/contract.ts', 'schema/src/records.ts']) assert.ok(rel.includes(f), `в ключе ${f}`);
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

test('a master: libx264 by a constant quality whatever the machine encodes with; the settings are in the key', () => {
  const args = codecArgs({ quality: 'final', hardware: true, x264: { crf: 18, preset: 'slow' } });
  assert.deepEqual(args.slice(0, 6), ['-c:v', 'libx264', '-preset', 'slow', '-crf', '18']);
  const d = lib();
  try {
    const v = { browser: 'Chrome 1', ffmpeg: 'ffmpeg 1', three: '1' };
    assert.notEqual(rendererKey(d, { ...v, encoder: args.join(' ') }), rendererKey(d, { ...v, encoder: codecArgs({ quality: 'final', hardware: true, x264: { crf: 20, preset: 'slow' } }).join(' ') }));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the words of a picture go over its frames in the run that encodes them, each on its own frames', { skip: haveFfmpeg ? false : 'нет ffmpeg' }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-words-'));
  try {
    const W = 32, H = 32, red = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) { red[i * 4] = 255; red[i * 4 + 3] = 255; }
    const png = path.join(d, 'red.png'), out = path.join(d, 'out.mp4');
    fs.writeFileSync(png, encodePng({ width: W, height: H, channels: 4, data: red }));
    const enc = new Encoder({ out, width: W, height: H, fps: 30, quality: 'final', x264: { crf: 18, preset: 'veryfast' }, overlays: [{ file: png, from: 2, to: 4 }] });
    assert.equal(enc.codec, 'libx264');
    const black = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) black[i * 4 + 3] = 255;
    for (let f = 0; f < 6; f++) await enc.write(black);
    assert.equal((await enc.finish()).frames, 6);
    const raw = execFileSync(programPath('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 });
    const reds = Array.from({ length: 6 }, (_, f) => raw[f * W * H * 3 + (H / 2) * W * 3 + (W / 2) * 3]);
    assert.ok(reds[0] < 40 && reds[1] < 40 && reds[2] > 200 && reds[3] > 200 && reds[4] < 40 && reds[5] < 40, `красный по кадрам: ${reds.join(' ')}`);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the key of a shot follows the look of its light: a shot at sunset in the game\'s light is another segment', () => {
  const state = (game?: object) => ({ version: 1, t: 0, frame: 0, fps: 30, shot: '1', zone: 'z', props: [], labels: [], fx: [], actors: [], camera: { cf: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], fovY: 50 }, light: { preset: 'blocky-sunset', ...(game ? { game } : {}) } }) as never;
  const k = (game?: object) => shotKey([state(game)], 'base', 'extra');
  assert.equal(k({ grade: 2 }), k({ grade: 2 }), 'те же данные, тот же ключ');
  assert.notEqual(k({ grade: 2 }), k({ grade: 1.5 }));
  assert.notEqual(k({ grade: 2 }), k());
});
