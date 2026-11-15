// World gates on SceneState and the place's geometry (requirements 4.5, 4.6, 5.4, 5.6, 5.7). The map comes in as data:
// every visible part of the place as an oriented box (backends/studio/tools/world_boxes.py reads it from the .rbxl), kept in
// a bounding volume tree so a frame costs a few hundred box tests. Pure: no Studio, no renderer.
import type { CFrame, Vec3, SceneState, GateFinding, ResolvedShot, ActorState } from '@sancho/schema';
import { scaleRig, rigMetricsOf, point, inv, maxScale, type RigMetrics, type EvalContext, type ScaledRig } from '@sancho/core';
import { project, boxOf, pastLine, scaleRefs, scaleRefParts, REF_PARTS, REF_RULES, type Box } from './frame.ts';

/** kind: only a block fills its box; mesh and union boxes are bounds (a couch, a tree), fine for what the lens sees, too rough for touching */
export interface WorldPart { name: string; cf: CFrame; size: Vec3; tr: number; collide: boolean; kind: string; lo: Vec3; hi: Vec3 }
interface Node { lo: Vec3; hi: Vec3; a?: Node; b?: Node; items?: number[] }
export interface World { place: string; parts: WorldPart[]; root: Node }
export type WorldJson = { place: string; parts: [string, number[], number[], number, boolean, string?][] };

// ---------------------------------------------------------------- boxes

