// The light of the game itself (ADR 0012, decision 47): a second way to light a world of blocks, beside the film's sun
// with its shadow map. Pure: a grid in, numbers out. What the game does, written after its own rendering:
//
// - every face has a brightness by the way it looks (top 1, bottom 0.5, north and south 0.8, east and west 0.6);
// - smooth lighting: a corner of a face is darker by the blocks around it (two beside it and the one diagonal; with
//   both beside it shut, the corner is shut too), and its light is the average of those blocks' light;
// - light levels 0 to 15: the sky's (15 under the open sky, one less a block from the nearest open place) and the
//   blocks' (a torch, a lantern, a candle, a glowing block, a lit furnace), one less a block, a flood fill;
// - the light map: what a pair of levels gives on screen, through the game's curve (dark is not black), the sky's
//   part dimmed and tinted by the time of day, the blocks' part warm and the same day and night;
// - heroes and things take the light where they stand and the game's two fixed lamps of its creatures.
//
// The library bakes the face, the corner and the levels into the vertices of a place's mesh and writes the levels of
// the place for its heroes; the renderer multiplies the texture by them through the light map of the moment.

import type { BlockGrid, BlockState, Dir } from './blocky-mesh.ts';

/** The brightness of a face by the way it looks, as the game shades the faces of blocks. */
export const FACE_LIGHT: Record<Dir, number> = { up: 1, down: 0.5, north: 0.8, south: 0.8, east: 0.6, west: 0.6 };

/** The game's darkening of a block for smooth lighting: a whole opaque cube 0.2, anything else 1. */
export const AO_SHUT = 0.2;

/** The darkness of a corner of a face from the blocks around it in the layer in front of the face: the block in front,
 *  the two beside the corner and the diagonal one. Both beside it shut: the diagonal counts as shut too. */
export function cornerOcclusion(side1: boolean, side2: boolean, corner: boolean, front = false): number {
  const v = (b: boolean) => (b ? AO_SHUT : 1);
  return (v(front) + v(side1) + v(side2) + (side1 && side2 ? AO_SHUT : v(corner))) / 4;
}

/** The light a block gives (the game's own levels). A candle and a furnace give light only lit (lit=true), as in the
 *  game: three a candle in its block. */
export function emission(s: BlockState): number {
  const { name, props } = s;
  if (name === 'torch' || name === 'wall_torch' || name === 'end_rod') return 14;
  if (name === 'soul_torch' || name === 'soul_wall_torch' || name === 'soul_lantern' || name === 'crying_obsidian') return 10;
  if (name === 'lantern' || name === 'glowstone' || name === 'jack_o_lantern' || name === 'sea_lantern' || name === 'shroomlight' || name === 'campfire' || name === 'fire' || name === 'beacon') return 15;
  if (name === 'redstone_lamp') return props.lit === 'true' ? 15 : 0;
  if (name === 'furnace' || name === 'smoker' || name === 'blast_furnace') return props.lit === 'true' ? 13 : 0;
  if (name === 'magma_block') return 3;
  if (/^([a-z_]+_)?candle$/.test(name)) return props.lit === 'true' ? 3 * Math.max(1, Math.min(4, Number(props.candles ?? 1))) : 0;
  return 0;
}

/** How a block holds light back: 15 stops it (a whole cube, a slab, a step, a path), leaves take one level, the rest
 *  lets it through (glass, plants, a lantern, a carpet, a door). */
export function lightBlock(grid: BlockGrid, s: BlockState): number {
  if (grid.model(s).solid) return 15;
  if (/_(slab|stairs)$/.test(s.name) || s.name === 'dirt_path') return 15;
  if (/_leaves$/.test(s.name)) return 1;
  return 0;
}

/** A source of light that is no block: a lamp of the scene's own (the game's invisible light block), at a cell. */
export interface LightSource { at: [number, number, number]; level: number }

