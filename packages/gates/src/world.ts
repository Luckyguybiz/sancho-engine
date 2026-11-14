// World gates on SceneState and the place's geometry (requirements 4.5, 4.6, 5.4, 5.6, 5.7). The map comes in as data:
// every visible part of the place as an oriented box (backends/studio/tools/world_boxes.py reads it from the .rbxl), kept in
// a bounding volume tree so a frame costs a few hundred box tests. Pure: no Studio, no renderer.
import type { CFrame, Vec3, SceneState, GateFinding, ResolvedShot, ActorState } from '@sancho/schema';
import { scaleRig, type RigMetrics, type EvalContext, type ScaledRig } from '@sancho/core';
import { project } from './frame.ts';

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

export function rigFor(cast: EvalContext['episode']['cast'], rigs: Record<string, RigMetrics>, n: string): ScaledRig {
  const c = cast[n];
  const m = rigs[`${c.role}__${c.outfit ?? 1}`] ?? rigs[`${c.role}__1`];
  return scaleRig(m, c.scale ?? 1);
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
  floor_gap: number;      // parts whose top is below the feet plus this are the floor or a curb under them
  look_max: number;       // 4.6: in a two-shot every actor faces a partner, a thing, an effect or the lens within this angle
  view: { cols: number; rows: number; min_context: number; one_part_max: number; max_t: number }; // 5.6
  giant_min: number; tiny_max: number; tiny_big: number; tiny_share: number; // 4.5
}
export const WORLD_RULES: WorldRules = {
  wall_radius: 0.6, pass_depth: 0.35, floor_gap: 0.35, look_max: 60,
  view: { cols: 9, rows: 16, min_context: 0.1, one_part_max: 0.9, max_t: 600 },
  giant_min: 1.5, tiny_max: 0.6, tiny_big: 4, tiny_share: 0.1,
};

export interface WorldMeasure {
  t: number; shot: number; who: string;
  wall: string | null;                                   // 5.7
  blocked: string | null;                                // 5.4 a ray from the lens to the face hits something first
  pass: { who: string; part: string; into: string; depth: number }[]; // 4.6 through walls and furniture
  overlap: { a: string; b: string; depth: number }[];    // 4.6 through each other
  look: { who: string; angle: number }[];                // 4.6 the smallest angle to anything worth looking at
  // 5.6 shares of the frame: walls, things and buildings (upright), the ground under them (floor), sky; the biggest single part
  view: { others: string[]; upright: number; floor: number; sky: number; parts: number; top: string | null; topShare: number };
  giant: { who: string; low: boolean; highest: boolean }[]; // 4.5
  tiny: { who: string; bigShare: number }[];             // 4.5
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
  const rig: Record<string, ScaledRig> = Object.fromEntries(vis.map((a) => [a.id, rigFor(cast, rigs, a.id)]));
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
        if (depth > R.pass_depth * k && (!worst || depth > worst.depth)) worst = { who: a.id, part: b.part, into: p.name, depth: +depth.toFixed(2) };
      }
    }
    if (worst) pass.push(worst);
  }
  const overlap: WorldMeasure['overlap'] = [];
  for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
    let deep = 0;
    for (const x of boxes[vis[i].id]) for (const y of boxes[vis[j].id]) deep = Math.max(deep, boxPenetration(x.cf, x.size, y.cf, y.size));
    if (deep > R.pass_depth * Math.min(rig[vis[i].id].k, rig[vis[j].id].k)) overlap.push({ a: vis[i].id, b: vis[j].id, depth: +deep.toFixed(2) });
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
  let sky = 0, floor = 0, upright = 0;
  const V = R.view;
  for (let r = 0; r < V.rows; r++) for (let c = 0; c < V.cols; c++) {
    const u = (c + 0.5) / V.cols, v = (r + 0.5) / V.rows;
    const dc: Vec3 = [(u - 0.5) * 2 * tx, (0.5 - v) * 2 * ty, -1];
    const dw = toWorld(state.camera.cf, dc), n = Math.hypot(dw[0], dw[1], dw[2]);
    const d: Vec3 = [dw[0] / n, dw[1] / n, dw[2] / n];
    const hw = raycast(w, eye, d, V.max_t, solid);
    let key: string | null = hw ? `w:${hw.i}` : null, best = hw ? hw.t : Infinity;
    for (const a of vis) for (const b of boxes[a.id]) { const t = rayBox(b.cf, b.size, eye, d, best); if (t !== null && t < best) { best = t; key = `a:${a.id}`; } }
    if (!key) sky++;
    else {
      hits.set(key, (hits.get(key) ?? 0) + 1);
      // the top face of a part seen from above is ground; any other face is a wall, a thing, a building
      if (key.startsWith('w:')) { if (d[1] < 0 && eye[1] + d[1] * best >= w.parts[hw!.i].hi[1] - 0.05) floor++; else upright++; }
    }
  }
  const total = V.cols * V.rows;
  // a second actor counts when a ray hits it or its head is in the picture (a high shot of a crowd: small heads fall between rays)
  const others = [...new Set([...[...hits.keys()].filter((k) => k.startsWith('a:') && k !== `a:${who}`).map((k) => k.slice(2)), ...framed.filter((a) => a.id !== who).map((a) => a.id)])];
  const worldKeys = [...hits.entries()].filter(([k]) => k.startsWith('w:'));
  const topE = worldKeys.sort((a, b) => b[1] - a[1])[0];
  const r3 = (x: number) => +(x / total).toFixed(3);
  const view = { others, upright: r3(upright), floor: r3(floor), sky: r3(sky), parts: worldKeys.length, top: topE ? w.parts[Number(topE[0].slice(2))].name : null, topShare: topE ? r3(topE[1]) : 0 };

  // 4.5 scale: a giant from below and above everyone; a tiny one next to something big
  const giant: WorldMeasure['giant'] = [], tiny: WorldMeasure['tiny'] = [];
  for (const a of framed) {
    const s = cast[a.id].scale ?? 1;
    if (s >= R.giant_min) {
      const torso = pos(a.parts!.Torso as CFrame);
      const lookUp = -state.camera.cf[8] > 0.05;
      const top = project(state, pos(a.parts!.Head as CFrame))[1];
      giant.push({ who: a.id, low: eye[1] < torso[1] || lookUp, highest: framed.every((o) => o.id === a.id || project(state, pos(o.parts!.Head as CFrame))[1] > top) });
    } else if (s <= R.tiny_max && a.id === who) {
      const tall = rig[a.id].k * 5;
      let big = 0;
      for (const [k, n] of hits) {
        if (k === `a:${who}`) continue;
        if (k.startsWith('a:')) { if ((cast[k.slice(2)].scale ?? 1) * 5 >= R.tiny_big * tall) big += n; }
        else if (Math.max(...w.parts[Number(k.slice(2))].size) >= R.tiny_big * tall) big += n;
      }
      tiny.push({ who: a.id, bigShare: +(big / total).toFixed(3) });
    }
  }
  return { t: state.t, shot: Number(state.shot), who, wall, blocked, pass, overlap, look, view, giant, tiny };
}