/** axis-aligned bounds of an oriented box (cf rows: x y z, then the rotation by rows) */
export function aabbOf(c: CFrame, s: Vec3): [Vec3, Vec3] {
  const hx = s[0] / 2, hy = s[1] / 2, hz = s[2] / 2;
  const ex = Math.abs(c[3]) * hx + Math.abs(c[4]) * hy + Math.abs(c[5]) * hz;
  const ey = Math.abs(c[6]) * hx + Math.abs(c[7]) * hy + Math.abs(c[8]) * hz;
  const ez = Math.abs(c[9]) * hx + Math.abs(c[10]) * hy + Math.abs(c[11]) * hz;
  return [[c[0] - ex, c[1] - ey, c[2] - ez], [c[0] + ex, c[1] + ey, c[2] + ez]];
}
/** world vector into the box's frame (R transposed) */
const toLocal = (c: CFrame, v: Vec3): Vec3 => [c[3] * v[0] + c[6] * v[1] + c[9] * v[2], c[4] * v[0] + c[7] * v[1] + c[10] * v[2], c[5] * v[0] + c[8] * v[1] + c[11] * v[2]];
/** camera-space vector into the world (R) */
const toWorld = (c: CFrame, v: Vec3): Vec3 => [c[3] * v[0] + c[4] * v[1] + c[5] * v[2], c[6] * v[0] + c[7] * v[1] + c[8] * v[2], c[9] * v[0] + c[10] * v[1] + c[11] * v[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const pos = (c: CFrame): Vec3 => [c[0], c[1], c[2]];
const axis = (c: CFrame, i: number): Vec3 => [c[3 + i], c[6 + i], c[9 + i]];

/** distance from a point to an oriented box (0 inside) */
export function pointBoxDistance(c: CFrame, s: Vec3, p: Vec3): number {
  const q = toLocal(c, sub(p, pos(c)));
  let d = 0;
  for (let i = 0; i < 3; i++) { const e = Math.abs(q[i]) - s[i] / 2; if (e > 0) d += e * e; }
  return Math.sqrt(d);
}

/** how deep two oriented boxes overlap: the smallest overlap over the 15 separating axes, <= 0 when apart */
export function boxPenetration(A: CFrame, sa: Vec3, B: CFrame, sb: Vec3): number {
  const ax = [axis(A, 0), axis(A, 1), axis(A, 2)], bx = [axis(B, 0), axis(B, 1), axis(B, 2)];
  const d = sub(pos(B), pos(A));
  let best = Infinity;
  const test = (L: Vec3) => {
    const n = Math.hypot(L[0], L[1], L[2]);
    if (n < 1e-6) return;
    const l: Vec3 = [L[0] / n, L[1] / n, L[2] / n];
    let ra = 0, rb = 0;
    for (let i = 0; i < 3; i++) { ra += Math.abs(dot(ax[i], l)) * sa[i] / 2; rb += Math.abs(dot(bx[i], l)) * sb[i] / 2; }
    best = Math.min(best, ra + rb - Math.abs(dot(d, l)));
  };
  for (const a of ax) test(a);
  for (const b of bx) test(b);
  for (const a of ax) for (const b of bx) test(cross(a, b));
  return best;
}

/** ray against an oriented box: distance along the unit ray to the entry point, or null */
export function rayBox(c: CFrame, s: Vec3, o: Vec3, d: Vec3, maxT: number): number | null {
  const lo = toLocal(c, sub(o, pos(c))), ld = toLocal(c, d);
  let t0 = 0, t1 = maxT;
  for (let i = 0; i < 3; i++) {
    const h = s[i] / 2;
    if (Math.abs(ld[i]) < 1e-12) { if (Math.abs(lo[i]) > h) return null; continue; }
    let a = (-h - lo[i]) / ld[i], b = (h - lo[i]) / ld[i];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  return t0;
}

function rayAabb(lo: Vec3, hi: Vec3, o: Vec3, inv: Vec3, maxT: number): boolean {
  let t0 = 0, t1 = maxT;
  for (let i = 0; i < 3; i++) {
    let a = (lo[i] - o[i]) * inv[i], b = (hi[i] - o[i]) * inv[i];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return true;
}

// ---------------------------------------------------------------- the world

export function loadWorld(j: WorldJson): World {
  const parts = j.parts.map(([name, c, size, tr, collide, kind]) => {
    const C = c as unknown as CFrame, S = size as unknown as Vec3;
    const [lo, hi] = aabbOf(C, S);
    return { name, cf: C, size: S, tr, collide, kind: kind ?? 'block', lo, hi };
  });
  const build = (idx: number[]): Node => {
    const lo: number[] = [Infinity, Infinity, Infinity], hi: number[] = [-Infinity, -Infinity, -Infinity];
    for (const i of idx) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], parts[i].lo[k]); hi[k] = Math.max(hi[k], parts[i].hi[k]); }
    if (idx.length <= 4) return { lo: lo as unknown as Vec3, hi: hi as unknown as Vec3, items: idx };
    const c = (i: number, k: number) => parts[i].lo[k] + parts[i].hi[k];
    let k = 0, span = -1;
    for (let a = 0; a < 3; a++) {
      let mn = Infinity, mx = -Infinity;
      for (const i of idx) { mn = Math.min(mn, c(i, a)); mx = Math.max(mx, c(i, a)); }
      if (mx - mn > span) { span = mx - mn; k = a; }
    }
    const s = [...idx].sort((x, y) => c(x, k) - c(y, k));
    const m = s.length >> 1;
    return { lo: lo as unknown as Vec3, hi: hi as unknown as Vec3, a: build(s.slice(0, m)), b: build(s.slice(m)) };
  };
  return { place: j.place, parts, root: build(parts.map((_, i) => i)) };
}

/** parts whose bounds overlap the box lo..hi */
export function queryBox(w: World, lo: Vec3, hi: Vec3): number[] {
  const out: number[] = [];
  const st: Node[] = [w.root];
  while (st.length) {
    const n = st.pop()!;
    if (n.lo[0] > hi[0] || n.hi[0] < lo[0] || n.lo[1] > hi[1] || n.hi[1] < lo[1] || n.lo[2] > hi[2] || n.hi[2] < lo[2]) continue;
    if (n.items) { for (const i of n.items) { const p = w.parts[i]; if (!(p.lo[0] > hi[0] || p.hi[0] < lo[0] || p.lo[1] > hi[1] || p.hi[1] < lo[1] || p.lo[2] > hi[2] || p.hi[2] < lo[2])) out.push(i); } }
    else st.push(n.a!, n.b!);
  }
  return out;
}

/** the nearest part a unit ray hits within maxT, skipping parts the filter refuses */
export function raycast(w: World, o: Vec3, d: Vec3, maxT: number, keep: (p: WorldPart) => boolean = (p) => p.tr < 0.9): { i: number; t: number } | null {
  const inv: Vec3 = [1 / (d[0] || 1e-12), 1 / (d[1] || 1e-12), 1 / (d[2] || 1e-12)];
  let best: { i: number; t: number } | null = null;
  const st: Node[] = [w.root];
  while (st.length) {
    const n = st.pop()!;
    if (!rayAabb(n.lo, n.hi, o, inv, best ? best.t : maxT)) continue;
    if (n.items) {
      for (const i of n.items) {
        const p = w.parts[i];
        if (!keep(p)) continue;
        const t = rayBox(p.cf, p.size, o, d, best ? best.t : maxT);
        if (t !== null && (!best || t < best.t)) best = { i, t };
      }
    } else st.push(n.a!, n.b!);
  }
  return best;
}

// ---------------------------------------------------------------- actors as boxes

/** the rig of an actor at a size: the size of the frame when given (it can grow inside a shot, ADR 0008), else the cast's */
export function rigFor(cast: EvalContext['episode']['cast'], rigs: Record<string, RigMetrics>, n: string, scale?: number): ScaledRig {
  return scaleRig(rigMetricsOf(rigs, cast, n), scale ?? cast[n].scale ?? 1);
}
/** the six body parts of a visible actor as oriented boxes */
export function actorBoxes(a: ActorState, r: ScaledRig): { part: string; cf: CFrame; size: Vec3 }[] {
  const k = r.k;
  const sizes: Record<string, Vec3> = { Torso: [2 * k, 2 * k, k], Head: r.headSize, 'Right Arm': [k, 2 * k, k], 'Left Arm': [k, 2 * k, k], 'Right Leg': [k, 2 * k, k], 'Left Leg': [k, 2 * k, k] };
  return Object.entries(sizes).filter(([p]) => a.parts?.[p as 'Torso']).map(([part, size]) => ({ part, cf: a.parts![part as 'Torso'] as CFrame, size }));
}

/** a sitting or kneeling actor (thighs far from upright) rests on what is under its hips: parts below this level are its
 *  seat, not something it passes through; null when the actor stands */
export function seatLevel(a: ActorState, k: number): number | null {
  const legs = (['Right Leg', 'Left Leg'] as const).map((p) => a.parts?.[p]).filter(Boolean) as CFrame[];
  const torso = a.parts?.Torso as CFrame | undefined;
  if (!legs.length || !torso) return null;
  const upright = legs.reduce((m, c) => m + Math.abs(c[7]), 0) / legs.length; // the leg's own up axis against the world up
  if (upright > 0.6) return null;
  return torso[1] - Math.abs(torso[7]) * k + 0.15 * k; // the bottom of the torso (2k tall) plus a little
}

// ---------------------------------------------------------------- rules and measures

export interface WorldRules {
  wall_radius: number;    // 5.7: anything solid this close to the lens (ShotRig R.check: 0.6)
  pass_depth: number;     // 4.6: a body part this deep inside a solid part or another actor (studs, times the rig scale)
  contact_depth: number;  // 4.6: a pair the plan marks as carrying or holding (actor.holds) may touch this deep (studs, times the larger scale)
  floor_gap: number;      // parts whose top is below the feet plus this are the floor or a curb under them
  look_max: number;       // 4.6: in a two-shot every actor faces a partner, a thing, an effect or the lens within this angle
  view: { cols: number; rows: number; min_context: number; one_part_max: number; max_t: number }; // 5.6
  giant_min: number; tiny_max: number; tiny_big: number; tiny_share: number; // 4.5
  /** 4.5 scale reads in the frame: a giant or a tiny one has a reference of ordinary size in the picture (an actor of
   *  scale near 1 or a thing of known size), seen at least this share of the frame, and is this many times bigger or
   *  smaller than it on the screen */
  scale_ratio: number; ref_share: number; ref_kinds: string;
  /** 5.6 an effect covers at most this share of the frame (a puff at the size of a person filled a tiny one's close-up) */
  fx_max: number;
  /** 5.6 one actor covers at most this share of the frame; 4.5 a reference seen only in part reads when it covers ref_whole */
  one_actor_max: number; ref_whole: number;
  /** 5.4 an effect covers at most this share of the hero's face, and of its body */
  fx_on_face_max: number; fx_on_body_max: number;
  /** 5.4 the hero behind something of the scene (a part of the map of any kind, another actor): at most this share of its
   *  face and of its figure hidden (A28) */
  hidden_face_max: number; hidden_figure_max: number;
  /** the figure counts as hidden only by what stands in this share of the way nearest the lens */
  hidden_near: number;
  /** a close-up: the hero's head at least this share of the frame's height (4.5 after an established scale) */
  closeup_head: number;
  /** or the giant or tiny one covers at least this share of the frame (the giant's mouth from below: its head 12-14% of
   *  the height, the giant over half the frame) */
  closeup_fill: number;
  /** 5.6 something right at the lens (closer than near_lens studs, or a third of the way to the hero) covers at most this
   *  share of the frame (A28: a runner passing the lens) */
  near_lens: number; near_max: number;
  /** 5.6 the map in front of the hero (nearer than front_depth of the way to its head, not the ground) covers at most
   *  front_max of the frame (mom-shrinks full v1, «Mom, wanna play?»: shelves with jars over the frame, the heroes'
   *  heads above them) */
  front_depth: number; front_max: number;
}
export const WORLD_RULES: WorldRules = {
  wall_radius: 0.6, pass_depth: 0.35, contact_depth: 0.6, floor_gap: 0.35, look_max: 60,
  view: { cols: 9, rows: 16, min_context: 0.1, one_part_max: 0.9, max_t: 600 },
  giant_min: 1.5, tiny_max: 0.6, tiny_big: 4, tiny_share: 0.1,
  // models of the map with a size everyone knows (a part counts when one of the names on its path is one of these)
  fx_max: 0.4, one_actor_max: 0.85, ref_whole: 0.1, fx_on_face_max: 0.25, fx_on_body_max: 0.5,
  hidden_face_max: 0.4, hidden_figure_max: 0.35, hidden_near: 0.5, near_lens: 2.5, near_max: 0.25, front_depth: 0.7, front_max: 0.5, closeup_head: 0.25, closeup_fill: 0.35,
  scale_ratio: 1.8, ref_share: 0.03, ref_kinds: '^(bus|school ?bus|car|van|truck|taxi|door|jail ?door|bench|park bench|picnic bench|desk|chair|rolling ?chair|table|coffee ?table|meeting ?table|bed|model sofa house|couch|sofa|fridge|street ?lamp|trash|bus ?stop|filing ?cabinet|hydrant|mailbox|shelf|counter|cash ?register|vending ?machine)$',
};

export interface WorldMeasure {
  t: number; shot: number; who: string;
  wall: string | null;                                   // 5.7
  blocked: string | null;                                // 5.4 a ray from the lens to the face hits something first
  pass: { who: string; part: string; into: string; depth: number; line?: number }[]; // 4.6 through walls and furniture
  overlap: { a: string; b: string; depth: number; line?: number; held?: boolean }[];    // 4.6 through each other (held: deeper than the staged touch)
  look: { who: string; angle: number }[];                // 4.6 the smallest angle to anything worth looking at
  // 5.6 shares of the frame: walls, things and buildings (upright), the ground under them (floor), sky; the biggest single part
  view: { others: string[]; upright: number; floor: number; sky: number; parts: number; top: string | null; topShare: number };
  giant: { who: string; low: boolean; highest: boolean }[]; // 4.5
  tiny: { who: string; bigShare: number }[];             // 4.5
  /** 4.5 the reference a giant or a tiny one is read against (null: none in the picture) and how many times bigger or
   *  smaller it looks on the screen */
  scale: { who: string; kind: 'giant' | 'tiny'; ref: string | null; ratio: number; ground?: boolean }[];
  /** the plan's scale references (cam.scale_ref) and whether a foot of each is seen on the ground in the picture */
  refFeet?: { who: string; seen: boolean }[];
  /** the actors in the picture: the head inside the frame, or the body on at least ref_share of it */
  seen?: string[];
  /** the hand props in the picture (their position inside the frame, in front of the lens) */
  propsSeen?: string[];
  /** the hero's head height as a share of the frame's height (a close-up from 0.25) */
  heroHead?: number;
  /** 5.4 the share of the hero's face and figure hidden by the scene, and by what (A28) */
  hidden?: { by: string | null; face: number; figure: number } | null;
  /** 5.6 what is right at the lens and the share of the frame it covers (A28) */
  nearLens?: { by: string; share: number } | null;
  /** 5.7 the actor the lens is inside, 5.6 the actor that covers most of the frame */
  insideActor?: string | null; filled?: { who: string; share: number } | null;
  /** 5.6 the share of the frame the effects cover (their parts that are less than 60% transparent) */
  fx?: { share: number; kind: string | null; onFace?: number; onBody?: number };
  /** 2.1 the share of the frame each thing of the phrase covers (cam.things: names on the path of the map's parts) */
  things?: Record<string, number>;
  /** 5.6 the map in front of the hero: the share of the frame and its biggest part */
  front?: { by: string; share: number } | null;
  /** 4.5 the scale references named by a part of the body: the share of the part seen, and whether it is near the tiny one */
  refParts?: { who: string; part: string; seen: number; near: boolean }[];
  /** 5.4 the partners of the plan (cam.with) whose head is in the frame: the share of the face a ray from the lens reaches */
  withSeen?: { who: string; seen: number; by: string | null }[];
  /** 5.6 the share of the lower half of the frame that is ground (an empty bottom under a hero up in the frame) */
  lowFloor?: number;
}

const horizAngle = (look: Vec3, to: Vec3) => {
  const lf = Math.hypot(look[0], look[2]), lt = Math.hypot(to[0], to[2]);
  if (lf < 1e-6 || lt < 1e-6) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, (look[0] * to[0] + look[2] * to[2]) / (lf * lt)))) * 180) / Math.PI;
};

