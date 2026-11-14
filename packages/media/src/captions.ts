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

export interface CaptionStyle {
  size: number; minSize: number; stroke: number; shadow: [number, number]; shadowAlpha: number; shadowBlur: number;
  band: number; y: number; cx: number; inkMax: number; accent: [number, number, number]; pop: number[]; maxHold: number;
}
export const REFS_STYLE: CaptionStyle = {
  size: 82, minSize: 60, stroke: 7, shadow: [3, 5], shadowAlpha: 150, shadowBlur: 3,
  band: 260, y: 1344, cx: 540, inkMax: 900, accent: [242, 230, 0], pop: [0.88], maxHold: 0.6,
};
export const WIDTH = 1080;
/** the caption font shipped with the package (Montserrat Black, SIL OFL 1.1, the same file as library/fonts) */
export const CAPTION_FONT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fonts/Montserrat-Black.ttf');

export interface CapWord { word: string; start: number; end: number }
export interface CaptionBlock { k: number; text: string; start: number; end: number; f0: number; f1: number; size: number; accent: [number, number][] }

const DASHES = /[\u2012\u2013\u2014\u2015\u2212]/g;
/** make_captions.py clean(): no trailing . , ; : and quotes, no leading quote; plus no dashes anywhere (3.6) */
export function cleanCaption(t: string): string {
  let s = t.trim().replace(DASHES, '').replace(/[.,;:"\u201c\u201d]+$/u, '').replace(/^["\u201c]/u, '');
  s = s.replace(/^-+|-+$/g, '');
  return s.trim();
}

/** character ranges of the accent words in a caption text (case-insensitive whole words) */
export function accentRanges(text: string, accent?: string): [number, number][] {
  if (!accent) return [];
  const re = new RegExp(`\\b(?:${accent})\\b`, 'gi');
  const out: [number, number][] = [];
  for (const m of text.matchAll(re)) if (m[0].length) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

/**
 * One caption per word with its frames [f0, f1): from the frame of the word's start (never before the previous caption
 * ends) to the next word's frame, or the word's end plus maxHold, at least 3 frames, never past the clip.
 * Words are relative to the clip start; Python's round (half to even) as in make_captions.py.
 */
export function captionBlocks(words: CapWord[], fps: number, totalFrames: number, style: CaptionStyle = REFS_STYLE, accent?: string): CaptionBlock[] {
  const out: CaptionBlock[] = [];
  let cur = 0;
  words.forEach((w, k) => {
    const text = cleanCaption(w.word);
    if (!text) return;
    const f0 = Math.max(cur, roundHalfEven(w.start * fps));
    const nxt = k + 1 < words.length ? roundHalfEven(words[k + 1].start * fps) : totalFrames;
    const hold = roundHalfEven((w.end + style.maxHold) * fps);
    const f1 = Math.min(nxt, Math.max(hold, f0 + 3), totalFrames);
    if (f1 <= f0) return;
    out.push({ k: k + 1, text, start: w.start, end: w.end, f0, f1, size: style.size, accent: accentRanges(text, accent) });
    cur = f1;
  });
  return out;
}

let fontCache: { file: string; font: Font } | null = null;
export function loadFont(file: string): Font {
  if (fontCache?.file !== file) fontCache = { file, font: parseFont(fs.readFileSync(file), 10) };
  return fontCache.font;
}

/**
 * The size make_captions.py picks: the largest from size down to minSize whose 2x width / 2 + 2 strokes fits inkMax.
 * A word that does not fit even at minSize gets smaller still (make_captions.py drew it at full size and the frame cut it).
 */
export function fitSize(font: Font, text: string, style: CaptionStyle): number {
  for (let s = style.size; s >= 12; s--) if (layout(font, text, s * 2).width / 2 + style.stroke * 2 <= style.inkMax) return s;
  return 12;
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
