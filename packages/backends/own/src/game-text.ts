// The words over the frame (ADR 0012, decisions 43 and 53). Two hands, chosen in one place of the library
// (`fonts/words.json`, written by tools/font-page.ts):
//  - the words font of the series (decision 53, the coordinator's choice of 22 Nov 2026 after the owner's «шрифт
//    попробуй сделать как у референса»; the reference is Maizen): a font file of the computer drawn once into a page of
//    glyphs with the font's own metrics (the advance of every glyph, the kerning of pairs, the width of a space). A line
//    of a hero is one or two rows in the middle of the frame, their middle at 0.80 of its height, the letters about
//    0.095 of it, in the hero's colour with a thick white outline, a thin dark one over it and a soft shadow under
//    everything; no plate, no name. A title is the same, larger, in yellow when it has no colour of its own;
//  - the game's own font page (decision 43; 8x8 px glyphs, a pixel of the font a whole number of pixels of the frame)
//    when the library names no words font: a line is the game's line of chat, a title the game's title.
// A counter and a deadline are small in the top corner of the frame (the owner's words of 22 Nov 2026: «верхние вот эти
// надписи Sunset сделать поменьше… они прям полэкрана загораживают»), two of them one under the other; the bar of a
// boss of the game and its clock stay the game's own. Pure: pictures in, a picture out.
import type { Image } from '@sancho/assets/png';

export type Rgb = [number, number, number];
/** the game's own colours of the words of chat (the bright ones): what the words of a film may be coloured with */
export const GAME_COLORS: Record<string, string> = { white: '#ffffff', yellow: '#ffff55', gold: '#ffaa00', red: '#ff5555', green: '#55ff55', aqua: '#55ffff', blue: '#5555ff', pink: '#ff55ff', gray: '#aaaaaa' };
/** the colours the game has bars of a boss in */
export type BarColor = 'yellow' | 'red' | 'pink' | 'purple' | 'blue' | 'green' | 'white';

export interface GameFont { page: Image; /** the width of every glyph of the page in its pixels (0: no glyph) */ widths: number[] }
/** a glyph of a words font: its metrics in units of the em and where its pen stands on the baseline in the page */
export interface SmoothGlyph { advance: number; xMin: number; yMin: number; xMax: number; yMax: number; /** the pen of the glyph on its baseline, pixels of the page */ ox: number; oy: number }
/** A font of the computer drawn into a page of glyphs (tools/font-page.ts): the page (the glyphs white on black, or
 *  in its alpha), how many pixels of the page an em is, the font's own metrics. */
export interface SmoothFont { name: string; page: Image; cell: number; cols: number; size: number; em: number; ascender: number; descender: number; glyphs: Map<number, SmoothGlyph>; kern: Map<string, number> }
/** the look of the words font: shares of the em (strokes, shadow) and of the frame's height (sizes, places) */
export interface WordsLook {
  line: { size: number; center: number; width: number }; title: { size: number; center: number }; card: { size: number; center: number };
  plate: { size: number; margin: number };
  white: number; dark: number; shadow: { dx: number; dy: number; blur: number; alpha: number };
}
/** the look the coordinator set by the reference (22 Nov 2026) */
export const WORDS_LOOK: WordsLook = {
  line: { size: 0.095, center: 0.8, width: 0.86 }, title: { size: 0.13, center: 0.8 }, card: { size: 0.11, center: 0.13 },
  plate: { size: 0.04, margin: 0.025 },
  white: 0.11, dark: 0.035, shadow: { dx: 0.04, dy: 0.06, blur: 0.05, alpha: 0.55 },
};
export interface GameUi {
  font: GameFont; bars: Partial<Record<BarColor, { background: Image; progress: Image }>>; /** the clock of the game by the time of day: frame 0 is noon, 16 the sunset */ clock: Image[];
  /** the words font of the library (`fonts/words.json`); without it the words are in the game's font */
  words?: SmoothFont; look?: WordsLook;
}

const hex = (c: string): Rgb => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c); if (!m) throw new Error(`цвет надписи «${c}» не цвет`); return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)]; };
const alphaAt = (img: Image, x: number, y: number) => (img.channels === 4 ? img.data[(y * img.width + x) * 4 + 3] : 255);