export function worldMeasure(state: SceneState, shot: ResolvedShot, w: World, rigs: Record<string, RigMetrics>, cast: EvalContext['episode']['cast'], R: WorldRules = WORLD_RULES): WorldMeasure {
  const who = shot.cam.on;
  const eye = pos(state.camera.cf);
  const vis = state.actors.filter((a) => a.visible && a.parts);
  const rig: Record<string, ScaledRig> = Object.fromEntries(vis.map((a) => [a.id, rigFor(cast, rigs, a.id, a.scale)]));
  // the size of each actor in this frame (it can grow inside a shot, ADR 0008)
  const sizeOf = (id: string) => state.actors.find((x) => x.id === id)?.scale ?? cast[id].scale ?? 1;
  const boxes = Object.fromEntries(vis.map((a) => [a.id, actorBoxes(a, rig[a.id])]));
  const solid = (p: WorldPart) => p.tr < 0.9 && p.name !== 'Terrain';

  // 5.7 the lens inside or against a wall: a solid part within the radius that is not only under or over the lens
  let wall: string | null = null;
  for (const i of queryBox(w, sub(eye, [R.wall_radius, R.wall_radius, R.wall_radius]), [eye[0] + R.wall_radius, eye[1] + R.wall_radius, eye[2] + R.wall_radius])) {
    const p = w.parts[i];
    if (!solid(p) || p.hi[1] <= eye[1] + 0.05 || p.lo[1] >= eye[1] - 0.05) continue;
    if (pointBoxDistance(p.cf, p.size, eye) < R.wall_radius) { wall = p.name; break; }
  }

  // 5.4 the face hidden behind something (ShotRig: a ray from the lens to the head, 97% of the way)
  let blocked: string | null = null;
  const subj = vis.find((a) => a.id === who);
  if (subj) {
    const h = pos(subj.parts!.Head as CFrame);
    const v = sub(h, eye), L = Math.hypot(v[0], v[1], v[2]);
    const d: Vec3 = [v[0] / L, v[1] / L, v[2] / L];
    const hit = raycast(w, eye, d, L * 0.97, (p) => solid(p) && p.kind === 'block');
    if (hit) blocked = w.parts[hit.i].name;
    for (const a of vis) {
      if (a.id === who) continue;
      for (const b of boxes[a.id]) { const t = rayBox(b.cf, b.size, eye, d, L * 0.97); if (t !== null && (!hit || t < hit.t)) { blocked = a.id; break; } }
    }
  }

  // 5.4 the hero behind something (A28, coordinator 14 Nov: a runner passing the lens covered the cop, and a ray to the
  // middle of the face missed it): rays from the lens to points over the face and over every body part, against the
  // whole map (any solid part, the bounds of a mesh too) and every other actor; what hides the most is named
  let hidden: WorldMeasure['hidden'] = null;
  if (subj) {
    let n = 0, nf = 0, hid = 0, hidF = 0;
    const by = new Map<string, number>();
    // what touches the body (the bench under a sitter, the bounds of a mesh around it, a hand on a shoulder) does not hide
    // it: a part of the map counts a stud in front of the point, another actor a third of one (at the hero's size). The
    // face is hidden by anything; the figure (the upper body: legs behind a counter are staging) only by what stands in
    // the half of the way nearer the lens (a runner passing it, a ball at it), never by the furniture at the hero
    const kh = rig[who].k;
    for (const b of boxes[who]) {
      if (b.part.endsWith('Leg')) continue;
      const face = b.part === 'Head';
      for (const [ox, oy] of [[0, 0], [-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]]) {
        const p = point(b.cf, [ox * b.size[0], oy * b.size[1], 0]);
        const [x, y, f] = project(state, p);
        if (!f || x < 0 || x > 1 || y < 0 || y > 1) continue;
        n++; if (face) nf++;
        const v = sub(p, eye), L = Math.hypot(v[0], v[1], v[2]);
        if (L < 1e-6) continue;
        const d: Vec3 = [v[0] / L, v[1] / L, v[2] / L];
        let best = Math.max(0, L - 1.0 * kh), name: string | null = null;
        const hw = raycast(w, eye, d, best, solid);
        if (hw) { best = hw.t; name = w.parts[hw.i].name; }
        const reachA = Math.max(0, L - 0.35 * kh);
        for (const a of vis) {
          if (a.id === who) continue;
          for (const ob of boxes[a.id]) { const t = rayBox(ob.cf, ob.size, eye, d, name ? best : reachA); if (t !== null && t < (name ? best : reachA)) { best = t; name = a.id; } }
        }
        if (name && face) hidF++;
        if (name && best < L * R.hidden_near) { hid++; by.set(name, (by.get(name) ?? 0) + 1); }
        else if (name && face) by.set(name, (by.get(name) ?? 0) + 1);
      }
    }
    if (n > 0) hidden = { by: [...by].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null, face: nf ? +(hidF / nf).toFixed(2) : 0, figure: +(hid / n).toFixed(2) };
  }

  // 4.6 through walls and furniture: a body part deep inside a solid part that is not the floor under the feet
  const pass: WorldMeasure['pass'] = [];
  for (const a of vis) {
    const k = rig[a.id].k;
    const feet = Math.max(Math.min(...boxes[a.id].filter((b) => b.part.endsWith('Leg')).map((b) => aabbOf(b.cf, b.size)[0][1])) + R.floor_gap * k, seatLevel(a, k) ?? -Infinity);
    let worst: WorldMeasure['pass'][number] | null = null;
    for (const b of boxes[a.id]) {
      const [lo, hi] = aabbOf(b.cf, b.size);
      for (const i of queryBox(w, lo, hi)) {
        const p = w.parts[i];
        if (p.kind !== 'block' || !p.collide || p.tr >= 0.5 || p.hi[1] <= feet) continue; // the floor, a curb, or the seat
        const depth = boxPenetration(b.cf, b.size, p.cf, p.size);
        if (depth > R.pass_depth * k && (!worst || depth > worst.depth)) worst = { who: a.id, part: b.part, into: p.name, depth: +depth.toFixed(2), line: +(R.pass_depth * k).toFixed(4) };
      }
    }
    if (worst) pass.push(worst);
  }
  const overlap: WorldMeasure['overlap'] = [];
  for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
    let deep = 0;
    for (const x of boxes[vis[i].id]) for (const y of boxes[vis[j].id]) deep = Math.max(deep, boxPenetration(x.cf, x.size, y.cf, y.size));
    // a pair the plan marks (one carries or holds the other) touches as staged, up to the contact depth of the larger
    const A = vis[i].id, B = vis[j].id;
    const held = !!(shot.actors[A]?.holds as string[] | undefined)?.includes(B) || !!(shot.actors[B]?.holds as string[] | undefined)?.includes(A);
    const lim = held ? R.contact_depth * Math.max(rig[A].k, rig[B].k) : R.pass_depth * Math.min(rig[A].k, rig[B].k);
    if (deep > lim) overlap.push({ a: A, b: B, depth: +deep.toFixed(2), line: +lim.toFixed(4), ...(held ? { held } : {}) });
  }

  // in frame: the head box projects inside the picture
  const inFrame = (a: ActorState) => {
    const [x, y, f] = project(state, pos(a.parts!.Head as CFrame));
    return f && x > 0 && x < 1 && y > 0 && y < 1;
  };
  const framed = vis.filter(inFrame);

  // 4.6 where they look: with two or more actors in the frame each one faces a partner, a thing, an effect or the lens
  const look: WorldMeasure['look'] = [];
  if (framed.length >= 2) {
    const targets = (self: string): Vec3[] => [
      eye,
      ...vis.filter((a) => a.id !== self).map((a) => pos(a.parts!.Head as CFrame)),
      ...state.props.filter((p) => p.visible && !p.id.startsWith(self)).map((p) => pos(p.cf)),
      ...state.fx.map((f) => pos(f.cf)),
    ];
    for (const a of framed) {
      const hc = a.parts!.Head as CFrame;
      const lv: Vec3 = [-hc[5], -hc[8], -hc[11]];
      if (Math.abs(lv[1]) > 0.6) continue; // looking up or down at something: not a turn away
      const ang = Math.min(...targets(a.id).map((p) => horizAngle(lv, sub(p, pos(hc)))));
      look.push({ who: a.id, angle: Math.round(ang) });
    }
  }

  // 5.6 what the frame shows: a grid of rays through the picture against the map and the actors
  const ty = Math.tan((state.camera.fovY * Math.PI) / 360), tx = ty * (9 / 16);
  const hits = new Map<string, number>();
  const partHits = new Map<string, number>(); // actor/part -> rays: what of an actor is really seen
  let sky = 0, floor = 0, upright = 0;
  const V = R.view;
  // A28: what is right at the lens (closer than near_lens, and than a third of the way to the hero's head)
  const heroHead = subj ? pos(subj.parts!.Head as CFrame) : null;
  const nearT = Math.min(R.near_lens, heroHead ? Math.hypot(...sub(heroHead, eye)) / 3 : R.near_lens);
  const nearBy = new Map<string, number>();
  const thingNames = ((x: unknown) => (Array.isArray(x) ? x.map(String) : typeof x === 'string' && x ? [x] : []))((shot.cam as { things?: unknown }).things);
  const thingHits = new Map<string, number>(thingNames.map((n) => [n, 0]));
  const frontT = heroHead ? Math.hypot(...sub(heroHead, eye)) * R.front_depth : 0;
  const frontBy = new Map<string, number>();
  let lowFloorN = 0;
  for (let r = 0; r < V.rows; r++) for (let c = 0; c < V.cols; c++) {
    const u = (c + 0.5) / V.cols, v = (r + 0.5) / V.rows;
    const dc: Vec3 = [(u - 0.5) * 2 * tx, (0.5 - v) * 2 * ty, -1];
    const dw = toWorld(state.camera.cf, dc), n = Math.hypot(dw[0], dw[1], dw[2]);
    const d: Vec3 = [dw[0] / n, dw[1] / n, dw[2] / n];
    const hw = raycast(w, eye, d, V.max_t, solid);
    let key: string | null = hw ? `w:${hw.i}` : null, best = hw ? hw.t : Infinity, part: string | null = null;
    for (const a of vis) for (const b of boxes[a.id]) { const t = rayBox(b.cf, b.size, eye, d, best); if (t !== null && t < best) { best = t; key = `a:${a.id}`; part = `${a.id}/${b.part}`; } }
    if (key && best < nearT) { const nm = key.startsWith('a:') ? key.slice(2) : w.parts[hw!.i].name; nearBy.set(nm, (nearBy.get(nm) ?? 0) + 1); }
    if (!key) sky++;
    else {
      hits.set(key, (hits.get(key) ?? 0) + 1);
      if (part && key.startsWith('a:')) partHits.set(part, (partHits.get(part) ?? 0) + 1);
      // the top face of a part seen from above is ground; any other face is a wall, a thing, a building
      if (key.startsWith('w:')) {
        const wp = w.parts[hw!.i];
        const ground = d[1] < 0 && eye[1] + d[1] * best >= wp.hi[1] - 0.05;
        if (ground) { floor++; if (r >= V.rows / 2) lowFloorN++; } else upright++;
        if (!ground && best < frontT) frontBy.set(wp.name, (frontBy.get(wp.name) ?? 0) + 1);
        if (thingNames.length) { const segs = wp.name.toLowerCase().split('.'); for (const n of thingNames) if (segs.includes(n.toLowerCase())) thingHits.set(n, (thingHits.get(n) ?? 0) + 1); }
      }
    }
  }
  const total = V.cols * V.rows;
  // a second actor counts when a ray hits it or its head is in the picture (a high shot of a crowd: small heads fall between rays)
  const others = [...new Set([...[...hits.keys()].filter((k) => k.startsWith('a:') && k !== `a:${who}`).map((k) => k.slice(2)), ...framed.filter((a) => a.id !== who).map((a) => a.id)])];
  const worldKeys = [...hits.entries()].filter(([k]) => k.startsWith('w:'));
  const topE = worldKeys.sort((a, b) => b[1] - a[1])[0];
  const r3 = (x: number) => +(x / total).toFixed(3);
  const things = thingNames.length ? Object.fromEntries([...thingHits].map(([n, k]) => [n, r3(k)])) : undefined;
  const frontN = [...frontBy.values()].reduce((m, x) => m + x, 0);
  const frontTop = [...frontBy].sort((x, y) => y[1] - x[1])[0];
  const front = frontN ? { by: frontTop[0], share: r3(frontN) } : null;
  const view = { others, upright: r3(upright), floor: r3(floor), sky: r3(sky), parts: worldKeys.length, top: topE ? w.parts[Number(topE[0].slice(2))].name : null, topShare: topE ? r3(topE[1]) : 0 };

  // 4.5 scale: a giant from below and above everyone; a tiny one next to something big
  const giant: WorldMeasure['giant'] = [], tiny: WorldMeasure['tiny'] = [];
  // a giant still growing to the size the shot shows it at is the growth on the word, not yet the scale shot (the
  // director, 15 Nov: 4.5 measured during the growth)
  const growing = (id: string) => sizeOf(id) < maxScale(shot, id, cast[id]?.scale ?? 1) - 1e-3;
  for (const a of framed) {
    if (growing(a.id)) continue;
    const s = sizeOf(a.id);
    if (s >= R.giant_min) {
      const tc = a.parts!.Torso as CFrame;
      const torso = pos(tc);
      // a giant lying down (asleep on the grass) is not shot from below nor above everyone: it is seen whole (the
      // director, 15 Nov: false 4.5 on the lying grandpa)
      const lying = Math.abs(tc[7]) < 0.5;
      const lookUp = -state.camera.cf[8] > 0.05;
      const top = project(state, pos(a.parts!.Head as CFrame))[1];
      giant.push({ who: a.id, low: lying || eye[1] < torso[1] || lookUp, highest: lying || framed.every((o) => o.id === a.id || project(state, pos(o.parts!.Head as CFrame))[1] > top) });
    } else if (s <= R.tiny_max && a.id === who) {
      const tall = rig[a.id].k * 5;
      let big = 0;
      for (const [k, n] of hits) {
        if (k === `a:${who}`) continue;
        if (k.startsWith('a:')) { if (sizeOf(k.slice(2)) * 5 >= R.tiny_big * tall) big += n; }
        else if (Math.max(...w.parts[Number(k.slice(2))].size) >= R.tiny_big * tall) big += n;
      }
      tiny.push({ who: a.id, bigShare: +(big / total).toFixed(3) });
    }
  }
  // 4.5 the scale reads: a reference of ordinary size in the picture and a clear ratio on the screen. Size on the screen
  // is the actor's height over its depth (a giant cut by the edge of the frame still measures)
  const fwd: Vec3 = [-state.camera.cf[5], -state.camera.cf[8], -state.camera.cf[11]];
  const depth = (p: Vec3) => (p[0] - eye[0]) * fwd[0] + (p[1] - eye[1]) * fwd[1] + (p[2] - eye[2]) * fwd[2];
  const screen = (a: ActorState) => { const z = depth(pos(a.parts!.Torso as CFrame)); return z > 0.1 ? (rig[a.id].k * 5) / z : 0; };
  const shareOf = (key: string) => (hits.get(key) ?? 0) / total;
  const inPicture = (a: ActorState) => inFrame(a) || shareOf(`a:${a.id}`) >= R.ref_share;
  const known = new RegExp(R.ref_kinds, 'i');
  const inside = (p: Vec3) => { const [x, y, f] = project(state, p); return f && x > 0 && x < 1 && y > 0 && y < 1; };
  // a reference reads only as far as it is seen (rays, not the projection: a foot behind the tiny one is not seen): its
  // head and its body, or a big part of it (a shoe, a leg) on at least a tenth of the frame
  // seen: inside the frame and a ray from the lens reaches it before the map or another actor (the grid of rays is too
  // sparse for a small head in a wide shot)
  const seenAt = (o: ActorState, p: Vec3): boolean => {
    if (!inside(p)) return false;
    const v: Vec3 = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], dist = Math.hypot(v[0], v[1], v[2]);
    if (dist < 1e-6) return false;
    const d: Vec3 = [v[0] / dist, v[1] / dist, v[2] / dist];
    const reach = dist - 0.2 * rig[o.id].k;
    const hw = raycast(w, eye, d, reach, solid);
    if (hw && hw.t < reach) return false;
    for (const a of vis) if (a.id !== o.id) for (const b of boxes[a.id]) { const t = rayBox(b.cf, b.size, eye, d, reach); if (t !== null && t < reach) return false; }
    return true;
  };
  const recognisable = (o: ActorState) => (seenAt(o, pos(o.parts!.Head as CFrame)) && seenAt(o, pos(o.parts!.Torso as CFrame))) || (hits.get(`a:${o.id}`) ?? 0) / total >= R.ref_whole;
  void partHits;
  // a foot on the ground in the picture: the bottom of a leg (a leg is two studs at the rig's size, down its own axis)
  // inside the frame and reached by a ray from the lens; with both feet of two figures seen, the eye reads their sizes
  // by the ground and the depth, whatever their heights on the screen (coordinator, 15 Nov: 1b and 2b of v11, the giant
  // deeper than the man, accepted by eye and refused by the ratio on the screen)
  const footY = (o: ActorState) => Math.min(...(['Left Leg', 'Right Leg'] as const).map((n) => { const c = o.parts?.[n] as CFrame | undefined; return c ? c[1] - c[7] * rig[o.id].k : Infinity; }));
  const feetSeen = (o: ActorState) => (['Left Leg', 'Right Leg'] as const).some((n) => {
    const c = o.parts?.[n] as CFrame | undefined; if (!c) return false;
    const k = rig[o.id].k, up: Vec3 = [c[4], c[7], c[10]];
    return seenAt(o, [c[0] - up[0] * k * 0.95, c[1] - up[1] * k * 0.95, c[2] - up[2] * k * 0.95]);
  });
  const refNames = scaleRefs(shot), refPartOf = scaleRefParts(shot);
  // a reference named by a part of its body: the share of the part seen (points over it inside the frame and reached by
  // a ray), and its distance on the screen from the nearest tiny one in its heights
  const tinies = vis.filter((a) => sizeOf(a.id) <= R.tiny_max && inPicture(a));
  const ty2 = 2 * Math.tan((state.camera.fovY * Math.PI) / 360);
  const refParts: NonNullable<WorldMeasure['refParts']> = [];
  /** the share of a part of an actor seen (points over it inside the frame and reached by a ray) and its middle */
  const partSeen = (o: ActorState, part: string): { seen: number; at: Vec3 | null } => {
    const def = REF_PARTS[part];
    let best = { seen: 0, at: null as Vec3 | null };
    for (const limb of def.limbs) {
      const b = boxes[o.id].find((x) => x.part === limb);
      if (!b) continue;
      // the hand and the foot are the lower third of the limb, down its own axis
      const ys = def.end === 'low' ? [-0.45, -0.38, -0.3] : [-0.35, 0, 0.35];
      const pts: Vec3[] = [];
      for (const fy of ys) for (const fx of [-0.35, 0, 0.35]) for (const fz of [-0.35, 0.35]) pts.push(point(b.cf, [fx * b.size[0], fy * b.size[1], fz * b.size[2]]));
      const k = pts.filter((q) => seenAt(o, q)).length / pts.length;
      if (k > best.seen) best = { seen: k, at: point(b.cf, [0, (def.end === 'low' ? -0.38 : 0) * b.size[1], 0]) };
    }
    return best;
  };
  for (const o of vis) {
    const named = refPartOf.get(o.id);
    if (!named) continue;
    // the part the plan names, or another part of the same person seen better at this moment (a crouching schoolgirl's
    // palm and then her shoe beside the tiny mayor: the size reads by either)
    let part = named, best = partSeen(o, named);
    for (const p of ['hand', 'foot', 'head']) if (p !== named) { const x = partSeen(o, p); if (x.seen > best.seen + 0.05) { part = p; best = x; } }
    let near = false;
    if (best.at) {
      const [px, py] = project(state, best.at);
      for (const t of tinies) {
        const z = depth(pos(t.parts!.Torso as CFrame));
        if (z <= 0.1) continue;
        const [tx2, ty3] = project(state, pos(t.parts!.Torso as CFrame));
        const h = (rig[t.id].k * 5) / z / ty2;
        if (Math.hypot((px - tx2) * (9 / 16), py - ty3) <= REF_RULES.part_near * h) near = true;
      }
    }
    refParts.push({ who: o.id, part, seen: +best.seen.toFixed(3), near });
  }
  // the partners of the plan in the frame: what of the face a ray reaches (the experiment director-solved, 18a and 4a: the
  // partner stood in the middle of the frame behind the hero, the projection said «in the frame», the picture did not)
  const withNames = ((x: unknown) => (Array.isArray(x) ? x.map(String) : typeof x === 'string' && x ? [x] : []))((shot.cam as { with?: unknown }).with);
  const withSeen: NonNullable<WorldMeasure['withSeen']> = [];
  for (const o of vis.filter((a) => withNames.includes(a.id) && a.id !== who && !refNames.has(a.id))) {
    const hc = o.parts!.Head as CFrame;
    if (!inside(pos(hc))) continue;
    const hs = rig[o.id].headSize;
    const pts: Vec3[] = [[0, 0, 0], [0.3, 0.25, 0], [-0.3, 0.25, 0], [0.3, -0.3, 0], [-0.3, -0.3, 0]].map(([x, y, z]) => point(hc, [x * hs[0], y * hs[1], z]));
    let by: string | null = null;
    const k = pts.filter((q) => {
      if (seenAt(o, q)) return true;
      if (!by) { const v = sub(q, eye), n = Math.hypot(...v); const d: Vec3 = [v[0] / n, v[1] / n, v[2] / n]; let best = n; for (const a of vis) if (a.id !== o.id) for (const b of boxes[a.id]) { const t = rayBox(b.cf, b.size, eye, d, best); if (t !== null && t < best) { best = t; by = a.id; } } if (!by) { const hw = raycast(w, eye, d, n, solid); if (hw) by = w.parts[hw.i].name; } }
      return false;
    }).length;
    withSeen.push({ who: o.id, seen: +(k / pts.length).toFixed(2), by });
  }
  const scale: WorldMeasure['scale'] = [];
  for (const a of vis) {
    const s = sizeOf(a.id);
    const kind = s >= R.giant_min ? 'giant' : s <= R.tiny_max ? 'tiny' : null;
    if (!kind || !inPicture(a) || growing(a.id)) continue;
    const mine = screen(a);
    const myFeet = feetSeen(a);
    let ref: string | null = null, ratio = 0, ground = false;
    // the ratio on the screen, or with both on the ground in the picture the ratio of their sizes in the world
    const take = (name: string, other: number, world?: number) => {
      if (!(mine > 0 && other > 0)) return;
      const rs = kind === 'giant' ? mine / other : other / mine;
      const rw = world !== undefined ? (kind === 'giant' ? world : 1 / world) : 0;
      const r = Math.max(rs, rw);
      if (r > ratio) { ratio = r; ref = name; ground = rw > rs; }
    };
    for (const o of vis) {
      const so = sizeOf(o.id);
      // a reference reads when something recognisable of it is in the frame: its head or a foot (a patch of trousers
      // behind a tiny one read as a dark wall)
      if (o.id === a.id || so >= R.giant_min || so <= R.tiny_max || !recognisable(o)) continue;
      take(o.id, screen(o), myFeet && feetSeen(o) ? s / so : undefined);
    }
    // a part of an ordinary person's body named as the reference, seen and near the tiny one: its size is known
    if (kind === 'tiny') for (const r of refParts) if (r.seen >= REF_RULES.part_seen && r.near) take(`${r.who}.${r.part}`, mine, s / sizeOf(r.who));
    // a thing of known size (a bus, a car, a door, a bench): read as a person-sized reference at its own depth
    for (const [k, n] of hits) {
      if (!k.startsWith('w:') || n / total < R.ref_share) continue;
      const part = w.parts[Number(k.slice(2))];
      // a name on the path, without its number and with spaces for underscores: Park_Bench_1 is a park bench
      if (!part.name.split('.').some((x) => known.test(x.replace(/[_\s]*\d+$/, '').replace(/_/g, ' ').trim()))) continue;
      const z = depth([(part.lo[0] + part.hi[0]) / 2, (part.lo[1] + part.hi[1]) / 2, (part.lo[2] + part.hi[2]) / 2]);
      // a thing standing on the ground beside a figure whose feet are seen: the sizes read by the ground as well
      const onGround = Math.abs(part.lo[1] - footY(a)) <= 1;
      if (z > 0.1) take(part.name.split('.').slice(-2).join('.'), 5 / z, myFeet && onGround ? s : undefined);
    }
    scale.push({ who: a.id, kind, ref, ratio: +ratio.toFixed(2), ...(ground ? { ground } : {}) });
  }
  const seen = vis.filter(inPicture).map((a) => a.id);
  const refFeet = vis.filter((a) => refNames.has(a.id) && !refPartOf.get(a.id)).map((a) => ({ who: a.id, seen: feetSeen(a) }));
  // 5.7 the lens inside an actor (a giant's leg in front of a worm camera: a black frame on the key word)
  const insideActor = vis.find((a) => boxes[a.id].some((b) => { const q = point(inv(b.cf), eye); return Math.abs(q[0]) < b.size[0] / 2 && Math.abs(q[1]) < b.size[1] / 2 && Math.abs(q[2]) < b.size[2] / 2; }))?.id ?? null;
  // 5.6 one actor over nearly the whole frame (a back or a sleeve at the lens)
  const filled = [...hits.entries()].filter(([k]) => k.startsWith('a:')).map(([k, n]) => ({ who: k.slice(2), share: n / total })).sort((a, b) => b.share - a.share)[0] ?? null;
  const propsSeen = state.props.filter((p) => p.visible).filter((p) => { const [x, y, f] = project(state, pos(p.cf)); return f && x > 0 && x < 1 && y > 0 && y < 1; }).map((p) => p.id);
  // 5.6 the effects' cover: their parts projected on a 18 x 32 grid of the frame
  const GX = 18, GY = 32;
  const cover = new Uint8Array(GX * GY);
  let fxKind: string | null = null, fxBest = 0;
  for (const f of state.fx) {
    const mine = new Uint8Array(GX * GY);
    for (const p of f.instances ?? []) {
      if (p.transparency >= 0.6) continue;
      const b = boxOf(state, p.cf, p.size);
      if (!b[4]) { if (depth(pos(p.cf)) > -Math.max(...p.size) / 2) mine.fill(1); continue; } // around the lens: all of it
      const x0 = Math.max(0, Math.floor(b[0] * GX)), x1 = Math.min(GX - 1, Math.floor(b[2] * GX)), y0 = Math.max(0, Math.floor(b[1] * GY)), y1 = Math.min(GY - 1, Math.floor(b[3] * GY));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) mine[y * GX + x] = 1;
    }
    let n = 0;
    for (let i = 0; i < mine.length; i++) if (mine[i]) { cover[i] = 1; n++; }
    if (n > fxBest) { fxBest = n; fxKind = f.kind; }
  }
  const fxShare = +(cover.reduce((m, x) => m + x, 0) / (GX * GY)).toFixed(3);
  // the hero's face and body under an effect, each on a 24 x 24 grid over its own box (the union of what the particles
  // cover): the face may lose at most a quarter, the body half (fire in the hands sits in front of the body)
  let fxOnFace = 0, fxOnBody = 0;
  const heroA = vis.find((a) => a.id === who);
  const covered = (H: Box): number => {
    if (!H[4] || H[2] <= H[0] || H[3] <= H[1]) return 0;
    const G = 24, mark = new Uint8Array(G * G);
    const sx = (H[2] - H[0]) / G, sy = (H[3] - H[1]) / G;
    for (const f of state.fx) for (const p of f.instances ?? []) {
      if (p.transparency >= 0.6) continue;
      const bx = boxOf(state, p.cf, p.size);
      if (!bx[4] || bx[2] < H[0] || bx[0] > H[2] || bx[3] < H[1] || bx[1] > H[3]) continue;
      const x0 = Math.max(0, Math.floor((bx[0] - H[0]) / sx)), x1 = Math.min(G - 1, Math.floor((bx[2] - H[0]) / sx));
      const y0 = Math.max(0, Math.floor((bx[1] - H[1]) / sy)), y1 = Math.min(G - 1, Math.floor((bx[3] - H[1]) / sy));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) mark[y * G + x] = 1;
    }
    return +(mark.reduce((m, x) => m + x, 0) / (G * G)).toFixed(3);
  };
  if (heroA && fxShare > 0) {
    const k = rig[who].k, hs = rig[who].headSize;
    const Hc = heroA.parts?.Head as CFrame | undefined, Tc = heroA.parts?.Torso as CFrame | undefined;
    if (Hc) fxOnFace = covered(boxOf(state, Hc, [hs[0] * 1.1, hs[1] * 1.1, hs[2] * 1.1]));
    if (Tc) fxOnBody = covered(boxOf(state, Tc, [2 * k, 2 * k, k]));
  }
  const nearTop = [...nearBy].sort((x, y) => y[1] - x[1])[0];
  let heroHeadH: number | undefined;
  if (subj) { const z = depth(pos(subj.parts!.Head as CFrame)); if (z > 0.1) heroHeadH = +(rig[who].headSize[1] / (2 * z * Math.tan((state.camera.fovY * Math.PI) / 360))).toFixed(3); }
  const nearLens = nearTop ? { by: nearTop[0], share: +([...nearBy.values()].reduce((m, x) => m + x, 0) / (V.cols * V.rows)).toFixed(3) } : null;
  return { t: state.t, shot: Number(state.shot), who, wall, blocked, hidden, nearLens, heroHead: heroHeadH, pass, overlap, look, view, giant, tiny, scale, seen, propsSeen, fx: { share: fxShare, kind: fxKind, onFace: fxOnFace, onBody: fxOnBody }, insideActor, filled, refFeet, ...(things ? { things } : {}), front, ...(refParts.length ? { refParts } : {}), ...(withSeen.length ? { withSeen } : {}), lowFloor: +(lowFloorN / (V.cols * Math.ceil(V.rows / 2))).toFixed(3) };
}

