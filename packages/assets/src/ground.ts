// Is there ground under an actor (coordinator, 15 Nov: the beach and the mountains are terrain the own renderer does not
// draw, actors stood on the sky). A pure function of the zone's parts and the actor's body parts, the same in the render
// page (a frame names `ground <actor>` among its gaps, so the assets stage stops a build before the picture) and in a
// check without a render.
import type { ActorState, CFrame, PartRecord } from './contract.ts';

/** the box of a part in the world, flattened to what the ground check needs */
export interface GroundBox { x0: number; x1: number; z0: number; z1: number; top: number }

/** Boxes of the parts that can carry someone: everything but nearly invisible parts. */
export function groundBoxes(parts: readonly PartRecord[]): GroundBox[] {
  const out: GroundBox[] = [];
  for (const p of parts) {
    if ((p.transparency ?? 0) > 0.9) continue;
    const c = p.cf as unknown as number[], s = p.size;
    // half extents of the rotated box on the world axes (rows of the rotation times the half size)
    const hx = (Math.abs(c[3]) * s[0] + Math.abs(c[4]) * s[1] + Math.abs(c[5]) * s[2]) / 2;
    const hy = (Math.abs(c[6]) * s[0] + Math.abs(c[7]) * s[1] + Math.abs(c[8]) * s[2]) / 2;
    const hz = (Math.abs(c[9]) * s[0] + Math.abs(c[10]) * s[1] + Math.abs(c[11]) * s[2]) / 2;
    out.push({ x0: c[0] - hx, x1: c[0] + hx, z0: c[2] - hz, z1: c[2] + hz, top: c[1] + hy });
  }
  return out;
}

type Body = Pick<ActorState, 'id' | 'scale' | 'visible'> & { parts?: Partial<Record<string, CFrame>>; root: CFrame };

/** the lowest point of a body and where it is (body parts' centres; a limb that hangs reaches one stud times the scale
 *  lower, a limb that lies along the ground, of who sits or lies, reaches no lower than itself) */
function feet(a: Body): [number, number, number] {
  const ps = Object.values(a.parts ?? {}).filter(Boolean) as unknown as number[][];
  const low = ps.length ? ps.reduce((m, p) => (p[1] < m[1] ? p : m)) : (a.root as unknown as number[]);
  return [low[0], low[1] - Math.abs(low[7] ?? 1) * a.scale, low[2]];
}

/** A stretch of water of a place: its rectangle on the ground [x0, z0, x1, z1] and the height of its surface, in the
 *  studs of the place (as the parts of its zone and the roots of its bodies). The engine draws water as solid blocks
 *  and knows no names of blocks, so the plan names its water (`water` of a plan). */
export interface Water { area: readonly [number, number, number, number]; top?: number; name?: string }

/** another actor under these feet (a granny in a backpack, a child on a shoulder): inside its reach, above its feet */
const carriedBy = (a: Body, actors: readonly Body[], x: number, y: number, z: number) => actors.some((o) => o !== a && o.visible && (Object.values(o.parts ?? {}).filter(Boolean) as unknown as number[][])
  .some((p) => Math.hypot(x - p[0], z - p[2]) <= 1.5 * o.scale && p[1] <= y + 0.5 * o.scale && p[1] >= y - 3 * o.scale));

/** Visible actors on the surface of a water: the lowest point of the body is over the water's rectangle, no deeper
 *  than `deep` under its surface (deeper stands or swims in it) and no higher than `lift` over it (higher is a jump
 *  or a flight across), and no other actor is under it. The owner on the beach, 26 Nov 2026 (#301-#304): «идут по
 *  воде, когда должны были запрыгнуть в воду и плыть». */
export function onWater(waters: readonly Water[], actors: readonly Body[], n: { deep: number; lift: number }): { id: string; water: Water }[] {
  const out: { id: string; water: Water }[] = [];
  if (!waters.length) return out;
  for (const a of actors) {
    if (!a.visible) continue;
    const [x, y, z] = feet(a);
    const w = waters.find((w) => { const [x0, z0, x1, z1] = w.area, top = w.top ?? 0; return x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && z >= Math.min(z0, z1) && z <= Math.max(z0, z1) && y >= top - n.deep && y <= top + n.lift * Math.max(1, a.scale); });
    if (w && !carriedBy(a, actors, x, y, z)) out.push({ id: a.id, water: w });
  }
  return out;
}

/** Visible actors with nothing under them: no part whose top lies from a little above their feet to three times their
 *  height scale below (a jump, a fall, a knock lift them that much at most), and no other actor under them (carried). */
export function standsOnNothing(boxes: readonly GroundBox[], actors: readonly Body[]): string[] {
  const out: string[] = [];
  for (const a of actors) {
    if (!a.visible) continue;
    const [x, y, z] = feet(a);
    // (a body grown down to a speck, before it pops out of a puff, keeps a hair of room: its feet a hair under the
    // top of the ground are on it)
    const up = Math.max(0.15, 0.6 * a.scale), down = Math.max(3, 3 * a.scale);
    if (boxes.some((b) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && b.top <= y + up && b.top >= y - down)) continue;
    // on another actor (a part of the other body under the feet: a hand, a shoulder, a backpack on the back)
    if (!carriedBy(a, actors, x, y, z)) out.push(a.id);
  }
  return out;
}
