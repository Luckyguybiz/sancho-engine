// The frame of a plan fitted to its intent (the step «План», docs/APP.md): the director says who and what must be in the
// frame and how close (the heroes cam.on and cam.with, the scale reference with its feet, the things of the phrase, the
// wish of size, angle and side), the operation finds the camera. This is the director's own way of granny-loud
// (engine/direct/fit.ts, frame.ts, check.ts, where.ts, 15 Nov) moved into the product: a frame around the set of targets
// from the wished side and height, then his search around it (dolly, frame up and down and sideways, the lens alone up
// and down), judged by the gates of the plan with the motion layer, as the build draws it. The automatic solver framed one hero by a rig and
// lost the second actor, the thing of the phrase and the size (the experiment director-solved: 58 plans with errors
// against the director's 53, five of eight «fixed» frames killed).
import type { CFrame, Vec3, ResolvedShot } from '@sancho/schema';
import { evaluate, shotLabel, mul, cf, angles, inv, point, type EvalContext } from '@sancho/core';
import { rigFor, measure, planHeroes, scaleRefs, scaleRefParts, REF_PARTS, raycast, type World, type FrameRules } from '@sancho/gates';
import { shotFindings } from './camera.ts';

export interface Wish { size?: 'close' | 'medium' | 'wide'; angle?: 'low' | 'eye' | 'high'; side?: number }
/** the search: the sides around the wished one (30 degrees at most, the director's word: further and neighbour shots come
 *  from one point), the heights, the lens, where the faces sit */
export const FIT = {
  fov: 50, sides: [0, 10, -10, 20, -20, 30, -30], elev: { low: -14, eye: 4, high: 28 } as Record<string, number>, elevSteps: [0, 8, -8],
  /** faces sit above the captions (the line of the word is at 0.7 of the height) */
  faceBottom: 0.6, edge: 0.025, frame: [0.04, 0.96] as [number, number],
  /** the director's search around a frame: dolly, the frame up and down, sideways, the lens alone (in steps of 8% of the way) */
  dolly: [1, 0.85, 1.15, 0.7, 1.3], dy: [0, -1, 1, -2, 2, -3], dx: [0, -1, 1], ey: [0, 2, -2, 4],
  /** a frame from below whose lens goes under the ground is lifted by this many degrees at a time, up to liftMax */
  liftStep: 6, liftMax: 42,
  /** studs between the lens and a wall it was moved in front of */
  wallGap: 0.6,
  /** frames measured for one shot at most (a measure of a crowded shot takes half a second) */
  tries: 90,
};
const rad = (d: number) => (d * Math.PI) / 180;
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mulS = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const posOf = (c: CFrame): Vec3 => [c[0], c[1], c[2]];
/** a point d studs along an axis of a part (0 right, 1 up, 2 back) */
const along = (c: CFrame, axis: 0 | 1 | 2, d: number): Vec3 => [c[0] + c[3 + axis] * d, c[1] + c[6 + axis] * d, c[2] + c[9 + axis] * d];

/** floor: the ground under the feet; low: how near the ground the lens may come (less for a tiny hero) */
export interface FitTargets { faces: Vec3[]; all: Vec3[]; facing: Vec3; floor: number; low: number; who: string[] }

/** what must be in the frame of a shot, as points of the world over its time: faces (heads of the hero and its partners,
 *  above the captions) and the rest (the hero's body down to its size, the scale reference whole with its feet, the legs
 *  of an actor framed in part, the actors of the phrase, the things of the map) */
