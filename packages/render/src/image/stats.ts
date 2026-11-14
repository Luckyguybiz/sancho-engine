// Colour of a region of a picture, to back "closer by eye" with numbers where SSIM cannot (a texture of leaves never
// lands leaf on leaf): the mean colour, its luma, the contrast (the spread of luma) and the saturation, so a grass that
// is darker and greener than Studio's shows as such.

import type { Image } from '@sancho/assets/png';

export interface RegionStats { mean: [number, number, number]; luma: number; contrast: number; saturation: number }

/** Statistics of the rows from y0 to y1 (fractions of the height) of an RGB or RGBA image, 0..255 scale. */
export function regionStats(img: Image, y0 = 0, y1 = 1): RegionStats {
  const ch = img.channels, r0 = Math.floor(img.height * y0), r1 = Math.max(r0 + 1, Math.floor(img.height * y1));
  let n = 0, sl = 0, sl2 = 0, ss = 0;
  const m = [0, 0, 0];
  for (let y = r0; y < r1; y++) for (let x = 0; x < img.width; x++) {
    const i = (y * img.width + x) * ch, r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    m[0] += r; m[1] += g; m[2] += b; sl += l; sl2 += l * l; ss += mx > 0 ? (mx - mn) / mx : 0; n++;
  }
  const luma = sl / n;
  return { mean: [m[0] / n, m[1] / n, m[2] / n].map((v) => +v.toFixed(1)) as [number, number, number], luma: +luma.toFixed(1), contrast: +Math.sqrt(Math.max(0, sl2 / n - luma * luma)).toFixed(1), saturation: +(ss / n * 100).toFixed(1) };
}

/** Own against reference: the ratio of mean colours per channel and the differences of luma, contrast and saturation. */
export function compareStats(own: RegionStats, ref: RegionStats): { gain: [number, number, number]; luma: number; contrast: number; saturation: number } {
  return {
    gain: own.mean.map((v, i) => +(ref.mean[i] / Math.max(1, v)).toFixed(3)) as [number, number, number],
    luma: +(own.luma - ref.luma).toFixed(1), contrast: +(own.contrast - ref.contrast).toFixed(1), saturation: +(own.saturation - ref.saturation).toFixed(1),
  };
}
