// Frame gates on SceneState (requirements 5.1-5.5): the subject's head and price tag inside the Shorts safe zone and out
// of the caption band, head and body size, turn from the camera, neighbours covering the frame, every visible tag with real
// text. The same measures as ShotRig R.check in Studio, computed from evaluate() without a renderer.
import type { CFrame, Vec3, SceneState, GateFinding, ResolvedShot } from '@sancho/schema';
import { inv, point, mul, cf, scaleRig, rigMetricsOf, keyActors, maxScale, type RigMetrics, type EvalContext } from '@sancho/core';

export type Box = [number, number, number, number, boolean];
/** the outline of a price tag outside its part, studs on each side at the tag's own size (0.72 studs tall) */
export const TAG_STROKE = 0.068; // x0, y0, x1, y1 in frame fractions (x right, y down), all corners in front

/** project a world point into the delivered portrait frame */
export function project(state: SceneState, p: Vec3): [number, number, boolean] {
  const q = point(inv(state.camera.cf), p);
  const z = -q[2];
  const ty = Math.tan((state.camera.fovY * Math.PI) / 360);
  const tx = ty * (9 / 16);
  return [0.5 + q[0] / (Math.max(z, 1e-6) * tx) / 2, 0.5 - q[1] / (Math.max(z, 1e-6) * ty) / 2, z > 0];
}

export function boxOf(state: SceneState, c: CFrame, size: Vec3): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, ok = true;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const [x, y, f] = project(state, point(c, [sx * size[0] / 2, sy * size[1] / 2, sz * size[2] / 2]));
    ok = ok && f;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1, ok];
}

/** the box on the screen of the rounded box inscribed in a part (a head with its hair and hat is round, its box's
 *  corners are air: projected corners made a head zone a third of the frame wide, the director 15 Nov; a pure ellipsoid
 *  cut the flat top of a hat): points of its surface in 26 directions (the axes, the diagonals of faces and of corners) */
const ROUND = 6; // the exponent of the rounded box |x|^p + |y|^p + |z|^p = 1: 2 an ellipsoid, the box at infinity
const DIRS: Vec3[] = (() => {
  const out: Vec3[] = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    if (!x && !y && !z) continue;
    // on the rounded box: the axes reach the face, a face diagonal 2^(-1/p) of the box, a corner 3^(-1/p)
    const k = Math.pow(Math.abs(x) + Math.abs(y) + Math.abs(z), -1 / ROUND);
    out.push([x * k, y * k, z * k]);
  }
  return out;
})();
export function ellipsoidOf(state: SceneState, c: CFrame, size: Vec3): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, ok = true;
  for (const d of DIRS) {
    const [x, y, f] = project(state, point(c, [d[0] * size[0] / 2, d[1] * size[1] / 2, d[2] * size[2] / 2]));
    ok = ok && f;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1, ok];
}

const union = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3]), a[4] && b[4]];

export interface FrameRules {
  safe: { top: number; bottom: number; right: number; left: number }; head_max: number; hero_head_max: number; head_min: number; establish_max_s: number;
  turn_max: number; cover_max: number; caption_band?: number[]; body_min?: number; establish_head_min?: number;
  /** 5.4 a face turned up or down (lying) is seen from at most this angle; a standing face from at most above_max above its line of sight */
  lying_face_max?: number; above_max?: number;
}

/** head: the bare head box (as ShotRig measured it); zone: the head with the hat and hair that follow it, for its place
 *  in the frame (5.1, 5.5) */
export interface FrameMeasure { t: number; shot: number; who: string; head: Box; zone?: Box; tag: Box | null; tagPart?: Box | null; body: Box; headH: number; bodyH: number; turn: number; faceAway?: number; above?: number; cover: number; coverBy: string | null;
  /** the hero is still growing to the size the shot shows it at (growth on a word, ADR 0008), or flies off on a blow
   *  (do knocked): its small size there is the event, not a framing (the director, 15 Nov) */
  growing?: boolean; knocked?: boolean;
  /** the other actors in the frame; key: on the shot's key word (a key hero of the frame, as the camera subject) */
  others: { who: string; head: Box; zone?: Box; tag: Box | null; body?: Box; key?: boolean; hero?: boolean; part?: boolean; ref?: boolean; refPart?: string }[]; texts: Record<string, string>;
  /** the camera subject is framed in part on purpose (actor.framed) */
  part?: boolean;
  /** the caption on the screen at this moment as drawn (core captionAt, ADR 0011), in frame shares; null between the
   *  captions; left out, the caption band of the rules stands in for it */
  caption?: [number, number, number, number] | null }