/** The font of the game from its page of 16x16 glyphs of 8x8 px: the width of a glyph is where its last pixel stands;
 *  a space is three pixels wide, as in the game. */
export function gameFont(page: Image): GameFont {
  if (page.width !== 128 || page.height !== 128) throw new Error(`страница шрифта игры ${page.width}x${page.height}, ожидалась 128x128`);
  const widths: number[] = [];
  for (let code = 0; code < 256; code++) {
    const cx = (code % 16) * 8, cy = Math.floor(code / 16) * 8;
    let w = 0;
    for (let x = 7; x >= 0 && !w; x--) for (let y = 0; y < 8; y++) if (alphaAt(page, cx + x, cy + y) > 0) { w = x + 1; break; }
    widths.push(w);
  }
  widths[32] = 3;
  return { page, widths };
}

/** the record of a page of a words font, as tools/font-page.ts writes it beside the page */
export interface SmoothFontRecord { name: string; source?: string; page: string; cell: number; cols: number; size: number; em: number; ascender: number; descender: number; glyphs: Record<string, [number, number, number, number, number, number, number]>; kern?: Record<string, number> }
/** A words font from its page and its record. */
export function smoothFont(page: Image, rec: SmoothFontRecord): SmoothFont {
  if (page.width < rec.cell * rec.cols) throw new Error(`страница шрифта ${rec.name}: ${page.width} px, а клеток ${rec.cols} по ${rec.cell}`);
  const glyphs = new Map<number, SmoothGlyph>();
  for (const [c, [advance, xMin, yMin, xMax, yMax, ox, oy]] of Object.entries(rec.glyphs)) glyphs.set(Number(c), { advance, xMin, yMin, xMax, yMax, ox, oy });
  if (!glyphs.has(32)) throw new Error(`у шрифта ${rec.name} нет пробела`);
  return { name: rec.name, page, cell: rec.cell, cols: rec.cols, size: rec.size, em: rec.em, ascender: rec.ascender, descender: rec.descender, glyphs, kern: new Map(Object.entries(rec.kern ?? {})) };
}

/** the signs the page has no glyph for, written with the ones it has */
const plain = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...');
const codes = (font: GameFont, text: string) => [...plain(text)].map((ch) => { const c = ch.charCodeAt(0); return c < 256 && font.widths[c] ? c : 63; });
const smoothCodes = (f: SmoothFont, text: string) => [...plain(text)].map((ch) => { const c = ch.charCodeAt(0); return f.glyphs.has(c) ? c : 63; });

/** The width of a line of words in the pixels of the font (a pixel between the glyphs). */
export function textWidth(font: GameFont, text: string): number {
  const cs = codes(font, text);
  return cs.reduce((w, c) => w + font.widths[c] + 1, 0) - (cs.length ? 1 : 0);
}
/** The width of a line in a words font at a size (pixels of the frame to an em): the advances of its glyphs and the
 *  kerning of their pairs, the font's own numbers (a space is as wide as the font makes it). */
export function smoothWidth(f: SmoothFont, text: string, size: number, look?: WordsLook): number {
  const cs = smoothCodes(f, text), sp = spacing(size, look);
  let w = 0;
  for (const [i, c] of cs.entries()) w += ((f.glyphs.get(c)!.advance + (i ? f.kern.get(`${cs[i - 1]},${c}`) ?? 0 : 0)) * size) / f.em + (i ? sp.letter : 0) + (c === 32 ? sp.space : 0);
  return w;
}
/** what the outline of the words adds to the gaps, pixels: its ink grows by the outline on every side, so a space is
 *  wider by the outline of the two words round it (the gap between two words stays the font's own, the coordinator's
 *  note of 22 Nov 2026: «слова слиплись»), and the letters stand a little apart for the outline between them */
function spacing(size: number, look?: WordsLook): { letter: number; space: number } {
  if (!look) return { letter: 0, space: 0 };
  const t = (look.white + look.dark) * size;
  return { letter: 0.25 * t, space: 1.5 * t };
}

