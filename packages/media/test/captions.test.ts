// Captions on own code: timing by the voice map (make_captions.py rules), one word per caption, no dashes, accent words,
// geometry of the refs preset, the same bytes every time, and the ffconcat list adds up to the clip's frames.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { accentRanges, captionBlocks, cleanCaption, fitSize, loadFont, renderCaption, writeCaptions, CAPTION_FONT, REFS_STYLE, WIDTH } from '../src/captions.ts';
import { decodePng } from '@sancho/assets/png';

const W = (s: string, t0 = 0, step = 0.4) => s.split(' ').map((word, i) => ({ word, start: t0 + i * step, end: t0 + i * step + 0.3 }));

test('one caption per word, from its frame to the next word, at least 3 frames, held 0.6 s at most', () => {
  const b = captionBlocks(W('a bb ccc'), 30, 300);
  assert.deepEqual(b.map((x) => [x.text, x.f0, x.f1]), [['a', 0, 12], ['bb', 12, 24], ['ccc', 24, 51]]); // 0.8 + 0.3 + 0.6 = 1.7 s
  // a word shorter than 3 frames still shows 3; the next starts after it, never on top
  const c = captionBlocks([{ word: 'x', start: 0, end: 0.01 }, { word: 'y', start: 0.03, end: 0.3 }], 30, 300);
  assert.deepEqual(c.map((x) => [x.f0, x.f1]), [[0, 1], [1, 27]]);
  // Python round: 0.05 s * 30 = 1.5 frames goes to 2
  assert.equal(captionBlocks([{ word: 'x', start: 0.05, end: 0.3 }], 30, 100)[0].f0, 2);
  // never past the clip
  assert.equal(captionBlocks(W('last'), 30, 10)[0].f1, 10);
});

test('C5 and 3.6: two words are never one caption, dashes and trailing punctuation go, the word itself stays', () => {
  const b = captionBlocks(W('I \u2014 can\u2019t, STOP! go. \u201cMom\u201d'), 30, 600);
  assert.deepEqual(b.map((x) => x.text), ['I', 'can’t', 'STOP!', 'go', 'Mom']);
  assert.ok(b.every((x) => !/\s/.test(x.text)));
  assert.equal(cleanCaption('well\u2014'), 'well');
  assert.equal(cleanCaption('twenty-two'), 'twenty-two'); // a hyphen inside a word is not a dash
  assert.ok(!/[\u2013\u2014]/.test(b.map((x) => x.text).join('')));
});

test('accent words: whole words, any case', () => {
  assert.deepEqual(accentRanges('LOUDER', 'louder|big'), [[0, 6]]);
  assert.deepEqual(accentRanges('bigger', 'louder|big'), []);
  assert.deepEqual(accentRanges('x', undefined), []);
});

test('refs geometry: the line centre on y 1344, centred, the pop frame smaller; the same bytes every time', () => {
  const font = loadFont(CAPTION_FONT);
  assert.equal(fitSize(font, 'louder', REFS_STYLE), 82);
  assert.ok(fitSize(font, 'extraordinarilyunbelievable', REFS_STYLE) < 82);
  const a = renderCaption(font, 'louder', [[0, 6]], REFS_STYLE), b = renderCaption(font, 'louder', [[0, 6]], REFS_STYLE);
  assert.deepEqual(a.rgba, b.rgba);
  const box = (img: Uint8Array, thr: number) => {
    let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
    for (let y = 0; y < REFS_STYLE.band; y++) for (let x = 0; x < WIDTH; x++) if (img[(y * WIDTH + x) * 4 + 3] > thr) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { x0, x1, y0, y1 };
  };
  // measured on make_captions.py output for "louder" (PIL, granny-loud cap-005.png): ink at alpha > 200 from x 393 to 689, y 91 to 166
  const k = box(a.rgba, 200);
  for (const [got, want] of [[k.x0, 393], [k.x1, 689], [k.y0, 91], [k.y1, 166]]) assert.ok(Math.abs(got - want) <= 1, `ink ${JSON.stringify(k)}`);
  // the accent is yellow, the stroke black
  const mid = ((Math.round((k.y0 + k.y1) / 2)) * WIDTH + 540) * 4;
  assert.ok(a.rgba[mid] > 200 && a.rgba[mid + 2] < 80, 'yellow fill in the middle of the word');
  const pop = box(renderCaption(font, 'louder', [], REFS_STYLE, 0.88).rgba, 200);
  assert.ok(pop.x1 - pop.x0 < k.x1 - k.x0 && Math.abs((pop.x0 + pop.x1) / 2 - (k.x0 + k.x1) / 2) < 2);
  assert.equal(crypto.createHash('sha256').update(a.rgba).digest('hex').slice(0, 16), crypto.createHash('sha256').update(renderCaption(font, 'louder', [[0, 6]], REFS_STYLE).rgba).digest('hex').slice(0, 16));
});

test('writeCaptions: bands as PNG, the ffconcat durations add up to the frames, the pop frame first', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caps-'));
  try {
    const man = writeCaptions(dir, W('one two'), { fps: 30, frames: 60, font: CAPTION_FONT, accent: 'two' });
    assert.equal(man.overlayY, 1214);
    assert.equal(man.blocks.length, 2);
    const list = fs.readFileSync(path.join(dir, 'captions.ffconcat'), 'utf8');
    const durs = [...list.matchAll(/duration ([\d.]+)/g)].map((m) => Number(m[1]));
    assert.ok(Math.abs(durs.reduce((s, x) => s + x, 0) - 2) < 1e-5);
    assert.equal(man.blocks[0].pop.length, 1);
    const img = decodePng(fs.readFileSync(path.join(dir, man.blocks[0].png)));
    assert.equal(img.width, 1080); assert.equal(img.height, 260); assert.equal(img.channels, 4);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
