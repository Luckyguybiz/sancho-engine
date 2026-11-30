// The water of a place and who is on its surface (the rule `water` of the standard).
//
// Kept apart from ground.ts on purpose: ground.ts is one of the sources of the render page (own/src/video.ts,
// rendererSources), a change of it changes the key of every segment of every film. This file is read by the plan check
// only: it changes no pixel and no key (30 Nov 2026: the rule was first written into ground.ts, and the pair run of the
// merge showed every key of both films changed).
import type { ActorState, CFrame } from '@sancho/schema';

/** A stretch of water of a place: its rectangle on the ground [x0, z0, x1, z1] and the height of its surface, in the
 *  studs of the place (as the parts of its zone and the roots of its bodies). The engine draws water as solid blocks
 *  and knows no names of blocks, so the plan names its water (`water` of a plan). */
export interface Water { area: readonly [number, number, number, number]; top?: number; name?: string }

type Body = Pick<ActorState, 'id' | 'scale' | 'visible'> & { parts?: Partial<Record<string, CFrame>>; root: CFrame };

/** the lowest point of a body and where it is (as the ground check takes it: the lowest part's centre, a limb that
 *  hangs reaches one stud times the scale lower, a limb that lies reaches no lower than itself) */
function feet(a: Body): [number, number, number] {
  const ps = Object.values(a.parts ?? {}).filter(Boolean) as unknown as number[][];
  const low = ps.length ? ps.reduce((m, p) => (p[1] < m[1] ? p : m)) : (a.root as unknown as number[]);
  return [low[0], low[1] - Math.abs(low[7] ?? 1) * a.scale, low[2]];
}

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
