// The checks of a plan of a block world that need no picture (ADR 0012, decisions 26-28): pure functions of the frame
// states and the solid boxes of the library. A body that goes through a wall, a lens inside a block or behind one, a
// foot that slides over the ground, a shot where nothing happens, a hero who stands with nothing to do. The tool
// (render-blocky --check) runs them over every frame and stops a render on what they find.
import { angles, inv, mul, point, position, rad } from '@sancho/core';
import type { ActorState, CFrame, R6Part, SceneState, Vec3 } from '@sancho/schema';
import { STOPS_BODY, STOPS_SIGHT, type Obb, type Solids } from '@sancho/assets/blocky-solid';

type Half = Partial<Record<R6Part, Vec3>>;
type Posed = ActorState & { parts?: Partial<Record<R6Part, CFrame>>; bend?: Partial<Record<R6Part, number>> };
const ARMS: readonly R6Part[] = ['Right Arm', 'Left Arm'], LEGS: readonly R6Part[] = ['Right Leg', 'Left Leg'];

/** the frame of the lower half of a limb: the limb's own, turned at its middle by the bend (an elbow closes forward,
 *  a knee backward) */
export function lowerHalf(cf: CFrame, part: R6Part, bend: number): CFrame {
  return bend ? mul(cf, angles(rad(LEGS.includes(part) ? -bend : bend), 0, 0)) : cf;
}