/** A line broken in two at the space nearest its middle when it is wider than `max` (in the units `width` measures). */
function wrapBy(width: (t: string) => number, text: string, max: number): string[] {
  if (width(text) <= max) return [text];
  const words = text.split(' ');
  let best = 1, far = Infinity;
  for (let i = 1; i < words.length; i++) { const d = Math.abs(width(words.slice(0, i).join(' ')) - width(words.slice(i).join(' '))); if (d < far) { far = d; best = i; } }
  return words.length > 1 ? [words.slice(0, best).join(' '), words.slice(best).join(' ')] : [text];
}
/** A line broken in two at the space nearest its middle when it is wider than `max` pixels of the font. */
export const wrapText = (font: GameFont, text: string, max: number): string[] => wrapBy((t) => textWidth(font, t), text, max);

export const blank = (width: number, height: number): Image => ({ width, height, channels: 4, data: new Uint8Array(width * height * 4) });

/** one pixel laid over a picture (straight alpha) */
function over(dst: Image, x: number, y: number, c: Rgb, a: number): void {
  if (x < 0 || y < 0 || x >= dst.width || y >= dst.height || a <= 0) return;
  const o = (y * dst.width + x) * 4, d = dst.data, da = d[o + 3] / 255, oa = a + da * (1 - a);
  for (let k = 0; k < 3; k++) d[o + k] = Math.round((c[k] * a + d[o + k] * da * (1 - a)) / oa);
  d[o + 3] = Math.round(oa * 255);
}
export function fillRect(dst: Image, x0: number, y0: number, w: number, h: number, c: Rgb, a: number): void {
  for (let y = Math.max(0, y0); y < Math.min(dst.height, y0 + h); y++) for (let x = Math.max(0, x0); x < Math.min(dst.width, x0 + w); x++) over(dst, x, y, c, a);
}

/** A picture of the game laid over the frame, every pixel of it `k` pixels of the frame (never smoothed); `clip` keeps
 *  only its first share in width (the bar of a boss as far as it is full). */
export function blit(dst: Image, src: Image, x0: number, y0: number, k: number, clip = 1): void {
  const w = Math.round(src.width * Math.min(1, Math.max(0, clip)));
  for (let sy = 0; sy < src.height; sy++) for (let sx = 0; sx < w; sx++) {
    const o = (sy * src.width + sx) * src.channels, a = (src.channels === 4 ? src.data[o + 3] : 255) / 255;
    if (a > 0) fillRect(dst, x0 + sx * k, y0 + sy * k, k, k, [src.data[o], src.data[o + 1], src.data[o + 2]], a);
  }
}

/** A line of words in the game's font with its shadow: the left top corner at (x0, y0), `k` pixels of the frame to a
 *  pixel of the font. */
export function drawText(dst: Image, font: GameFont, text: string, x0: number, y0: number, k: number, color: Rgb): void {
  const shade: Rgb = [Math.round(color[0] / 4), Math.round(color[1] / 4), Math.round(color[2] / 4)];
  for (const [dx, dy, c] of [[k, k, shade], [0, 0, color]] as [number, number, Rgb][]) {
    let x = x0 + dx;
    for (const code of codes(font, text)) {
      const cx = (code % 16) * 8, cy = Math.floor(code / 16) * 8;
      if (code !== 32) for (let gy = 0; gy < 8; gy++) for (let gx = 0; gx < font.widths[code]; gx++) if (alphaAt(font.page, cx + gx, cy + gy) > 0) fillRect(dst, x + gx * k, y0 + dy + gy * k, k, k, c, 1);
      x += (font.widths[code] + 1) * k;
    }
  }
}

// ---------------------------------------------------------------- the words font: a cover, its strokes, its shadow
/** the cover of a glyph page at a point (its grey or its alpha), between its pixels */
function pageAt(p: Image, x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
  const fx = Math.floor(x), fy = Math.floor(y), tx = x - fx, ty = y - fy;
  const v = (a: number, b: number) => { if (a < x0 || b < y0 || a >= x1 || b >= y1) return 0; const o = (b * p.width + a) * p.channels; return p.channels === 4 ? p.data[o + 3] : p.data[o]; };
  return ((v(fx, fy) * (1 - tx) + v(fx + 1, fy) * tx) * (1 - ty) + (v(fx, fy + 1) * (1 - tx) + v(fx + 1, fy + 1) * tx) * ty) / 255;
}
/** The cover of a line of words in a words font, pen at x on the baseline y, `size` pixels to an em, laid into a
 *  field of covers (0-1) of a width `w`. */
