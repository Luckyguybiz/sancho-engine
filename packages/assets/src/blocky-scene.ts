// A scene of blocks from a simple description: a list of steps, each a few numbers (a ground with hills at its rim,
// filled boxes, layers of rows of letters for a house, trees, a path, flowers scattered by a seed). Pure: the same
// description gives the same grid. Coordinates are whole blocks, x east, y up, z south; the ground's top is y = 0.

import { BlockGrid } from './blocky-mesh.ts';

export type SceneStep =
  /** the ground: grass over dirt on a rectangle, rising into low hills towards the rim so the edge is never in view */
  | { ground: { area: [number, number, number, number]; block?: string; under?: string; depth?: number; hills?: { from: number; height: number; seed: number } } }
  /** a box of one block (corners inclusive); "air" empties it */
  | { fill: [number, number, number, number, number, number]; block: string }
  | { set: [number, number, number]; block: string }
  /** layers from the bottom up; each layer is rows from north to south, each row letters from west to east;
   *  ' ' and '.' leave the cell, '_' empties it */
  | { layers: { at: [number, number, number]; palette: Record<string, string>; rows: string[][] } }
  /** an oak: a trunk and a crown of leaves */
  | { tree: [number, number, number]; height?: number; seed?: number }
  /** a path along a line of points [x, z], `width` blocks wide: the top block of the ground there becomes the path */
  | { path: { points: [number, number][]; width?: number; block?: string } }
  /** plants on free grass of a rectangle: each cell takes one with the given chance, chosen by the seed */
  | { scatter: { area: [number, number, number, number]; blocks: string[]; chance: number; seed: number; on?: string } };

export interface CloudSpec { y: number; area: [number, number, number, number]; seed: number; count: number }
/** A lamp of a scene: where it hangs (blocks), its colour, how bright and how far it shines (studs). */
export interface SceneLight { at: [number, number, number]; color?: [number, number, number]; brightness?: number; range?: number }
/** A prop made of blocks: its cells [x, y, z, block] and the block point its pivot stands on (default the middle of the
 *  bottom). `carry`: held on both forearms at this angle of the arms (a cake); `hand`: stood on one palm held up at
 *  this angle. Without either it stands in the place of a shot. */
export interface BlockPropSpec { cells: [number, number, number, string][]; origin?: [number, number, number]; carry?: number; hand?: number }
/** A creature of the game as a prop (ADR 0012, decision 52): a model of blocky-entity.ts (ENTITY_MODELS: 'bat') in one
 *  of its frames ('spread', 'up', 'mid', 'down', 'rise', 'hang'), with the game's own texture. A pixel of the model is a
 *  cell of a prop (2.5 studs at scale 1): at scale 1/16 the creature has the game's size beside a hero. */
export interface EntityPropSpec { entity: string; frame: string }
export type ScenePropSpec = BlockPropSpec | EntityPropSpec;
export const isEntityProp = (s: ScenePropSpec): s is EntityPropSpec => 'entity' in s;
export interface SceneDescription {
  id: string;
  steps: SceneStep[];
  /** where the scene's zero stands in the world, blocks [x, z]: a second place of an episode (an interior) is built
   *  far from the first, so only one of them is near a camera */
  offset?: [number, number];
  /** flat clouds over the scene: boxes of blocks 12 wide and 4 tall, as the game draws them */
  clouds?: CloudSpec;
  lights?: SceneLight[];
  props?: Record<string, ScenePropSpec>;
}

const hash = (x: number, z: number, seed: number): number => { const v = Math.sin(x * 12.9898 + z * 78.233 + seed * 37.719) * 43758.5453; return v - Math.floor(v); };
/** smooth noise in [0, 1): the hash at whole cells, eased between them */
function noise(x: number, z: number, seed: number): number {
  const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
  const e = (t: number) => t * t * (3 - 2 * t);
  const a = hash(xi, zi, seed), b = hash(xi + 1, zi, seed), c = hash(xi, zi + 1, seed), d = hash(xi + 1, zi + 1, seed);
  return a + (b - a) * e(fx) + (c - a) * e(fz) + (a - b - c + d) * e(fx) * e(fz);
}

