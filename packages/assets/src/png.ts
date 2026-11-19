// Minimal PNG codec on node:zlib: 8- and 16-bit, grey, grey+alpha, RGB, RGBA, palette, the transparent colour of tRNS; no interlace.
// Enough for reference frames, renders and library images without a native dependency.

import { deflateSync, inflateSync } from 'node:zlib';

export interface Image {
  width: number;
  height: number;
  channels: 3 | 4;
  data: Uint8Array; // row-major, `channels` bytes per pixel
}

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array, crc = 0xffffffff): number {
  for (let i = 0; i < buf.length; i++) crc = CRC[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return crc >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  out.set(data, 8);
  out.writeUInt32BE((crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0, 8 + data.length);
  return out;
}

export function encodePng(img: Image, level = 6): Buffer {
  const { width: w, height: h, channels: ch, data } = img;
  if (data.length !== w * h * ch) throw new Error(`PNG: ${data.length} байт, ожидалось ${w * h * ch}`);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = ch === 4 ? 6 : 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = w * ch;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1);
    raw[o] = 2; // Up filter: cheap and deterministic, compresses renders well
    const row = y * stride, prev = (y - 1) * stride;
    for (let i = 0; i < stride; i++) raw[o + 1 + i] = (data[row + i] - (y ? data[prev + i] : 0)) & 0xff;
  }
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level })), chunk('IEND', new Uint8Array(0))]);
}

export function decodePng(buf: Uint8Array): Image {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (!b.subarray(0, 8).equals(SIG)) throw new Error('PNG: неверная сигнатура');
  let o = 8;
  let w = 0, h = 0, depth = 8, ctype = 6, interlace = 0;
  let palette: Uint8Array | null = null, trns: Uint8Array | null = null;
  const idat: Buffer[] = [];
  while (o < b.length) {
    const len = b.readUInt32BE(o), type = b.toString('latin1', o + 4, o + 8), data = b.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; interlace = data[12]; }
    else if (type === 'PLTE') palette = new Uint8Array(data);
    else if (type === 'tRNS') trns = new Uint8Array(data);
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (interlace) throw new Error('PNG: чересстрочные файлы не поддерживаются');
  if (depth !== 8 && depth !== 16 && !(ctype === 3 && depth <= 8)) throw new Error(`PNG: глубина ${depth} не поддерживается`);
  const spp = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[ctype];
  if (!spp) throw new Error(`PNG: тип цвета ${ctype} не поддерживается`);
  const bitsPP = spp * depth;
  const bpp = Math.max(1, bitsPP >> 3);
  const stride = Math.ceil((w * bitsPP) / 8);
  const raw = inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1, dst = y * stride, prv = dst - stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i];
      const a = i >= bpp ? px[dst + i - bpp] : 0;
      const up = y ? px[prv + i] : 0;
      const c = i >= bpp && y ? px[prv + i - bpp] : 0;
      let v: number;
      switch (f) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + up; break;
        case 3: v = x + ((a + up) >> 1); break;
        case 4: { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? up : c); break; }
        default: throw new Error(`PNG: фильтр ${f}`);
      }
      px[dst + i] = v & 0xff;
    }
  }
  const hasAlpha = ctype === 4 || ctype === 6 || !!trns;
  const ch: 3 | 4 = hasAlpha ? 4 : 3;
  const out = new Uint8Array(w * h * ch);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o2 = (y * w + x) * ch;
      let r: number, g: number, bl: number, al = 255;
      if (ctype === 3) {
        const shift = 8 - depth, per = 8 / depth;
        const byte = px[y * stride + Math.floor(x / per)];
        const idx = depth === 8 ? byte : (byte >> (shift - (x % per) * depth)) & ((1 << depth) - 1);
        r = palette![idx * 3]; g = palette![idx * 3 + 1]; bl = palette![idx * 3 + 2];
        if (trns) al = idx < trns.length ? trns[idx] : 255;
      } else {
        const bytes = depth >> 3; // 16-bit samples: the high byte is enough here
        const base = y * stride + x * spp * bytes;
        const at = (k: number) => px[base + k * bytes];
        if (spp <= 2) { r = g = bl = at(0); if (spp === 2) al = at(1); }
        else { r = at(0); g = at(1); bl = at(2); if (spp === 4) al = at(3); }
        // tRNS of a grey or RGB picture names the one sample value that is transparent (two bytes a channel)
        if (trns && spp === 1 && trns.length >= 2 && (depth === 16 ? px[base] === trns[0] && px[base + 1] === trns[1] : r === trns[1])) al = 0;
        if (trns && spp === 3 && trns.length >= 6 && (depth === 16
          ? [0, 1, 2, 3, 4, 5].every((k) => px[base + k] === trns![k])
          : r === trns[1] && g === trns[3] && bl === trns[5])) al = 0;
      }
      out[o2] = r; out[o2 + 1] = g; out[o2 + 2] = bl;
      if (ch === 4) out[o2 + 3] = al;
    }
  }
  return { width: w, height: h, channels: ch, data: out };
}

export function toRgb(img: Image): Image {
  if (img.channels === 3) return img;
  const n = img.width * img.height, out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) { out[i * 3] = img.data[i * 4]; out[i * 3 + 1] = img.data[i * 4 + 1]; out[i * 3 + 2] = img.data[i * 4 + 2]; }
  return { width: img.width, height: img.height, channels: 3, data: out };
}
