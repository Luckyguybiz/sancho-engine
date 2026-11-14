// Frames of a video as raw bytes: ffmpeg decodes and scales (area, like refkit), own code reads them as a stream so a
// two-minute video at 60 frames per second never sits in memory whole.
import { spawn } from 'node:child_process';
import type { MediaTools } from './tools.ts';

export interface DecodeOptions { start?: number; dur?: number; fps: number; w: number; h: number; fmt: 'gray' | 'rgb24'; pre?: string }

export function decodeArgs(file: string, o: DecodeOptions): string[] {
  const vf = `${o.pre ? `${o.pre},` : ''}fps=${o.fps},scale=${o.w}:${o.h}:flags=area,format=${o.fmt}`;
  const a = ['-nostdin', '-v', 'error'];
  if (o.start) a.push('-ss', o.start.toFixed(3));
  if (o.dur) a.push('-t', o.dur.toFixed(3));
  return [...a, '-i', file, '-vf', vf, '-f', 'rawvideo', '-'];
}

/** call `each` with every decoded frame (a view valid during the call) and its index; resolves to the frame count */
export function streamFrames(tools: MediaTools, file: string, o: DecodeOptions, each: (frame: Uint8Array, i: number) => void): Promise<number> {
  const size = o.w * o.h * (o.fmt === 'gray' ? 1 : 3);
  return new Promise((resolve, reject) => {
    const p = spawn(tools.ffmpeg, decodeArgs(file, o), { stdio: ['ignore', 'pipe', 'pipe'] });
    const buf = new Uint8Array(size);
    let fill = 0, n = 0, err = '';
    p.stdout.on('data', (chunk: Buffer) => {
      let off = 0;
      while (off < chunk.length) {
        const take = Math.min(size - fill, chunk.length - off);
        buf.set(chunk.subarray(off, off + take), fill);
        fill += take; off += take;
        if (fill === size) { try { each(buf, n++); } catch (e) { p.kill(); reject(e); return; } fill = 0; }
      }
    });
    p.stderr.on('data', (c: Buffer) => { err += c.toString(); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(n) : reject(new Error(`ffmpeg: код ${code}: ${err.slice(-800)}`))));
  });
}

/** all frames into one buffer (small sizes only) */
export async function readFrames(tools: MediaTools, file: string, o: DecodeOptions): Promise<{ frames: Uint8Array[]; size: number }> {
  const frames: Uint8Array[] = [];
  await streamFrames(tools, file, o, (f) => frames.push(Uint8Array.from(f)));
  return { frames, size: o.w * o.h * (o.fmt === 'gray' ? 1 : 3) };
}
