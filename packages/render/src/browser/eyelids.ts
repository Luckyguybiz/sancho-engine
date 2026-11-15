// Eyelids over the eyes of a face (ADR 0008, eyes): our own drawing on top of a real catalog face. The eyes are found
// on the face picture (assets/face-eyes). A lid is the skin of the head itself: the eye is wiped off the picture from
// the top as far as the state says, so the head shows through there in its own colour and light (a lid painted on the
// decal came out darker than the head: the decal takes the light differently), and a dark lash line is drawn along the
// lid's lower edge, sagging in the middle like a closed eye. The picture with its lids is a texture of its own, made
// once per face and lid step.
import type * as THREE from 'three/webgpu';
import { eyeBoxes, type EyeBox } from '@sancho/assets/face-eyes';
import { canvasTexture, type Library } from './library.ts';

/** the lids move in this many steps between open and closed (a blink of 0.2 s shows two or three of them) */
export const LID_STEPS = 4;
export const lidStep = (eyes: number): number => Math.round(Math.min(1, Math.max(0, eyes)) * LID_STEPS) / LID_STEPS;

export function drawLids(g: OffscreenCanvasRenderingContext2D, boxes: EyeBox[], w: number, h: number, level: number): void {
  for (const e of boxes) {
    const bw = (e.x1 - e.x0) * w, bh = (e.y1 - e.y0) * h;
    const px = Math.max(2, bw * 0.12), py = Math.max(2, bh * 0.12);
    const x = e.x0 * w - px, top = e.y0 * h - py, width = bw + 2 * px, lid = (bh + 2 * py) * level;
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = '#000';
    g.beginPath();
    g.roundRect(x, top, width, lid, Math.min(width, lid) * 0.3);
    g.fill();
    g.globalCompositeOperation = 'source-over';
    const sag = bh * 0.22 * level, y = top + lid;
    g.strokeStyle = 'rgb(20,20,20)';
    g.lineWidth = Math.max(2, h * 0.014);
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x, y - sag);
    g.quadraticCurveTo(x + width / 2, y + sag, x + width, y - sag);
    g.stroke();
  }
}

const made = new WeakMap<Library, Map<string, Promise<THREE.Texture | null>>>();

/** The face picture `id` with its lids down by `level` (a lid step over 0); null when the picture is missing or has no
 *  pair of eyes to close. */
export function lidTexture(lib: Library, id: string, level: number): Promise<THREE.Texture | null> {
  let cache = made.get(lib);
  if (!cache) { cache = new Map(); made.set(lib, cache); }
  const key = `${id}|${level}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const img = await lib.image(id);
      if (!img) return null;
      const w = img.width, h = img.height;
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0);
      const boxes = eyeBoxes(g.getImageData(0, 0, w, h).data, w, h);
      if (!boxes.length) return null;
      drawLids(g, boxes, w, h, level);
      return canvasTexture(c);
    })();
    cache.set(key, p);
  }
  return p;
}