export function fitTargets(ctx: EvalContext, s: ResolvedShot, world: World, wish: Wish): FitTargets {
  const cast = ctx.episode.cast;
  const heroes = planHeroes(s), refs = scaleRefs(s), refParts = scaleRefParts(s);
  const size = wish.size ?? 'medium';
  const faces: Vec3[] = [], all: Vec3[] = [];
  const who = new Set<string>();
  let facing: Vec3 = [0, 0, -1], floor = Infinity, heroK = 1;
  const dur = s.t1 - s.t0;
  const times = [s.t0 + Math.min(0.04, dur / 4), s.t0 + dur / 2, s.t1 - Math.min(0.04, dur / 4)];
  if (s.cam.punch_t !== undefined && s.cam.punch_t + 0.1 < dur) times.push(s.t0 + s.cam.punch_t + 0.1);
  const phrase = new Set((s.in_frame as string[] | undefined) ?? []);
  for (const t of times) {
    const st = evaluate(ctx, t);
    for (const a of st.actors) {
      if (!a.visible || !a.parts?.Head || !a.parts.Torso) continue;
      const r = rigFor(cast, ctx.rigs, a.id, a.scale), k = r.k;
      const head = a.parts.Head as CFrame, torso = a.parts.Torso as CFrame;
      // the head as drawn with its hair and hat (the head zone of the rigs' data), else the bare head with a margin
      const hz = r.headZone ? { c: mul(head, cf(r.headZone.center[0], r.headZone.center[1], r.headZone.center[2])), w: r.headZone.size[0] / 2, up: r.headZone.size[1] / 2 }
        : { c: head, w: r.headSize[0] * 0.6, up: r.headSize[1] * 0.5 + 0.35 * k };
      const top = along(hz.c, 1, hz.up), chin = along(head, 1, -r.headSize[1] * 0.5);
      const headSides = [along(hz.c, 0, hz.w), along(hz.c, 0, -hz.w)];
      const feet = (['Left Leg', 'Right Leg'] as const).map((n) => a.parts![n] as CFrame | undefined).filter((c): c is CFrame => !!c).map((c) => along(c, 1, -k));
      for (const f of feet) floor = Math.min(floor, f[1]);
      const framed = (s.actors[a.id] as { framed?: string } | undefined)?.framed;
      const sides = [along(torso, 0, 1.6 * k), along(torso, 0, -1.6 * k)];
      if (framed === 'legs' || framed === 'waist') { all.push(...feet, along(torso, 1, framed === 'waist' ? 0 : -k)); who.add(a.id); continue; }
      if (a.id === s.cam.on) {
        who.add(a.id); heroK = k;
        faces.push(top, chin, ...headSides);
        if (t === times[1]) { const f: Vec3 = [-head[5], 0, -head[11]]; if (Math.hypot(f[0], f[2]) > 1e-6) facing = norm(f); }
        if (size === 'close') all.push(along(torso, 1, 0.3 * k));
        else if (size === 'medium') all.push(along(torso, 1, -0.6 * k), ...sides);
        else all.push(...feet, ...sides);
      } else if (refs.has(a.id)) {
        // a reference by a part of its body (a palm, a shoe beside the tiny one): that part in the frame, not the figure
        const part = refParts.get(a.id);
        if (part) { for (const limb of REF_PARTS[part].limbs.slice(0, 1)) { const c = a.parts![limb as 'Head'] as CFrame | undefined; if (c) all.push(REF_PARTS[part].end === 'low' ? along(c, 1, -0.8 * k) : posOf(c)); } }
        else all.push(top, ...feet);
        who.add(a.id);
      }
      else if (heroes.has(a.id)) { faces.push(top, chin, ...headSides); all.push(posOf(torso)); who.add(a.id); }
      else if (phrase.has(a.id) || phrase.has(String((cast[a.id] as { variant_of?: string })?.variant_of ?? ''))) { all.push(posOf(head)); who.add(a.id); }
    }
  }
  // the things of the map the phrase names (cam.things: names of the place's models): their boxes
  const things = (s.cam as { things?: string | string[] }).things;
  for (const name of Array.isArray(things) ? things : things ? [things] : []) {
    const parts = world.parts.filter((p) => p.name.split('.').some((seg) => seg.toLowerCase() === name.toLowerCase()));
    if (!parts.length) continue;
    // the parts of the model nearest to the hero (a town has several buses)
    const c0 = faces[0] ?? all[0] ?? [0, 0, 0];
    const near = parts.map((p) => ({ p, d: Math.hypot((p.lo[0] + p.hi[0]) / 2 - c0[0], (p.lo[2] + p.hi[2]) / 2 - c0[2]) })).sort((x, y) => x.d - y.d);
    const group = near.filter((x) => x.d <= near[0].d + 14).map((x) => x.p);
    const lo: Vec3 = [Math.min(...group.map((p) => p.lo[0])), Math.min(...group.map((p) => p.lo[1])), Math.min(...group.map((p) => p.lo[2]))];
    const hi: Vec3 = [Math.max(...group.map((p) => p.hi[0])), Math.max(...group.map((p) => p.hi[1])), Math.max(...group.map((p) => p.hi[2]))];
    for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) all.push([x, y, z]);
    who.add(name);
  }
  all.push(...faces);
  return { faces, all, facing, floor: Number.isFinite(floor) ? floor : 0, low: Math.min(0.4, Math.max(0.06, 0.3 * heroK)), who: [...who] };
}

