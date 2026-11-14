// Contact sheet at 2 frames a second with the Shorts safe zone (top 15%, bottom 25%, right 12%) and time stamps, one or
// more videos side by side at the same moments (ours next to Gneef, 7.1); a 10 s sample cut without re-encoding.
// Text by the own rasteriser in a library font; JPEG by ffmpeg. Port of tools/shots/sheet.py.
import fs from 'node:fs';
import { streamFrames } from './frames.ts';
import { loadFont } from './captions.ts';
import { layout, metrics, type Font } from './font.ts';
import { coverage, edgesOf, fillMask } from './raster.ts';
import { probe } from './probe.ts';
import { runTool, type MediaTools } from './tools.ts';

export interface Rgb { w: number; h: number; px: Uint8Array }

export function rect(img: Rgb, x0: number, y0: number, x1: number, y1: number, c: readonly number[]): void {
  for (let y = Math.max(0, y0); y <= Math.min(img.h - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(img.w - 1, x1); x++) {
    const o = (y * img.w + x) * 3; img.px[o] = c[0]; img.px[o + 1] = c[1]; img.px[o + 2] = c[2];
  }
}

/** draw text with its top-left at (x, y) (Pillow's default anchor: the ascender line) */
export function drawText(img: Rgb, font: Font, text: string, x: number, y: number, size: number, c: readonly number[]): void {
  const L = layout(font, text, size), m = metrics(font, size), k = size / font.unitsPerEm;
  const w = Math.ceil(L.width) + 4, h = m.ascent + m.descent + 4;
  const contours = L.glyphs.flatMap((g) => font.glyph(g.gid).contours.map((ct) => ct.map((p) => ({ x: g.x + p.x * k + 1, y: m.ascent - p.y * k + 1 }))));
  const cov = coverage(fillMask(edgesOf(contours), w, h, 4), w, h, 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const a = cov[j * w + i], X = Math.round(x) + i - 1, Y = Math.round(y) + j - 1;
    if (a <= 0 || X < 0 || Y < 0 || X >= img.w || Y >= img.h) continue;
    const o = (Y * img.w + X) * 3;
    for (let q = 0; q < 3; q++) img.px[o + q] = Math.round(img.px[o + q] * (1 - a) + c[q] * a);
  }
}

export function writeJpeg(tools: MediaTools, img: Rgb, out: string, q = 3): void {
  runTool(tools.ffmpeg, ['-nostdin', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${img.w}x${img.h}`, '-i', 'pipe:0',
    '-frames:v', '1', '-q:v', String(q), '-pix_fmt', 'yuvj444p', out], { input: img.px });
}

export interface SheetVideo { file: string; label?: string; start?: number }
export interface SheetOptions { fps?: number; dur?: number; cols?: number; w?: number; safe?: boolean; title?: string; font: string }

/**
 * The sheet: for every moment (fps a second) a cell with a thumbnail of each video side by side, safe-zone lines and
 * the time of the first video. Returns the number of moments.
 */
export async function contactSheet(tools: MediaTools, videos: SheetVideo[], out: string, o: SheetOptions): Promise<number> {
  const fps = o.fps ?? 2, tw = o.w ?? 216, safe = o.safe ?? true;
  const font = loadFont(o.font);
  const dur = o.dur ?? Math.min(...videos.map((v) => probe(tools, v.file, false).durationS - (v.start ?? 0)));
  const first = probe(tools, videos[0].file, false);
  const th = Math.round((tw * first.height) / first.width / 2) * 2;
  const thumbs: Uint8Array[][] = [];
  for (const v of videos) {
    const list: Uint8Array[] = [];
    await streamFrames(tools, v.file, { start: v.start ?? 0, dur, fps, w: tw, h: th, fmt: 'rgb24' }, (f) => list.push(Uint8Array.from(f)));
    thumbs.push(list);
  }
  const n = Math.min(...thumbs.map((t) => t.length));
  const cellW = tw * videos.length + (videos.length > 1 ? 6 : 0);
  const cols = Math.min(o.cols ?? (videos.length > 1 ? 5 : 10), n);
  const rows = Math.ceil(n / cols);
  const top = o.title || videos.some((v) => v.label) ? 44 : 0;
  const img: Rgb = { w: cols * cellW + (cols - 1) * (videos.length > 1 ? 8 : 0), h: rows * th + top, px: new Uint8Array(0) };
  img.px = new Uint8Array(img.w * img.h * 3);
  const head = o.title ?? videos.map((v) => v.label ?? '').filter(Boolean).join(' | ');
  if (head) drawText(img, font, head, 10, 8, 28, [255, 220, 0]);
  for (let i = 0; i < n; i++) {
    const cx = (i % cols) * (cellW + (videos.length > 1 ? 8 : 0)), cy = Math.floor(i / cols) * th + top;
    videos.forEach((_, k) => {
      const x = cx + k * (tw + 6), f = thumbs[k][i];
      for (let y = 0; y < th; y++) img.px.set(f.subarray(y * tw * 3, (y + 1) * tw * 3), ((cy + y) * img.w + x) * 3);
      if (safe) {
        const c = [255, 60, 60];
        rect(img, x, cy + Math.trunc(th * 0.15), x + tw - 1, cy + Math.trunc(th * 0.15) + 1, c);
        rect(img, x, cy + Math.trunc(th * 0.75), x + tw - 1, cy + Math.trunc(th * 0.75) + 1, c);
        rect(img, x + Math.trunc(tw * 0.88), cy, x + Math.trunc(tw * 0.88) + 1, cy + th - 1, c);
      }
    });
    const t = (videos[0].start ?? 0) + i / fps;
    rect(img, cx + 4, cy + 4, cx + 62, cy + 24, [0, 0, 0]);
    drawText(img, font, `${t.toFixed(1).padStart(5)}s`, cx + 7, cy + 5, 16, [255, 255, 255]);
  }
  writeJpeg(tools, img, out);
  return n;
}

/** the first `dur` seconds of a file without re-encoding (from the start: the first frame is a key frame) */
export function sampleClip(tools: MediaTools, file: string, out: string, dur = 10): void {
  if (fs.existsSync(out)) throw new Error(`${out} уже есть: версии не затираются`);
  runTool(tools.ffmpeg, ['-nostdin', '-v', 'error', '-i', file, '-t', String(dur), '-c', 'copy', '-movflags', '+faststart', out]);
}
