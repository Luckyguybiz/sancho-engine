// Captions on own code (3.6), the refs preset by 23 reference videos (Nikita, 6 and 7 November): one word per caption
// from the voice map (never two glued), Montserrat Black 82 px (down to 60 when a word is wider than 900 px), white with a
// 7 px black stroke and a soft shadow, the accent words yellow #F2E600, the line centre at y 1344 of 1080 x 1920, the
// first frame at 88% size. A word stays until the next word or 0.6 s after its end. No dashes. Same geometry as
// finish/captions/make_captions.py; drawn by own rasteriser into 1080 x 260 bands overlaid by ffmpeg (ADR 0004).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { encodePng } from '@sancho/assets/png';
import { parseFont, layout, metrics, type Font } from './font.ts';
import { Canvas, coverage, dilate, edgesOf, fillMask, gaussianBlur } from './raster.ts';
import { roundHalfEven } from './stats.ts';
import { captionBlocks, fitSize as coreFitSize, REFS_STYLE, type CaptionBlock, type CaptionFont, type CaptionStyle, type CapWord } from '@sancho/core';

// the layout (which frames a word holds, its size, where it sits) is core's, shared with the gates (ADR 0011): here the
// glyphs are drawn. The names are passed on so that callers of media keep theirs.
export { REFS_STYLE, captionBlocks, cleanCaption, accentRanges, type CaptionStyle, type CapWord, type CaptionBlock } from '@sancho/core';

export const WIDTH = 1080;
/** the caption font shipped with the package (Montserrat Black, SIL OFL 1.1, the same file as library/fonts) */
export const CAPTION_FONT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fonts/Montserrat-Black.ttf');

let fontCache: { file: string; font: Font } | null = null;
export function loadFont(file: string): Font {
  if (fontCache?.file !== file) fontCache = { file, font: parseFont(fs.readFileSync(file), 10) };
  return fontCache.font;
}

/** the metrics core's layout needs, from a parsed font file, for the characters of a text */
function fontTable(font: Font, text: string): CaptionFont {
  const advances: Record<string, number> = {};
  for (const ch of text) advances[ch] = font.glyph(font.glyphIndex(ch.codePointAt(0)!)).advance;
  return { font: '', sha256: '', unitsPerEm: font.unitsPerEm, ascender: font.ascender, descender: font.descender, missing: font.glyph(0).advance, advances };
}

/**
 * The size of a caption: core's rule (the largest from size down whose width with two strokes fits inkMax; a word too
 * wide even at minSize gets smaller still) on the numbers of the font file that is drawn.
 */
export function fitSize(font: Font, text: string, style: CaptionStyle): number {
  return coreFitSize(text, style, fontTable(font, text));
}

const F = 4; // samples per pixel per axis

/**
 * The 1080 x band RGBA caption image. Geometry of make_captions.py render(): the text laid out at twice the size,
 * centred, its line centre on the band centre; stroke, shadow offset and blur at the same scale.
 */
export function renderCaption(font: Font, text: string, accent: [number, number][], style: CaptionStyle, scale = 1): { rgba: Uint8Array; size: number } {
  const size = fitSize(font, text, style);
  const size2 = Math.max(8, roundHalfEven(size * 2 * scale));
  const sw = Math.max(1, roundHalfEven(style.stroke * 2 * scale)) / 2; // stroke in final pixels
  const L = layout(font, text, size2);
  const m = metrics(font, size2);
  const baseline = style.band / 2 + (m.ascent - m.descent) / 4; // band rows (see the header)
  const x0 = style.cx - L.width / 4;
  const k = size2 / font.unitsPerEm / 2; // font units -> final pixels
  // ink box of the stroked text in final pixels
  const pad = Math.ceil(sw) + 2;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const glyphs = L.glyphs.map((g) => ({ ...g, outline: font.glyph(g.gid).contours.map((c) => c.map((p) => ({ x: x0 + g.x / 2 + p.x * k, y: baseline - p.y * k }))) }));
  for (const g of glyphs) for (const c of g.outline) for (const p of c) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const cv = new Canvas(WIDTH, style.band);
  if (minX === Infinity) return { rgba: cv.rgba(), size };
  const bx = Math.floor(minX) - pad, by = Math.floor(minY) - pad;
  const bw = Math.ceil(maxX) + pad - bx, bh = Math.ceil(maxY) + pad - by;
  const shift = (cs: { x: number; y: number }[][]) => cs.map((c) => c.map((p) => ({ x: p.x - bx, y: p.y - by })));
  const fillAll = fillMask(edgesOf(glyphs.flatMap((g) => shift(g.outline))), bw, bh, F);
  const strokeCov = coverage(dilate(fillAll, bw * F, bh * F, sw * F), bw, bh, F);
  const isAccent = (ci: number) => accent.some(([a, b]) => ci >= a && ci < b);
  const plain = glyphs.filter((g) => !isAccent(g.char)), acc = glyphs.filter((g) => isAccent(g.char));
  // shadow: the stroked text at shadowAlpha, offset and blurred (blur margin around the box)
  const sb = style.shadowBlur * scale, sm = Math.ceil(3 * sb) + 1;
  const sw2 = bw + 2 * sm, sh2 = bh + 2 * sm;
  const shadowSrc = new Float32Array(sw2 * sh2);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) shadowSrc[(y + sm) * sw2 + x + sm] = strokeCov[y * bw + x];
  const shadow = gaussianBlur(shadowSrc, sw2, sh2, sb);
  const ox = style.shadow[0] * scale, oy = style.shadow[1] * scale;
  // whole-pixel offsets keep the composite exact; the fractional part of the offset is folded into the blur's centre
  cv.over(shiftFrac(shadow, sw2, sh2, ox - Math.floor(ox), oy - Math.floor(oy)), sw2, sh2, bx - sm + Math.floor(ox), by - sm + Math.floor(oy), [0, 0, 0], style.shadowAlpha / 255);
  cv.over(strokeCov, bw, bh, bx, by, [0, 0, 0]);
  if (plain.length) cv.over(coverage(fillMask(edgesOf(plain.flatMap((g) => shift(g.outline))), bw, bh, F), bw, bh, F), bw, bh, bx, by, [255, 255, 255]);
  if (acc.length) cv.over(coverage(fillMask(edgesOf(acc.flatMap((g) => shift(g.outline))), bw, bh, F), bw, bh, F), bw, bh, bx, by, style.accent);
  return { rgba: cv.rgba(), size };
}

