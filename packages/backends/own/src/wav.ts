// A reader of a voice take: the samples of a wav file as one channel, and its loudness frame by frame (for a mouth
// that opens with the sound).
import fs from 'node:fs';

export function readWavMono(file: string): { rate: number; x: Float32Array } {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${file}: не wav`);
  let fmt = 1, ch = 1, rate = 48000, bits = 16, o = 12;
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4), size = b.readUInt32LE(o + 4), at = o + 8;
    if (id === 'fmt ') { fmt = b.readUInt16LE(at); ch = b.readUInt16LE(at + 2); rate = b.readUInt32LE(at + 4); bits = b.readUInt16LE(at + 14); }
    if (id === 'data') {
      const bytes = bits / 8, n = Math.floor(Math.min(size, b.length - at) / (bytes * ch)), x = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let c = 0; c < ch; c++) {
          const p = at + (i * ch + c) * bytes;
          s += fmt === 3 ? b.readFloatLE(p) : bits === 16 ? b.readInt16LE(p) / 32768 : bits === 24 ? b.readIntLE(p, 3) / 8388608 : b.readInt32LE(p) / 2147483648;
        }
        x[i] = s / ch;
      }
      return { rate, x };
    }
    o = at + size + (size & 1);
  }
  throw new Error(`${file}: в wav нет данных`);
}

/** The loudness of a take in steps of `step` seconds: the root mean square of each step, as a share of the loudest. */
export function loudnessSteps(w: { rate: number; x: Float32Array }, step: number): number[] {
  const n = Math.max(1, Math.round(step * w.rate)), out: number[] = [];
  for (let i = 0; i < w.x.length; i += n) {
    let s = 0;
    const e = Math.min(w.x.length, i + n);
    for (let k = i; k < e; k++) s += w.x[k] * w.x[k];
    out.push(Math.sqrt(s / (e - i)));
  }
  const top = Math.max(1e-9, ...out);
  return out.map((v) => v / top);
}
