// Frame encoder: raw RGBA rows into ffmpeg's stdin, H.264 out. Hardware encoder of the machine (VideoToolbox on Mac,
// NVENC on Windows) for drafts and segments, libx264 for the final when asked. Frame count is checked after encoding:
// an incomplete file never passes as done.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { ffmpegPath, ffprobePath, hardwareEncoder } from './platform.ts';

export type Quality = 'final' | 'draft';

export interface EncoderOptions { out: string; width: number; height: number; fps: number; quality?: Quality; hardware?: boolean }

export function codecArgs(o: { quality: Quality; hardware: boolean }): string[] {
  const hw = o.hardware ? hardwareEncoder() : null;
  if (hw === 'h264_videotoolbox') return ['-c:v', hw, '-b:v', o.quality === 'final' ? '24M' : '12M', '-profile:v', 'high', '-allow_sw', '1'];
  if (hw === 'h264_nvenc') return ['-c:v', hw, '-preset', 'p5', '-rc', 'vbr', '-cq', o.quality === 'final' ? '17' : '21', '-b:v', '0', '-profile:v', 'high'];
  if (hw) return ['-c:v', hw, '-b:v', o.quality === 'final' ? '24M' : '12M'];
  return ['-c:v', 'libx264', '-preset', o.quality === 'final' ? 'slow' : 'veryfast', '-crf', o.quality === 'final' ? '17' : '20', '-profile:v', 'high'];
}

export class Encoder {
  private proc: ChildProcess;
  private err = '';
  private frames = 0;
  private done: Promise<number>;
  readonly opts: Required<EncoderOptions>;
  readonly codec: string;

  constructor(o: EncoderOptions) {
    this.opts = { quality: 'draft', hardware: true, ...o };
    const args = codecArgs({ quality: this.opts.quality, hardware: this.opts.hardware });
    this.codec = args[args.indexOf('-c:v') + 1];
    this.proc = spawn(ffmpegPath(), [
      '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${o.width}x${o.height}`, '-r', String(o.fps), '-i', 'pipe:0',
      ...args, '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-r', String(o.fps), '-movflags', '+faststart', o.out,
    ], { stdio: ['pipe', 'ignore', 'pipe'] });
    this.proc.stderr!.on('data', (c: Buffer) => { this.err += c; if (this.err.length > 8000) this.err = this.err.slice(-4000); });
    this.done = new Promise((res) => this.proc.on('close', (code) => res(code ?? -1)));
  }

  /** Write one frame; resolves when ffmpeg took it (back-pressure keeps memory flat). */
  write(rgba: Uint8Array): Promise<void> {
    const want = this.opts.width * this.opts.height * 4;
    if (rgba.length !== want) return Promise.reject(new Error(`кадр ${this.frames}: ${rgba.length} байт вместо ${want}`));
    this.frames++;
    return new Promise((res, rej) => {
      const ok = this.proc.stdin!.write(rgba, (e) => (e ? rej(e) : undefined));
      if (ok) res(); else this.proc.stdin!.once('drain', () => res());
    });
  }

  async finish(): Promise<{ out: string; frames: number; codec: string }> {
    this.proc.stdin!.end();
    const code = await this.done;
    if (code !== 0) throw new Error(`ffmpeg ${this.codec} завершился с кодом ${code}: ${this.err.slice(-600)}`);
    const n = countFrames(this.opts.out);
    if (n !== this.frames) throw new Error(`в ${this.opts.out} ${n} кадров вместо ${this.frames}`);
    return { out: this.opts.out, frames: n, codec: this.codec };
  }

  kill(): void { this.proc.kill('SIGKILL'); }
}

export function countFrames(file: string): number {
  const out = execFileSync(ffprobePath(), ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  return Number(out.trim());
}

/** Join segments of the same codec without re-encoding. */
export function concat(segments: string[], out: string, listFile: string): void {
  fs.writeFileSync(listFile, segments.map((s) => `file '${s.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
  execFileSync(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', out]);
}
