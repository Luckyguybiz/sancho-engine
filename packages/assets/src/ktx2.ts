// KTX2 textures as Roblox Studio caches them (BC1 or BC3 blocks, zstd supercompression) -> RGBA8. Only the formats seen
// in the Studio cache are handled; others throw so a caller never gets wrong pixels silently.

import zlib from 'node:zlib';
import type { Image } from './png.ts';

const MAGIC = Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface Ktx2Info { vkFormat: number; width: number; height: number; levels: number; supercompression: number; offset: number }

export function findKtx2(buf: Uint8Array): number {
  return Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).indexOf(MAGIC);
}

export function ktx2Info(buf: Uint8Array): Ktx2Info | null {
  const at = findKtx2(buf);
  if (at < 0) return null;
  const b = Buffer.from(buf.buffer, buf.byteOffset + at, buf.byteLength - at);
  return { vkFormat: b.readUInt32LE(12), width: b.readUInt32LE(20), height: b.readUInt32LE(24), levels: Math.max(1, b.readUInt32LE(40)), supercompression: b.readUInt32LE(44), offset: at };
}

function rgb565(c: number): [number, number, number] {
  const r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31;
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}

function bc1Block(src: Buffer, o: number, out: Uint8Array, w: number, x0: number, y0: number, h: number, alphaFromBc1: boolean): void {
  const c0 = src.readUInt16LE(o), c1 = src.readUInt16LE(o + 2);
  const a = rgb565(c0), b = rgb565(c1);
  const pal: number[][] = [[...a, 255], [...b, 255]];
  if (c0 > c1 || !alphaFromBc1) {
    pal.push([(2 * a[0] + b[0]) / 3, (2 * a[1] + b[1]) / 3, (2 * a[2] + b[2]) / 3, 255], [(a[0] + 2 * b[0]) / 3, (a[1] + 2 * b[1]) / 3, (a[2] + 2 * b[2]) / 3, 255]);
  } else {
    pal.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, 255], [0, 0, 0, 0]);
  }
  const bits = src.readUInt32LE(o + 4);
  for (let i = 0; i < 16; i++) {
    const x = x0 + (i & 3), y = y0 + (i >> 2);
    if (x >= w || y >= h) continue;
    const p = pal[(bits >>> (2 * i)) & 3], d = (y * w + x) * 4;
    out[d] = Math.round(p[0]); out[d + 1] = Math.round(p[1]); out[d + 2] = Math.round(p[2]);
    if (alphaFromBc1) out[d + 3] = p[3];
  }
}

function bc3Alpha(src: Buffer, o: number, out: Uint8Array, w: number, x0: number, y0: number, h: number): void {
  const a0 = src[o], a1 = src[o + 1];
  const pal = [a0, a1];
  if (a0 > a1) for (let i = 1; i < 7; i++) pal.push(((7 - i) * a0 + i * a1) / 7);
  else { for (let i = 1; i < 5; i++) pal.push(((5 - i) * a0 + i * a1) / 5); pal.push(0, 255); }
  let bits = 0n;
  for (let i = 0; i < 6; i++) bits |= BigInt(src[o + 2 + i]) << BigInt(8 * i);
  for (let i = 0; i < 16; i++) {
    const x = x0 + (i & 3), y = y0 + (i >> 2);
    if (x >= w || y >= h) continue;
    out[(y * w + x) * 4 + 3] = Math.round(pal[Number((bits >> BigInt(3 * i)) & 7n)]);
  }
}

/** Decode the largest mip level to RGBA8. */
export function decodeKtx2(buf: Uint8Array): Image {
  const info = ktx2Info(buf);
  if (!info) throw new Error('KTX2: нет заголовка');
  const b = Buffer.from(buf.buffer, buf.byteOffset + info.offset, buf.byteLength - info.offset);
  const { vkFormat: vk, width: w, height: h, supercompression: sc } = info;
  // level index follows the 80-byte header: per level byteOffset (u64), byteLength (u64), uncompressedByteLength (u64)
  const lvlOff = Number(b.readBigUInt64LE(80)), lvlLen = Number(b.readBigUInt64LE(88));
  let data = b.subarray(lvlOff, lvlOff + lvlLen);
  if (sc === 2) data = zlib.zstdDecompressSync(data);
  else if (sc !== 0) throw new Error(`KTX2: сжатие ${sc} не поддерживается`);
  const out = new Uint8Array(w * h * 4).fill(255);
  const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4);
  const bc1 = vk >= 131 && vk <= 134, bc3 = vk === 137 || vk === 138;
  if (!bc1 && !bc3) throw new Error(`KTX2: формат vk ${vk} не поддерживается`);
  const bs = bc1 ? 8 : 16;
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const o = (by * bw + bx) * bs;
    if (bc1) bc1Block(data, o, out, w, bx * 4, by * 4, h, vk >= 133);
    else { bc3Alpha(data, o, out, w, bx * 4, by * 4, h); bc1Block(data, o + 8, out, w, bx * 4, by * 4, h, false); }
  }
  return { width: w, height: h, channels: 4, data: out };
}