/** the camera that holds the targets from a direction (a unit vector from the targets to the lens): the faces inside the
 *  safe zone above the captions, everything inside the frame, as close as that allows; null when it cannot */
export function frameTargets(T: FitTargets, dir: Vec3, fov: number, F: FrameRules): { eye: Vec3; look: Vec3 } | null {
  const tanH = Math.tan(rad(fov) / 2), tanW = (tanH * 9) / 16;
  const zone = { l: F.safe.left + FIT.edge, r: 1 - F.safe.right - FIT.edge, t: F.safe.top + FIT.edge, b: FIT.faceBottom };
  const fr = { l: FIT.frame[0], r: FIT.frame[1], t: FIT.frame[0], b: FIT.frame[1] };
  const fwd = mulS(dir, -1);
  const right = norm(cross(fwd, [0, 1, 0]));
  const up = cross(right, fwd);
  const pts = T.faces.length ? T.faces : T.all;
  let look: Vec3 = mulS(pts.reduce((a, p) => add(a, p), [0, 0, 0] as Vec3), 1 / pts.length);
  let D = Math.max(3, 2.5 * Math.max(...T.all.map((p) => Math.hypot(...sub(p, look)))));
  for (let it = 0; it < 12; it++) {
    const eye = add(look, mulS(dir, D));
    const proj = (p: Vec3) => { const r = sub(p, eye), z = dot(r, fwd); return z < 0.2 ? null : [0.5 + dot(r, right) / z / (2 * tanW), 0.5 - dot(r, up) / z / (2 * tanH), z]; };
    const pf = pts.map(proj), pa = T.all.map(proj);
    if (pf.some((p) => !p) || pa.some((p) => !p)) { D *= 1.5; continue; }
    const box = (ps: number[][]) => ({ l: Math.min(...ps.map((p) => p[0])), r: Math.max(...ps.map((p) => p[0])), t: Math.min(...ps.map((p) => p[1])), b: Math.max(...ps.map((p) => p[1])), z: ps.reduce((a, p) => a + p[2], 0) / ps.length });
    const f = box(pf as number[][]), a = box(pa as number[][]);
    // one box to place: the faces, and the rest as far as it may leave the zone (to the edges of the frame)
    const e = { l: Math.min(f.l, a.l + (zone.l - fr.l)), r: Math.max(f.r, a.r - (fr.r - zone.r)), t: Math.min(f.t, a.t + (zone.t - fr.t)), b: Math.max(f.b, a.b - (fr.b - zone.b)) };
    const sc = Math.max((e.r - e.l) / (zone.r - zone.l), (e.b - e.t) / (zone.b - zone.t));
    // across the middle of the zone, its top at the zone's top (faces sit high in a Shorts frame)
    const dx = (e.l + e.r) / 2 - (zone.l + zone.r) / 2;
    const dy = e.t - zone.t;
    look = add(look, add(mulS(right, dx * 2 * f.z * tanW), mulS(up, -dy * 2 * f.z * tanH)));
    if (Math.abs(sc - 0.97) < 0.02 && Math.abs(dx) < 0.004 && Math.abs(dy) < 0.004) break;
    D = Math.max(1.2, D * Math.min(2, Math.max(0.5, sc / 0.97)));
  }
  const eye = add(look, mulS(dir, D));
  if (eye[1] < T.floor + T.low) return null; // the lens under the ground
  return { eye, look };
}

/** the fields of an automatic camera: a fitted frame is a hand camera */
const RIG_KEYS = ['rig', 'az', 'dist', 'up', 'aim', 'rig_locked', 'group'];

export interface FitResult { plan: string; skipped?: string; before: number | null; after: number; changed: boolean; cam?: { eye: number[]; look: number[]; fov: number }; side?: number; angle?: string; targets: string[]; findings: string[]; tried: number }

/**
 * Fit the frame of one resolved shot (in place: s.cam becomes the fitted hand camera when it is no worse than the plan's
 * own). The measure is the plan's gates on the frame as drawn (the motion layer of the rules included).
 */
