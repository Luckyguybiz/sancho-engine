// Price tags and other SurfaceGui text: drawn into a canvas the way ShotRig builds them (Frame filling the face,
// UIStroke on the border outside the frame, TextLabel 92 x 84 % with TextScaled) and shown on a plane in the world.

import * as THREE from 'three/webgpu';
import type { LabelStyle } from '@sancho/assets/contract';

/** Roblox font enum -> font family available to the page (loaded from the library fonts folder). */
export const FONT_FAMILY: Record<string, string> = {
  GothamBlack: 'SanchoBlack', GothamBold: 'SanchoBold', Gotham: 'SanchoRegular', GothamMedium: 'SanchoBold',
  FredokaOne: 'FredokaOne', LuckiestGuy: 'LuckiestGuy', Bangers: 'Bangers', SourceSansBold: 'SanchoBold',
};

const css = (c: readonly number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;

export interface LabelCanvas { canvas: HTMLCanvasElement | OffscreenCanvas; strokePx: number; widthPx: number; heightPx: number }

/** Draw the face of a w x h stud board. Returns a canvas with a transparent margin for the outside stroke. */
export function drawLabel(text: string, w: number, h: number, style: LabelStyle, supersample = 3): LabelCanvas {
  const ppu = style.pixelsPerStud * supersample;
  const stroke = (style.stroke?.px ?? 0) * supersample;
  const fw = Math.round(w * ppu), fh = Math.round(h * ppu);
  const cw = fw + 2 * stroke, ch = fh + 2 * stroke;
  const canvas = new OffscreenCanvas(cw, ch);
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.clearRect(0, 0, cw, ch);
  if (stroke > 0) { g.fillStyle = css(style.stroke!.color); g.fillRect(0, 0, cw, ch); }
  g.fillStyle = css(style.bg);
  g.fillRect(stroke, stroke, fw, fh);
  // TextLabel: 92 % x 84 % at (4 %, 8 %), TextScaled: the largest size that fits, capped at 100 GUI px like Roblox
  const bw = fw * 0.92, bh = fh * 0.84;
  const family = FONT_FAMILY[style.font] ?? 'SanchoBlack';
  let size = Math.min(bh, 100 * supersample);
  for (; size > 4; size -= 1) {
    g.font = `${size}px ${family}`;
    const m = g.measureText(text);
    if (m.width <= bw && (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) <= bh) break;
  }
  g.font = `${size}px ${family}`;
  g.fillStyle = css(style.fg);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const m = g.measureText(text);
  // centre the ink box of the text inside the TextLabel box
  const baseline = stroke + fh * 0.08 + bh / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  g.fillText(text, stroke + fw * 0.04 + bw / 2, baseline);
  return { canvas, strokePx: stroke, widthPx: cw, heightPx: ch };
}

export function labelTexture(c: LabelCanvas): THREE.Texture {
  const t = new THREE.CanvasTexture(c.canvas as unknown as HTMLCanvasElement);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