/** the measures of R.check for the shot's camera subject at state.t */
export function measure(state: SceneState, shot: ResolvedShot, rigs: Record<string, RigMetrics>, cast: EvalContext['episode']['cast']): FrameMeasure {
  const who = shot.cam.on;
  const actor = (n: string) => state.actors.find((a) => a.id === n && a.visible && a.parts);
  // the size the actor has in this frame (it can grow inside a shot, ADR 0008), the cast's when the state has none
  const rigOf = (n: string) => scaleRig(rigMetricsOf(rigs, cast, n), actor(n)?.scale ?? cast[n].scale ?? 1);
  const bareHead = (n: string) => {
    const r = rigOf(n), a = actor(n)!;
    const hs = r.headSizeY * 1.25;
    return boxOf(state, a.parts!.Head as CFrame, [hs, r.headSizeY * 1.2, hs]);
  };
  // the head's place in the frame takes in the hat and the hair that follow it (a chef's hat stood 0.9 studs over the
  // head box: 5.1 passed while the hat was cut by the top of the frame); its size (5.2, 5.3) stays the bare head
  const headBox = (n: string) => {
    const r = rigOf(n), a = actor(n)!;
    let b = bareHead(n);
    const H = a.parts!.Head as CFrame;
    // the head as drawn with all it wears (rigs data, from the asset library); without it, the accessory handles
    if (r.headZone) b = union(b, ellipsoidOf(state, mul(H, cf(...(r.headZone.center as [number, number, number]))), r.headZone.size));
    else for (const e of r.extras) if (e.follow === 'Head') b = union(b, boxOf(state, mul(mul(H, inv(r.rest.Head)), e.rest), e.size));
    // the top and the sides: hair hanging below the chin is not the head under the captions
    const bare = bareHead(n);
    return [b[0], b[1], b[2], bare[3], b[4] && bare[4]] as Box;
  };
  const bodyBox = (n: string) => {
    const r = rigOf(n), a = actor(n)!;
    const k = r.k;
    const sizes: Record<string, Vec3> = { Torso: [2 * k, 2 * k, k], Head: [r.headSizeY * 1.25, r.headSizeY * 1.2, r.headSizeY * 1.25], 'Right Arm': [k, 2 * k, k], 'Left Arm': [k, 2 * k, k], 'Right Leg': [k, 2 * k, k], 'Left Leg': [k, 2 * k, k] };
    // Model:GetBoundingBox(): one box in the model's orientation (here the torso) around every part
    const T = a.parts!.Torso as CFrame;
    const Ti = inv(T);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const [p, s] of Object.entries(sizes)) {
      const c = a.parts![p as 'Torso'] as CFrame;
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
        const q = point(Ti, point(c, [sx * s[0] / 2, sy * s[1] / 2, sz * s[2] / 2]));
        for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q[i]); hi[i] = Math.max(hi[i], q[i]); }
      }
    }
    for (const e of r.extras) {  // hair and hats follow their limb (StagingRig): limb * rest(limb)^-1 * rest(extra)
      const lim = a.parts![e.follow as 'Torso'] as CFrame;
      const lr = e.follow === 'Torso' ? cf(0, 0, 0) : r.rest[e.follow as 'Head'];
      const c = mul(mul(lim, inv(lr)), e.rest);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
        const q = point(Ti, point(c, [sx * e.size[0] / 2, sy * e.size[1] / 2, sz * e.size[2] / 2]));
        for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q[i]); hi[i] = Math.max(hi[i], q[i]); }
      }
    }
    const centre = point(T, [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2]);
    const bcf: CFrame = [centre[0], centre[1], centre[2], T[3], T[4], T[5], T[6], T[7], T[8], T[9], T[10], T[11]];
    return boxOf(state, bcf, [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]);
  };
  // the tag as drawn: Studio's dark outline (UIStroke, 9 px at 132 px a stud) lies 0.068 studs outside the part on every
  // side, scaled with the tag (the render session measured it against Studio on the hook)
  const tagPart = (n: string) => { const l = state.labels.find((x) => x.id === `Tag_${n}` && x.visible); return l ? boxOf(state, l.cf, l.size) : null; };
  const tagBox = (n: string) => {
    const l = state.labels.find((x) => x.id === `Tag_${n}` && x.visible);
    if (!l) return null;
    const st = 2 * TAG_STROKE * (l.size[1] / 0.72);
    return boxOf(state, l.cf, [l.size[0] + st, l.size[1] + st, l.size[2]]);
  };
  const a = actor(who);
  if (!a) throw new Error(`frame ${state.frame}: subject ${who} is not visible`);
  const head = bareHead(who), body = bodyBox(who), zone = headBox(who);
  // turn: the head's facing against the direction to the camera, on the ground plane
  const hc = a.parts!.Head as CFrame;
  const look: Vec3 = [-hc[5], -hc[8], -hc[11]];
  const eye: Vec3 = [state.camera.cf[0], state.camera.cf[1], state.camera.cf[2]];
  const to: Vec3 = [eye[0] - hc[0], 0, eye[2] - hc[2]];
  const lf = Math.hypot(look[0], look[2]), lt = Math.hypot(to[0], to[2]);
  const turn = Math.abs(look[1]) > 0.6 || lf < 1e-6 || lt < 1e-6 ? 0 : (Math.acos(Math.max(-1, Math.min(1, (look[0] * to[0] + look[2] * to[2]) / (lf * lt)))) * 180) / Math.PI;
  // a face turned up or down (someone lying): the angle in space between the face and the way to the lens (a lying giant
  // shot from the ground showed its body and no face, and the turn on the ground plane counted as 0)
  const to3: Vec3 = [eye[0] - hc[0], eye[1] - hc[1], eye[2] - hc[2]];
  const l3 = Math.hypot(look[0], look[1], look[2]), t3 = Math.hypot(to3[0], to3[1], to3[2]);
  // a standing face (not turned up or down): how far the lens is above its line of sight (views from above on the top of
  // the head, 5.4); positive when the lens looks down on it
  const deg = (x: number) => (Math.asin(Math.max(-1, Math.min(1, x))) * 180) / Math.PI;
  const above = Math.abs(look[1]) <= 0.6 && l3 > 1e-6 && t3 > 1e-6 ? deg(to3[1] / t3) - deg(look[1] / l3) : undefined;
  const faceAway = Math.abs(look[1]) > 0.6 && l3 > 1e-6 && t3 > 1e-6 ? (Math.acos(Math.max(-1, Math.min(1, (look[0] * to3[0] + look[1] * to3[1] + look[2] * to3[2]) / (l3 * t3)))) * 180) / Math.PI : undefined;
  const dSubj = Math.hypot(hc[0] - eye[0], hc[1] - eye[1], hc[2] - eye[2]);
  let cover = 0, coverBy: string | null = null;
  const others: FrameMeasure['others'] = [];
  const onKey = new Set(keyActors(shot)), heroes = planHeroes(shot), refs = scaleRefs(shot), refParts = scaleRefParts(shot);
  for (const n of Object.keys(shot.actors)) {
    if (n === who || !actor(n)) continue;
    const ob = bodyBox(n);
    const ot = actor(n)!.parts!.Torso as CFrame;
    if (Math.hypot(ot[0] - eye[0], ot[1] - eye[1], ot[2] - eye[2]) < dSubj - 1.0 && ob[4]) {
      const w = Math.max(0, Math.min(1, ob[2]) - Math.max(0, ob[0])), h = Math.max(0, Math.min(1, ob[3]) - Math.max(0, ob[1]));
      if (w * h > cover) { cover = w * h; coverBy = n; }
    }
    others.push({ who: n, head: bareHead(n), zone: headBox(n), tag: tagBox(n), body: ob, key: onKey.has(n), hero: heroes.has(n), part: partFramed(shot, n), ref: refs.has(n), ...(refParts.get(n) ? { refPart: refParts.get(n)! } : {}) });
  }
  const texts = Object.fromEntries(state.labels.filter((l) => l.visible).map((l) => [l.id.replace(/^Tag_/, ''), l.text]));
  const u = state.t - shot.t0;
  const now = state.actors.find((a) => a.id === who)?.scale ?? cast[who].scale ?? 1;
  const growing = now < maxScale(shot, who, cast[who].scale ?? 1) - 1e-3;
  const knocked = knockedAt(shot, who, u);
  return { t: state.t, shot: Number(state.shot), who, head, zone, tag: tagBox(who), tagPart: tagPart(who), body, headH: head[3] - head[1], bodyH: body[3] - body[1], turn, faceAway, above, cover, coverBy, others, texts, growing, knocked, part: partFramed(shot, who) };
}