export function fitShot(ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules, wish: Wish = {}, force = false): FitResult {
  const plan = shotLabel(s, ctx.resolved.shots.indexOf(s));
  const cam0 = s.cam;
  const origin = mul(cf(s.at[0], s.at[1] ?? 0, s.at[2]), angles(0, rad(s.at[3] ?? 0), 0));
  const local = (p: Vec3) => point(inv(origin), p).map((x) => +x.toFixed(3));
  const errors = () => shotFindings(ctx, s, world, F);
  // a frame is judged as the build draws it: with the motion layer of the rules (push, orbit, sweep, punch) over the hand
  // camera. Judged without it (the director's scripts), a partner at the edge left the frame once the orbit turned
  const hand = (eye: Vec3, look: Vec3) => { const c = { ...(cam0 as Record<string, unknown>), eye: local(eye), look: local(look), fov: FIT.fov } as Record<string, unknown>; for (const k of RIG_KEYS) delete c[k]; c._fitted = true; return c as unknown as ResolvedShot['cam']; };
  // the plan's own frame, when it has one
  let before: number | null = null;
  try { before = errors().length; } catch { before = null; }
  if (before === 0 && cam0.eye && !force) { s.cam = cam0; return { plan, skipped: 'кадр плана уже чистый', before, after: 0, changed: false, targets: [], findings: [], tried: 0 }; }
  const T = fitTargets(ctx, s, world, wish);
  if (!T.faces.length && !T.all.length) { s.cam = cam0; return { plan, skipped: 'в плане никого не видно', before, after: before ?? 0, changed: false, targets: [], findings: [], tried: 0 }; }
  const side0 = wish.side ?? 0, angle = wish.angle ?? 'eye';
  let tried = 0;
  interface Found { n: number; cost: number; eye: Vec3; look: Vec3; side: number; texts: string[] }
  const found: { best: Found | null } = { best: null };
  const measureAt = (eye: Vec3, look: Vec3, side: number, away: number) => {
    if (eye[1] < T.floor + T.low || tried >= FIT.tries) return;
    s.cam = hand(eye, look);
    tried++;
    const fs = errors();
    const cost = fs.length * 10 + away;
    if (!found.best || cost < found.best.cost) found.best = { n: fs.length, cost, eye, look, side, texts: [...new Set(fs.map((x) => `${x.requirement} ${x.text}`))] };
  };
  const consider = (eye: Vec3, look: Vec3, side: number, away: number) => {
    // a wall or a building between the targets and the lens: the lens in front of it is tried too (a far frame of a
    // giant went into the houses of the street: «камера в стене»); a thin thing on the line (a post, a fence) may be
    // better left there, so both frames are measured
    const toEye = sub(eye, look), D = Math.hypot(...toEye);
    const hit = D > 0.5 ? raycast(world, look, mulS(toEye, 1 / D), D) : null;
    if (hit && hit.t > FIT.wallGap * 2) measureAt(add(look, mulS(toEye, (hit.t - FIT.wallGap) / D)), look, side, away + 0.5);
    measureAt(eye, look, side, away);
  };
  // 1. the frame around the targets from the wished side and height, then the sides and heights near it
  outer: for (const de of FIT.elevSteps) for (const ds of FIT.sides) {
    const yaw = rad(side0 + ds);
    const f = T.facing;
    const flat: Vec3 = [f[0] * Math.cos(yaw) + f[2] * Math.sin(yaw), 0, -f[0] * Math.sin(yaw) + f[2] * Math.cos(yaw)];
    // a frame from below whose lens would go under the ground (a giant's face is high, the frame far) is lifted in steps
    // until the lens stands above it: the lowest angle the place allows
    let fr: { eye: Vec3; look: Vec3 } | null = null, lift = 0;
    for (; lift <= FIT.liftMax && !fr; lift += FIT.liftStep) {
      const el = rad(FIT.elev[angle] + de + lift);
      fr = frameTargets(T, norm([flat[0] * Math.cos(el), Math.sin(el), flat[2] * Math.cos(el)]), FIT.fov, F);
    }
    if (!fr) continue;
    consider(fr.eye, fr.look, side0 + ds, Math.abs(ds) / 15 + Math.abs(de) / 10 + lift / 20);
    if (found.best?.n === 0 || tried >= FIT.tries) break outer;
  }
  // 2. the director's search around the best frame: dolly, the frame up, down and sideways, the lens alone
  const b0 = found.best;
  if (b0 && b0.n > 0) {
    const d = sub(b0.eye, b0.look), len = Math.hypot(...d), step = len * 0.08;
    const sideV = norm([d[2], 0, -d[0]]);
    search: for (const f of FIT.dolly) for (const dy of FIT.dy) for (const dx of FIT.dx) for (const ey of FIT.ey) {
      if (f === 1 && dy === 0 && dx === 0 && ey === 0) continue;
      const look = add(b0.look, [sideV[0] * dx * step, dy * step, sideV[2] * dx * step]);
      const eye = add(add(look, mulS(d, f)), [0, ey * step, 0]);
      consider(eye, look, b0.side, Math.abs(f - 1) * 3 + Math.abs(dy) * 0.4 + Math.abs(dx) * 0.4 + Math.abs(ey) * 0.3 + (b0.cost - b0.n * 10));
      if (found.best?.n === 0 || tried >= FIT.tries) break search;
    }
  }
  const b = found.best;
  // the plan's own camera stays unless the found frame has fewer findings (a frame is not moved for nothing); with force
  // an equal one is taken too (an intent whose camera is only the autoplan's rig)
  if (!b || (before !== null && (b.n > before || (b.n === before && !force)))) {
    s.cam = cam0;
    return { plan, before, after: before ?? b?.n ?? 0, changed: false, skipped: b ? `кадр плана не хуже найденного (у найденного находок ${b.n})` : 'кадр не найден: объектив уходит под землю', targets: T.who, findings: b?.texts ?? [], tried };
  }
  s.cam = hand(b.eye, b.look);
  return { plan, before, after: b.n, changed: true, cam: { eye: local(b.eye), look: local(b.look), fov: FIT.fov }, side: b.side, angle, targets: T.who, findings: b.texts, tried };
}