export function buildScene(desc: SceneDescription): BlockGrid {
  const g = new BlockGrid();
  for (const step of desc.steps) {
    if ('ground' in step) {
      const { area: [x0, z0, x1, z1], block = 'grass_block', under = 'dirt', depth = 2, hills } = step.ground;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        let h = 0;
        if (hills) {
          const r = Math.hypot(x - cx, z - cz);
          const far = Math.max(0, (r - hills.from) / Math.max(1, Math.min(x1 - x0, z1 - z0) / 2 - hills.from));
          h = Math.round(Math.min(1, far) ** 1.5 * hills.height * (0.35 + 0.65 * noise(x / 7, z / 7, hills.seed)));
        }
        for (let y = -depth; y < h; y++) g.set(x, y, z, under);
        g.set(x, h, z, block);
      }
    } else if ('fill' in step) {
      const [x0, y0, z0, x1, y1, z1] = step.fill;
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++) g.set(x, y, z, step.block);
    } else if ('set' in step) {
      g.set(step.set[0], step.set[1], step.set[2], step.block);
    } else if ('layers' in step) {
      const { at: [ax, ay, az], palette, rows } = step.layers;
      rows.forEach((layer, y) => layer.forEach((row, z) => [...row].forEach((ch, x) => {
        if (ch === ' ' || ch === '.') return;
        if (ch === '_') { g.set(ax + x, ay + y, az + z, null); return; }
        const b = palette[ch];
        if (!b) throw new Error(`сцена ${desc.id}: в слоях буква «${ch}» без блока в палитре`);
        g.set(ax + x, ay + y, az + z, b);
      })));
    } else if ('tree' in step) {
      const [x, y, z] = step.tree, h = step.height ?? 5, seed = step.seed ?? 1;
      // the crown as the game grows an oak: two wide layers, two narrow ones, the corners thinned by the seed
      for (let dy = h - 2; dy <= h + 1; dy++) {
        const r = dy <= h - 1 ? 2 : 1;
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
          const corner = Math.abs(dx) === r && Math.abs(dz) === r;
          if (corner && (dy === h + 1 || hash(x + dx + dy, z + dz, seed) < 0.5)) continue;
          if (!g.get(x + dx, y + dy, z + dz)) g.set(x + dx, y + dy, z + dz, 'oak_leaves');
        }
      }
      for (let dy = 0; dy < h; dy++) g.set(x, y + dy, z, 'oak_log');
    } else if ('path' in step) {
      const { points, width = 2, block = 'dirt_path' } = step.path;
      for (let i = 0; i + 1 < points.length; i++) {
        const [xa, za] = points[i], [xb, zb] = points[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(xb - xa, zb - za) * 2));
        for (let k = 0; k <= n; k++) {
          const px = xa + ((xb - xa) * k) / n, pz = za + ((zb - za) * k) / n;
          for (let dx = 0; dx < width; dx++) for (let dz = 0; dz < width; dz++) {
            const x = Math.floor(px) + dx - Math.floor((width - 1) / 2), z = Math.floor(pz) + dz - Math.floor((width - 1) / 2);
            const top = g.top(x, z);
            if (top !== null && g.get(x, top, z)?.name === 'grass_block') g.set(x, top, z, block);
          }
        }
      }
    } else if ('scatter' in step) {
      const { area: [x0, z0, x1, z1], blocks, chance, seed, on = 'grass_block' } = step.scatter;
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        if (hash(x, z, seed) >= chance) continue;
        const top = g.top(x, z);
        if (top === null || g.get(x, top, z)?.name !== on) continue;
        g.set(x, top + 1, z, blocks[Math.floor(hash(z, x, seed + 1) * blocks.length) % blocks.length]);
      }
    } else throw new Error(`сцена ${desc.id}: неизвестный шаг ${JSON.stringify(step).slice(0, 80)}`);
  }
  return g;
}

/** The clouds of a scene as boxes in blocks: [x, y, z, width, height, depth], by the seed. */
export function cloudBoxes(c: CloudSpec): [number, number, number, number, number, number][] {
  const out: [number, number, number, number, number, number][] = [];
  const [x0, z0, x1, z1] = c.area;
  for (let i = 0; i < c.count; i++) {
    const x = x0 + hash(i, 1, c.seed) * (x1 - x0), z = z0 + hash(i, 2, c.seed) * (z1 - z0);
    // a cloud is two or three slabs side by side, in steps of 12 blocks
    const parts = 2 + Math.floor(hash(i, 3, c.seed) * 3);
    for (let k = 0; k < parts; k++) {
      const w = 12 * (1 + Math.floor(hash(i, 10 + k, c.seed) * 3)), d = 12 * (1 + Math.floor(hash(i, 20 + k, c.seed) * 2));
      out.push([Math.round(x + (k - 1) * 12 * (hash(i, 30 + k, c.seed) > 0.5 ? 1 : 0.5)), c.y, Math.round(z + (k - 1) * 12), w, 4, d]);
    }
  }
  return out;
}
