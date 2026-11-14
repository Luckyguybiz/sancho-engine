// 3D LUT (.cube): parse and check on own code, apply on the CPU with tetrahedral interpolation (sheets, tests, a check of
// the encoder's grade). The finish applies the same file in one place, ffmpeg lut3d interp=tetrahedral in the encode
// (ADR 0004): the renderer never applies a LUT.
import fs from 'node:fs';

export interface Lut3d { title: string; size: number; min: [number, number, number]; max: [number, number, number]; data: Float32Array } // r fastest

export function parseCube(text: string): Lut3d {
  let size = 0, title = '';
  let min: [number, number, number] = [0, 0, 0], max: [number, number, number] = [1, 1, 1];
  const vals: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [k, ...rest] = line.split(/\s+/);
    if (k === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '');
    else if (k === 'LUT_3D_SIZE') size = Number(rest[0]);
    else if (k === 'LUT_1D_SIZE') throw new Error('LUT: нужен 3D, а не 1D');
    else if (k === 'DOMAIN_MIN') min = rest.map(Number) as [number, number, number];
    else if (k === 'DOMAIN_MAX') max = rest.map(Number) as [number, number, number];
    else if (/^[-+.\d]/.test(k)) { const t = line.split(/\s+/).map(Number); if (t.length !== 3 || t.some((v) => !Number.isFinite(v))) throw new Error(`LUT: строка «${line}»`); vals.push(...t); }
  }
  if (!size) throw new Error('LUT: нет LUT_3D_SIZE');
  if (vals.length !== size ** 3 * 3) throw new Error(`LUT: ${vals.length / 3} точек при ${size}^3`);
  return { title, size, min, max, data: Float32Array.from(vals) };
}

export function readCube(file: string): Lut3d { return parseCube(fs.readFileSync(file, 'utf8')); }

/** one colour (0..1) through the LUT, tetrahedral interpolation (as ffmpeg lut3d interp=tetrahedral) */
export function applyLut(L: Lut3d, r: number, g: number, b: number, out: Float64Array = new Float64Array(3)): Float64Array {
  const n = L.size - 1;
  const s = (v: number, k: number) => Math.min(n, Math.max(0, ((v - L.min[k]) / (L.max[k] - L.min[k])) * n));
  const x = s(r, 0), y = s(g, 1), z = s(b, 2);
  const x0 = Math.min(n - 1, Math.floor(x)), y0 = Math.min(n - 1, Math.floor(y)), z0 = Math.min(n - 1, Math.floor(z));
  const dx = x - x0, dy = y - y0, dz = z - z0;
  const N = L.size, D = L.data;
  const at = (i: number, j: number, k: number, c: number) => D[((k * N + j) * N + i) * 3 + c];
  for (let c = 0; c < 3; c++) {
    const c000 = at(x0, y0, z0, c), c111 = at(x0 + 1, y0 + 1, z0 + 1, c);
    let v: number;
    if (dx > dy) {
      if (dy > dz) v = (1 - dx) * c000 + (dx - dy) * at(x0 + 1, y0, z0, c) + (dy - dz) * at(x0 + 1, y0 + 1, z0, c) + dz * c111;
      else if (dx > dz) v = (1 - dx) * c000 + (dx - dz) * at(x0 + 1, y0, z0, c) + (dz - dy) * at(x0 + 1, y0, z0 + 1, c) + dy * c111;
      else v = (1 - dz) * c000 + (dz - dx) * at(x0, y0, z0 + 1, c) + (dx - dy) * at(x0 + 1, y0, z0 + 1, c) + dy * c111;
    } else {
      if (dz > dy) v = (1 - dz) * c000 + (dz - dy) * at(x0, y0, z0 + 1, c) + (dy - dx) * at(x0, y0 + 1, z0 + 1, c) + dx * c111;
      else if (dz > dx) v = (1 - dy) * c000 + (dy - dz) * at(x0, y0 + 1, z0, c) + (dz - dx) * at(x0, y0 + 1, z0 + 1, c) + dx * c111;
      else v = (1 - dy) * c000 + (dy - dx) * at(x0, y0 + 1, z0, c) + (dx - dz) * at(x0 + 1, y0 + 1, z0, c) + dz * c111;
    }
    out[c] = v;
  }
  return out;
}

/** an RGB24 image through the LUT */
export function gradeRgb(L: Lut3d, rgb: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgb.length), t = new Float64Array(3);
  for (let i = 0; i < rgb.length; i += 3) {
    applyLut(L, rgb[i] / 255, rgb[i + 1] / 255, rgb[i + 2] / 255, t);
    for (let c = 0; c < 3; c++) out[i + c] = Math.max(0, Math.min(255, Math.round(t[c] * 255)));
  }
  return out;
}