/** the boxes of a shot's frame at a share of its time (heads with hair and hats, bodies), in frame shares */
export function frameBoxes(ctx: EvalContext, s: ResolvedShot, share = 0.5): { hero: string; head: number[]; body: number[]; headH: number; bodyH: number; turn: number; others: { who: string; head: number[]; body: number[] | null }[] } {
  const st = evaluate(ctx, s.t0 + (s.t1 - s.t0) * share);
  const m = measure(st, s, ctx.rigs, ctx.episode.cast);
  const b = (x: ArrayLike<number | boolean> | null | undefined) => (x ? Array.from(x).slice(0, 4).map((v) => +Number(v).toFixed(3)) : []);
  return { hero: m.who, head: b(m.zone ?? m.head), body: b(m.body), headH: +m.headH.toFixed(3), bodyH: +m.bodyH.toFixed(3), turn: Math.round(m.turn),
    others: m.others.map((o) => ({ who: o.who, head: b(o.zone ?? o.head), body: o.body ? b(o.body) : null })) };
}

/** where everybody stands in a shot at a share of its time, from the shot's place: the lens, heads, torsos, feet, hands */
export function whereAll(ctx: EvalContext, s: ResolvedShot, share = 0.5): { camera: number[]; look: number[]; fov: number; actors: { who: string; scale: number; head: number[]; torso: number[]; feet: number[]; handR: number[]; handL: number[] }[]; props: { id: string; at: number[] }[] } {
  const st = evaluate(ctx, s.t0 + (s.t1 - s.t0) * share);
  const origin = mul(cf(s.at[0], s.at[1] ?? 0, s.at[2]), angles(0, rad(s.at[3] ?? 0), 0));
  const local = (p: ArrayLike<number>) => point(inv(origin), [p[0], p[1], p[2]]).map((x) => +x.toFixed(2));
  const actors = st.actors.filter((a) => a.visible && a.parts?.Head).map((a) => {
    const p = a.parts as Record<string, CFrame>;
    const k = rigFor(ctx.episode.cast, ctx.rigs, a.id, a.scale).k;
    const hand = (c: CFrame) => along(c, 1, -1.1 * k);
    return { who: a.id, scale: a.scale, head: local(p.Head), torso: local(p.Torso), feet: local(along(p['Left Leg'] ?? p.Torso, 1, -k)), handR: local(hand(p['Right Arm'] ?? p.Torso)), handL: local(hand(p['Left Arm'] ?? p.Torso)) };
  });
  return { camera: local(st.camera.cf as unknown as number[]), look: local((st.camera.target as number[] | undefined) ?? (st.camera.cf as unknown as number[])), fov: st.camera.fovY, actors, props: (st.props ?? []).filter((p) => p.visible !== false).map((p) => ({ id: p.id, at: local(p.cf as unknown as number[]) })) };
}
