// The words font of a library (ADR 0012, decision 53): a font file of the computer drawn once into a page of glyphs, the
// font's own metrics beside it, and the one place that names the font the words of every film are written in
// (`LIB/fonts/words.json`). A part of the build of a library: after cli-blocky, before the first check of a plan.
//
//   node packages/backends/own/tools/font-page.ts --lib LIB --font FILE [--font FALLBACK ...] [--name NAME]
//   node packages/backends/own/tools/font-page.ts --lib LIB --game        (the game's own font page again)
//
// The first `--font` file that is there is drawn (the caller names them: a font of one system is a path of that system,
// and the series lists its own). Without any of them the words go back to the game's font page and the log of the
// build says so (`LIB/fonts/words.log`). The glyphs are drawn by ffmpeg (its drawtext, through the programs of
// `platform`): every code of Latin-1 in a cell of its own, white on black, at its baseline; the advance of every glyph,
// its box and the kerning of pairs are read from the font file itself (src/ttf.ts), so a space and the gaps between the
// letters are the font's own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProgram } from '@sancho/platform';
import { decodePng } from '@sancho/assets/png';
import { fontMetrics } from '../src/ttf.ts';
import type { SmoothFontRecord } from '../src/game-text.ts';

const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const all = (n: string) => a.flatMap((x, i) => (x === n && a[i + 1] ? [a[i + 1]] : []));
const lib = opt('--lib');
if (!lib) { console.log('font-page.ts --lib LIB --font FILE [--font FALLBACK ...] [--name NAME] | --game'); process.exit(2); }
const dir = path.join(path.resolve(lib), 'fonts');
fs.mkdirSync(dir, { recursive: true });
const log = (line: string) => { console.log(line); fs.appendFileSync(path.join(dir, 'words.log'), `${new Date().toISOString()} ${line}\n`); };

if (a.includes('--game')) {
  fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify({ font: 'game' }, null, 1) + '\n');
  log('шрифт слов: страница шрифта игры (выбрано --game)');
  process.exit(0);
}
const wanted = all('--font'), file = wanted.find((f) => fs.existsSync(f));
if (!file) {
  fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify({ font: 'game' }, null, 1) + '\n');
  log(`шрифт слов: ни одного из файлов нет на этом компьютере (${wanted.join('; ') || 'не названы'}), слова пишутся страницей шрифта игры`);
  process.exit(0);
}
if (file !== wanted[0]) log(`шрифт слов: файла ${wanted[0]} нет на этом компьютере, взят запасной ${file}`);
const name = opt('--name') ?? path.basename(file).replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
const bytes = fs.readFileSync(file), m = fontMetrics(bytes);

// the page: 16 cells in a row, 16 rows (a code of Latin-1 is its cell); an em of 144 px in a cell of 192
const CELL = 192, COLS = 16, SIZE = 144, s = SIZE / m.em, base = Math.round(m.ascender * s) + 10, pad = 30;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'font-page-'));
try {
  // (the font and the glyphs lie beside each other in a folder of their own: the filter names them without a path, so
  // no sign of a path of any system has to be escaped in it)
  fs.copyFileSync(file, path.join(work, 'font.ttf'));
  const filters: string[] = [];
  for (const [c] of m.glyphs) {
    if (c === 32) continue;
    fs.writeFileSync(path.join(work, `g${c}.txt`), String.fromCharCode(c), 'utf8');
    filters.push(`drawtext=fontfile=font.ttf:textfile=g${c}.txt:fontsize=${SIZE}:fontcolor=white:x=${(c % COLS) * CELL + pad}:y=${Math.floor(c / COLS) * CELL + base}:y_align=baseline:expansion=none`);
  }
  fs.writeFileSync(path.join(work, 'page.txt'), filters.join(',\n'));
  runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${CELL * COLS}x${CELL * COLS}`, '-/vf', 'page.txt', '-frames:v', '1', '-pix_fmt', 'gray', 'page.png'], { cwd: work });
  const page = decodePng(fs.readFileSync(path.join(work, 'page.png')));
  // where every glyph's pen stands on its baseline in the page: by its ink and the box the font gives it
  const glyphs: SmoothFontRecord['glyphs'] = {};
  for (const [c, g] of m.glyphs) {
    const cx = (c % COLS) * CELL, cy = Math.floor(c / COLS) * CELL;
    let x0 = Infinity, y0 = Infinity;
    // (the ink is looked for where this glyph can be, its own box at its pen and two pixels round it, not in the whole
    // cell: a descender of the row above hangs twenty pixels into the top of the cell under it (an em of 144 in a cell
    // of 192), and taken for the top of this glyph it moved the glyph down by the difference: K under the semicolon,
    // k, m, w, z, 8, 9 and eleven more drew broken, the beach's «KIDS 0 : 0 NEIGHBORS» of 26 Nov 2026)
    const top = Math.max(cy, Math.floor(cy + base - g.yMax * s) - 2), bottom = Math.min(cy + CELL, Math.ceil(cy + base - g.yMin * s) + 2);
    const left = Math.max(cx, Math.floor(cx + pad + g.xMin * s) - 2), right = Math.min(cx + CELL, Math.ceil(cx + pad + g.xMax * s) + 2);
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if (page.data[(y * page.width + x) * page.channels] > 127) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); }
    // (a glyph without ink, a space: its pen is where it was asked to stand)
    const ox = Number.isFinite(x0) && g.xMax > g.xMin ? x0 + 0.5 - g.xMin * s - cx : pad, oy = Number.isFinite(y0) && g.yMax > g.yMin ? y0 + 0.5 + g.yMax * s - cy : base;
    glyphs[c] = [g.advance, g.xMin, g.yMin, g.xMax, g.yMax, Math.round(ox * 100) / 100, Math.round(oy * 100) / 100];
  }
  fs.copyFileSync(path.join(work, 'page.png'), path.join(dir, `${name}.png`));
  const rec: SmoothFontRecord = { name, source: path.basename(file), page: `${name}.png`, cell: CELL, cols: COLS, size: SIZE, em: m.em, ascender: m.ascender, descender: m.descender, glyphs, kern: Object.fromEntries(m.kern) };
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(rec) + '\n');
  fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify({ font: name }, null, 1) + '\n');
  log(`шрифт слов: ${path.basename(file)} -> fonts/${name}.png (${Object.keys(glyphs).length} знаков, пар кернинга ${m.kern.size})`);
} finally { fs.rmSync(work, { recursive: true, force: true }); }
