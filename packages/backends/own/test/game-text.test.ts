// The words over the frame in the game's own hand (ADR 0012, decision 43): the game's font by its page, a line of chat,
// a title, a counter and a deadline as the bar of a boss.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Image } from '@sancho/assets/png';
import { blank, drawText, gameFont, layOver, textWidth, wordsImage, wrapText, type GameUi } from '../src/game-text.ts';

/** a page of a font: every letter, digit and sign a column-filled glyph whose width is known (A: 5, i: 1, others 4) */
function page(): Image {
  const img = blank(128, 128);
  const put = (code: number, w: number) => { const cx = (code % 16) * 8, cy = Math.floor(code / 16) * 8; for (let y = 1; y < 8; y++) for (let x = 0; x < w; x++) img.data.set([255, 255, 255, 255], ((cy + y) * 128 + cx + x) * 4); };
  for (let c = 33; c < 127; c++) put(c, c === 65 ? 5 : c === 105 ? 1 : 4);
  return img;
}
const solid = (w: number, h: number, c: [number, number, number]): Image => { const img = blank(w, h); for (let i = 0; i < w * h; i++) img.data.set([...c, 255], i * 4); return img; };
const px = (img: Image, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
const box = (img: Image) => { let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1; for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.data[(y * img.width + x) * 4 + 3]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } return [x0, y0, x1, y1]; };

test('the font of the game: the width of a glyph by its pixels, a space of three, a line and its break in two', () => {
  const font = gameFont(page());
  assert.deepEqual([font.widths[65], font.widths[105], font.widths[66], font.widths[32], font.widths[200]], [5, 1, 4, 3, 0]);
  // glyphs with a pixel between them; a sign the page does not have is written with one it has
  assert.equal(textWidth(font, 'Ai'), 5 + 1 + 1);
  assert.equal(textWidth(font, 'A B'), 5 + 1 + 3 + 1 + 4);
  assert.equal(textWidth(font, 'it’s'), textWidth(font, "it's"));
  assert.equal(textWidth(font, ''), 0);
  // a line too wide is two lines of about one width, cut at a space
  assert.deepEqual(wrapText(font, 'one two three four', 200), ['one two three four']);
  assert.deepEqual(wrapText(font, 'one two three four', 60), ['one two', 'three four']);
  assert.throws(() => gameFont(blank(64, 64)), /128x128/);
});

test('a line of words: every pixel of the font a whole block of the frame, the shadow a quarter of the colour down and right', () => {
  const font = gameFont(page()), img = blank(60, 40);
  drawText(img, font, 'A', 4, 4, 3, [200, 100, 40]);
  // the glyph starts on its second row (the page leaves the first clear): a block of 3x3 px of the colour
  assert.deepEqual(px(img, 4, 7), [200, 100, 40, 255]);
  assert.deepEqual(px(img, 4, 6), [0, 0, 0, 0]);
  // the shadow shows where the glyph does not cover it: its last column and its last row
  assert.deepEqual(px(img, 4 + 5 * 3, 10), [50, 25, 10, 255]);
  assert.deepEqual(px(img, 8, 4 + 8 * 3), [50, 25, 10, 255]);
  assert.deepEqual(box(img), [4, 7, 4 + 5 * 3 + 2, 4 + 8 * 3 + 2]);
});

