// DEFECTS C3, C6, C7 and 3.4 on the finish of packages/media (no Python): only catalog music and sounds (a file outside
// the catalog, an unknown id, an AI-generated sound, a replaced file all stop the build); music shorter than the video
// is looped to the end instead of failing or going silent; the final has exactly the frames of the plan and a sound as
// long as the picture; captions sit on the frames of their words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { programPath } from '@sancho/platform';
import { finish, fileLoudness, resolveMusic, catalogFile, loadCatalog, readWav, writeWav, systemTools, CAPTION_FONT, integratedLoudness, type FinishInput } from '@sancho/media';

const tools = systemTools();
const skip = tools.has('ffmpeg') && tools.has('ffprobe') ? false : 'нет ffmpeg';
/** ffmpeg with binary output, for the checks of this test only (shipped code goes through platform) */
const ffmpeg = (args: string[]) => { const r = spawnSync(programPath('ffmpeg'), args, { maxBuffer: 1 << 28 }); if (r.status !== 0) throw new Error(String(r.stderr)); return r.stdout; };
const SR = 48000;
const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const tone = (s: number, f: number, amp: number, nch = 1) => Array.from({ length: nch }, () => Float32Array.from({ length: Math.round(s * SR) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / SR) * (1 + 0.3 * Math.sin(i / 900))));

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-finish-'));
  const picture = path.join(dir, 'picture.mp4');
  ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=30:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', picture]);
  // voice: three "words" of tone with pauses
  const v = new Float32Array(SR * 2);
  for (const [a, b] of [[0.1, 0.5], [0.7, 1.1], [1.3, 1.8]]) for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) v[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / SR) + 0.1 * Math.sin((2 * Math.PI * 1500 * i) / SR);
  const voice = path.join(dir, 'voice.wav');
  writeWav(voice, { rate: SR, ch: [v] }, 'pcm16');
  const music = path.join(dir, 'bed.wav'); // 0.8 s: much shorter than the video (C7)
  writeWav(music, { rate: SR, ch: tone(0.8, 110, 0.2, 2) }, 'pcm24');
  const hit = path.join(dir, 'hit.wav');
  writeWav(hit, { rate: SR, ch: tone(0.2, 900, 0.5) }, 'pcm16');
  const catalog = path.join(dir, 'sources-catalog.json');
  fs.writeFileSync(catalog, JSON.stringify({ assets: [
    { id: 'bed', media_kind: 'music', path: music, sha256: sha(music) },
    { id: 'hit', media_kind: 'sfx', path: hit, sha256: sha(hit) },
    { id: 'ai-hit', media_kind: 'sfx', path: hit, sha256: sha(hit), ai_generated: true },
  ] }));
  const lut = path.join(dir, 'id.cube');
  fs.writeFileSync(lut, 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
  const inp: FinishInput = {
    picture, fps: 30, frames: 60, words: [{ word: 'Mom', start: 0.1, end: 0.5 }, { word: 'yelled', start: 0.7, end: 1.1 }, { word: 'STOP!', start: 1.3, end: 1.8 }],
    accent: 'stop', voice, voiceStart: 0, music: 'bed', sfxCues: [{ id: 'hit', t: 1.0 }], catalog, font: CAPTION_FONT, lut, sharpen: 'none',
    flashes: [1.0], x264Preset: 'ultrafast', out: path.join(dir, 'final.mp4'), work: path.join(dir, 'work'),
  };
  return { dir, inp };
}

