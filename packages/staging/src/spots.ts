// Scene spots of a place, found once from the geometry of the library (the place's parts as boxes, the same data the
// world gates read: backends/studio/data/world-<place>.json.gz): open ground of a size, a surface for a tiny one (a
// desk, a counter), the free distance around in 16 directions at a few heights (no wall at the lens) and the distance
// to what stands behind (a background, not a void), the scale references of the map near it (the bus). Pure on a World.
import type { Vec3 } from '@sancho/schema';
import { raycast, type World, type WorldPart } from '@sancho/gates';
import { DIRS, dirYaw, fwd, yawToward } from './stage.ts';
import type { PlaceSpots, Spot } from './types.ts';

export interface SpotSearch {
  /** studs around the zone's origin */
  reach: number;
  /** grid step, studs */
  step: number;
  /** the least free radius of a ground spot */
  minFree: number;
  /** spots kept at most, and the least distance between two of them */
  maxGround: number;
  maxSurface: number;
  spacing: number;
  /** the heights of the rays above a ground spot and above a surface */
  groundHeights: number[];
  surfaceHeights: number[];
  /** how far a ray looks */
  rayReach: number;
  /** model names (a part of the path) that read as a scale reference, with their word */
  refs: Record<string, string>;
  /** models the plans hide (their parts are not in the picture) */
  hide: string[];
  /** a room: a spot under the open sky is outside it */
  roof: boolean;
}

export const OUTDOOR: Omit<SpotSearch, 'refs' | 'hide'> = { roof: false, reach: 45, step: 3, minFree: 3.5, maxGround: 30, maxSurface: 0, spacing: 7, groundHeights: [1, 3, 8, 20], surfaceHeights: [], rayReach: 120 };
export const INDOOR: Omit<SpotSearch, 'refs' | 'hide'> = { roof: true, reach: 20, step: 1, minFree: 1.6, maxGround: 24, maxSurface: 14, spacing: 2.5, groundHeights: [1, 3, 6], surfaceHeights: [0.4, 1.2, 3], rayReach: 60 };

const round = (x: number, k = 100) => Math.round(x * k) / k;

/** the spots of one zone: origin and floor from the zones data (backends/studio/data/zones-<place>.json) */
export function findSpots(w: World, zone: string, origin: [number, number, number], floor: number, o: SpotSearch): PlaceSpots {
  const keep = (p: WorldPart) => p.tr < 0.9 && !o.hide.some((h) => p.name.includes(h));
  const ray = (p: Vec3, d: Vec3, max: number) => { const h = raycast(w, p, d, max, keep); return h ? h.t : null; };
  const [ox, , oz] = origin;
  const ground: Spot[] = [], surface: Spot[] = [];
  const rays = (x: number, y: number, z: number, hs: number[]) => hs.map((h) => Array.from({ length: DIRS }, (_, i) => {
    const [dx, dz] = fwd(dirYaw(i));
    const t = ray([x, y + h, z], [dx, 0, dz], o.rayReach);
    return t === null ? null : round(t, 10);
  }));
  for (let gx = -o.reach; gx <= o.reach + 1e-9; gx += o.step) for (let gz = -o.reach; gz <= o.reach + 1e-9; gz += o.step) {
    const x = ox + gx, z = oz + gz;
    const top = floor + 8;
    const down = raycast(w, [x, top, z], [0, -1, 0], 12, keep);
    if (!down || down.t < 0.05) continue;
    const y = top - down.t, dy = y - floor;
    const part = w.parts[down.i];
    if (Math.abs(dy) <= 0.8) {
      const r = rays(x, y, z, o.groundHeights);
      const near = Math.min(...r.slice(0, 2).flat().map((d) => d ?? o.rayReach));
      if (near < o.minFree) continue;
      const up = ray([x, y + 0.5, z], [0, 1, 0], 80);
      if (o.roof && up === null) continue;
      ground.push({ id: '', kind: 'ground', x: round(gx), z: round(gz), dy: round(dy), ground: round(dy), free: round(near, 10), ceiling: up === null ? null : round(up + 0.5, 10), heights: o.groundHeights, rays: r, refs: [] });
    } else if (o.surfaceHeights.length && dy >= 1.2 && dy <= 4.5 && part.hi[1] - y < 0.08 && part.hi[0] - part.lo[0] >= 1.5 && part.hi[2] - part.lo[2] >= 1.5) {
      // a horizontal top of a size; something standing on it right there is no surface for a tiny one
      const up = ray([x, y + 0.05, z], [0, 1, 0], 80);
      if ((up !== null && up < 1.5) || (o.roof && up === null)) continue;
      const r = rays(x, y, z, o.surfaceHeights);
      const near = Math.min(...r[0].map((d) => d ?? o.rayReach));
      if (near < 0.4) continue;
      const g = raycast(w, [x + 0, floor + 0.6, z], [0, -1, 0], 2, keep);
      surface.push({ id: '', kind: 'surface', x: round(gx), z: round(gz), dy: round(dy), ground: round(g ? 0.6 - g.t : 0), free: round(near, 10), ceiling: up === null ? null : round(up + 0.05, 10), heights: o.surfaceHeights, rays: r, refs: [] });
    }
  }
  // the most open first, spread apart; the grid order breaks ties, so the result is the same on every machine
  const pick = (list: Spot[], max: number, spacing: number) => {
    const out: Spot[] = [];
    for (const s of [...list].sort((a, b) => b.free - a.free || a.x - b.x || a.z - b.z)) {
      if (out.length >= max) break;
      if (out.every((q) => Math.hypot(q.x - s.x, q.z - s.z) >= spacing)) out.push(s);
    }
    return out;
  };
  const spots = [...pick(ground, o.maxGround, o.spacing), ...pick(surface, o.maxSurface, Math.max(1.5, o.spacing * 0.6))];
  // scale references of the map: the centre of each named model's parts
  const refCentres = Object.entries(o.refs).map(([key, word]) => {
    const ps = w.parts.filter((p) => p.name.includes(`.${zone}.`) && p.name.includes(key) && keep(p));
    if (!ps.length) return null;
    const c = [0, 2].map((k) => ps.reduce((s, p) => s + (p.lo[k] + p.hi[k]) / 2, 0) / ps.length);
    return { word, x: c[0] - ox, z: c[1] - oz };
  }).filter((x): x is { word: string; x: number; z: number } => !!x);
  spots.forEach((s, i) => {
    s.id = `${zone}-${s.kind === 'ground' ? 'g' : 's'}${String(i + 1).padStart(2, '0')}`;
    s.refs = refCentres.map((r) => ({ name: r.word, dist: round(Math.hypot(r.x - s.x, r.z - s.z), 10), yaw: round(yawToward(s.x, s.z, r.x, r.z), 10) })).filter((r) => r.dist <= 80);
  });
  return { zone, origin, floor, spots };
}
