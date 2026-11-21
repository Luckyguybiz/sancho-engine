// What of a block world stops a body and what stops the sight (ADR 0012, decision 26): the boxes of its blocks in the
// world, for the check of a plan before any picture (a body that walks through a wall, a lens inside a block or behind
// a wall). Pure and browser-safe. The library builder writes them beside each zone (zones/<id>.solid.json); the check
// reads them back into `Solids`.
//
// A whole cube stops both. Glass and a fence stop a body and let the sight through; leaves and a door stop both. A
// plant, a carpet and a torch stop nothing. Whole cubes of one kind are merged into large boxes.

import type { BlockGrid } from './blocky-mesh.ts';
import type { CFrame, Vec3 } from './contract.ts';

export const STOPS_BODY = 1, STOPS_SIGHT = 2;
/** a box in blocks, corners low and high, and what it stops: [x0, y0, z0, x1, y1, z1, flags] */
export type SolidBox = [number, number, number, number, number, number, number];
/** The solid boxes of a zone: `block` studs a block, `origin` the place in studs of the low corner of block (0, 0, 0). */
export interface ZoneSolids { block: number; origin: Vec3; boxes: SolidBox[] }

/** blocks the sight goes through although a body does not */
const SEE_THROUGH = /^(glass|[a-z_]+_stained_glass|[a-z_]*glass_pane|iron_bars|[a-z_]+_fence|cake|lantern|soul_lantern|chain|iron_chain)$/;

/** The boxes of a grid that stop a body or the sight, in blocks. */
export function solidBoxes(grid: BlockGrid): SolidBox[] {
  const whole = new Map<string, number>(), parts: SolidBox[] = [];
  const cells: [number, number, number][] = [];
  for (const [x, y, z, s] of grid.entries()) {
    const m = grid.model(s);
    if (m.cross || !m.elements?.length) continue;
    const flags = STOPS_BODY | (SEE_THROUGH.test(s.name) ? 0 : STOPS_SIGHT);
    const e = m.elements;
    const cube = e.length === 1 && e[0].from.every((v) => v <= 0) && e[0].to[0] >= 16 && e[0].to[1] >= 15 && e[0].to[2] >= 16;
    if (m.solid || cube) { whole.set(`${x},${y},${z}`, flags); cells.push([x, y, z]); continue; }
    for (const el of e) {
      const w = el.to[0] - el.from[0], h = el.to[1] - el.from[1], d = el.to[2] - el.from[2];
      // a carpet and a puddle are too low to stop anyone, a torch too thin
      if (h < 2 || (w <= 2 && d <= 2)) continue;
      parts.push([x + el.from[0] / 16, y + el.from[1] / 16, z + el.from[2] / 16, x + el.to[0] / 16, y + el.to[1] / 16, z + el.to[2] / 16, flags]);
    }
  }
  // whole cubes of one kind grow into boxes: along x, then z, then y
  cells.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0]);
  const done = new Set<string>(), out: SolidBox[] = [];
  const free = (x: number, y: number, z: number, f: number) => { const k = `${x},${y},${z}`; return whole.get(k) === f && !done.has(k); };
  for (const [x, y, z] of cells) {
    if (done.has(`${x},${y},${z}`)) continue;
    const f = whole.get(`${x},${y},${z}`)!;
    let x1 = x, z1 = z, y1 = y;
    while (free(x1 + 1, y, z, f)) x1++;
    grow: for (;;) { for (let i = x; i <= x1; i++) if (!free(i, y, z1 + 1, f)) break grow; z1++; }
    up: for (;;) { for (let j = z; j <= z1; j++) for (let i = x; i <= x1; i++) if (!free(i, y1 + 1, j, f)) break up; y1++; }
    for (let k = y; k <= y1; k++) for (let j = z; j <= z1; j++) for (let i = x; i <= x1; i++) done.add(`${i},${k},${j}`);
    out.push([x, y, z, x1 + 1, y1 + 1, z1 + 1, f]);
  }
  return [...out, ...parts];
}

