// Own rasteriser for caption text: outlines to a supersampled mask (non-zero winding), coverage by box filter, a round
// stroke by exact Euclidean distance transform of the mask, Gaussian blur for the shadow, compositing in premultiplied
// alpha. Integer and float arithmetic only, no platform text engine: the same bytes on macOS and Windows.

export interface Edge { x0: number; y0: number; x1: number; y1: number; dir: 1 | -1 }

/** non-zero winding mask at F samples per pixel per axis over a w x h pixel box; edges in pixel units, y down */
export function fillMask(edges: Edge[], w: number, h: number, F: number): Uint8Array {
  const W = w * F, H = h * F;
  const m = new Uint8Array(W * H);
  // bucket edges by the sub-rows they span
  const rows: number[][] = Array.from({ length: H }, () => []);
  edges.forEach((e, k) => {
    const ya = Math.min(e.y0, e.y1) * F - 0.5, yb = Math.max(e.y0, e.y1) * F - 0.5;
    for (let r = Math.max(0, Math.ceil(ya)); r <= Math.min(H - 1, Math.floor(yb)); r++) rows[r].push(k);
  });
  const xs: number[] = [], ds: number[] = [];
  for (let r = 0; r < H; r++) {
    const yc = (r + 0.5) / F;
    xs.length = 0; ds.length = 0;
    for (const k of rows[r]) {
      const e = edges[k];
      const lo = Math.min(e.y0, e.y1), hi = Math.max(e.y0, e.y1);
      if (!(yc >= lo && yc < hi)) continue;
      xs.push(e.x0 + ((yc - e.y0) * (e.x1 - e.x0)) / (e.y1 - e.y0));
      ds.push(e.dir);
    }
    if (!xs.length) continue;
    const ord = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b] || ds[a] - ds[b]);
    let wnd = 0;
    for (let j = 0; j < ord.length - 1; j++) {
      wnd += ds[ord[j]];
      if (wnd === 0) continue;
      const xa = xs[ord[j]] * F - 0.5, xb = xs[ord[j + 1]] * F - 0.5;
      const s = Math.max(0, Math.ceil(xa)), t = Math.min(W - 1, Math.floor(xb));
      const o = r * W;
      for (let x = s; x <= t; x++) m[o + x] = 1;
    }
  }
  return m;
}

/** contours (pixel units, y down) to edges; horizontal segments dropped */
export function edgesOf(contours: { x: number; y: number }[][]): Edge[] {
  const out: Edge[] = [];
  for (const c of contours) for (let i = 0; i < c.length; i++) {
    const a = c[i], b = c[(i + 1) % c.length];
    if (a.y === b.y) continue;
    // font contours run clockwise for filled parts in y-up units; with y down the sign flips, non-zero ignores which
    out.push({ x0: a.x, y0: a.y, x1: b.x, y1: b.y, dir: b.y > a.y ? 1 : -1 });
  }
  return out;
}

/** squared Euclidean distance of every sample to the nearest set sample (Felzenszwalb and Huttenlocher) */
export function distance2(mask: Uint8Array, W: number, H: number): Float64Array {
  const INF = 1e20;
  const d = new Float64Array(W * H);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? 0 : INF;
  const n = Math.max(W, H);
  const f = new Float64Array(n), z = new Float64Array(n + 1), out = new Float64Array(n);
  const v = new Int32Array(n);
  const pass = (len: number) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; out[q] = (q - v[k]) ** 2 + f[v[k]]; }
  };
  for (let x = 0; x < W; x++) { for (let y = 0; y < H; y++) f[y] = d[y * W + x]; pass(H); for (let y = 0; y < H; y++) d[y * W + x] = out[y]; }
  for (let y = 0; y < H; y++) { const o = y * W; for (let x = 0; x < W; x++) f[x] = d[o + x]; pass(W); for (let x = 0; x < W; x++) d[o + x] = out[x]; }
  return d;
}

/** the mask grown by a radius of r samples (round joins, like FreeType's stroker outside the outline) */
export function dilate(mask: Uint8Array, W: number, H: number, r: number): Uint8Array {
  const d = distance2(mask, W, H), lim = (r + 0.5) ** 2;
  const out = new Uint8Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = d[i] <= lim ? 1 : 0;
  return out;
}

/** box-filter a supersampled mask down to coverage 0..1 per pixel */
export function coverage(mask: Uint8Array, w: number, h: number, F: number): Float32Array {
  const W = w * F, out = new Float32Array(w * h), k = 1 / (F * F);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let j = 0; j < F; j++) { const o = (y * F + j) * W + x * F; for (let i = 0; i < F; i++) s += mask[o + i]; }
    out[y * w + x] = s * k;
  }
  return out;
}

/** separable Gaussian blur with standard deviation sigma (pixels), kernel to 3 sigma, edges treated as empty */
export function gaussianBlur(a: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 0) return Float32Array.from(a);
  const r = Math.ceil(3 * sigma);
  const k = new Float64Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) { const xx = x + i; if (xx >= 0 && xx < w) v += a[y * w + xx] * k[i + r]; }
    tmp[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) { const yy = y + i; if (yy >= 0 && yy < h) v += tmp[yy * w + x] * k[i + r]; }
    out[y * w + x] = v;
  }
  return out;
}

/** premultiplied RGBA float canvas */
export class Canvas {
  readonly w: number; readonly h: number;
  readonly px: Float32Array; // r g b a, premultiplied, 0..1
  constructor(w: number, h: number) { this.w = w; this.h = h; this.px = new Float32Array(w * h * 4); }
  /** paint a colour through a coverage layer placed at (ox, oy) */
  over(cov: Float32Array, cw: number, ch: number, ox: number, oy: number, rgb: readonly number[], alpha = 1): void {
    const [r, g, b] = rgb.map((c) => c / 255);
    for (let y = 0; y < ch; y++) {
      const ty = y + oy;
      if (ty < 0 || ty >= this.h) continue;
      for (let x = 0; x < cw; x++) {
        const tx = x + ox;
        if (tx < 0 || tx >= this.w) continue;
        const a = cov[y * cw + x] * alpha;
        if (a <= 0) continue;
        const o = (ty * this.w + tx) * 4, k = 1 - a;
        this.px[o] = r * a + this.px[o] * k;
        this.px[o + 1] = g * a + this.px[o + 1] * k;
        this.px[o + 2] = b * a + this.px[o + 2] * k;
        this.px[o + 3] = a + this.px[o + 3] * k;
      }
    }
  }
  /** straight-alpha RGBA bytes (what PNG and ffmpeg overlay expect) */
  rgba(): Uint8Array {
    const out = new Uint8Array(this.w * this.h * 4);
    for (let i = 0; i < this.w * this.h; i++) {
      const a = this.px[i * 4 + 3];
      if (a <= 0) continue;
      for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.min(255, Math.round((this.px[i * 4 + c] / a) * 255));
      out[i * 4 + 3] = Math.min(255, Math.round(a * 255));
    }
    return out;
  }
}
