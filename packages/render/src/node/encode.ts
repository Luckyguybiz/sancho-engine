// Frame encoder: raw RGBA rows into ffmpeg's stdin, H.264 out. Hardware encoder of the machine (VideoToolbox on Mac,
// NVENC on Windows) for drafts and segments, libx264 for the final when asked. Frame count is checked after encoding:
// an incomplete file never passes as done.
//
// A master (`x264`) is the one lossy generation of a picture: libx264 by a constant quality, and the words of the
// picture (`overlays`, pictures of the frame's size with a transparent ground) are laid over the frames in the same
// run, before the codec. A segment made so joins into the finished film by a copy of the stream.

import fs from 'node:fs';
import { ffmpegVersion as platformFfmpegVersion, hardwareEncoder, runProgram, spawnProgram } from '@sancho/platform';

export type Quality = 'final' | 'draft';

/** libx264 by a constant quality instead of the machine's encoder (a master) */
export interface X264 { crf: number; preset: string }
/** a picture laid over the frames [from, to) of a stream, counted from the stream's first frame */
export interface Overlay { file: string; from: number; to: number }
export interface EncoderOptions { out: string; width: number; height: number; fps: number; quality?: Quality; hardware?: boolean; x264?: X264 | null; overlays?: Overlay[] }

export function codecArgs(o: { quality: Quality; hardware: boolean; x264?: X264 | null }): string[] {
  if (o.x264) return ['-c:v', 'libx264', '-preset', o.x264.preset, '-crf', String(o.x264.crf), '-profile:v', 'high'];
  const hw = o.hardware ? hardwareEncoder() : null;
  if (hw === 'h264_videotoolbox') return ['-c:v', hw, '-b:v', o.quality === 'final' ? '24M' : '12M', '-profile:v', 'high', '-allow_sw', '1'];
  if (hw === 'h264_nvenc') return ['-c:v', hw, '-preset', 'p5', '-rc', 'vbr', '-cq', o.quality === 'final' ? '17' : '21', '-b:v', '0', '-profile:v', 'high'];
  if (hw) return ['-c:v', hw, '-b:v', o.quality === 'final' ? '24M' : '12M'];
  return ['-c:v', 'libx264', '-preset', o.quality === 'final' ? 'slow' : 'veryfast', '-crf', o.quality === 'final' ? '17' : '20', '-profile:v', 'high'];
}

export class Encoder {
  private proc: ReturnType<typeof spawnProgram>;
  private err = '';
  private frames = 0;
  private done: Promise<number>;
  readonly opts: Required<EncoderOptions>;
  readonly codec: string;

  constructor(o: EncoderOptions) {
    this.opts = { quality: 'draft', hardware: true, x264: null, overlays: [], ...o };
    const args = codecArgs({ quality: this.opts.quality, hardware: this.opts.hardware, x264: this.opts.x264 });
    this.codec = args[args.indexOf('-c:v') + 1];
    // the words go over the frames while they are still RGB (no colour of a letter is thinned before the codec), each
    // on its own frames by their number: nothing here knows the rate
    const over = this.opts.overlays, inputs: string[] = [], chain: string[] = [];
    let prev = '0:v';
    for (const [i, v] of over.entries()) {
      inputs.push('-i', v.file);
      chain.push(`[${prev}][${i + 1}:v]overlay=0:0:format=rgb:enable='between(n,${v.from},${v.to - 1})'[v${i + 1}]`);
      prev = `v${i + 1}`;
    }
    this.proc = spawnProgram('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${o.width}x${o.height}`, '-r', String(o.fps), '-i', 'pipe:0',
      ...inputs, ...(over.length ? ['-filter_complex', chain.join(';'), '-map', `[${prev}]`] : []),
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
  ffmpegOnce ||= platformFfmpegVersion();
  return ffmpegOnce;
}

/** What has to match for a join without re-encoding: codec, profile, size, pixel format, rate, time base, encoder. */
export function segmentFormat(file: string): string {
  const out = runProgram('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,profile,width,height,pix_fmt,r_frame_rate,time_base:stream_tags=encoder', '-of', 'json', file]);
  const s = (JSON.parse(out) as { streams: Record<string, unknown>[] }).streams[0] ?? {};
  const tags = (s.tags ?? {}) as { encoder?: string };
  return [s.codec_name, s.profile, s.width, s.height, s.pix_fmt, s.r_frame_rate, s.time_base, tags.encoder ?? ''].join('|');
}

export function countFrames(file: string): number {
  const out = runProgram('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file]);
  return Number(out.trim());
}

/** Join segments without re-encoding. Segments from different encoders or settings (VideoToolbox next to NVENC, a draft
 *  next to a final) are refused: a stream copy would glue incompatible streams into one file. */
export function concat(segments: string[], out: string, listFile: string): void {
  const formats = new Map<string, string[]>();
  for (const s of segments) { const f = segmentFormat(s); formats.set(f, [...(formats.get(f) ?? []), s]); }
  if (formats.size > 1) throw new Error(`склейка без перекодирования невозможна, сегменты разного формата: ${[...formats].map(([f, l]) => `${f} (${l.length})`).join('; ')}`);
  fs.writeFileSync(listFile, segments.map((s) => `file '${s.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
  runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', out]);
}