/** shift a float image by a sub-pixel amount (bilinear), keeping its size */
function shiftFrac(a: Float32Array, w: number, h: number, fx: number, fy: number): Float32Array {
  if (!fx && !fy) return a;
  const out = new Float32Array(w * h);
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? a[y * w + x] : 0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v00 = at(x, y), v10 = at(x - 1, y), v01 = at(x, y - 1), v11 = at(x - 1, y - 1);
    out[y * w + x] = v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) + v01 * (1 - fx) * fy + v11 * fx * fy;
  }
  return out;
}

export interface CaptionManifest {
  preset: 'refs'; style: CaptionStyle; fps: number; frames: number; overlayY: number; font: string; fontSha256: string;
  blocks: (CaptionBlock & { png: string; pop: string[] })[];
}

/**
 * Write the caption band images and the ffconcat list that shows each for its frames (blank between words).
 * Identical images are written once (file name by content hash).
 */
export function writeCaptions(dir: string, words: CapWord[], o: { fps: number; frames: number; font: string; accent?: string; style?: CaptionStyle }): CaptionManifest {
  const style = o.style ?? REFS_STYLE;
  fs.mkdirSync(dir, { recursive: true });
  const font = loadFont(o.font);
  const blocks = captionBlocks(words, o.fps, o.frames, style, o.accent);
  const names = new Map<string, string>();
  const save = (rgba: Uint8Array): string => {
    const h = crypto.createHash('sha256').update(rgba).digest('hex').slice(0, 16);
    let n = names.get(h);
    if (!n) {
      n = `cap-${h}.png`;
      const p = path.join(dir, n);
      if (!fs.existsSync(p)) fs.writeFileSync(p, encodePng({ width: WIDTH, height: style.band, channels: 4, data: rgba }));
      names.set(h, n);
    }
    return n;
  };
  const blank = save(new Uint8Array(WIDTH * style.band * 4));
  const entries: [string, number][] = [];
  const outBlocks: CaptionManifest['blocks'] = [];
  let cur = 0;
  for (const b of blocks) {
    if (b.f0 > cur) entries.push([blank, b.f0 - cur]);
    const main = renderCaption(font, b.text, b.accent, style);
    const png = save(main.rgba);
    const pops = style.pop.map((s) => save(renderCaption(font, b.text, b.accent, style, s).rgba));
    const nf = b.f1 - b.f0;
    const usePops = pops.slice(0, Math.max(0, nf - 1));
    for (const p of usePops) entries.push([p, 1]);
    entries.push([png, nf - usePops.length]);
    outBlocks.push({ ...b, size: main.size, png, pop: usePops });
    cur = b.f1;
  }
  if (cur < o.frames) entries.push([blank, o.frames - cur]);
  const total = entries.reduce((s, [, n]) => s + n, 0);
  if (total !== o.frames) throw new Error(`титры: ${total} кадров при ${o.frames}`);
  const lines = ['ffconcat version 1.0'];
  for (const [f, n] of entries) lines.push(`file ${f}`, `duration ${(n / o.fps).toFixed(6)}`);
  lines.push(`file ${entries[entries.length - 1][0]}`);
  fs.writeFileSync(path.join(dir, 'captions.ffconcat'), lines.join('\n') + '\n');
  const man: CaptionManifest = {
    preset: 'refs', style, fps: o.fps, frames: o.frames, overlayY: style.y - style.band / 2,
    font: path.basename(o.font), fontSha256: crypto.createHash('sha256').update(fs.readFileSync(o.font)).digest('hex'), blocks: outBlocks,
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(man, null, 1));
  return man;
}