/**
 * The heroes of a plan (coordinator, 15 Nov: 57 of 81 plans unsolved, 5.1 in 44, mostly heads of the crowd): the camera's
 * subject (cam.on), its partner (cam.with) and the actors of the key word. Only theirs are the faces and the main action
 * Nikita's rule is about: 5.1 (the head in the zone), 5.3 (small), 5.5 (under the captions) judge them; the crowd and the
 * second plane are free of these and still must not cover a hero (5.4) nor pass through anyone (4.6).
 */
export function planHeroes(shot: ResolvedShot): Set<string> {
  const c = shot.cam as { on?: string; with?: string | string[] };
  const withs = Array.isArray(c.with) ? c.with : c.with ? [c.with] : [];
  const refs = scaleRefs(shot);
  return new Set([c.on, ...withs, ...keyActors(shot)].filter((x): x is string => !!x && (x === c.on || !refs.has(x))));
}
/**
 * The scale references of a plan (cam.scale_ref: a person of ordinary size the giant or the tiny one is read against,
 * coordinator 15 Nov: Schoolgirl in 2b): not a hero, so no face in the zone and no "small"; its own gates only (4.5):
 * the figure seen at least REF_RULES.seen of itself, its feet on the ground in the picture (the scale by the ground),
 * the captions over at most REF_RULES.captioned of the figure.
 */