function coverText(field: Float32Array, w: number, h: number, f: SmoothFont, text: string, x: number, y: number, size: number, look?: WordsLook): void {
  const s = size / f.em, q = f.size / size, cs = smoothCodes(f, text), ss = q > 1.2 ? 2 : 1, sp = spacing(size, look);
  let pen = x;
  for (const [i, c] of cs.entries()) {
    const g = f.glyphs.get(c)!;
    if (i) pen += (f.kern.get(`${cs[i - 1]},${c}`) ?? 0) * s + sp.letter;
    if (c === 32) pen += sp.space;
    if (g.xMax > g.xMin) {
      const cx = (c % f.cols) * f.cell, cy = Math.floor(c / f.cols) * f.cell;
      const dx0 = Math.max(0, Math.floor(pen + g.xMin * s) - 1), dx1 = Math.min(w, Math.ceil(pen + g.xMax * s) + 2);
      const dy0 = Math.max(0, Math.floor(y - g.yMax * s) - 1), dy1 = Math.min(h, Math.ceil(y - g.yMin * s) + 2);
      for (let dy = dy0; dy < dy1; dy++) for (let dx = dx0; dx < dx1; dx++) {
        let a = 0;
        for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) a += pageAt(f.page, cx + g.ox + (dx + (sx + 0.5) / ss - pen) * q - 0.5, cy + g.oy + (dy + (sy + 0.5) / ss - y) * q - 0.5, cx, cy, cx + f.cell, cy + f.cell);
        a /= ss * ss;
        const o = dy * w + dx;
        if (a > field[o]) field[o] = a;
      }
    }
    pen += g.advance * s;
  }
}
/** the squared distance of every point of a field to the nearest point that is in (the exact transform by rows and
 *  columns of Felzenszwalb and Huttenlocher) */
function distances(inside: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e10, d = new Float32Array(w * h), f = new Float64Array(Math.max(w, h)), out = new Float64Array(Math.max(w, h)), v = new Int32Array(Math.max(w, h)), z = new Float64Array(Math.max(w, h) + 1);
  const pass = (n: number) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; out[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
  };
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = inside[y * w + x] ? 0 : INF; pass(h); for (let y = 0; y < h; y++) d[y * w + x] = out[y]; }
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) f[x] = d[y * w + x]; pass(w); for (let x = 0; x < w; x++) d[y * w + x] = out[x]; }
  return d;
}
/** a field blurred by a box twice (a soft shadow) */
function blurred(a: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return a;
  let src = a;
  for (let pass = 0; pass < 2; pass++) {
    const tmp = new Float32Array(w * h), dst = new Float32Array(w * h), n = 2 * r + 1;
    for (let y = 0; y < h; y++) { let s = 0; for (let x = -r; x <= r; x++) s += src[y * w + Math.min(w - 1, Math.max(0, x))]; for (let x = 0; x < w; x++) { tmp[y * w + x] = s / n; s += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)]; } }
    for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]; for (let y = 0; y < h; y++) { dst[y * w + x] = s / n; s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; } }
    src = dst;
  }
  return src;
}
/** the dark of a colour: its own hue, near black */
const darkOf = (c: Rgb): Rgb => [Math.round(c[0] * 0.18), Math.round(c[1] * 0.18), Math.round(c[2] * 0.18)];

/** Rows of words in a words font laid over a picture: each row by its pen and baseline, all of one size and colour.
 *  The letters in the colour, a thick white outline round them with round joins, a thin dark one round that, a soft
 *  shadow down and to the right under everything (the look of the reference). */