interface Aabb { min: Vec3; max: Vec3; flags: number }
/** A box turned in the world: its frame (the centre and the axes) and its half sizes. */
export interface Obb { cf: CFrame; half: Vec3 }

/** The solid boxes of the zones of a library, asked by the checks of a plan. */
export class Solids {
  private readonly boxes: Aabb[] = [];
  private readonly cells = new Map<string, number[]>();
  private readonly cell = 10;
  private stamp = new Uint32Array(0);
  private turn = 0;

  constructor(zones: readonly ZoneSolids[]) {
    for (const z of zones) for (const b of z.boxes) {
      this.boxes.push({ min: [z.origin[0] + b[0] * z.block, z.origin[1] + b[1] * z.block, z.origin[2] + b[2] * z.block], max: [z.origin[0] + b[3] * z.block, z.origin[1] + b[4] * z.block, z.origin[2] + b[5] * z.block], flags: b[6] });
    }
    this.stamp = new Uint32Array(this.boxes.length);
    for (const [i, b] of this.boxes.entries()) {
      for (let cx = Math.floor(b.min[0] / this.cell); cx <= Math.floor(b.max[0] / this.cell); cx++) for (let cz = Math.floor(b.min[2] / this.cell); cz <= Math.floor(b.max[2] / this.cell); cz++) {
        const k = `${cx},${cz}`, list = this.cells.get(k);
        if (list) list.push(i); else this.cells.set(k, [i]);
      }
    }
  }

  get size(): number { return this.boxes.length; }

  /** the boxes of a kind that reach into a box of the world's axes */
  private near(min: Vec3, max: Vec3, flag: number): Aabb[] {
    const out: Aabb[] = [];
    this.turn++;
    for (let cx = Math.floor(min[0] / this.cell); cx <= Math.floor(max[0] / this.cell); cx++) for (let cz = Math.floor(min[2] / this.cell); cz <= Math.floor(max[2] / this.cell); cz++) {
      for (const i of this.cells.get(`${cx},${cz}`) ?? []) {
        if (this.stamp[i] === this.turn) continue;
        this.stamp[i] = this.turn;
        const b = this.boxes[i];
        if (!(b.flags & flag) || b.max[0] <= min[0] || b.min[0] >= max[0] || b.max[1] <= min[1] || b.min[1] >= max[1] || b.max[2] <= min[2] || b.min[2] >= max[2]) continue;
        out.push(b);
      }
    }
    return out;
  }

  /** is a point inside something of the kind */
  inside(p: Vec3, flag: number): boolean { return this.near(p, p, flag).length > 0 || this.near([p[0] - 1e-6, p[1] - 1e-6, p[2] - 1e-6], [p[0] + 1e-6, p[1] + 1e-6, p[2] + 1e-6], flag).length > 0; }

  /** The top of the highest thing that carries a body under a point: not higher than `up` over it and not lower than
   *  `down` under it; null over nothing. */
  floor(p: Vec3, up = 0.6, down = 4): number | null {
    let top: number | null = null;
    for (const b of this.near([p[0] - 1e-4, p[1] - down, p[2] - 1e-4], [p[0] + 1e-4, p[1] + up, p[2] + 1e-4], STOPS_BODY)) {
      if (b.max[1] <= p[1] + up && (top === null || b.max[1] > top)) top = b.max[1];
    }
    return top;
  }