/** findings for one world measure, worded for the app (Russian) */
export function judgeWorld(m: WorldMeasure, shot: ResolvedShot, R: WorldRules = WORLD_RULES): GateFinding[] {
  const out: GateFinding[] = [];
  const add = (requirement: string, text: string, severity: GateFinding['severity'] = 'error', over?: number) => out.push({ gate: 'world', requirement, severity, shot: m.shot, t: +m.t.toFixed(3), text, ...(over !== undefined ? { over } : {}) });
  /** a geometric line with its noise band (GEOM_BAND): a note within the band, an error past it */
  const line = (requirement: string, value: number, l: number, kind: 'max' | 'min', text: string) => { const p = pastLine(value, l, kind); if (p) add(requirement, text, p.severity, p.over); };
  const short = (n: string) => n.split('.').slice(-2).join('.');
  if (m.wall) add('5.7', `камера в стене: ${short(m.wall)}`);
  if (m.blocked) add('5.4', `лицо ${m.who} закрыто: ${short(m.blocked)}`);
  else if (m.hidden && m.hidden.by) line('5.4', m.hidden.face, R.hidden_face_max, 'max', `лицо ${m.who} закрыто: ${short(m.hidden.by)} (${Math.round(m.hidden.face * 100)}%)`);
  if (m.hidden && m.hidden.by) line('5.4', m.hidden.figure, R.hidden_figure_max, 'max', `фигуру ${m.who} закрывает ${short(m.hidden.by)} (${Math.round(m.hidden.figure * 100)}%)`);
  if (m.nearLens) line('5.6', m.nearLens.share, R.near_max, 'max', `у объектива ${short(m.nearLens.by)} закрывает ${Math.round(m.nearLens.share * 100)}% кадра`);
  for (const p of m.pass) { const t = `${p.who} проходит сквозь ${short(p.into)} (${p.part}, на ${String(p.depth).replace('.', ',')} ст.)`; if (p.line) line('4.6', p.depth, p.line, 'max', t); else add('4.6', t); }
  for (const o of m.overlap) { const t = `${o.a} и ${o.b} проходят друг сквозь друга${o.held ? ' глубже касания' : ''} (на ${String(o.depth).replace('.', ',')} ст.)`; if (o.line) line('4.6', o.depth, o.line, 'max', t); else add('4.6', t); }
  for (const l of m.look) if (l.angle > R.look_max) add('4.6', `${l.who} смотрит мимо: ни на собеседника, ни на предмет, ни в камеру (${l.angle}°)`, 'warning');
  const v = m.view;
  if (v.others.length === 0 && v.upright + v.sky < R.view.min_context) add('5.6', `пустой план: кроме героя только пол (стены, предметы и небо ${Math.round((v.upright + v.sky) * 100)}% кадра), нет второго героя`);
  if (v.topShare > R.view.one_part_max) add('5.6', `кадр почти весь одна деталь: ${short(v.top as string)} (${Math.round(v.topShare * 100)}%)`);
  for (const g of m.giant) {
    if (!g.low) add('4.5', `гигант ${g.who} снят не снизу`);
    // a giant deeper than the others whose size reads by the ground (both on it, feet seen) needs not top the screen
    const byGround = (m.scale ?? []).some((x) => x.who === g.who && x.ground && x.ratio >= R.scale_ratio);
    if (!g.highest && !byGround) add('4.5', `гигант ${g.who} в кадре не выше остальных`);
  }
  for (const r of m.refFeet ?? []) if (!r.seen) add('4.5', `ступни ориентира масштаба ${r.who} не видны на земле в кадре`);
  const PART_RU: Record<string, string> = { hand: 'ладонь', palm: 'ладонь', arm: 'рука', foot: 'ступня', shoe: 'ботинок', leg: 'нога', head: 'голова', face: 'лицо' };
  for (const r of m.refParts ?? []) {
    line('4.5', r.seen, REF_RULES.part_seen, 'min', `${PART_RU[r.part] ?? r.part} ориентира масштаба ${r.who} видна на ${Math.round(r.seen * 100)}%, нужно от ${Math.round(REF_RULES.part_seen * 100)}%`);
    if (r.seen > 0 && !r.near) add('4.5', `${PART_RU[r.part] ?? r.part} ориентира масштаба ${r.who} далеко от крошки: дальше ${REF_RULES.part_near} её ростов на экране`);
  }
  if (m.front) line('5.6', m.front.share, R.front_max, 'max', `передний план закрывает ${Math.round(m.front.share * 100)}% кадра перед героем (больше всего ${short(m.front.by)})`);
  for (const t of m.tiny) line('4.5', t.bigShare, R.tiny_share, 'min', `крошка ${t.who} без большого предмета рядом (${Math.round(t.bigShare * 100)}% кадра)`);
  if (m.insideActor) add('5.7', `камера внутри актёра ${m.insideActor}`);
  if (m.filled) line('5.6', m.filled.share, R.one_actor_max, 'max', `кадр закрыт актёром ${m.filled.who} (${Math.round(m.filled.share * 100)}%)`);
  line('5.4', m.fx?.onFace ?? 0, R.fx_on_face_max, 'max', `эффект ${m.fx?.kind ?? ''} закрывает лицо героя (${Math.round((m.fx?.onFace ?? 0) * 100)}%)`);
  line('5.4', m.fx?.onBody ?? 0, R.fx_on_body_max, 'max', `эффект ${m.fx?.kind ?? ''} закрывает корпус героя (${Math.round((m.fx?.onBody ?? 0) * 100)}%)`);
  if (m.fx) line('5.6', m.fx.share, R.fx_max, 'max', `эффект ${m.fx.kind ?? ''} закрывает ${Math.round(m.fx.share * 100)}% кадра, предел ${Math.round(R.fx_max * 100)}%`);
  for (const x of m.scale ?? []) {
    const who = x.kind === 'giant' ? `великан ${x.who}` : `крошка ${x.who}`;
    // a close-up of a giant or a tiny one whose size a shot of the last seconds showed (rules: shot._scale_known) needs no
    // reference: the scale is established (the director, 15 Nov: the giant's mouth in 3a after 1b)
    const closeUp = (m.heroHead ?? 0) >= R.closeup_head || (m.filled?.who === x.who && m.filled.share >= R.closeup_fill);
    const known = ((shot as { _scale_known?: string[] })._scale_known ?? []).includes(x.who) && closeUp;
    if (!x.ref && known) continue;
    if (!x.ref) add('4.5', `масштаб не читается: ${who} без ориентира обычного размера в кадре (человека или предмета известного размера)`);
    else line('4.5', x.ratio, R.scale_ratio, 'min', `масштаб не читается: ${who} на экране ${x.kind === 'giant' ? 'больше' : 'меньше'} ориентира ${x.ref} всего в ${String(x.ratio).replace('.', ',')} раза, нужно от ${String(R.scale_ratio).replace('.', ',')}`);
  }
  return out;
}

