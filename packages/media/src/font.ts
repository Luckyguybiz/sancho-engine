// TrueType reader on own code: cmap (formats 4 and 12), horizontal metrics, glyf outlines with composite glyphs. Enough
// to lay out and rasterise caption words in the library fonts (Montserrat Black) the same way on every machine.
// Layout as Pillow's basic layout draws captions: advances summed, no kerning (the font has GPOS only, which basic
// layout ignores).

export interface Point { x: number; y: number }
/** a closed contour of line segments in font units, y up */
export type Contour = Point[];

export interface Glyph { advance: number; contours: Contour[] }

export interface Font {
  unitsPerEm: number; ascender: number; descender: number; // hhea, descender negative
  glyphIndex(cp: number): number;
  glyph(gid: number): Glyph;
}

function tables(b: DataView): Map<string, { off: number; len: number }> {
  const n = b.getUint16(4);
  const m = new Map<string, { off: number; len: number }>();
  for (let i = 0; i < n; i++) {
    const o = 12 + 16 * i;
    const tag = String.fromCharCode(b.getUint8(o), b.getUint8(o + 1), b.getUint8(o + 2), b.getUint8(o + 3));
    m.set(tag, { off: b.getUint32(o + 8), len: b.getUint32(o + 12) });
  }
  return m;
}

/** parse a .ttf file (glyf outlines); `flatten` = segments per quadratic curve */
export function parseFont(buf: Uint8Array, flatten = 8): Font {
  const b = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const T = tables(b);
  const need = (t: string) => { const x = T.get(t); if (!x) throw new Error(`шрифт: нет таблицы ${t}`); return x.off; };
  const head = need('head'), hhea = need('hhea'), maxp = need('maxp'), hmtx = need('hmtx'), loca = need('loca'), glyf = need('glyf'), cmap = need('cmap');
  const unitsPerEm = b.getUint16(head + 18), locFmt = b.getInt16(head + 50);
  const ascender = b.getInt16(hhea + 4), descender = b.getInt16(hhea + 6), nH = b.getUint16(hhea + 34);
  const numGlyphs = b.getUint16(maxp + 4);
  const locaAt = (i: number) => (locFmt === 0 ? b.getUint16(loca + 2 * i) * 2 : b.getUint32(loca + 4 * i));
  const advance = (g: number) => b.getUint16(hmtx + 4 * Math.min(g, nH - 1));

  // cmap: prefer (3,10) format 12, then (3,1) or (0,x) format 4
  let sub4 = -1, sub12 = -1;
  const nSub = b.getUint16(cmap + 2);
  for (let i = 0; i < nSub; i++) {
    const pid = b.getUint16(cmap + 4 + 8 * i), eid = b.getUint16(cmap + 6 + 8 * i), off = cmap + b.getUint32(cmap + 8 + 8 * i);
    const fmt = b.getUint16(off);
    if (fmt === 12 && (pid === 3 || pid === 0)) sub12 = off;
    if (fmt === 4 && ((pid === 3 && eid === 1) || pid === 0)) sub4 = off;
  }
  const map = new Map<number, number>();
  const glyphIndex = (cp: number): number => {
    const hit = map.get(cp);
    if (hit !== undefined) return hit;
    let g = 0;
    if (sub12 >= 0) {
      const n = b.getUint32(sub12 + 12);
      for (let i = 0; i < n; i++) {
        const o = sub12 + 16 + 12 * i, s = b.getUint32(o), e = b.getUint32(o + 4);
        if (cp >= s && cp <= e) { g = b.getUint32(o + 8) + (cp - s); break; }
      }
    } else if (sub4 >= 0 && cp <= 0xffff) {
      const segX2 = b.getUint16(sub4 + 6), ends = sub4 + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
      for (let i = 0; i < segX2 / 2; i++) {
        const end = b.getUint16(ends + 2 * i);
        if (cp > end) continue;
        const start = b.getUint16(starts + 2 * i);
        if (cp < start) break;
        const delta = b.getInt16(deltas + 2 * i), ro = b.getUint16(ranges + 2 * i);
        if (ro === 0) g = (cp + delta) & 0xffff;
        else { const gi = b.getUint16(ranges + 2 * i + ro + 2 * (cp - start)); g = gi ? (gi + delta) & 0xffff : 0; }
        break;
      }
    }
    map.set(cp, g);
    return g;
  };

  const cache = new Map<number, Glyph>();
  const outline = (gid: number, depth: number): Contour[] => {
    if (gid >= numGlyphs || depth > 8) return [];
    const o = glyf + locaAt(gid), len = locaAt(gid + 1) - locaAt(gid);
    if (len <= 0) return [];
    const nc = b.getInt16(o);
    if (nc >= 0) return simple(o, nc);
    // composite
    const out: Contour[] = [];
    let p = o + 10, more = true;
    while (more) {
      const flags = b.getUint16(p), cg = b.getUint16(p + 2); p += 4;
      let dx: number, dy: number;
      if (flags & 1) { dx = b.getInt16(p); dy = b.getInt16(p + 2); p += 4; } else { dx = b.getInt8(p); dy = b.getInt8(p + 1); p += 2; }
      let a = 1, bb = 0, c = 0, d = 1;
      const f2 = (q: number) => b.getInt16(q) / 16384;
      if (flags & 0x8) { a = d = f2(p); p += 2; }
      else if (flags & 0x40) { a = f2(p); d = f2(p + 2); p += 4; }
      else if (flags & 0x80) { a = f2(p); bb = f2(p + 2); c = f2(p + 4); d = f2(p + 6); p += 8; }
      if (!(flags & 2)) { dx = 0; dy = 0; } // point matching: not used by our fonts
      for (const ct of outline(cg, depth + 1)) out.push(ct.map((q) => ({ x: a * q.x + c * q.y + dx, y: bb * q.x + d * q.y + dy })));
      more = (flags & 0x20) !== 0;
    }
    return out;
  };
  const simple = (o: number, nc: number): Contour[] => {
    const endPts: number[] = [];
    for (let i = 0; i < nc; i++) endPts.push(b.getUint16(o + 10 + 2 * i));
    const np = nc ? endPts[nc - 1] + 1 : 0;
    let p = o + 10 + 2 * nc;
    p += 2 + b.getUint16(p); // instructions
    const flags: number[] = [];
    while (flags.length < np) {
      const f = b.getUint8(p++);
      flags.push(f);
      if (f & 8) { let r = b.getUint8(p++); while (r-- > 0) flags.push(f); }
    }
    const xs: number[] = [], ys: number[] = [];
    let v = 0;
    for (let i = 0; i < np; i++) {
      const f = flags[i];
      if (f & 2) { const d = b.getUint8(p++); v += f & 16 ? d : -d; } else if (!(f & 16)) { v += b.getInt16(p); p += 2; }
      xs.push(v);
    }
    v = 0;
    for (let i = 0; i < np; i++) {
      const f = flags[i];
      if (f & 4) { const d = b.getUint8(p++); v += f & 32 ? d : -d; } else if (!(f & 32)) { v += b.getInt16(p); p += 2; }
      ys.push(v);
    }
    const out: Contour[] = [];
    let s = 0;
    for (const e of endPts) {
      const pts = [];
      for (let i = s; i <= e; i++) pts.push({ x: xs[i], y: ys[i], on: (flags[i] & 1) === 1 });
      s = e + 1;
      if (pts.length) out.push(flattenQuad(pts, flatten));
    }
    return out;
  };
  const glyph = (gid: number): Glyph => {
    let g = cache.get(gid);
    if (!g) { g = { advance: advance(gid), contours: outline(gid, 0) }; cache.set(gid, g); }
    return g;
  };
  return { unitsPerEm, ascender, descender, glyphIndex, glyph };
}

