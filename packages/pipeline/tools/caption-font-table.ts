// The caption font's metrics as data for the shared caption layout of core (ADR 0011): the advance of every character the
// captions may draw, the units per em, the ascender and descender, from the font file media ships, with its sha256. The
// test tests/regressions/caption-layout.test.ts compares the table with the font, so a new font without a new table fails.
//
//   node packages/pipeline/tools/caption-font-table.ts [font.ttf] [--out packages/core/data/caption-font.json]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CAPTION_FONT, loadFont } from '@sancho/media';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const file = a[0] && !a[0].startsWith('--') ? a[0] : CAPTION_FONT;
const out = opt('--out') ?? path.join(REPO, 'packages/core/data/caption-font.json');
export function captionFontTable(fontFile: string) {
  const font = loadFont(fontFile);
  const cps: number[] = [];
  for (let c = 0x20; c <= 0x7e; c++) cps.push(c);
  for (let c = 0xa0; c <= 0xff; c++) cps.push(c);
  for (let c = 0x400; c <= 0x45f; c++) cps.push(c);
  cps.push(0x2018, 0x2019, 0x201c, 0x201d, 0x2026);
  const advances: Record<string, number> = {};
  for (const c of cps) { const g = font.glyphIndex(c); if (g) advances[String.fromCodePoint(c)] = font.glyph(g).advance; }
  return { font: path.basename(fontFile), sha256: crypto.createHash('sha256').update(fs.readFileSync(fontFile)).digest('hex'), unitsPerEm: font.unitsPerEm, ascender: font.ascender, descender: font.descender, missing: font.glyph(0).advance, advances };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  fs.writeFileSync(out, JSON.stringify(captionFontTable(file), null, 1) + '\n');
  console.log(`таблица шрифта титров: ${path.relative(REPO, out)}`);
}