  /** How deep a turned box sits in the solid boxes of a kind: the least way out of the deepest one, studs; 0 when it
   *  touches nothing. */
  depth(o: Obb, flag: number): number {
    const c = o.cf, ax: Vec3[] = [[c[3], c[6], c[9]], [c[4], c[7], c[10]], [c[5], c[8], c[11]]];
    const reach = (i: number) => Math.abs(ax[0][i]) * o.half[0] + Math.abs(ax[1][i]) * o.half[1] + Math.abs(ax[2][i]) * o.half[2];
    const ext: Vec3 = [reach(0), reach(1), reach(2)];
    let deep = 0;
    this.where = null;
    for (const b of this.near([c[0] - ext[0], c[1] - ext[1], c[2] - ext[2]], [c[0] + ext[0], c[1] + ext[1], c[2] + ext[2]], flag)) {
      const d = overlap(o, ax, b);
      // where: the point of the solid box nearest to the middle of the turned one
      if (d > deep) { deep = d; this.where = [Math.min(b.max[0], Math.max(b.min[0], c[0])), Math.min(b.max[1], Math.max(b.min[1], c[1])), Math.min(b.max[2], Math.max(b.min[2], c[2]))]; }
    }
    return deep;
  }
  /** where the last `depth` found its deepest box: the point of it nearest to the middle of the asked box; null when it
   *  touched nothing */
  where: Vec3 | null = null;

  /** How far along the way from a to b the first thing of the kind stands, studs; null when the way is free. */
  segment(a: Vec3, b: Vec3, flag: number): number | null {
    const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = Math.hypot(d[0], d[1], d[2]);
    if (len < 1e-9) return this.inside(a, flag) ? 0 : null;
    let best: number | null = null;
    const lo: Vec3 = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])], hi: Vec3 = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
    for (const box of this.near(lo, hi, flag)) {
      let t0 = 0, t1 = 1, hit = true;
      for (let i = 0; i < 3 && hit; i++) {
        if (Math.abs(d[i]) < 1e-12) { if (a[i] <= box.min[i] || a[i] >= box.max[i]) hit = false; continue; }
        let u0 = (box.min[i] - a[i]) / d[i], u1 = (box.max[i] - a[i]) / d[i];
        if (u0 > u1) [u0, u1] = [u1, u0];
        t0 = Math.max(t0, u0); t1 = Math.min(t1, u1);
        if (t0 >= t1) hit = false;
      }
      if (hit && (best === null || t0 * len < best)) best = t0 * len;
    }
    return best;
  }
}

/** how deep a turned box and a box of the world's axes sit in each other: the least overlap over the axes that could
 *  part them (the three of each box and the nine crossed ones); 0 when some axis parts them */
function overlap(o: Obb, ax: Vec3[], b: Aabb): number {
  const bc: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  const bh: Vec3 = [(b.max[0] - b.min[0]) / 2, (b.max[1] - b.min[1]) / 2, (b.max[2] - b.min[2]) / 2];
  const t: Vec3 = [o.cf[0] - bc[0], o.cf[1] - bc[1], o.cf[2] - bc[2]];
  let least = Infinity;
  const test = (L: Vec3): boolean => {
    const n = Math.hypot(L[0], L[1], L[2]);
    if (n < 1e-6) return true; // two parallel edges: no axis of its own
    const ra = (Math.abs(L[0]) * bh[0] + Math.abs(L[1]) * bh[1] + Math.abs(L[2]) * bh[2]) / n;
    let rb = 0;
    for (let i = 0; i < 3; i++) rb += Math.abs(ax[i][0] * L[0] + ax[i][1] * L[1] + ax[i][2] * L[2]) * o.half[i] / n;
    const gap = ra + rb - Math.abs(t[0] * L[0] + t[1] * L[1] + t[2] * L[2]) / n;
    if (gap <= 0) return false;
    least = Math.min(least, gap);
    return true;
  };
  const E: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (const e of E) if (!test(e)) return 0;
  for (const u of ax) if (!test(u)) return 0;
  for (const e of E) for (const u of ax) if (!test([e[1] * u[2] - e[2] * u[1], e[2] * u[0] - e[0] * u[2], e[0] * u[1] - e[1] * u[0]])) return 0;
  return least;
}