export function drawSmooth(dst: Image, f: SmoothFont, rows: readonly { text: string; x: number; y: number }[], size: number, color: Rgb, look: WordsLook = WORDS_LOOK): void {
  if (!rows.length) return;
  const rw = look.white * size, rd = rw + look.dark * size, sh = look.shadow, pad = Math.ceil(rd + sh.blur * size * 2 + Math.max(sh.dx, sh.dy) * size + 2);
  const lo = Math.max(0, Math.floor(Math.min(...rows.map((r) => r.x))) - pad), hi = Math.min(dst.width, Math.ceil(Math.max(...rows.map((r) => r.x + smoothWidth(f, r.text, size, look)))) + pad);
  const top = Math.max(0, Math.floor(Math.min(...rows.map((r) => r.y)) - (f.ascender * size) / f.em) - pad), bottom = Math.min(dst.height, Math.ceil(Math.max(...rows.map((r) => r.y)) - (f.descender * size) / f.em) + pad);
  const w = hi - lo, h = bottom - top;
  if (w <= 0 || h <= 0) return;
  const fill = new Float32Array(w * h);
  for (const r of rows) coverText(fill, w, h, f, plain(r.text), r.x - lo, r.y - top, size, look);
  const inside = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) inside[i] = fill[i] >= 0.5 ? 1 : 0;
  const d2 = distances(inside, w, h), white = new Float32Array(w * h), dark = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const d = inside[i] ? 0 : Math.sqrt(d2[i]) - 0.5;
    white[i] = Math.max(fill[i], Math.min(1, Math.max(0, rw + 0.5 - d)));
    dark[i] = Math.max(white[i], Math.min(1, Math.max(0, rd + 0.5 - d)));
  }
  // the shadow: the whole of the words moved down and to the right, blurred
  const shade = new Float32Array(w * h), ox = Math.round(sh.dx * size), oy = Math.round(sh.dy * size);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = x - ox, sy = y - oy; if (sx >= 0 && sy >= 0 && sx < w && sy < h) shade[y * w + x] = dark[sy * w + sx]; }
  const soft = blurred(shade, w, h, Math.round(sh.blur * size)), dc = darkOf(color);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (soft[i] > 0.004) over(dst, lo + x, top + y, [0, 0, 0], soft[i] * sh.alpha);
    if (dark[i] > 0) over(dst, lo + x, top + y, dc, dark[i]);
    if (white[i] > 0) over(dst, lo + x, top + y, [255, 255, 255], white[i]);
    if (fill[i] > 0) over(dst, lo + x, top + y, color, fill[i]);
  }
}

/** what is written over the frame: a line of a hero (`row` 1 is the line over a line), a title at the bottom, a card of
 *  time at the top, a counter at the top (a bar under its words), a deadline (a clock, words, a bar that runs out) */
export interface Words { text: string; color: string; kind: 'line' | 'title' | 'card' | 'counter' | 'deadline'; row?: number; /** a title over a frame filled with a colour (a black screen): the picture under it is not seen */ back?: string; /** a deadline: how much of the day is left, 1 to 0 */ left?: number; /** a counter or a deadline: its place among the plates shown at once, 0 the top one */ slot?: number }

const barOf = (ui: GameUi, color: BarColor) => ui.bars[color] ?? ui.bars.yellow ?? Object.values(ui.bars)[0];
/** the bar of the game nearest to a colour of words */
const barColor = (c: Rgb): BarColor => (c[0] > 200 && c[1] > 200 && c[2] > 200 ? 'white' : c[0] > 200 && c[1] > 150 && c[2] < 150 ? 'yellow' : c[0] > 200 && c[2] > 200 ? 'pink' : c[0] > 200 ? 'red' : c[1] > 200 ? 'green' : 'blue');

/** the corner of the frame the plates of counters and deadlines stand in, the same over the whole film: the one where
 *  the faces of the heroes are fewer. Measured on the four acts of episode 2 (22 Nov 2026, ADR 0012 decision 53): a face
 *  reaches into the top left quarter of the width and fifth of the height on 7, 6, 9 and 12% of the frames, into the
 *  top right on 5, 2, 5 and 11% */