export function scaleRefs(shot: ResolvedShot): Set<string> {
  return new Set(scaleRefParts(shot).keys());
}
/**
 * A scale reference may be a part of the body of an actor of ordinary size (coordinator 15 Nov, mom-shrinks 4, 5, 7 and 8:
 * the tiny mayor among the feet and the palm of the crouching schoolgirl reads at once): `"Schoolgirl.hand"`,
 * `"Kidinacap.foot"`. Then the part, not the figure, is judged (REF_RULES.part_seen of it seen, within part_near of the
 * tiny one's heights from it on the screen). The parts and the limbs of the rig they are on.
 */
export const REF_PARTS: Record<string, { limbs: string[]; end: 'low' | 'all' }> = {
  hand: { limbs: ['Left Arm', 'Right Arm'], end: 'low' }, palm: { limbs: ['Left Arm', 'Right Arm'], end: 'low' }, arm: { limbs: ['Left Arm', 'Right Arm'], end: 'all' },
  foot: { limbs: ['Left Leg', 'Right Leg'], end: 'low' }, shoe: { limbs: ['Left Leg', 'Right Leg'], end: 'low' }, leg: { limbs: ['Left Leg', 'Right Leg'], end: 'all' },
  head: { limbs: ['Head'], end: 'all' }, face: { limbs: ['Head'], end: 'all' },
};
/** the scale references of a plan, each with its part (null: the whole figure) */
export function scaleRefParts(shot: ResolvedShot): Map<string, string | null> {
  const r = (shot.cam as { scale_ref?: string | string[] }).scale_ref;
  const out = new Map<string, string | null>();
  for (const x of Array.isArray(r) ? r : r ? [r] : []) {
    const k = x.lastIndexOf('.');
    const part = k > 0 ? x.slice(k + 1).toLowerCase() : '';
    if (part && REF_PARTS[part]) out.set(x.slice(0, k), part); else out.set(x, null);
  }
  return out;
}
export const REF_RULES = { seen: 0.6, captioned: 1 / 3, part_seen: 0.3, part_near: 2 };
/** an actor the plan frames in part on purpose (actor.framed: 'waist' or 'legs', a giant's feet around a tiny hero): its
 *  head out of the frame is the shot, its head gates are silent */