/** The levels of light of a grid in a box around it (one block of open air on every side). */
export class LightField {
  /** the cell [x, y, z] of the box's lowest corner, and the box's size in cells */
  readonly min: [number, number, number];
  readonly size: [number, number, number];
  /** levels 0..15 per cell (x fastest, then z, then y); a cell that stops light keeps 0 */
  readonly sky: Uint8Array;
  readonly block: Uint8Array;
  /** 15 where a cell stops light (see lightBlock) */
  readonly stop: Uint8Array;
  constructor(min: [number, number, number], size: [number, number, number]) {
    this.min = min; this.size = size;
    const n = size[0] * size[1] * size[2];
    this.sky = new Uint8Array(n); this.block = new Uint8Array(n); this.stop = new Uint8Array(n);
  }
  index(x: number, y: number, z: number): number {
    const i = x - this.min[0], j = y - this.min[1], k = z - this.min[2];
    if (i < 0 || j < 0 || k < 0 || i >= this.size[0] || j >= this.size[1] || k >= this.size[2]) return -1;
    return (j * this.size[2] + k) * this.size[0] + i;
  }
  /** whether a cell stops light (outside the box: open air) */
  opaque(x: number, y: number, z: number): boolean { const i = this.index(x, y, z); return i >= 0 && this.stop[i] >= 15; }
  /** the levels a cell holds: outside the box the open sky */
  raw(x: number, y: number, z: number): [number, number] { const i = this.index(x, y, z); return i < 0 ? [15, 0] : [this.sky[i], this.block[i]]; }
  /** The levels a face sees in a cell: its own when light goes through it; for a cell that stops light (a step, a
   *  slab whose faces are inside it) the brightest of its open neighbours less one, as the game lights such shapes. */
  at(x: number, y: number, z: number): [number, number] {
    if (!this.opaque(x, y, z)) return this.raw(x, y, z);
    let s = 0, b = 0;
    for (const [dx, dy, dz] of SIX) {
      if (this.opaque(x + dx, y + dy, z + dz)) continue;
      const [ns, nb] = this.raw(x + dx, y + dy, z + dz);
      s = Math.max(s, ns - 1); b = Math.max(b, nb - 1);
    }
    return [s, b];
  }
}

const SIX: readonly [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/** The game's flood fill: from every seed outwards, one level less a step (more through leaves), never into a cell
 *  that stops light. Seeds may stand in such a cell (a glowing block): their light leaves it. */
function flood(f: LightField, levels: Uint8Array, seeds: number[]): void {
  const [nx, , nz] = f.size, layer = nx * nz;
  const buckets: number[][] = Array.from({ length: 16 }, () => []);
  for (const i of seeds) buckets[levels[i]].push(i);
  for (let L = 15; L > 1; L--) {
    const b = buckets[L];
    for (let q = 0; q < b.length; q++) {
      const i = b[q];
      if (levels[i] !== L) continue;
      const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / layer);
      for (const [dx, dy, dz] of SIX) {
        const X = x + dx, Y = y + dy, Z = z + dz;
        if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= f.size[1] || Z >= nz) continue;
        const j = (Y * nz + Z) * nx + X;
        if (f.stop[j] >= 15) continue;
        const v = L - Math.max(1, f.stop[j]);
        if (v > levels[j]) { levels[j] = v; buckets[v].push(j); }
      }
    }
  }
}

/** The light of a grid: the sky from above every column of the box (straight down at full level through what lets
 *  light through, then the fill), the blocks from what shines and from the scene's own lamps. */
