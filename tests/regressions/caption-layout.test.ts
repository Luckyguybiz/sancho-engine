// ADR 0011 (coordinator, 15 Nov): the caption layout lives in core, below the finish that draws it and the gates that
// check it (5.5 judges the caption as drawn, not the band of media's measure). Here: core's layout gives what media
// draws today (the size picked, the width, the frames of each word), and the font table of core is the font media ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { captionBlocks, fitSize, textWidth, captionBox, captionAt, CAPTION_FONT_METRICS, REFS_STYLE } from '@sancho/core';
import * as media from '@sancho/media';

const words = ['LOUDER', 'you', 'are', 'the', 'BIGGER', 'you', 'get!', 'Supercalifragilisticexpialidocious', 'W', '"quoted,"'];

test('the font table of core is the font media draws with', () => {
  assert.equal(CAPTION_FONT_METRICS.sha256, crypto.createHash('sha256').update(fs.readFileSync(media.CAPTION_FONT)).digest('hex'), 'a new font needs a new table (pipeline/tools/caption-font-table.ts)');
});

test('core lays a caption out as media draws it: the size, the width, the frames', () => {
  const font = media.loadFont(media.CAPTION_FONT);
  for (const w of words) {
    assert.equal(fitSize(w), media.fitSize(font, w, media.REFS_STYLE), `размер «${w}»`);
    for (const s of [82, 164, 120]) assert.equal(textWidth(w, s), media.layout(font, w, s).width, `ширина «${w}» на ${s}`);
  }
  const ws = words.map((w, i) => ({ word: w, start: i * 0.4, end: i * 0.4 + 0.3 }));
  assert.deepEqual(captionBlocks(ws, 60, 400), media.captionBlocks(ws, 60, 400));
});

test('the caption box: centred, on the line at y 1344, as wide as the word; none between the words', () => {
  const b = captionBox('LOUDER');
  assert.ok(Math.abs((b[0] + b[2]) / 2 - 0.5) < 1e-9 && Math.abs((b[1] + b[3]) / 2 - REFS_STYLE.y / 1920) < 0.002, JSON.stringify(b));
  assert.ok(b[2] - b[0] > 0.3 && b[2] - b[0] < 0.6, `ширина ${b[2] - b[0]}`);
  assert.ok(captionBox('W')[2] - captionBox('W')[0] < 0.15);
  const blocks = captionBlocks([{ word: 'one', start: 0, end: 0.2 }, { word: 'two', start: 2, end: 2.2 }], 60, 300);
  assert.equal(captionAt(blocks, 0.5, 60)!.block.text, 'one');
  assert.equal(captionAt(blocks, 1.2, 60), null, 'between the words, past the hold');
});