export const partFramed = (shot: ResolvedShot, who: string): boolean => ['waist', 'legs'].includes(String((shot.actors[who] as { framed?: string } | undefined)?.framed ?? ''));

/** the flight of a hero knocked back by a blow (do knocked, ADR 0008: on its back in about 0.6 s): its small size is the
 *  event for KNOCK_WINDOW seconds from the blow, then it lies there and is judged as any hero */
export const KNOCK_WINDOW = 0.8;
export function knockedAt(shot: ResolvedShot, who: string, u: number): boolean {
  return (shot.actors[who]?.act ?? []).some((a) => { const x = a as { do?: string; t?: number }; return x.do === 'knocked' && (x.t ?? 0) <= u + 1e-6 && u <= (x.t ?? 0) + KNOCK_WINDOW; });
}

/**
 * The noise band of a geometric threshold (coordinator, 15 Nov: 4.6 at 0.36 against 0.35, 5.2 at 19% against 20%): a
 * measure within GEOM_BAND of its line past it is a note, beyond the band an error. `max`: the measure must not exceed
 * the line; `min`: must not fall under it. Returns null on the right side of the line, else the severity and how far past
 * the line it went as a share of the line.
 */
export const GEOM_BAND = 0.05;
export function pastLine(value: number, line: number, kind: 'max' | 'min', band = GEOM_BAND): { severity: 'error' | 'warning'; over: number } | null {
  if (!(line > 0)) return kind === 'max' ? (value > line ? { severity: 'error', over: Infinity } : null) : null;
  const over = kind === 'max' ? (value - line) / line : (line - value) / line;
  if (over <= 0) return null;
  return { severity: over <= band + 1e-9 ? 'warning' : 'error', over: +over.toFixed(4) };
}

/** a figure no taller than `small` of the frame is hidden when the caption band covers more than `covered` of it */
export const CAPTION_FIGURE = { small: 0.3, covered: 0.4 };