export function lightField(grid: BlockGrid, sources: readonly LightSource[] = []): LightField {
  const b = grid.bounds();
  const min: [number, number, number] = [b.min[0] - 1, b.min[1] - 1, b.min[2] - 1];
  const size: [number, number, number] = [b.max[0] - b.min[0] + 2, b.max[1] - b.min[1] + 2, b.max[2] - b.min[2] + 2];
  const f = new LightField(min, size);
  const seeds: number[] = [];
  for (const [x, y, z, s] of grid.entries()) {
    const i = f.index(x, y, z);
    f.stop[i] = lightBlock(grid, s);
    const e = emission(s);
    if (e > f.block[i]) { if (!f.block[i]) seeds.push(i); f.block[i] = e; }
  }
  for (const l of sources) {
    const i = f.index(l.at[0], l.at[1], l.at[2]);
    if (i < 0) continue;
    const e = Math.max(0, Math.min(15, Math.round(l.level)));
    if (e > f.block[i]) { if (!f.block[i]) seeds.push(i); f.block[i] = e; }
  }
  // the light a seed stands in is its own: a glowing cube keeps its level for the fill, its faces see the cells around
  flood(f, f.block, seeds);
  for (const i of seeds) if (f.stop[i] >= 15) f.block[i] = 0;
  const [nx, ny, nz] = size, skySeeds: number[] = [];
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    for (let j = ny - 1; j >= 0; j--) {
      const c = (j * nz + k) * nx + i;
      if (f.stop[c]) break;
      f.sky[c] = 15; skySeeds.push(c);
    }
  }
  flood(f, f.sky, skySeeds);
  return f;
}

/** The levels of a place for its heroes: the box in cells, sky and block light of each cell as one byte (sky * 16 +
 *  block) in base64, x fastest, then z, then y; a cell that stops light holds what its faces see (LightField.at). */
export interface LightVolume { block: number; origin: [number, number, number]; min: [number, number, number]; size: [number, number, number]; levels: string }

export function lightVolume(f: LightField, blockStuds: number, origin: [number, number, number]): LightVolume {
  const n = f.size[0] * f.size[1] * f.size[2], bytes = new Uint8Array(n);
  for (let j = 0; j < f.size[1]; j++) for (let k = 0; k < f.size[2]; k++) for (let i = 0; i < f.size[0]; i++) {
    const [s, b] = f.at(i + f.min[0], j + f.min[1], k + f.min[2]);
    bytes[(j * f.size[2] + k) * f.size[0] + i] = s * 16 + b;
  }
  return { block: blockStuds, origin, min: f.min, size: f.size, levels: Buffer.from(bytes).toString('base64') };
}

/** The levels at a point of the world in studs (between the cells' middles, smoothly), from the bytes of a volume.
 *  Outside the volume the open sky. */
export function levelsAt(v: { block: number; origin: readonly number[]; min: readonly number[]; size: readonly number[] }, bytes: Uint8Array, p: readonly number[]): [number, number] {
  const c = [0, 1, 2].map((a) => (p[a] - v.origin[a]) / v.block - 0.5);
  const i0 = c.map(Math.floor), t = c.map((x, a) => x - i0[a]);
  let sky = 0, blk = 0;
  for (let d = 0; d < 8; d++) {
    const o = [d & 1, (d >> 1) & 1, (d >> 2) & 1];
    const w = o.reduce((acc, oa, a) => acc * (oa ? t[a] : 1 - t[a]), 1);
    if (!w) continue;
    const [x, y, z] = o.map((oa, a) => i0[a] + oa);
    let s = 15, b = 0;
    if (x >= 0 && y >= 0 && z >= 0 && x < v.size[0] && y < v.size[1] && z < v.size[2]) { const q = bytes[(y * v.size[2] + z) * v.size[0] + x]; s = q >> 4; b = q & 15; }
    sky += w * s; blk += w * b;
  }
  return [sky, blk];
}

// ---------------------------------------------------------------- the light map of a moment

/** What the time of day gives the game's light: the sky's share of light (0.2 at night, 1 by day), the colour of the
 *  sky's light, of the sky above, of the fog at the horizon and of the glow round a low sun, the colour of the clouds,
 *  and whether the sun or the moon is up. All colours are sRGB in 0..1. */
export interface GameSky {
  skyDarken: number; skyLight: [number, number, number]; sky: [number, number, number]; fog: [number, number, number];
  sunrise: [number, number, number, number]; clouds: [number, number, number]; moon: boolean;
}

