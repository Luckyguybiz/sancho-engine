// The words over the frame in the game's own hand (ADR 0012, decision 43): the game's font by its page, a line of chat,
// a title, a counter and a deadline as the bar of a boss.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Image } from '@sancho/assets/png';
import { blank, drawText, gameFont, layOver, plateBox, smoothFont, smoothWidth, textWidth, wordsImage, wrapText, type GameUi, type SmoothFontRecord } from '../src/game-text.ts';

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
  // a counter: its words and a full bar under them, small in the top right corner (decision 53: the bar of the game at
  // two pixels a pixel, 364 of 1920, not a third of the frame); a deadline: the clock before the words, the bar as far
  // as the day is left, red at its end
  const counter = wordsImage(W, H, ui, { kind: 'counter', text: 'PLAN A', color: '#ffff55' }), cb = box(counter);
  const barY = cb[3] - 2, barX = W - Math.round(0.025 * H) - 182 * 2;
  assert.ok(cb[0] > W * 0.75 && cb[3] < H * 0.15, `плашка в правом верхнем углу ${cb}`);
  assert.deepEqual([px(counter, barX + 1, barY), px(counter, barX + 182 * 2 - 2, barY)], [[240, 230, 40, 255], [240, 230, 40, 255]]);
  const half = wordsImage(W, H, ui, { kind: 'deadline', text: '2 HOURS', color: '#ffff55', left: 0.5 });
  assert.deepEqual([px(half, barX + 1, barY), px(half, barX + 182 * 2 - 2, barY)], [[240, 230, 40, 255], [60, 60, 10, 255]]);
  assert.ok(half.data.some((v, i) => i % 4 === 0 && v === 8 * 4 && half.data[i + 1] === 100), 'часы игры на своём часе: середина пути к закату');
  const end = wordsImage(W, H, ui, { kind: 'deadline', text: '1 MINUTE', color: '#ffff55', left: 0.1 });
  assert.deepEqual(px(end, barX + 1, barY), [240, 40, 40, 255]);
  assert.ok(end.data.some((v, i) => i % 4 === 0 && v === 255 && end.data[i + 1] === 85 && end.data[i + 2] === 85), 'слова срока краснеют к концу');
  // two plates at once: one under the other in the same corner, the box of each as the check of the plan sees it
  const p0 = plateBox(W, H, ui, { kind: 'deadline', text: 'SUNSET', color: '#ffff55', slot: 0 }), p1 = plateBox(W, H, ui, { kind: 'counter', text: 'TEST #1', color: '#ffff55', slot: 1 });
  assert.ok(p1.y0 > p0.y1 && Math.abs(p0.x1 - p1.x1) < 1 && p0.x1 - p0.x0 <= W * 0.25, `${JSON.stringify([p0, p1])}`);
  const drawn = box(wordsImage(W, H, ui, { kind: 'counter', text: 'TEST #1', color: '#ffff55', slot: 1 }));
  assert.ok(drawn[0] >= p1.x0 - 1 && drawn[1] >= p1.y0 - 1 && drawn[2] <= p1.x1 + 4 && drawn[3] <= p1.y1 + 1, `нарисовано в своей коробке ${drawn} ${JSON.stringify(p1)}`);
  // half the frame's size: the same picture, every pixel of the font still a whole number of pixels
  const small = wordsImage(960, 540, ui, { kind: 'line', text: 'Hello there', color: '#55ff55' });
  assert.ok(box(small)[2] - box(small)[0] < (x1 - x0) * 0.62);
  // the words laid over a still
  const still: Image = { width: W, height: H, channels: 4, data: new Uint8Array(W * H * 4).fill(200) };
  layOver(still, line);
  assert.deepEqual(px(still, x0, y0).slice(0, 3), [100, 100, 100]);
  assert.deepEqual(px(still, 0, 0), [200, 200, 200, 200]);
});

// ---------------------------------------------------------------- the words font of the series (decision 53)
import fs from 'node:fs';
import { fontMetrics } from '../src/ttf.ts';
import { WORDS_LOOK } from '../src/game-text.ts';