test('C3 and 3.4: music and sounds only from the catalog, the licensed file itself, never AI-generated', { skip }, () => {
  const { dir, inp } = fixture();
  try {
    const cat = loadCatalog(inp.catalog);
    assert.throws(() => resolveMusic(cat, path.join(dir, 'voice.wav')), /не из каталога/);
    assert.throws(() => resolveMusic(cat, 'investigations'), /не из каталога/);
    assert.equal(resolveMusic(cat, path.join(dir, 'bed.wav')).id, 'bed');
    assert.throws(() => catalogFile(cat, 'ai-hit', 'sfx'), /ИИ/);
    assert.throws(() => catalogFile(cat, 'nope', 'sfx'), /не найден/);
    assert.throws(() => catalogFile(cat, 'bed', 'sfx'), /music/);
    fs.appendFileSync(path.join(dir, 'hit.wav'), Buffer.from([0, 0]));
    assert.throws(() => catalogFile(cat, 'hit', 'sfx'), /sha256/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('C6, C7, 3.6: the final has the plan frames, sound as long as the picture, music to the last frame, captions on their frames', { skip }, () => {
  const { dir, inp } = fixture();
  try {
    const r = finish(inp, tools);
    assert.equal(r.info.frames, 60);
    assert.equal(r.info.width, 1080); assert.equal(r.info.height, 1920);
    assert.ok(r.info.audioS !== null && Math.abs(r.info.audioS - r.info.videoS) <= 1 / 30 + 1e-3, `audio ${r.info.audioS} video ${r.info.videoS}`);
    assert.ok(Math.abs(r.mix.master.I - -15.1) <= 0.5 && r.mix.master.TP <= -1.1, JSON.stringify(r.mix.master));
    assert.deepEqual(r.mix.sfx, [{ id: 'hit', t: 1.0, frame: 30 }]);
    // 3.5 on the file itself (after AAC): the gates read the same meter
    const loud = fileLoudness(tools, inp.out)!;
    assert.ok(Math.abs(loud.I - r.mix.master.I) < 0.3 && loud.TP <= -1, JSON.stringify(loud));
    assert.equal(fileLoudness(tools, inp.picture), null);
    const mix = readWav(path.join(inp.work, 'mix.wav'));
    assert.equal(mix.ch[0].length, 2 * SR); // exactly frames / fps
    const tail = { rate: SR, ch: mix.ch.map((c) => c.slice(-SR / 2)) };
    assert.ok(integratedLoudness({ rate: SR, ch: tail.ch.map((c) => Float32Array.from({ length: SR }, (_, i) => c[i % c.length])) }) > -40, 'music is still there in the last half second');
    // the caption of "yelled" (frames 21..38) is in the band at frame 25 and not at frame 5 (word 1 is "Mom")
    const grab = (n: number) => ffmpeg(['-v', 'error', '-i', inp.out, '-vf', `select=eq(n\\,${n}),crop=1080:260:0:1214,format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-']);
    const pic = (n: number) => ffmpeg(['-v', 'error', '-i', inp.picture, '-vf', `select=eq(n\\,${n}),scale=1080:1920:flags=lanczos,crop=1080:260:0:1214,format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-']);
    const changed = (a: Buffer, b: Buffer) => { let k = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 60) k++; return k; };
    assert.ok(changed(grab(25), pic(25)) > 2000, 'caption ink over the picture at frame 25');
    assert.ok(r.captions.blocks.map((b) => [b.text, b.f0]).every(([, f0], i) => f0 === [3, 21, 39][i]));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('3.4: a catalog finds its files from its own folder (asset library) and from the project root (production catalog)', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-catalog-'));
  try {
    // the asset library: <lib>/audio/sources-catalog.json with sources/music/bed.wav next to it
    const lib = path.join(dir, 'lib', 'audio');
    fs.mkdirSync(path.join(lib, 'sources', 'music'), { recursive: true });
    const bed = path.join(lib, 'sources', 'music', 'bed.wav');
    writeWav(bed, { rate: SR, ch: tone(0.2, 110, 0.2, 2) }, 'pcm24');
    fs.writeFileSync(path.join(lib, 'sources-catalog.json'), JSON.stringify({ assets: [{ id: 'bed', media_kind: 'music', path: 'sources/music/bed.wav', sha256: sha(bed) }] }));
    assert.equal(catalogFile(loadCatalog(path.join(lib, 'sources-catalog.json')), 'bed', 'music'), bed);
    // the production catalog: <root>/library/audio/sources-catalog.json with paths from <root>
    const root = path.join(dir, 'proj'), prod = path.join(root, 'library', 'audio');
    fs.mkdirSync(path.join(prod, 'sources'), { recursive: true });
    const hit = path.join(prod, 'sources', 'hit.wav');
    writeWav(hit, { rate: SR, ch: tone(0.1, 900, 0.5) }, 'pcm16');
    fs.writeFileSync(path.join(prod, 'sources-catalog.json'), JSON.stringify({ assets: [{ id: 'hit', media_kind: 'sfx', path: 'library/audio/sources/hit.wav', sha256: sha(hit) }] }));
    assert.equal(catalogFile(loadCatalog(path.join(prod, 'sources-catalog.json')), 'hit', 'sfx'), hit);
    assert.throws(() => catalogFile(loadCatalog(path.join(lib, 'sources-catalog.json')), 'nope'), /не найден/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
