// Where the eyes are on a face picture (a Roblox face decal: dark features on a transparent ground), for the eyelids the
// renderer draws over them (ADR 0008, eyes): a pure function of the pixels, the same in the page and in a check.
//
// The eyes are the pair of ink blobs that sit left and right of the middle at one height, in the upper middle of the
// picture; brows above them are thinner, the mouth is below the band. A face whose eyes are one blob across the middle
// (sunglasses) or that has no such pair has no eyes to close: the result is empty.

/** an eye: its box in the picture, 0..1 from the left and from the top */
export interface EyeBox { x0: number; y0: number; x1: number; y1: number }

interface Blob { x0: number; y0: number; x1: number; y1: number; area: number; cx: number; cy: number }

/** Connected blobs of opaque pixels (alpha over 96), four-connected, in picture pixels. */
function blobs(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): Blob[] {
  const seen = new Uint8Array(w * h);
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || rgba[start * 4 + 3] <= 96) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, area = 0, sx = 0, sy = 0;
    seen[start] = 1; stack.push(start);
    while (stack.length) {
      const p = stack.pop()!, x = p % w, y = (p - x) / w;
      area++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q >= 0 && !seen[q] && rgba[q * 4 + 3] > 96) { seen[q] = 1; stack.push(q); }
      }
    }
    out.push({ x0, y0, x1: x1 + 1, y1: y1 + 1, area, cx: sx / area, cy: sy / area });
  }
  return out;
}

/** The two eyes of a face picture, left one first, or [] when the face has no pair of eyes to close. */
export function eyeBoxes(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): EyeBox[] {
  const all = blobs(rgba, w, h).filter((b) => b.area >= w * h * 0.0006);
  // blobs that touch a candidate eye belong to it when they overlap its box (a highlight ring, a pupil drawn apart)
  const band = all.filter((b) => b.cy > h * 0.18 && b.cy < h * 0.64 && b.x1 - b.x0 < w * 0.42 && b.y1 - b.y0 < h * 0.42);
  let best: { l: Blob; r: Blob; score: number } | null = null;
  for (const l of band) for (const r of band) {
    if (!(l.cx < w * 0.5 && r.cx > w * 0.5)) continue;
    const dy = Math.abs(l.cy - r.cy) / h, sym = Math.abs(l.cx + r.cx - w) / w;
    const size = Math.min(l.area, r.area) / Math.max(l.area, r.area);
    if (dy > 0.07 || sym > 0.12 || size < 0.35) continue;
    // eyes are the bulkiest symmetric pair; among near equals the lower one (brows sit above the eyes)
    const bulk = (l.area + r.area) / (w * h);
    const tall = ((l.y1 - l.y0) + (r.y1 - r.y0)) / (2 * h);
    const score = bulk * 60 + tall * 4 + (l.cy + r.cy) / (2 * h) - dy * 4 - sym * 2;
    if (!best || score > best.score) best = { l, r, score };
  }
  if (!best) return [];
  const grow = (e: Blob): Blob => {
    // parts of the same eye drawn as separate blobs: whatever overlaps the eye's box by its centre
    let b = { ...e };
    for (let pass = 0; pass < 2; pass++) for (const o of all) {
      if (o === e || o.area > e.area * 1.5) continue;
      if (o.cx > b.x0 && o.cx < b.x1 && o.cy > b.y0 && o.cy < b.y1) b = { ...b, x0: Math.min(b.x0, o.x0), y0: Math.min(b.y0, o.y0), x1: Math.max(b.x1, o.x1), y1: Math.max(b.y1, o.y1) };
    }
    return b;
  };
  // tears run down from a crying eye as one blob with it: an eye is not much taller than wide, the lid ends there
  const eye = (b: Blob): EyeBox => {
    const bw = b.x1 - b.x0, bh = Math.min(b.y1 - b.y0, bw * 1.25);
    return { x0: b.x0 / w, y0: b.y0 / h, x1: b.x1 / w, y1: (b.y0 + bh) / h };
  };
  const eyes = [eye(grow(best.l)), eye(grow(best.r))];
  // a pair that takes a third of the face is not a pair of eyes (squeezed eyes drawn in one piece with brows and tears)
  if (eyes.some((e) => e.x1 - e.x0 > 0.3 || e.y1 - e.y0 > 0.24)) return [];
  return eyes;
}