export const PLATE_CORNER: 'left' | 'right' = 'right';
/** the size of a plate's parts in pixels of the frame: the words, the clock and the bar of the game (a pixel of the
 *  game's picture is a whole number of pixels of the frame) */
const plateSizes = (height: number, look: WordsLook) => { const unit = height / 1080; return { size: Math.round(look.plate.size * height), k: Math.max(1, Math.round(2 * unit)), kText: Math.max(1, Math.round(4 * unit)), margin: Math.round(look.plate.margin * height), gap: Math.max(2, Math.round(8 * unit)) }; };
export interface Box { x0: number; y0: number; x1: number; y1: number }
/** Where a counter or a deadline stands in the frame: its box (the clock, the words and the bar), by its slot. */
export function plateBox(width: number, height: number, ui: GameUi, w: Words): Box {
  const look = ui.look ?? WORDS_LOOK, p = plateSizes(height, look), clock = w.kind === 'deadline' && ui.clock.length ? ui.clock[0] : null;
  const textW = ui.words ? smoothWidth(ui.words, w.text, p.size, look) : textWidth(ui.font, w.text) * p.kText, textH = ui.words ? p.size : 8 * p.kText;
  const bar = barOf(ui, 'yellow'), iconW = clock ? clock.width * p.k + p.gap : 0, barH = bar ? bar.background.height * p.k : 0, barW = bar ? bar.background.width * p.k : 0;
  const bw = Math.round(Math.max(iconW + textW, barW)), bh = Math.round(textH + (bar ? p.gap + barH : 0));
  const y0 = p.margin + (w.slot ?? 0) * (bh + p.gap * 2), x0 = PLATE_CORNER === 'left' ? p.margin : width - p.margin - bw;
  return { x0, y0, x1: x0 + bw, y1: y0 + bh };
}

/** The picture of the frame's size with one piece of words on it, the rest clear. Sizes are in shares of the frame's
 *  height, so a smaller frame keeps the look. */