/** a page of a words font: cells of 16 px, an em of 12 px of the page (1000 units), A and B filled boxes on the baseline */
function smoothPage(): { page: Image; rec: SmoothFontRecord } {
  const img = blank(256, 256), fill = (code: number) => { const cx = (code % 16) * 16, cy = Math.floor(code / 16) * 16; for (let y = 2; y < 12; y++) for (let x = 2; x < 10; x++) img.data.set([255, 255, 255, 255], ((cy + y) * 256 + cx + x) * 4); };
  for (const c of [65, 66, 63]) fill(c);
  const g = (adv: number): [number, number, number, number, number, number, number] => [adv, 0, 0, 667, 833, 2, 12];
  return { page: img, rec: { name: 't', page: 't.png', cell: 16, cols: 16, size: 12, em: 1000, ascender: 900, descender: -200, glyphs: { 32: [300, 0, 0, 0, 0, 2, 12], 63: g(800), 65: g(800), 66: g(800) }, kern: { '65,66': -100 } } };
}

test('the words font: a line set by the font metrics (advances, kerning, the space), coloured, outlined white and dark, a soft shadow, in the middle at 0.80', () => {
  const { page, rec } = smoothPage(), f = smoothFont(page, rec);
  assert.equal(smoothWidth(f, 'AB', 100), 150, 'кернинг пары');
  assert.equal(smoothWidth(f, 'A A', 100), 190, 'пробел шрифта');
  // the outline widens a space by itself on both words: the gap of two words stays the font's own
  const t = (WORDS_LOOK.white + WORDS_LOOK.dark) * 100;
  assert.ok(Math.abs(smoothWidth(f, 'A A', 100, WORDS_LOOK) - (190 + 2 * 0.25 * t + 1.5 * t)) < 1e-9);
  assert.throws(() => smoothFont(page, { ...rec, glyphs: { 65: rec.glyphs[65] } }), /нет пробела/);
  const W = 1920, H = 1080, ui: GameUi = { font: gameFont(page128()), words: f, bars: {}, clock: [] };
  const img = wordsImage(W, H, ui, { kind: 'line', text: 'AB', color: '#ff5555' }), [x0, y0, x1, y1] = box(img);
  const mid = (y0 + y1) / 2, size = WORDS_LOOK.line.size * H;
  assert.ok(Math.abs(mid - 0.8 * H) < size * 0.4 && Math.abs((x0 + x1) / 2 - W / 2) < size * 0.3, `середина ${(x0 + x1) / 2}, ${mid}`);
  // the letter in the hero's colour, round it white, round that dark of its own hue, under it all a shadow down right
  const row = Math.round(0.8 * H), cols = Array.from({ length: x1 - x0 + 1 }, (_, i) => px(img, x0 + i, row));
  assert.ok(cols.some((c) => c[0] === 255 && c[1] === 85 && c[2] === 85 && c[3] === 255), 'заливка цветом говорящего');
  assert.ok(cols.some((c) => c[0] === 255 && c[1] === 255 && c[2] === 255 && c[3] === 255), 'белый контур');
  assert.ok(cols.some((c) => c[0] < 60 && c[0] > c[1] && c[3] === 255), 'тёмная обводка того же тона');
  // (the lowest row the words take is their shadow: half clear and black)
  const under = Array.from({ length: x1 - x0 + 1 }, (_, i) => px(img, x0 + i, y1)).filter((c) => c[3] > 0);
  assert.ok(under.length && under.every((c) => c[3] < 200 && c[0] < 20), 'мягкая тень внизу');
  // a title without a colour of its own is yellow, larger; over a filled frame it stands in the middle
  const title = wordsImage(W, H, ui, { kind: 'title', text: 'AB', color: '#ffffff' });
  assert.ok(title.data.some((v, i) => i % 4 === 0 && v === 255 && title.data[i + 1] === 255 && title.data[i + 2] === 85), 'титр жёлтый');
  assert.ok(box(title)[2] - box(title)[0] > x1 - x0);
});

/** an empty page of the game's font (the words font is drawn, the game's one stays for nothing) */
function page128(): Image { const p = blank(128, 128); p.data.set([255, 255, 255, 255], (8 * 128 + 8) * 4); return p; }

test('the metrics of a font file: the em, the advances and boxes of Latin-1, the kerning of pairs', () => {
  const m = fontMetrics(fs.readFileSync(new URL('../../../media/fonts/Montserrat-Black.ttf', import.meta.url)));
  assert.ok(m.em >= 1000 && m.ascender > 0 && m.descender < 0);
  const A = m.glyphs.get(65)!, space = m.glyphs.get(32)!;
  assert.ok(A.advance > 0 && A.xMax > A.xMin && A.yMax > 0 && space.advance > 0 && space.xMax === space.xMin);
  assert.ok(m.glyphs.has(233), 'é из Latin-1');
  assert.throws(() => fontMetrics(new TextEncoder().encode('ttcf0000')), /ttc/);
});