/**
 * The actors of the phrase are in the picture (coordinator, 14 Nov): every actor the script names for the shot
 * (`in_frame`, written by the autoplan; an actor marked off screen is not in it) is seen in at least half of the shot's
 * samples. A scale variant stands for its base actor. The medium part of a split shot frames its hero alone (the group
 * was shown in the establishing part), so it is not judged here.
 */
export function phraseCastFindings(ms: WorldMeasure[], shot: ResolvedShot, cast: Record<string, { variant_of?: string }>, minShare = 0.5): GateFinding[] {
  const want = (shot.in_frame as string[] | undefined) ?? [];
  if (!want.length || shot.part === 'b' || !ms.length) return [];
  const names = Object.keys(shot.actors);
  const out: GateFinding[] = [];
  for (const w of want) {
    const who = names.includes(w) ? w : names.find((n) => cast[n]?.variant_of === w || cast[w]?.variant_of === n) ?? w;
    const n = ms.filter((m) => (m.seen ?? []).includes(who)).length;
    if (n / ms.length < minShare) out.push({ gate: 'world', requirement: '2.1', severity: 'error', shot: ms[0].shot, t: +ms[0].t.toFixed(3),
      text: `актёр фразы ${who} не в кадре (виден в ${n} из ${ms.length} проб)` });
    // the thing the phrase gives the actor (a backpack, a cup) is in the picture too, while it is in the hand
    (shot.actors[who]?.props ?? []).forEach((p, i) => {
      const id = `${who}${i + 1}${p.kind}`;
      const held = ms.filter((m) => (p.t0 === undefined || m.t - (shot.t0 ?? 0) >= p.t0) && (p.t1 === undefined || m.t - (shot.t0 ?? 0) < p.t1));
      const k = held.filter((m) => (m.propsSeen ?? []).includes(id)).length;
      if (held.length && k / held.length < minShare) out.push({ gate: 'world', requirement: '2.1', severity: 'error', shot: ms[0].shot, t: +ms[0].t.toFixed(3),
        text: `предмет фразы ${p.kind} у ${who} не в кадре (виден в ${k} из ${held.length} проб)` });
    });
  }
  return out;
}
