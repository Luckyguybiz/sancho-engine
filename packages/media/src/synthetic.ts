// Clips with a known answer for the measurements (DEFECTS B4): a sharp procedural set seen by a camera that pans or
// pushes in at an exact speed, with nothing else moving. The texture is a function of continuous coordinates, so a
// shift of a fraction of a pixel is rendered exactly (no stepping). Encoded losslessly by the bundled ffmpeg.
import type { MediaTools } from './tools.ts';

/**
 * A sharp set that never repeats: random blocks of two sizes with edges a pixel wide (value noise, like walls, windows,
 * grass and pavement at different sizes) and a faint band pattern. A repeating texture would let a correlation lock on
 * a false peak, which a real set does not do.
 */
export function sharpSet(seed = 1, scale = 1): (x: number, y: number) => number {
  const hash = (ix: number, iy: number, s: number) => { const h = Math.sin(ix * 127.1 + iy * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); };
  const blocks = (x: number, y: number, c: number, s: number) => {
    const fx = x / c, fy = y / c, ix = Math.floor(fx), iy = Math.floor(fy);
    const edge = (t: number) => Math.min(1, Math.max(0, t * c - (c - 1))); // the last pixel of a cell blends into the next
    const wx = edge(fx - ix), wy = edge(fy - iy);
    const a = hash(ix, iy, s) * (1 - wx) + hash(ix + 1, iy, s) * wx, b = hash(ix, iy + 1, s) * (1 - wx) + hash(ix + 1, iy + 1, s) * wx;
    return a * (1 - wy) + b * wy;
  };
  return (x, y) => {
    let v = 128 + 80 * (blocks(x, y, 9 * scale, seed) - 0.5) + 45 * (blocks(x + 3.7, y + 1.3, 23 * scale, seed + 1) - 0.5);
    v += 12 * Math.tanh(4 * Math.sin((0.11 * x + 0.04 * y) / scale + seed));
    return Math.max(0, Math.min(255, Math.round(v)));
  };
}

export interface CameraPath { panPctPerS?: number; tiltPctPerS?: number; zoomPctPerS?: number }

/**
 * Grey frames w x h of the set under a camera: a pan moves the view by panPctPerS of the width each second, a push-in
 * grows the picture by zoomPctPerS per second around the centre.
 */
export function cameraFrames(w: number, h: number, fps: number, seconds: number, cam: CameraPath, set = sharpSet(1, w / 540)): Uint8Array {
  const n = Math.round(fps * seconds), out = new Uint8Array(w * h * n), cx = (w - 1) / 2, cy = (h - 1) / 2;
  for (let i = 0; i < n; i++) {
    const t = i / fps, ox = ((cam.panPctPerS ?? 0) / 100) * w * t, oy = ((cam.tiltPctPerS ?? 0) / 100) * w * t;
    const z = (1 + (cam.zoomPctPerS ?? 0) / 100) ** t;
    const o = i * w * h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[o + y * w + x] = set(cx + (x - cx) / z + ox, cy + (y - cy) / z + oy);
  }
  return out;
}

/** write grey frames as a lossless H.264 file */
export function writeGreyVideo(tools: MediaTools, file: string, frames: Uint8Array, w: number, h: number, fps: number): void {
  tools.run('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0',
    '-c:v', 'libx264', '-qp', '0', '-preset', 'ultrafast', '-pix_fmt', 'yuv444p', file], { input: frames });
}