/** A light of the library may name the game's moment: the time in ticks (0 is six in the morning, 6000 noon), the
 *  sky's share of light over it (0 under the ground), and the look of the shots it lights: how much of the light's
 *  colour grade is laid over the game's picture (`grade`) and the game's brightness setting (`brightness`). A shot
 *  names its light (the plan's `light`): a shot at sunset takes the sunset's colour without a field of its own. */
export interface GameMoment { time?: number; sky?: number; grade?: number; brightness?: number }

/** the look of the game's light in a shot */
export interface GameLook { grade: number; brightness: number }
/** The look of a shot: what its light names, else the film's (the render's tune). */
export function gameLook(moment: GameMoment | undefined, film: GameLook): GameLook {
  return { grade: moment?.grade ?? film.grade, brightness: moment?.brightness ?? film.brightness };
}

/** The game's time in ticks for an hour of the clock (13 is 7000 ticks: an hour past noon). */
export const ticksOf = (clock: number): number => ((((clock - 6) % 24) + 24) % 24) * 1000;

/** The sun's place in its circle (0 noon, 0.5 midnight), as the game eases it. */
export function celestialAngle(ticks: number): number {
  const d0 = (((ticks / 24000 - 0.25) % 1) + 1) % 1;
  const d1 = 0.5 - Math.cos(d0 * Math.PI) / 2;
  return (d0 * 2 + d1) / 3;
}

/** The sky colour of the plains (temperature 0.8) and the colour of their fog, as the game has them. */
export const PLAINS_SKY: [number, number, number] = [120 / 255, 167 / 255, 255 / 255];
export const PLAINS_FOG: [number, number, number] = [192 / 255, 216 / 255, 255 / 255];

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
/** sunset warmth over the sky's light: how far the glow round a low sun turns it to a warm colour (the game keeps it
 *  white and blue; the owner asked for a warm sunset, 21 Nov) */
export const SUNSET_WARMTH = 0.85;
const SUNSET_TINT = [1, 0.72, 0.5];

export function gameSky(m: GameMoment & { clock?: number }): GameSky {
  const ticks = m.time ?? ticksOf(m.clock ?? 13);
  const a = celestialAngle(ticks), c = Math.cos(a * Math.PI * 2);
  const darken = m.sky ?? (1 - clamp01(1 - (c * 2 + 0.2))) * 0.8 + 0.2;
  const day = clamp01(c * 2 + 0.5);
  // the glow round the sun near the horizon
  let sunrise: [number, number, number, number] = [0, 0, 0, 0];
  if (c >= -0.4 && c <= 0.4) {
    const f3 = (c / 0.4) * 0.5 + 0.5;
    let f4 = 1 - (1 - Math.sin(f3 * Math.PI)) * 0.99;
    f4 *= f4;
    sunrise = [f3 * 0.3 + 0.7, f3 * f3 * 0.7 + 0.2, 0.2, f4];
  }
  // the sky's light: white by day, blue at night (the game's own), warm with the glow of a low sun
  const d = m.sky !== undefined ? 1 : darken;
  const base: [number, number, number] = [d + (1 - d) * 0.35, d + (1 - d) * 0.35, 1];
  const warm = m.sky !== undefined ? 0 : sunrise[3] * SUNSET_WARMTH, glow = d + (1 - d) * 0.5;
  const skyLight = base.map((v, k) => v + (SUNSET_TINT[k] * glow - v) * warm) as [number, number, number];
  const under = m.sky === 0;
  const sky = under ? [0, 0, 0] as [number, number, number] : PLAINS_SKY.map((v) => v * day) as [number, number, number];
  const fog = under ? [0.02, 0.02, 0.03] as [number, number, number] : [PLAINS_FOG[0] * (day * 0.94 + 0.06), PLAINS_FOG[1] * (day * 0.94 + 0.06), PLAINS_FOG[2] * (day * 0.91 + 0.09)] as [number, number, number];
  const cl = day * 0.9 + 0.1;
  return { skyDarken: under ? 0 : darken, skyLight, sky, fog, sunrise: under ? [0, 0, 0, 0] : sunrise, clouds: [cl, cl, day * 0.85 + 0.15], moon: c < -0.1 };
}