/** The boxes of a posed body in the world: its parts; an arm or a leg that is bent is two halves. */
export function bodyBoxes(a: Posed, half: Half): { part: string; box: Obb }[] {
  const out: { part: string; box: Obb }[] = [], k = a.scale;
  for (const [pn, c] of Object.entries(a.parts ?? {}) as [R6Part, CFrame][]) {
    const h = half[pn];
    if (!h || !c) continue;
    const hs: Vec3 = [h[0] * k, h[1] * k, h[2] * k], bend = a.bend?.[pn] ?? 0;
    if (!bend || !(ARMS.includes(pn) || LEGS.includes(pn))) { out.push({ part: pn, box: { cf: c, half: hs } }); continue; }
    const low = lowerHalf(c, pn, bend), q: Vec3 = [hs[0], hs[1] / 2, hs[2]];
    out.push({ part: pn, box: { cf: mul(c, [0, hs[1] / 2, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), half: q } });
    out.push({ part: pn, box: { cf: mul(low, [0, -hs[1] / 2, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), half: q } });
  }
  return out;
}

/** The parts of a body that sit in the solid blocks deeper than `allow` studs (a brush against a wall and the feet on
 *  the ground are not a pass through it), each with its depth. */
export function bodyHits(solids: Solids, a: Posed, half: Half, allow = 0.25): { part: string; depth: number; at: Vec3 }[] {
  const worst = new Map<string, { depth: number; at: Vec3 }>();
  for (const { part, box } of bodyBoxes(a, half)) {
    const d = solids.depth(box, STOPS_BODY);
    if (d > allow && d > (worst.get(part)?.depth ?? 0)) worst.set(part, { depth: d, at: solids.where! });
  }
  return [...worst].map(([part, x]) => ({ part, ...x }));
}

/** The middles of a hero's parts that lie in the frame, in front of the lens (an insert of the legs holds no head). */
function inFrame(s: SceneState, a: Posed, aspect: number): Vec3[] {
  const cam = inv(s.camera.cf), k = 1 / Math.tan(rad(s.camera.fovY) / 2), out: Vec3[] = [];
  for (const c of Object.values(a.parts ?? {})) {
    if (!c) continue;
    const q = point(cam, position(c));
    if (q[2] < -0.05 && Math.abs(((q[0] / -q[2]) * k) / aspect) < 1 && Math.abs((q[1] / -q[2]) * k) < 1) out.push(position(c));
  }
  return out;
}

/** Is a hero in the frame and not behind blocks: the middle of one of its parts inside the frame with a free way from
 *  the lens. `behind` tells a hero the frame holds but blocks hide whole. */
export function sightOf(solids: Solids, s: SceneState, a: Posed, aspect: number): 'seen' | 'behind' | 'out' {
  if (!a.visible || !a.parts) return 'out';
  const eye = position(s.camera.cf), pts = inFrame(s, a, aspect);
  if (!pts.length) return 'out';
  for (const p of pts) {
    const hit = solids.segment(eye, p, STOPS_SIGHT), len = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
    if (hit === null || hit > len - 0.4) return 'seen';
  }
  return 'behind';
}

/** What is wrong with the lens of a frame: it stands inside a block (or closer to one than its near plane lets it), or
 *  its subject (or everyone the frame holds) is behind blocks. */
export function lensIssues(solids: Solids, s: SceneState, aspect: number, subject?: string): string[] {
  const out: string[] = [], eye = position(s.camera.cf), r = 0.2;
  const tight: Obb = { cf: [eye[0], eye[1], eye[2], 1, 0, 0, 0, 1, 0, 0, 0, 1], half: [r, r, r] };
  if (solids.depth(tight, STOPS_BODY | STOPS_SIGHT) > 0) out.push('lens в блоке');
  const held = (s.actors as Posed[]).filter((a) => a.visible && a.parts).map((a) => ({ id: a.id, sight: sightOf(solids, s, a, aspect) })).filter((x) => x.sight !== 'out');
  const on = held.find((x) => x.id === subject);
  if (on?.sight === 'behind') out.push(`sight ${on.id}`);
  else if (!on && held.length && held.every((x) => x.sight === 'behind')) out.push(`sight ${held.map((x) => x.id).join('+')}`);
  return out;
}

/** The soles of a body: the middle of the bottom of each leg (of its lower half when the knee is bent) and the lowest
 *  point of that bottom, in the world. */
export function soles(a: Posed, half: Half): { side: 'Right' | 'Left'; at: Vec3; low: number }[] {
  const out: { side: 'Right' | 'Left'; at: Vec3; low: number }[] = [];
  for (const side of ['Right', 'Left'] as const) {
    const pn = `${side} Leg` as R6Part, c = a.parts?.[pn], h = half[pn];
    if (!c || !h) continue;
    const f = lowerHalf(c, pn, a.bend?.[pn] ?? 0), k = a.scale;
    const at = point(f, [0, -h[1] * k, 0]);
    // the bottom is a rectangle: its lowest corner lies under its middle by the tilt of its two sides
    out.push({ side, at, low: at[1] - Math.abs(f[6]) * h[0] * k - Math.abs(f[8]) * h[2] * k });
  }
  return out;
}

/** How much a body moved between two frames: the farthest any of its parts went, studs (a turn of a part counts by
 *  the way of its far corner). The life of the pauses is not in these states: a body at rest gives 0. */
export function bodyMotion(a: Posed, b: Posed, half: Half): number {
  let far = 0;
  for (const [pn, c] of Object.entries(a.parts ?? {}) as [R6Part, CFrame][]) {
    const d = b.parts?.[pn], h = half[pn];
    if (!c || !d || !h) continue;
    for (const m of [[1, 1, 1], [-1, -1, -1], [1, -1, 1], [-1, 1, -1]]) {
      const p: Vec3 = [m[0] * h[0] * a.scale, m[1] * h[1] * a.scale, m[2] * h[2] * a.scale], u = point(c, p), v = point(d, p);
      far = Math.max(far, Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]));
    }
    const ba = a.bend?.[pn] ?? 0, bb = b.bend?.[pn] ?? 0;
    if (ba !== bb) far = Math.max(far, Math.abs(rad(ba - bb)) * h[1] * a.scale);
  }
  return far;
}

/** How much the lens moved between two frames: its way in studs plus its turn and the change of its angle of view as
 *  the way of a point ten studs ahead. */
export function lensMotion(a: SceneState, b: SceneState): number {
  const p = position(a.camera.cf), q = position(b.camera.cf), ahead: Vec3 = [0, 0, -10];
  const u = point(a.camera.cf, ahead), v = point(b.camera.cf, ahead);
  return Math.max(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2])) + Math.abs(rad(a.camera.fovY - b.camera.fovY)) * 10;
}

/** The longest run of `true` in a row of frames: its first frame and its length; null when there is none. */
export function longestRun(flags: readonly boolean[]): { from: number; frames: number } | null {
  let best: { from: number; frames: number } | null = null, start = -1;
  for (let i = 0; i <= flags.length; i++) {
    if (i < flags.length && flags[i]) { if (start < 0) start = i; continue; }
    if (start >= 0 && (!best || i - start > best.frames)) best = { from: start, frames: i - start };
    start = -1;
  }
  return best;
}
