// The caption layout shared by the finish and the gates (ADR 0011, coordinator 15 Nov: gate 5.5 judges the caption as it
// is drawn, not the band of media's measure, and the geometry lives in one place below both). The refs preset (Nikita,
// 6 and 7 Nov): one word a caption from the voice map, Montserrat Black 82 px (smaller when a word is wider than 900 px),
// a 7 px stroke, the line centre at y 1344 of 1080 x 1920, the first frame at 88%; a word stays until the next word or
// 0.6 s after its end. Pure: the font's metrics come as data (data/caption-font.json, made from the font file with its
// sha256 by pipeline/tools/caption-font-table.ts); media draws the glyphs, both place them by these functions.
import FONT from '../data/caption-font.json' with { type: 'json' };

export interface CaptionStyle {
  size: number; minSize: number; stroke: number; shadow: [number, number]; shadowAlpha: number; shadowBlur: number;
  band: number; y: number; cx: number; inkMax: number; accent: [number, number, number]; pop: number[]; maxHold: number;
}
export const REFS_STYLE: CaptionStyle = {
  size: 82, minSize: 60, stroke: 7, shadow: [3, 5], shadowAlpha: 150, shadowBlur: 3,
  band: 260, y: 1344, cx: 540, inkMax: 900, accent: [242, 230, 0], pop: [0.88], maxHold: 0.6,
};
/** the frame the style is written for */
export const CAPTION_FRAME = { w: 1080, h: 1920 };

export interface CaptionFont { font: string; sha256: string; unitsPerEm: number; ascender: number; descender: number; missing: number; advances: Record<string, number> }
export const CAPTION_FONT_METRICS: CaptionFont = FONT as CaptionFont;

export interface CapWord { word: string; start: number; end: number }
export interface CaptionBlock { k: number; text: string; start: number; end: number; f0: number; f1: number; size: number; accent: [number, number][] }

/** Python's round: half to even (make_captions.py) */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x), d = x - f;
  if (Math.abs(d - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1;
  return Math.round(x);
}

const DASHES = /[‒–—―−]/g;
/** make_captions.py clean(): no trailing . , ; : and quotes, no leading quote; no dashes anywhere (3.6) */
export function cleanCaption(t: string): string {
  let s = t.trim().replace(DASHES, '').replace(/[.,;:"“”]+$/u, '').replace(/^["“]/u, '');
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
 * ends) to the next word's frame, or the word's end plus maxHold, at least 3 frames, never past the clip. Words are
 * relative to the clip start.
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

/** the width in pixels of a text at a pixel size: advances summed, each rounded to whole pixels (FreeType, no kerning) */
export function textWidth(text: string, size: number, font: CaptionFont = CAPTION_FONT_METRICS): number {
  const s = size / font.unitsPerEm;
  let x = 0;
  for (const ch of text) x += Math.round((font.advances[ch] ?? font.missing) * s);
  return x;
}

/** the size make_captions.py picks: the largest from size down whose doubled width / 2 and two strokes fit inkMax */
export function fitSize(text: string, style: CaptionStyle = REFS_STYLE, font: CaptionFont = CAPTION_FONT_METRICS): number {
  for (let s = style.size; s >= 12; s--) if (textWidth(text, s * 2, font) / 2 + style.stroke * 2 <= style.inkMax) return s;
  return 12;
}

/** Pillow getmetrics(): ascent and descent in whole pixels at a size */
export function fontMetrics(size: number, font: CaptionFont = CAPTION_FONT_METRICS): { ascent: number; descent: number } {
  const s = size / font.unitsPerEm;
  return { ascent: Math.ceil(font.ascender * s - 1e-9), descent: Math.ceil(-font.descender * s - 1e-9) };
}

/**
 * The box of a caption's ink with its stroke in frame shares [x0, y0, x1, y1] (y down): centred on cx, the line centre on
 * y; `scale` the pop of its first frame. The shadow is left out: it is a soft fringe, not a cover.
 */
export function captionBox(text: string, style: CaptionStyle = REFS_STYLE, scale = 1, font: CaptionFont = CAPTION_FONT_METRICS): [number, number, number, number] {
  const size = fitSize(text, style, font);
  const size2 = Math.max(8, roundHalfEven(size * 2 * scale));
  const sw = Math.max(1, roundHalfEven(style.stroke * 2 * scale)) / 2;
  const w = textWidth(text, size2, font) / 2 + 2 * sw;
  const m = fontMetrics(size2, font);
  const h = (m.ascent + m.descent) / 2 + 2 * sw;
  const { w: W, h: H } = CAPTION_FRAME;
  return [(style.cx - w / 2) / W, (style.y - h / 2) / H, (style.cx + w / 2) / W, (style.y + h / 2) / H];
}

/** the caption on the screen at clip time t (seconds from the clip start) and its box, or null between captions */
export function captionAt(blocks: CaptionBlock[], t: number, fps: number, style: CaptionStyle = REFS_STYLE): { block: CaptionBlock; box: [number, number, number, number] } | null {
  const f = Math.floor(t * fps + 1e-6);
  const b = blocks.find((x) => x.f0 <= f && f < x.f1);
  if (!b) return null;
  const pop = f === b.f0 && style.pop.length ? style.pop[0] : 1;
  return { block: b, box: captionBox(b.text, style, pop) };
}