/** findings for one world measure, worded for the app (Russian) */
export function judgeWorld(m: WorldMeasure, shot: ResolvedShot, R: WorldRules = WORLD_RULES): GateFinding[] {
  const out: GateFinding[] = [];
  const add = (requirement: string, text: string, severity: GateFinding['severity'] = 'error') => out.push({ gate: 'world', requirement, severity, shot: m.shot, t: +m.t.toFixed(3), text });
  const short = (n: string) => n.split('.').slice(-2).join('.');
  if (m.wall) add('5.7', `камера в стене: ${short(m.wall)}`);
  if (m.blocked) add('5.4', `лицо ${m.who} закрыто: ${short(m.blocked)}`);
  for (const p of m.pass) add('4.6', `${p.who} проходит сквозь ${short(p.into)} (${p.part}, на ${String(p.depth).replace('.', ',')} ст.)`);
  for (const o of m.overlap) add('4.6', `${o.a} и ${o.b} проходят друг сквозь друга (на ${String(o.depth).replace('.', ',')} ст.)`);
  for (const l of m.look) if (l.angle > R.look_max) add('4.6', `${l.who} смотрит мимо: ни на собеседника, ни на предмет, ни в камеру (${l.angle}°)`, 'warning');
  const v = m.view;
  if (v.others.length === 0 && v.upright + v.sky < R.view.min_context) add('5.6', `пустой план: кроме героя только пол (стены, предметы и небо ${Math.round((v.upright + v.sky) * 100)}% кадра), нет второго героя`);
  if (v.topShare > R.view.one_part_max) add('5.6', `кадр почти весь одна деталь: ${short(v.top as string)} (${Math.round(v.topShare * 100)}%)`);
  for (const g of m.giant) {
    if (!g.low) add('4.5', `гигант ${g.who} снят не снизу`);
    if (!g.highest) add('4.5', `гигант ${g.who} в кадре не выше остальных`);
  }
  for (const t of m.tiny) if (t.bigShare < R.tiny_share) add('4.5', `крошка ${t.who} без большого предмета рядом (${Math.round(t.bigShare * 100)}% кадра)`);
  return out;
}