/** findings for one measure, worded like shots.py check (Russian, for the app) */
export function judge(m: FrameMeasure, shot: ResolvedShot, F: FrameRules): GateFinding[] {
  const out: GateFinding[] = [];
  const add = (requirement: string, text: string, severity: GateFinding['severity'] = 'error', over?: number) => out.push({ gate: 'frame', requirement, severity, shot: m.shot, t: +m.t.toFixed(3), text, ...(over !== undefined ? { over } : {}) });
  /** a geometric line with its noise band: a note within the band, an error past it */
  const line = (requirement: string, value: number, l: number, kind: 'max' | 'min', text: string) => { const p = pastLine(value, l, kind); if (p) add(requirement, text, p.severity, p.over); };
  const z = F.safe;
  const lim = shot.hero ? F.hero_head_max : F.head_max;
  // a subject framed in part on purpose (a giant by the legs): its head is not in the shot
  const face = !m.part;
  if (face && !m.head[4]) add('5.1', 'голова за камерой');
  if (face) line('5.2', m.headH, lim, 'max', `голова ${Math.round(m.headH * 100)}% кадра > ${Math.round(lim * 100)}%`);
  // an establishing wide shot up to establish_max_s may hold the head down to establish_head_min (12%, coordinator
  // 14 Nov), every other shot to head_min (15%); a scale shot shows size, not a face
  const minHead = shot.establish && shot.t1 - shot.t0 <= F.establish_max_s ? (F.establish_head_min ?? 0.12) : F.head_min;
  const smallIsEvent = m.growing || m.knocked;
  if (face && !shot.scale_shot && !smallIsEvent) line('5.3', m.headH, minHead, 'min', `мелко: голова ${Math.round(m.headH * 100)}% < ${Math.round(minHead * 100)}%`);
  if (F.body_min && !shot.establish && !smallIsEvent) line('5.2', m.bodyH, F.body_min, 'min', `герой мелко: ${Math.round(m.bodyH * 100)}% высоты кадра < ${Math.round(F.body_min * 100)}%`);
  const outside = (b: Box, name: string, severity: GateFinding['severity'] = 'error') => {
    const o: string[] = [];
    if (b[1] < z.top) o.push('сверху');
    if (b[3] > 1 - z.bottom) o.push('снизу');
    if (b[2] > 1 - z.right) o.push('справа');
    if (b[0] < z.left) o.push('слева');
    // how far past the zone's line, a share of the frame (the report judges a head out of the zone as a stretch: B20)
    const over = Math.max(z.top - b[1], b[3] - (1 - z.bottom), b[2] - (1 - z.right), z.left - b[0]);
    if (o.length) add(name.startsWith('ценник') ? '5.5' : '5.1', `${name} вне зоны (${o.join(', ')})`, severity, +over.toFixed(4));
  };
  if (face) outside(m.zone ?? m.head, 'голова');
  // the partner the plan names (cam.with) whole out of the frame (the experiment director-solved, 18a and 4a: the second
  // actor of the phrase left the frame or hid behind the hero; a head partly in the frame is judged with the others below)
  const withs = new Set(((c) => (Array.isArray(c) ? c : c ? [c] : []))((shot.cam as { with?: string | string[] }).with));
  for (const o of m.others) {
    if (!withs.has(o.who) || o.part || o.ref) continue;
    const b = o.zone ?? o.head;
    if (!b[4]) add('5.1', `лицо ${o.who} (cam.with) за камерой`);
    // how far past the edge of the frame (a stretch at the entry into the shot is a note, as for the heads: B20)
    else if (!(b[2] > 0 && b[0] < 1 && b[3] > 0 && b[1] < 1)) add('5.1', `лицо ${o.who} (cam.with) не в кадре`, 'error', +Math.max(-b[2], b[0] - 1, -b[3], b[1] - 1).toFixed(4));
  }
  if (m.tag) outside(m.tag, 'ценник');
  // the caption as drawn at this moment (ADR 0011), else the band of the rules (a whole-width stripe)
  const cb = F.caption_band;
  const cap: [number, number, number, number] | null = m.caption !== undefined ? m.caption : cb ? [0, cb[0], 1, cb[1]] : null;
  const meets = (b: Box) => !!cap && b[4] && b[3] > cap[1] && b[1] < cap[3] && b[2] > Math.max(0, cap[0]) && b[0] < Math.min(1, cap[2]);
  /** the share of a figure the caption covers (its box in the frame against the caption's) */
  const covered = (b: Box) => {
    if (!cap) return 0;
    const area = Math.max(1e-9, (b[2] - b[0]) * (b[3] - b[1]));
    return (Math.max(0, Math.min(b[2], cap[2]) - Math.max(b[0], cap[0])) * Math.max(0, Math.min(b[3], cap[3]) - Math.max(b[1], cap[1]))) / area;
  };
  for (const [name, b] of [['голова', face ? m.zone ?? m.head : null], ['ценник', m.tag]] as [string, Box | null][]) {
    if (b && meets(b)) add('5.5', `${name} под титром`);
  }
  // a key hero of the frame besides the camera subject (on the key word: the tiny one at the giant's feet, granny-loud
  // probe 0-2.5 s): the caption band covers neither the face nor, for a small figure, most of the figure
  if (cap && m.body[4] && !m.growing) {
    const h = m.body[3] - m.body[1], c = covered(m.body);
    if (h > 0 && h <= CAPTION_FIGURE.small && c > CAPTION_FIGURE.covered) add('5.5', `фигура героя под титром (${Math.round(c * 100)}%)`);
  }
  if (cap) for (const o of m.others) {
    if (!(o.hero ?? o.key) || o.part || o.ref) continue;
    const face = o.zone ?? o.head;
    if (face && meets(face)) { add('5.5', `лицо ${o.who} под титром`); continue; }
    const b = o.body;
    if (b && b[4] && b[2] > 0 && b[0] < 1) {
      const h = b[3] - b[1], c = covered(b);
      if (h > 0 && h <= CAPTION_FIGURE.small && c > CAPTION_FIGURE.covered) add('5.5', `фигура ${o.who} под титром (${Math.round(c * 100)}%)`);
    }
  }
  if (face) line('5.4', m.turn, F.turn_max, 'max', `отвернулся на ${Math.round(m.turn)}°`);
  if (face && m.faceAway !== undefined) line('5.4', m.faceAway, F.lying_face_max ?? 65, 'max', `лицо лежащего не видно: камера в ${Math.round(m.faceAway)}° от лица`);
  // from above only onto a face that looks up (a tiny one looking up at the giant over whose shoulder we look)
  if (face && m.above !== undefined) line('5.4', m.above, F.above_max ?? 35, 'max', `камера сверху на макушку: на ${Math.round(m.above)}° выше взгляда героя`);
  line('5.4', m.cover, F.cover_max, 'max', `${m.coverBy} перед героем закрывает ${Math.round(m.cover * 100)}% кадра`);
  const inframe = (b: Box | null) => !!b && b[4] && b[2] > 0 && b[0] < 1 && b[3] > 0 && b[1] < 1;
  // a scale reference: its figure seen, and the captions over a third of it at most (its feet: world 4.5)
  for (const o of m.others) {
    // a reference named by a part of its body is judged by the part (world gates), not by its figure
    if (!o.ref || o.refPart || !o.body || !o.body[4]) continue;
    const b = o.body, area = Math.max(1e-9, (b[2] - b[0]) * (b[3] - b[1]));
    const seen = (Math.max(0, Math.min(1, b[2]) - Math.max(0, b[0])) * Math.max(0, Math.min(1, b[3]) - Math.max(0, b[1]))) / area;
    line('4.5', seen, REF_RULES.seen, 'min', `ориентир масштаба ${o.who} виден на ${Math.round(seen * 100)}%, нужно от ${Math.round(REF_RULES.seen * 100)}%`);
    if (cap) { const c = covered(b); line('4.5', c, REF_RULES.captioned, 'max', `ориентир масштаба ${o.who} под титром на ${Math.round(c * 100)}%, можно до трети`); }
  }
  // the heads of the plan's other heroes in the zone; the crowd's heads may leave it (its price tags may not: Nikita's rule
  // keeps tags, signs, faces and the main action whole in the zone)
  for (const o of m.others) {
    // a head of the crowd at the edge is a note (the solver still prefers a frame that keeps it in), not a refusal
    if (!o.part && !o.ref && inframe(o.zone ?? o.head)) outside(o.zone ?? o.head, `голова ${o.who}${o.hero ?? true ? '' : ' (не герой плана)'}`, o.hero ?? true ? 'error' : 'warning');
    if (inframe(o.tag)) outside(o.tag as Box, `ценник ${o.who}`);
  }
  for (const [n, txt] of Object.entries(m.texts)) if (!txt || ['', 'Label'].includes(txt.trim())) add('5.5', `ценник ${n} без текста (${JSON.stringify(txt)})`);
  return out;
}

/** sample times of a shot as shots.py check takes them: start, end, the key word, and every step inside */
export function sampleTimes(s: ResolvedShot, step = 0.35, whole = false): number[] {
  const ts = [s.t0 + ((s.cam.whip_dur as number) ?? 0) + 0.04, s.t1 - 0.04];
  // the punch: just after it (the cut frame) and just before it (the last frame of the move it cuts from); the whole path
  // of the build's report takes the second punch cut's frames as well (the solver keeps its probes, B19)
  for (const p of whole ? [s.cam.punch_t, s.cam.punch2_t as number | undefined] : [s.cam.punch_t]) if (p !== undefined) { ts.push(s.t0 + p + 0.15); if (p > 0.1) ts.push(s.t0 + p - 0.03); }
  for (let k = 1; s.t0 + k * step < s.t1 - 0.1; k++) ts.push(s.t0 + k * step);
  const inside = ts.filter((t) => s.t0 < t && t < s.t1);
  return whole ? [...new Set(inside.map((t) => Math.round(t * 1e6) / 1e6))].sort((x, y) => x - y) : inside.map((t) => Math.round(t * 1000) / 1000);
}

export { mul, cf };
