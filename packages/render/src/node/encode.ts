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

let ffmpegOnce = '';
/** First line of `ffmpeg -version` (part of the render cache key). */
export function ffmpegVersion(): string {
  ffmpegOnce ||= execFileSync(ffmpegPath(), ['-hide_banner', '-version'], { encoding: 'utf8' }).split('\n')[0].replace(/\s+Copyright.*$/, '').trim();
  return ffmpegOnce;
}

/** What has to match for a join without re-encoding: codec, profile, size, pixel format, rate, time base, encoder. */
export function segmentFormat(file: string): string {
  const out = execFileSync(ffprobePath(), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,profile,width,height,pix_fmt,r_frame_rate,time_base:stream_tags=encoder', '-of', 'json', file], { encoding: 'utf8' });
  const s = (JSON.parse(out) as { streams: Record<string, unknown>[] }).streams[0] ?? {};
  const tags = (s.tags ?? {}) as { encoder?: string };
  return [s.codec_name, s.profile, s.width, s.height, s.pix_fmt, s.r_frame_rate, s.time_base, tags.encoder ?? ''].join('|');
}

export function countFrames(file: string): number {
  const out = execFileSync(ffprobePath(), ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  return Number(out.trim());
}

/** Join segments without re-encoding. Segments from different encoders or settings (VideoToolbox next to NVENC, a draft
 *  next to a final) are refused: a stream copy would glue incompatible streams into one file. */
export function concat(segments: string[], out: string, listFile: string): void {
  const formats = new Map<string, string[]>();
  for (const s of segments) { const f = segmentFormat(s); formats.set(f, [...(formats.get(f) ?? []), s]); }
  if (formats.size > 1) throw new Error(`склейка без перекодирования невозможна, сегменты разного формата: ${[...formats].map(([f, l]) => `${f} (${l.length})`).join('; ')}`);
  fs.writeFileSync(listFile, segments.map((s) => `file '${s.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
  execFileSync(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', out]);
}
