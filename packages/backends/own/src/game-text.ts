// The words over the frame in the game's own hand (ADR 0012, decision 43; the owner's words of 20 Nov 2026 about the
// plates of the counters: «переработай все подобные ии штуки, сделай качественно без ии шрифтов и паттернов»).
// Nothing here is designed anew: the letters are the game's own font page (8x8 px glyphs, their width by their
// pixels, a shadow one pixel down and right in a quarter of the colour), a line of a hero is the game's line of chat
// (a flat half-black strip), a title is the game's title (large letters, no plate), a counter and a deadline are the
// game's bar of a boss with its name over it, the clock of the deadline is the game's clock. Every pixel of the font
// is a whole number of pixels of the frame. Pure: pictures in, a picture out.
import type { Image } from '@sancho/assets/png';

export type Rgb = [number, number, number];
/** the game's own colours of the words of chat (the bright ones): what the words of a film may be coloured with */
export const GAME_COLORS: Record<string, string> = { white: '#ffffff', yellow: '#ffff55', gold: '#ffaa00', red: '#ff5555', green: '#55ff55', aqua: '#55ffff', blue: '#5555ff', pink: '#ff55ff', gray: '#aaaaaa' };
/** the colours the game has bars of a boss in */
export type BarColor = 'yellow' | 'red' | 'pink' | 'purple' | 'blue' | 'green' | 'white';

export interface GameFont { page: Image; /** the width of every glyph of the page in its pixels (0: no glyph) */ widths: number[] }
export interface GameUi { font: GameFont; bars: Partial<Record<BarColor, { background: Image; progress: Image }>>; /** the clock of the game by the time of day: frame 0 is noon, 16 the sunset */ clock: Image[] }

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

/** the signs the page has no glyph for, written with the ones it has */
const plain = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...');
const codes = (font: GameFont, text: string) => [...plain(text)].map((ch) => { const c = ch.charCodeAt(0); return c < 256 && font.widths[c] ? c : 63; });

/** The width of a line of words in the pixels of the font (a pixel between the glyphs). */
export function textWidth(font: GameFont, text: string): number {
  const cs = codes(font, text);
  return cs.reduce((w, c) => w + font.widths[c] + 1, 0) - (cs.length ? 1 : 0);
}

/** A line broken in two at the space nearest its middle when it is wider than `max` pixels of the font. */
export function wrapText(font: GameFont, text: string, max: number): string[] {
  if (textWidth(font, text) <= max) return [text];
  const words = text.split(' ');
  let best = 1, far = Infinity;
  for (let i = 1; i < words.length; i++) { const d = Math.abs(textWidth(font, words.slice(0, i).join(' ')) - textWidth(font, words.slice(i).join(' '))); if (d < far) { far = d; best = i; } }
  return words.length > 1 ? [words.slice(0, best).join(' '), words.slice(best).join(' ')] : [text];
}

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

/** what is written over the frame: a line of a hero (`row` 1 is the line over a line), a title at the bottom, a card of
 *  time at the top, a counter at the top (a bar under its words), a deadline (a clock, words, a bar that runs out) */
export interface Words { text: string; color: string; kind: 'line' | 'title' | 'card' | 'counter' | 'deadline'; row?: number; /** a title over a frame filled with a colour (a black screen): the picture under it is not seen */ back?: string; /** a deadline: how much of the day is left, 1 to 0 */ left?: number }

const barOf = (ui: GameUi, color: BarColor) => ui.bars[color] ?? ui.bars.yellow ?? Object.values(ui.bars)[0];
/** the bar of the game nearest to a colour of words */
const barColor = (c: Rgb): BarColor => (c[0] > 200 && c[1] > 200 && c[2] > 200 ? 'white' : c[0] > 200 && c[1] > 150 && c[2] < 150 ? 'yellow' : c[0] > 200 && c[2] > 200 ? 'pink' : c[0] > 200 ? 'red' : c[1] > 200 ? 'green' : 'blue');

/** The picture of the frame's size with one piece of words on it, the rest clear. Sizes are in shares of the frame's
 *  height (a pixel of the font is 7 pixels of a 1080 frame for a line, 9 for a title), so a smaller frame keeps the look. */
export function wordsImage(width: number, height: number, ui: GameUi, w: Words): Image {
  const img = blank(width, height), font = ui.font, color = hex(w.color), unit = height / 1080, px = (n: number) => Math.max(1, Math.round(n * unit));
  const centred = (text: string, y: number, k: number, c: Rgb = color) => drawText(img, font, text, Math.round((width - textWidth(font, text) * k) / 2), y, k, c);
  if (w.back) fillRect(img, 0, 0, width, height, hex(w.back), 1);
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
  // a counter and a deadline: the game's bar of a boss, its name over it. A counter's bar is full; a deadline's runs
  // out with the day and turns red at its end, and the game's clock stands before the words
  const kText = px(8), kBar = px(5), left = w.kind === 'deadline' ? Math.min(1, Math.max(0.04, w.left ?? 1)) : 1;
  const c: Rgb = w.kind === 'deadline' && left <= 0.25 ? hex(GAME_COLORS.red) : color, bar = barOf(ui, barColor(c));
  const y0 = Math.round(height * 0.05), tw = textWidth(font, w.text) * kText, clock = w.kind === 'deadline' && ui.clock.length ? ui.clock[Math.min(ui.clock.length - 1, Math.round((1 - left) * 16))] : null;
  const kIcon = px(4), iconW = clock ? clock.width * kIcon + 3 * kText : 0, x0 = Math.round((width - tw - iconW) / 2);
  if (clock) blit(img, clock, x0, y0 + Math.round((8 * kText - clock.height * kIcon) / 2), kIcon);
  drawText(img, font, w.text, x0 + iconW, y0, kText, c);
  if (bar) {
    const bx = Math.round((width - bar.background.width * kBar) / 2), by = y0 + 8 * kText + 3 * kText;
    blit(img, bar.background, bx, by, kBar);
    blit(img, bar.progress, bx, by, kBar, left);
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