test('the words over a frame: a line of chat on its strip, a second row over it, a title without a plate, the bar of a counter and of a deadline', () => {
  const ui: GameUi = { font: gameFont(page()), bars: { yellow: { background: solid(182, 5, [60, 60, 10]), progress: solid(182, 5, [240, 230, 40]) }, red: { background: solid(182, 5, [60, 10, 10]), progress: solid(182, 5, [240, 40, 40]) } }, clock: Array.from({ length: 64 }, (_, i) => solid(16, 16, [i * 4, 100, 100])) };
  const W = 1920, H = 1080;
  // a line: a flat strip of half black, centred, near the bottom; the words in the colour given
  const line = wordsImage(W, H, ui, { kind: 'line', text: 'Hello there', color: '#55ff55' });
  const [x0, y0, x1, y1] = box(line);
  assert.ok(Math.abs(x0 + x1 - W) <= 2 && y1 < H * 0.95 && y0 > H * 0.8, `полоса ${[x0, y0, x1, y1]}`);
  assert.deepEqual(px(line, x0, y0), [0, 0, 0, 128], 'угол полосы прямой и полупрозрачный');
  assert.ok(line.data.some((v, i) => i % 4 === 1 && v === 255 && line.data[i - 1] === 85), 'буквы цвета героя');
  // a line over a line stands a row higher and does not touch the first
  const [, , , y1b] = box(wordsImage(W, H, ui, { kind: 'line', text: 'Hello there', color: '#55ff55', row: 1 }));
  assert.ok(y1b < y0);
  // a long line: two rows in one strip, no smaller letters
  const [, ly0, , ly1] = box(wordsImage(W, H, ui, { kind: 'line', text: 'We help you. But you NEVER steal cake again. Deal? Promise me now!', color: '#ffaa00' }));
  assert.ok(ly1 - ly0 > (y1 - y0) * 1.6);
  // a title and a card of time: letters and their shadow alone (no strip: nothing half clear), at the bottom and at the top
  for (const [kind, top] of [['title', false], ['card', true]] as const) {
    const t = wordsImage(W, H, ui, { kind, text: 'THAT MORNING', color: '#ffffff' });
    assert.ok(!t.data.some((v, i) => i % 4 === 3 && v > 0 && v < 255), 'у титра нет плашки');
    assert.equal(box(t)[1] < H / 2, top);
  }
  // a title over a filled frame (a black screen): every pixel of the frame is covered, the words stand in the middle
  const dark = wordsImage(W, H, ui, { kind: 'title', text: 'CHOMP', color: '#ff5555', back: '#000000' });
  assert.deepEqual([px(dark, 0, 0), px(dark, W - 1, H - 1)], [[0, 0, 0, 255], [0, 0, 0, 255]]);
  const red: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x += 7) if (dark.data[(y * W + x) * 4] === 255 && dark.data[(y * W + x) * 4 + 1] === 85) red.push(y);
  assert.ok(red.length > 0 && Math.abs((Math.min(...red) + Math.max(...red)) / 2 - H / 2) < H * 0.02, 'титр посередине кадра');
  // a counter: its words and a full bar under them; a deadline: the clock before the words, the bar as far as the day
  // is left, red at its end
  const counter = wordsImage(W, H, ui, { kind: 'counter', text: 'PLAN A', color: '#ffff55' });
  const barY = box(counter)[3] - 2, barX = (W - 182 * 5) / 2;
  assert.deepEqual([px(counter, barX + 2, barY), px(counter, barX + 182 * 5 - 3, barY)], [[240, 230, 40, 255], [240, 230, 40, 255]]);
  const half = wordsImage(W, H, ui, { kind: 'deadline', text: '2 HOURS', color: '#ffff55', left: 0.5 });
  assert.deepEqual([px(half, barX + 2, barY), px(half, barX + 182 * 5 - 3, barY)], [[240, 230, 40, 255], [60, 60, 10, 255]]);
  assert.ok(half.data.some((v, i) => i % 4 === 0 && v === 8 * 4 && half.data[i + 1] === 100), 'часы игры на своём часе: середина пути к закату');
  const end = wordsImage(W, H, ui, { kind: 'deadline', text: '1 MINUTE', color: '#ffff55', left: 0.1 });
  assert.deepEqual(px(end, barX + 2, barY), [240, 40, 40, 255]);
  assert.ok(end.data.some((v, i) => i % 4 === 0 && v === 255 && end.data[i + 1] === 85 && end.data[i + 2] === 85), 'слова срока краснеют к концу');
  // half the frame's size: the same picture, every pixel of the font still a whole number of pixels
  const small = wordsImage(960, 540, ui, { kind: 'line', text: 'Hello there', color: '#55ff55' });
  assert.ok(box(small)[2] - box(small)[0] < (x1 - x0) * 0.62);
  // the words laid over a still
  const still: Image = { width: W, height: H, channels: 4, data: new Uint8Array(W * H * 4).fill(200) };
  layOver(still, line);
  assert.deepEqual(px(still, x0, y0).slice(0, 3), [100, 100, 100]);
  assert.deepEqual(px(still, 0, 0), [200, 200, 200, 200]);
});