export function wordsImage(width: number, height: number, ui: GameUi, w: Words): Image {
  const img = blank(width, height), font = ui.font, look = ui.look ?? WORDS_LOOK, color = hex(w.color), unit = height / 1080, px = (n: number) => Math.max(1, Math.round(n * unit));
  const centred = (text: string, y: number, k: number, c: Rgb = color) => drawText(img, font, text, Math.round((width - textWidth(font, text) * k) / 2), y, k, c);
  if (w.back) fillRect(img, 0, 0, width, height, hex(w.back), 1);
  const wf = ui.words;
  if (wf && w.kind !== 'counter' && w.kind !== 'deadline') {
    // the words font: one or two rows in the middle of the frame. A title or a card without a colour of its own is
    // yellow (white letters on a white outline do not read)
    const which = w.kind === 'line' ? look.line : w.kind === 'card' ? look.card : look.title;
    const fillC = w.kind !== 'line' && w.color.toLowerCase() === '#ffffff' ? hex(GAME_COLORS.yellow) : color;
    let size = which.size * height;
    const max = width * look.line.width;
    let rows = wrapBy((t) => smoothWidth(wf, t, size, look), w.text, max);
    while (size > 8 && Math.max(...rows.map((r) => smoothWidth(wf, r, size, look))) > max) { size *= 0.94; rows = wrapBy((t) => smoothWidth(wf, t, size, look), w.text, max); }
    // the middle of the rows at their place: a row's middle is half the height of a capital over its baseline
    const cap = ((wf.glyphs.get(72)?.yMax ?? wf.em * 0.72) * size) / wf.em, step = size * 1.12;
    const centre = (w.back ? 0.5 : which.center) * height - (w.row ?? 0) * (rows.length * step + size * 0.35);
    const base0 = centre + cap / 2 - ((rows.length - 1) * step) / 2;
    drawSmooth(img, wf, rows.map((r, i) => ({ text: r, x: (width - smoothWidth(wf, r, size, look)) / 2, y: base0 + i * step })), size, fillC, look);
    return img;
  }
  if (w.kind === 'line') {
    // the game's line of chat: a flat strip of half black under the words, no corners rounded, the words in the
    // hero's colour; a long line goes in two rows of one strip
    let k = px(7);
    let rows = wrapText(font, w.text, Math.floor((width * 0.9) / k) - 6);
    while (k > 2 && Math.max(...rows.map((r) => textWidth(font, r))) * k > width * 0.92) { k--; rows = wrapText(font, w.text, Math.floor((width * 0.9) / k) - 6); }
    const lineH = 10 * k, boxW = (Math.max(...rows.map((r) => textWidth(font, r))) + 6) * k, boxH = rows.length * lineH + 2 * k;
    const bottom = Math.round(height * 0.94) - (w.row ?? 0) * (12 * k + 2 * k), x0 = Math.round((width - boxW) / 2), y0 = bottom - boxH;
    fillRect(img, x0, y0, boxW, boxH, [0, 0, 0], 0.5);
    rows.forEach((r, i) => centred(r, y0 + 2 * k + i * lineH, k));
    return img;
  }
  if (w.kind === 'title' || w.kind === 'card') {
    // the game's title: large letters with their shadow and nothing else, at the bottom third or at the top
    let k = px(9);
    while (k > 2 && textWidth(font, w.text) * k > width * 0.9) k--;
    // over a filled frame the title stands in the middle (the bottom is left to the line of a voice in the dark)
    centred(w.text, w.back ? Math.round((height - 8 * k) / 2) : w.kind === 'card' ? Math.round(height * 0.07) : Math.round(height * 0.8), k);
    return img;
  }
  // a counter and a deadline: small in the top corner, the clock of the game before the words of a deadline, the bar
  // of a boss of the game under them (a counter's full, a deadline's running out with the day, red at its end)
  const p = plateSizes(height, look), left = w.kind === 'deadline' ? Math.min(1, Math.max(0.04, w.left ?? 1)) : 1;
  const c: Rgb = w.kind === 'deadline' && left <= 0.25 ? hex(GAME_COLORS.red) : color, bar = barOf(ui, barColor(c));
  const b = plateBox(width, height, ui, w), clock = w.kind === 'deadline' && ui.clock.length ? ui.clock[Math.min(ui.clock.length - 1, Math.round((1 - left) * 16))] : null;
  const textH = wf ? p.size : 8 * p.kText, iconW = clock ? clock.width * p.k + p.gap : 0;
  const textW = wf ? smoothWidth(wf, w.text, p.size, look) : textWidth(font, w.text) * p.kText, barW = bar ? bar.background.width * p.k : 0;
  // the clock and the words stand against the corner's side, the bar under them
  const rowW = iconW + textW, rowX = PLATE_CORNER === 'left' ? b.x0 : b.x1 - rowW, barX = PLATE_CORNER === 'left' ? b.x0 : b.x1 - barW;
  if (clock) blit(img, clock, Math.round(rowX), b.y0 + Math.round((textH - clock.height * p.k) / 2), p.k);
  if (wf) {
    const cap = ((wf.glyphs.get(72)?.yMax ?? wf.em * 0.72) * p.size) / wf.em;
    drawSmooth(img, wf, [{ text: w.text, x: rowX + iconW, y: b.y0 + (textH + cap) / 2 }], p.size, c, look);
  } else drawText(img, font, w.text, Math.round(rowX + iconW), b.y0, p.kText, c);
  if (bar) {
    const by = b.y0 + textH + p.gap;
    blit(img, bar.background, Math.round(barX), Math.round(by), p.k);
    blit(img, bar.progress, Math.round(barX), Math.round(by), p.k, left);
  }
  return img;
}

/** A picture with clear places laid over another of the same size (the words of a moment over its still). */
export function layOver(dst: Image, src: Image): void {
  if (dst.width !== src.width || dst.height !== src.height || src.channels !== 4) throw new Error('надпись и кадр разного размера');
  const n = dst.width * dst.height, dc = dst.channels;
  for (let i = 0; i < n; i++) {
    const a = src.data[i * 4 + 3] / 255;
    if (a > 0) for (let k = 0; k < 3; k++) dst.data[i * dc + k] = Math.round(src.data[i * 4 + k] * a + dst.data[i * dc + k] * (1 - a));
  }
}
