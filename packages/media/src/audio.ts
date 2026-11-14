// Sound in memory: planar Float32 channels at a sample rate. WAV and raw PCM are read and written by own code; other
// formats (ogg, mp3, aac in a video) are decoded by ffmpeg to float samples.
import fs from 'node:fs';
import path from 'node:path';
import { scratchDir, type MediaTools } from './tools.ts';

export interface Pcm { rate: number; ch: Float32Array[] }

export const SR = 48000;

export function frames(p: Pcm): number { return p.ch[0]?.length ?? 0; }
export function seconds(p: Pcm): number { return frames(p) / p.rate; }

/** decode any audio (or the sound of a video) with ffmpeg to `channels` float channels at `rate` */
export function decodeAudio(tools: MediaTools, file: string, o: { rate?: number; channels?: number; start?: number; dur?: number } = {}): Pcm {
  const rate = o.rate ?? SR, nch = o.channels ?? 1;
  const args = ['-nostdin', '-v', 'error'];
  if (o.start) args.push('-ss', String(o.start));
  if (o.dur) args.push('-t', String(o.dur));
  return viaFile(tools, (out) => [...args, '-i', file, '-vn', '-f', 'f32le', '-ac', String(nch), '-ar', String(rate), '-y', out], nch, rate);
}

/** resample with ffmpeg (swresample), channels kept */
export function resample(tools: MediaTools, p: Pcm, rate: number): Pcm {
  if (p.rate === rate) return p;
  const nch = p.ch.length, n = frames(p);
  const x = new Float32Array(n * nch);
  for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) x[i * nch + c] = p.ch[c][i];
  const input = new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  return viaFile(tools, (out) => ['-v', 'error', '-f', 'f32le', '-ar', String(p.rate), '-ac', String(nch), '-i', 'pipe:0',
    '-f', 'f32le', '-ar', String(rate), '-ac', String(nch), '-y', out], nch, rate, input);
}

/** ffmpeg writes raw float samples into a temporary file (binary output never goes through a text pipe) */
function viaFile(tools: MediaTools, args: (out: string) => string[], nch: number, rate: number, input?: Uint8Array): Pcm {
  const dir = scratchDir('pcm');
  try {
    const out = path.join(dir, 'x.f32');
    tools.run('ffmpeg', args(out), { input });
    const buf = fs.readFileSync(out);
    const f = new Float32Array(buf.byteLength >> 2);
    for (let i = 0; i < f.length; i++) f[i] = buf.readFloatLE(i * 4);
    return deinterleave(f, nch, rate);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export function deinterleave(x: Float32Array, nch: number, rate: number): Pcm {
  const n = Math.floor(x.length / nch);
  const ch = Array.from({ length: nch }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) ch[c][i] = x[i * nch + c];
  return { rate, ch };
}

/** raw signed 16-bit little-endian mono (ElevenLabs pcm_48000) */
export function readPcm16(file: string, rate = SR): Pcm {
  const b = fs.readFileSync(file);
  const n = b.length >> 1;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readInt16LE(i * 2) / 32768;
  return { rate, ch: [x] };
}

/** WAV reader: PCM 16, 24, 32 bit and float 32; any channel count */
export function readWav(file: string | Buffer): Pcm {
  const b = typeof file === 'string' ? fs.readFileSync(file) : file;
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('не WAV');
  let off = 12, fmt: { tag: number; nch: number; rate: number; bits: number } | null = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      let tag = b.readUInt16LE(body);
      if (tag === 0xfffe) tag = b.readUInt16LE(body + 24); // WAVE_FORMAT_EXTENSIBLE: sub-format GUID starts with the tag
      fmt = { tag, nch: b.readUInt16LE(body + 2), rate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) };
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV: data до fmt');
      const bytes = fmt.bits >> 3, nch = fmt.nch;
      const len = Math.min(size, b.length - body);
      const n = Math.floor(len / (bytes * nch));
      const ch = Array.from({ length: nch }, () => new Float32Array(n));
      for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) {
        const p = body + (i * nch + c) * bytes;
        let v: number;
        if (fmt.tag === 3 && fmt.bits === 32) v = b.readFloatLE(p);
        else if (fmt.bits === 16) v = b.readInt16LE(p) / 32768;
        else if (fmt.bits === 24) v = b.readIntLE(p, 3) / 8388608;
        else if (fmt.bits === 32) v = b.readInt32LE(p) / 2147483648;
        else throw new Error(`WAV: ${fmt.bits} бит не поддерживается`);
        ch[c][i] = v;
      }
      return { rate: fmt.rate, ch };
    }
    off = body + size + (size & 1);
  }
  throw new Error('WAV: нет данных');
}

/** WAV writer; samples are clipped to [-1, 1] for integer formats (numpy clip then cast, as the old tools wrote) */
export function wavBytes(p: Pcm, format: 'pcm16' | 'pcm24' | 'f32' = 'pcm24'): Buffer {
  const nch = p.ch.length, n = frames(p);
  const bytes = format === 'pcm16' ? 2 : format === 'pcm24' ? 3 : 4;
  const data = n * nch * bytes;
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0, 'ascii'); b.writeUInt32LE(36 + data, 4); b.write('WAVE', 8, 'ascii');
  b.write('fmt ', 12, 'ascii'); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(format === 'f32' ? 3 : 1, 20); b.writeUInt16LE(nch, 22); b.writeUInt32LE(p.rate, 24);
  b.writeUInt32LE(p.rate * nch * bytes, 28); b.writeUInt16LE(nch * bytes, 32); b.writeUInt16LE(bytes * 8, 34);
  b.write('data', 36, 'ascii'); b.writeUInt32LE(data, 40);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) {
    const v = p.ch[c][i];
    if (format === 'f32') b.writeFloatLE(v, o);
    else {
      const x = Math.max(-1, Math.min(1, v));
      if (format === 'pcm16') b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.trunc(x * 32767))), o);
      else b.writeIntLE(Math.max(-8388608, Math.min(8388607, Math.round(x * 8388607))), o, 3);
    }
    o += bytes;
  }
  return b;
}

export function writeWav(file: string, p: Pcm, format: 'pcm16' | 'pcm24' | 'f32' = 'pcm24'): void {
  fs.writeFileSync(file, wavBytes(p, format));
}

/** mono -> the same signal on two channels */
export function stereo(x: Float32Array): Float32Array[] { return [x, Float32Array.from(x)]; }

/** pad with zeros or cut to n samples */
export function fit(x: Float32Array, n: number): Float32Array {
  if (x.length === n) return x;
  const y = new Float32Array(n);
  y.set(x.subarray(0, Math.min(n, x.length)));
  return y;
}

/** RMS level in dB of a whole signal */
export function rmsDb(x: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return 10 * Math.log10(s / Math.max(1, x.length) + 1e-12);
}