/** a TrueType contour of on- and off-curve points to line segments (implied on-curve midpoints between two off points) */
function flattenQuad(pts: { x: number; y: number; on: boolean }[], k: number): Contour {
  const n = pts.length;
  let first = pts.findIndex((q) => q.on);
  const seq = [...pts];
  if (first < 0) { // all off-curve: start at the midpoint of the first two
    seq.unshift({ x: (pts[0].x + pts[n - 1].x) / 2, y: (pts[0].y + pts[n - 1].y) / 2, on: true });
    first = 0;
  }
  const ring = [...seq.slice(first), ...seq.slice(0, first)];
  const out: Point[] = [{ x: ring[0].x, y: ring[0].y }];
  let cur = ring[0];
  const m = ring.length;
  for (let i = 1; i <= m; i++) {
    const q = ring[i % m];
    if (q.on) { out.push({ x: q.x, y: q.y }); cur = q; continue; }
    const nx = ring[(i + 1) % m];
    const end = nx.on ? nx : { x: (q.x + nx.x) / 2, y: (q.y + nx.y) / 2, on: true };
    for (let s = 1; s <= k; s++) {
      const t = s / k, u = 1 - t;
      out.push({ x: u * u * cur.x + 2 * u * t * q.x + t * t * end.x, y: u * u * cur.y + 2 * u * t * q.y + t * t * end.y });
    }
    cur = end;
    if (nx.on) i++;
  }
  return out;
}

export interface Placed { gid: number; x: number; char: number } // x in pixels from the text start, char index in the text

/** glyph positions of a text at a pixel size: advances summed in 26.6 fixed point like FreeType, no kerning */
export function layout(font: Font, text: string, size: number): { glyphs: Placed[]; width: number } {
  const s = size / font.unitsPerEm;
  const glyphs: Placed[] = [];
  let x = 0, ci = 0;
  for (const ch of text) {
    const gid = font.glyphIndex(ch.codePointAt(0)!);
    glyphs.push({ gid, x, char: ci });
    // FreeType gives the advance hinted to whole pixels at this size (the caption fonts are hinted): round per glyph
    x += Math.round(font.glyph(gid).advance * s);
    ci += ch.length;
  }
  return { glyphs, width: x };
}

/** Pillow ImageFont.getmetrics(): ascent and descent in whole pixels at a size */
export function metrics(font: Font, size: number): { ascent: number; descent: number } {
  const s = size / font.unitsPerEm;
  return { ascent: Math.ceil(font.ascender * s - 1e-9), descent: Math.ceil(-font.descender * s - 1e-9) };
}