/** the game's curve of a level: level / (4 - 3 level) of level / 15 (half the levels give a fifth of the light) */
export const levelCurve = (level: number): number => { const f = clamp01(level / 15); return f / (4 - 3 * f); };
/** the game's brightness setting at its middle ("50%"): how far the dark is lifted by 1 - (1 - x)^4 */
export const GAMMA = 0.5;
/** the light of the blocks, as the game has it without the flicker of a torch */
export const BLOCK_FACTOR = 1.5;

/** What the game puts on screen for a pair of levels: a multiplier of the texture's sRGB colour per channel. */
export function lightmap(sky: number, block: number, s: GameSky, gamma = GAMMA): [number, number, number] {
  const fs = levelCurve(sky) * (s.skyDarken * 0.95 + (s.skyDarken > 0 ? 0.05 : 0));
  const fb = levelCurve(block) * BLOCK_FACTOR;
  const warm = [fb, fb * ((fb * 0.6 + 0.4) * 0.6 + 0.4), fb * (fb * fb * 0.6 + 0.4)];
  const v = [0, 1, 2].map((k) => clamp01((warm[k] + s.skyLight[k] * fs) * 0.96 + 0.75 * 0.04));
  // the brightness setting lifts the dark by 1 - (1 - x)^4; it is laid on the brightest channel and the others follow
  // it, so a lamp's light stays warm (the game lifts each channel apart and a lit room goes grey at 'Bright')
  const top = Math.max(...v), lifted = top + (1 - (1 - top) ** 4 - top) * gamma, k = top > 0 ? lifted / top : 1;
  return v.map((x) => clamp01(x * k * 0.96 + 0.75 * 0.04)) as [number, number, number];
}

/** The light map of a moment as a 16 by 16 picture (block level across, sky level down), RGBA bytes, for the
 *  renderer to sample between levels as the game does. */
export function lightmapTable(s: GameSky, gamma = GAMMA): Uint8Array {
  const out = new Uint8Array(16 * 16 * 4);
  for (let sky = 0; sky < 16; sky++) for (let block = 0; block < 16; block++) {
    const c = lightmap(sky, block, s, gamma), i = (sky * 16 + block) * 4;
    out[i] = Math.round(c[0] * 255); out[i + 1] = Math.round(c[1] * 255); out[i + 2] = Math.round(c[2] * 255); out[i + 3] = 255;
  }
  return out;
}

/** The light map between levels as the renderer samples the picture (between the middles of its texels). */
export function lightmapAt(table: Uint8Array, sky: number, block: number): [number, number, number] {
  const sx = Math.max(0, Math.min(15, block)), sy = Math.max(0, Math.min(15, sky));
  const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(15, x0 + 1), y1 = Math.min(15, y0 + 1), tx = sx - x0, ty = sy - y0;
  const px = (x: number, y: number, k: number) => table[(y * 16 + x) * 4 + k] / 255;
  return [0, 1, 2].map((k) => (px(x0, y0, k) * (1 - tx) + px(x1, y0, k) * tx) * (1 - ty) + (px(x0, y1, k) * (1 - tx) + px(x1, y1, k) * tx) * ty) as [number, number, number];
}

/** The game's two fixed lamps of its creatures (and of things held or standing), in the world: 0.4 everywhere, 0.6 of
 *  each lamp by its angle, at most 1. No highlight. */
export const ENTITY_LAMPS: readonly [number, number, number][] = [[0.2, 1, -0.7], [-0.2, 1, 0.7]].map((v) => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l] as [number, number, number]; });
export function entityShade(n: readonly number[]): number {
  let s = 0.4;
  for (const l of ENTITY_LAMPS) s += 0.6 * Math.max(0, l[0] * n[0] + l[1] * n[1] + l[2] * n[2]);
  return Math.min(1, s);
}
