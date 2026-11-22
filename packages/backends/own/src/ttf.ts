// The metrics of a TrueType font file (ADR 0012, decision 53): what a line of words needs to be set by the font's own
// numbers, not by the ink of its glyphs (the coordinator's measure of 22 Nov 2026: by the ink, the words of «Not
// garlic!» ran together). The units of the em, the line, every glyph's advance and box, the kerning of pairs. Only what
// a caption reads; the glyphs themselves are drawn into a page by the tool that makes it (tools/font-page.ts). Pure:
// the bytes of a file in, numbers out.

export interface GlyphMetrics { advance: number; xMin: number; yMin: number; xMax: number; yMax: number }
export interface FontMetrics {
  /** the units of the em */
  em: number; ascender: number; descender: number; lineGap: number;
  /** a code of Latin-1 (0-255) to the metrics of its glyph; a code the font has no glyph for is not there */
  glyphs: Map<number, GlyphMetrics>;
  /** the kerning of a pair of codes, in units of the em (negative: nearer) */
  kern: Map<string, number>;
}

/** The metrics of a font from the bytes of its file (TrueType outlines: `glyf`; the `cmap` of Unicode). */
export function fontMetrics(bytes: Uint8Array): FontMetrics {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) === 'ttcf') throw new Error('шрифт: собрание шрифтов (ttc) не читается, нужен один файл ttf');
  const tables = new Map<string, number>();
  for (let i = 0, n = v.getUint16(4); i < n; i++) tables.set(tag(12 + 16 * i), v.getUint32(12 + 16 * i + 8));
  const at = (t: string) => { const o = tables.get(t); if (o === undefined) throw new Error(`шрифт: нет таблицы ${t.trim()}`); return o; };
  const head = at('head'), hhea = at('hhea'), hmtx = at('hmtx'), maxp = at('maxp'), cmap = at('cmap');
  const em = v.getUint16(head + 18), longLoca = v.getInt16(head + 50) === 1, count = v.getUint16(maxp + 4), hm = v.getUint16(hhea + 34);
  const advance = (g: number) => v.getUint16(hmtx + 4 * Math.min(g, hm - 1));
  // the box of a glyph: from the head of its outline (an empty glyph, a space, has none)
  const loca = tables.get('loca'), glyf = tables.get('glyf');
  const box = (g: number): [number, number, number, number] => {
    if (loca === undefined || glyf === undefined || g >= count) return [0, 0, 0, 0];
    const a = longLoca ? v.getUint32(loca + 4 * g) : v.getUint16(loca + 2 * g) * 2, b = longLoca ? v.getUint32(loca + 4 * g + 4) : v.getUint16(loca + 2 * g + 2) * 2;
    if (b <= a) return [0, 0, 0, 0];
    const o = glyf + a;
    return [v.getInt16(o + 2), v.getInt16(o + 4), v.getInt16(o + 6), v.getInt16(o + 8)];
  };
  // the Unicode map: format 4 of the Windows table (3, 1) or of Unicode (0, *)
  let sub = -1;
  for (let i = 0, n = v.getUint16(cmap + 2); i < n; i++) {
    const p = v.getUint16(cmap + 4 + 8 * i), e = v.getUint16(cmap + 6 + 8 * i), o = cmap + v.getUint32(cmap + 8 + 8 * i);
    if (v.getUint16(o) === 4 && ((p === 3 && e === 1) || p === 0)) { sub = o; if (p === 3) break; }
  }
  if (sub < 0) throw new Error('шрифт: нет карты Unicode (cmap 4)');
  const segs = v.getUint16(sub + 6) / 2, ends = sub + 14, starts = ends + 2 * segs + 2, deltas = starts + 2 * segs, ranges = deltas + 2 * segs;
  const glyphOf = (c: number): number => {
    for (let i = 0; i < segs; i++) {
      if (c > v.getUint16(ends + 2 * i)) continue;
      const s = v.getUint16(starts + 2 * i);
      if (c < s) return 0;
      const ro = v.getUint16(ranges + 2 * i), d = v.getInt16(deltas + 2 * i);
      if (!ro) return (c + d) & 0xffff;
      const g = v.getUint16(ranges + 2 * i + ro + 2 * (c - s));
      return g ? (g + d) & 0xffff : 0;
    }
    return 0;
  };
  const glyphs = new Map<number, GlyphMetrics>(), byGlyph = new Map<number, number[]>();
  for (let c = 32; c < 256; c++) {
    const g = glyphOf(c);
    if (!g) continue;
    const [xMin, yMin, xMax, yMax] = box(g);
    glyphs.set(c, { advance: advance(g), xMin, yMin, xMax, yMax });
    byGlyph.set(g, [...(byGlyph.get(g) ?? []), c]);
  }
  // the kerning of pairs: the old table `kern`, format 0 (the pairs of glyphs the codes have)
  const kern = new Map<string, number>(), k = tables.get('kern');
  if (k !== undefined) {
    let o = k + 4;
    for (let t = 0, n = v.getUint16(k + 2); t < n; t++) {
      const len = v.getUint16(o + 2), cov = v.getUint16(o + 4);
      if (cov >> 8 === 0 && cov & 1) for (let i = 0, pairs = v.getUint16(o + 6); i < pairs; i++) {
        const q = o + 14 + 6 * i, l = byGlyph.get(v.getUint16(q)), r = byGlyph.get(v.getUint16(q + 2)), val = v.getInt16(q + 4);
        if (l && r) for (const a of l) for (const b of r) kern.set(`${a},${b}`, val);
      }
      o += len;
    }
  }
  return { em, ascender: v.getInt16(hhea + 4), descender: v.getInt16(hhea + 6), lineGap: v.getInt16(hhea + 8), glyphs, kern };
}
