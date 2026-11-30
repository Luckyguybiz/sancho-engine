// A hand that goes to a thing (the action `reach` of a plan; the owner, 25 Nov 2026, the beach, part 5, shot 1: «они
// просто руками дёргают, хотя должны класть и взаимодействовать с предметами»; «если персонаж что-то делает, он должен
// это делать»). A staging used to show work by two poses in turn; here the body does it: the torso leans as far as
// the point needs, the arm turns at its shoulder to the point and bends at its elbow when the point is near, the hand
// stays on the point for a moment and goes back. Pure geometry in the torso's own frame (x right, y up, z back, as a
// body that looks to -Z); the engine gives the frames and mixes the result over the pose of the plan.
import type { Vec3 } from '@sancho/schema';
import type { Side } from './steps.ts';

type Joint3 = [number, number, number];
const deg = (r: number) => (r * 180) / Math.PI, rad = (d: number) => (d * Math.PI) / 180;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (x: number) => { const v = clamp(x, 0, 1); return v * v * (3 - 2 * v); };

/** The angles of a shoulder that point its arm along `d` (from the shoulder to the point, in the torso's frame): the
 *  joint of the engine turns an arm that hangs down by its first angle forward and by its second out to its own
 *  side (evaluate.ts, jointCF: Ry(z) Rx(x) Rz(±y)); no twist. */
export function armAlong(d: Vec3, side: Side): Joint3 {
  const n = Math.hypot(d[0], d[1], d[2]) || 1, x = d[0] / n, y = d[1] / n, z = d[2] / n;
  const out = deg(Math.asin(clamp(side === 'Right' ? x : -x, -1, 1)));
  // (straight out to the side the forward angle is free: none)
  const fwd = Math.abs(out) > 89.5 ? 0 : deg(Math.atan2(-z, -y));
  return [fwd, out, 0];
}
/** where the arm of a shoulder with the angles `j` points (the reverse of armAlong, for the tests and the checks) */
export function armDirection(j: Joint3, side: Side): Vec3 {
  const x = rad(j[0]), y = rad(side === 'Right' ? j[1] : -j[1]);
  return [Math.sin(y), -Math.cos(y) * Math.cos(x), -Math.cos(y) * Math.sin(x)];
}

export interface ReachBody {
  /** the shoulder's pivot in the torso's frame, the length of the arm from the pivot to the middle of the hand */
  shoulder: Vec3; arm: number;
  /** the hips (the point the torso leans about) in the torso's frame */
  hips: Vec3;
}
export interface Reach {
  /** the shoulder's angles and the bend of the elbow that put the hand on the point (or as near as the arm goes) */
  shoulder: Joint3; elbow: number;
  /** how far the torso leans forward for it, degrees, and how far the hand is left from the point, studs (0: on it) */
  lean: number; short: number;
}
/** The reach of one arm to a point in the frame of a torso that stands upright: the torso leans forward about its hips
 *  as little as brings the point into the arm's length (up to `most` degrees: a deep bow, short of the 60 degrees past
 *  which the engine takes a body for one that lies; a thing on the ground before the feet is out of a standing body's
 *  reach, the staging kneels to it), the arm points at the point from where its
 *  shoulder then is, and bends at the elbow when the point is nearer than the arm is long. */
/** the shoulder of a torso that leans `a` degrees forward about its hips, in the frame of the upright torso */
function shoulderAt(body: ReachBody, a: number): Vec3 {
  const r = [body.shoulder[0] - body.hips[0], body.shoulder[1] - body.hips[1], body.shoulder[2] - body.hips[2]], c = Math.cos(rad(a)), s = Math.sin(rad(a));
  return [body.hips[0] + r[0], body.hips[1] + r[1] * c + r[2] * s, body.hips[2] - r[1] * s + r[2] * c];
}
/** The lean (degrees, 0 to `most`) that brings a point into `len` of the shoulder: the least one, found to a hundredth
 *  of a degree, so a point that moves a little moves the lean a little (taken in whole steps, a body bowed in jolts).
 *  A point no lean reaches gets the lean that comes nearest. A point behind the hips is not leaned to. */
export function leanFor(point: Vec3, body: ReachBody, len: number, most = 55): number {
  const far = (a: number) => { const p = shoulderAt(body, a); return Math.hypot(point[0] - p[0], point[1] - p[1], point[2] - p[2]); };
  if (far(0) <= len || point[2] >= body.hips[2]) return 0;
  let best = 0, least = far(0), hit = -1;
  for (let a = 2; a <= most + 1e-9; a += 2) { const f = far(a); if (f < least - 1e-9) { least = f; best = a; } if (f <= len) { hit = a; break; } }
  if (hit < 0) {
    // out of reach at every lean: the nearest one, refined about the best step
    let lo = Math.max(0, best - 2), hi = Math.min(most, best + 2);
    for (let i = 0; i < 24; i++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (far(m1) < far(m2)) hi = m2; else lo = m1; }
    return (lo + hi) / 2;
  }
  let lo = hit - 2, hi = hit;
  for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (far(m) <= len) hi = m; else lo = m; }
  return hi;
}
/** The arm of a torso that leans `lean` degrees, pointed at a point (told in the frame of the upright torso): the
 *  shoulder's angles in the leaned torso's frame, the bend of the elbow when the point is nearer than `len`, and how
 *  far the point is past `len`. */
export function armFrom(point: Vec3, side: Side, body: ReachBody, lean: number, len: number): { shoulder: Joint3; elbow: number; short: number } {
  const sh = shoulderAt(body, lean), c = Math.cos(rad(lean)), s = Math.sin(rad(lean));
  const w: Vec3 = [point[0] - sh[0], point[1] - sh[1], point[2] - sh[2]], dist = Math.hypot(w[0], w[1], w[2]);
  // the point in the frame of the leaned torso (the arm's angles are told in it)
  const j = armAlong([w[0], w[1] * c - w[2] * s, w[1] * s + w[2] * c], side);
  // nearer than the arm: the elbow bends, the upper arm drops by half of it, so the hand stays on the line to the point
  const elbow = dist < len ? deg(2 * Math.acos(clamp(dist / len, 0, 1))) : 0;
  return { shoulder: [j[0] - elbow / 2, j[1], 0], elbow, short: Math.max(0, dist - len) };
}
export function reachTo(point: Vec3, side: Side, body: ReachBody, most = 55): Reach {
  const lean = leanFor(point, body, body.arm, most);
  return { ...armFrom(point, side, body, lean, body.arm), lean };
}

/** How much of a reach is on at the moment `u` of its shot: it begins at `t`, the hand is on the point after `go`
 *  seconds, stays `hold` and is back after `go` more (a smooth way there and back). */
export function reachWeight(u: number, t: number, go: number, hold: number): number {
  const x = u - t;
  if (x <= 0 || x >= 2 * go + hold) return 0;
  return x < go ? smooth(x / go) : x <= go + hold ? 1 : smooth((2 * go + hold - x) / go);
}
/** the moment the hand touches the point (an effect of the game and its sound belong here) */
export const reachTouch = (t: number, go: number): number => t + go;

// ---------------------------------------------------------------- a dig
// A shovel that goes into the sand (the act `dig`; the owner, 25 Nov 2026, on the frames of the beach x05, shot 5: «если
// они копают, очевидно лопаты должны в песок вставляться»). The end of the blade goes round a stroke: raised before
// the body, down into the ground, a push, up and out to the side with the sand, back. The arm is turned and bent so
// that the end of the tool it holds is on that way at every moment; the torso leans so far that the blade reaches its
// deepest point with the arm straight, and comes up a little as the blade does.

/** The end of a tool in the frame of the half of the arm that carries the hand: [down the arm from its middle, forward
 *  of it] (the tip of a tool held as the game holds it is in the arm's own plane of forward), and how far under the
 *  shoulder's pivot that half begins (the elbow). A bare hand: the end of the arm. */
export interface ToolEnd { tip: readonly [number, number]; elbow: number }
/** a stroke of a dig, in studs at the body's scale 1: how deep the blade goes, how far it is raised before the stroke
 *  and back to the body, how far it pushes on in the ground, how high and how far to the side of its hand it throws;
 *  and when in the stroke (0 to 1) it is deepest, has pushed, and throws */
export const DIG = { depth: 0.3, raise: 0.9, back: 0.5, push: 0.3, lift: 1.5, side: 1.1, plunge: 0.3, scoop: 0.46, toss: 0.72, squat: 0.24, far: 1.7, turn: 40 } as const;
/** a stroke every so many seconds, when the plan does not say */
export const DIG_EVERY = 0.9;

/** how long a hop on the spot lasts when the plan gives it no length. An act of a plan lasts 0.22 s unless said; for a
 *  hop that is three frames up and three down at 30 a second, and the legs read as twitching (the owner, 25 and 26 Nov
 *  2026: «дрожат колени», «дёргаются»; on the beach the staging made such hops longer by hand, 96 of them; the film of
 *  episode 1 has 165 hops without a length). */
export const HOP_DUR = 0.3;
/** The length of an act of a plan: its own, else 0.22 s; a hop alone (a lift with no way, no turn and no pose in the
 *  same act) is never shorter than HOP_DUR by default. */
export function actDur(act: object): number {
  const a = act as { dur?: unknown; lift?: unknown; walk?: unknown; move?: unknown; turn?: unknown; pose?: unknown; enter?: unknown };
  if (typeof a.dur === 'number') return a.dur;
  return typeof a.lift === 'number' && a.walk === undefined && a.move === undefined && a.turn === undefined && a.pose === undefined && a.enter === undefined ? HOP_DUR : 0.22;
}
const DIG_KEYS: readonly (readonly [number, Vec3])[] = [
  [0, [0, DIG.raise, -DIG.back]], [DIG.plunge, [0, -DIG.depth, 0]], [DIG.scoop, [0, -DIG.depth, DIG.push]],
  [DIG.toss, [DIG.side, DIG.lift, 0]], [1, [0, DIG.raise, -DIG.back]],
];
/** The end of the blade at the phase `p` (0 to 1) of a stroke, from the point of the dig on the ground: [to the side of
 *  the hand, up, forward from the body], studs times `k`. `toss`: where the sand is thrown instead of out to the side
 *  of the hand, in the same axes and in studs at scale 1 (digToss). */
export function digPath(p: number, k = 1, toss?: Vec3): Vec3 {
  const x = clamp(p, 0, 1);
  let i = 1;
  while (i < DIG_KEYS.length - 1 && x > DIG_KEYS[i][0]) i++;
  const key = (j: number): Vec3 => (toss && j === 3 ? toss : DIG_KEYS[j][1]);
  const p0 = DIG_KEYS[i - 1][0], a = key(i - 1), p1 = DIG_KEYS[i][0], b = key(i), w = smooth((x - p0) / (p1 - p0));
  return [(a[0] + (b[0] - a[0]) * w) * k, (a[1] + (b[1] - a[1]) * w) * k, (a[2] + (b[2] - a[2]) * w) * k];
}
/** Where the blade throws when the sand goes to a place (another heap, a bucket): over the way to it, no farther from
 *  the point of the dig than the arm takes a tool (DIG.far), a throw's height over the higher of the two. `to`: the
 *  place from the point of the dig, [to the side of the hand, up, forward], studs at scale 1. */
export function digToss(to: Vec3): Vec3 {
  const far = Math.hypot(to[0], to[2]), f = far > DIG.far ? DIG.far / far : 1;
  return [to[0] * f, DIG.lift + Math.max(0, to[1]), to[2] * f];
}
/** how much of the turn of the body to its throw is on at the phase `p`: none while the blade is in the ground, whole
 *  at the throw, none again as the blade comes back */
export const digTurn = (p: number): number => smooth((p - DIG.scoop) / (DIG.toss - DIG.scoop)) * (1 - smooth((p - DIG.toss - 0.06) / (1 - DIG.toss - 0.06)));
/** how much of the body's bow of a dig is taken off at the phase `p`: 0 while the blade is in the ground, 1 at the top */
export const digUp = (p: number): number => clamp((digPath(p)[1] + DIG.depth) / (DIG.lift + DIG.depth), 0, 1);
/** A dig at the moment `u` of its shot: how much of it is on (it comes over a quarter of a second and goes over a
 *  third after its last stroke), the stroke and the phase in it. `dur` is the whole dig, `every` a stroke. */
export function digAt(u: number, t: number, dur: number, every: number): { w: number; stroke: number; p: number } {
  const n = Math.max(1, Math.round(dur / every)), end = t + n * every;
  if (u < t || u >= end + 0.33) return { w: 0, stroke: 0, p: 0 };
  if (u >= end) return { w: 1 - smooth((u - end) / 0.33), stroke: n - 1, p: 1 };
  const x = (u - t) / every, stroke = Math.min(n - 1, Math.floor(x));
  return { w: smooth((u - t) / 0.25), stroke, p: x - stroke };
}
/** the moments of a dig of `dur` seconds from `t` with a stroke every `every`: when the blade is deepest in the ground
 *  and when the sand is thrown (the effects of the game and its sounds belong there) */
export function digMoments(t: number, dur: number, every: number): { plunge: number[]; toss: number[] } {
  const n = Math.max(1, Math.round(dur / every)), plunge: number[] = [], toss: number[] = [];
  for (let i = 0; i < n; i++) { plunge.push(t + (i + DIG.plunge) * every); toss.push(t + (i + DIG.toss) * every); }
  return { plunge, toss };
}
/** the end of the tool from the shoulder's pivot with the elbow bent `b` degrees: [down the upper arm, forward of it] */
function toolFrom(tool: ToolEnd, b: number): [number, number] {
  const c = Math.cos(rad(b)), s = Math.sin(rad(b));
  // (the engine bends the half of the arm that carries the hand forward about the arm's middle)
  return [tool.elbow + tool.tip[0] * c - tool.tip[1] * s, tool.tip[0] * s + tool.tip[1] * c];
}
/** how far the end of the tool is from the shoulder with the arm straight */
export const toolReach = (tool: ToolEnd): number => Math.hypot(...toolFrom(tool, 0));
/** The arm that puts the end of its tool on a point (told in the frame of the upright torso), in a torso that leans
 *  `lean` degrees: the shoulder's angles in the leaned torso's frame and the bend of the elbow (up to `most` degrees)
 *  that brings the end of the tool as near to the shoulder as the point is; `short`: how far the end is left from the
 *  point (a point out of the tool's reach, or nearer than the bent arm lets it come). */
export function toolTo(point: Vec3, side: Side, body: ReachBody, lean: number, tool: ToolEnd, most = 115): { shoulder: Joint3; elbow: number; short: number } {
  const sh = shoulderAt(body, lean), c = Math.cos(rad(lean)), s = Math.sin(rad(lean));
  const w0: Vec3 = [point[0] - sh[0], point[1] - sh[1], point[2] - sh[2]], dist = Math.hypot(w0[0], w0[1], w0[2]) || 1e-9;
  // the point in the frame of the leaned torso (the arm's angles are told in it)
  const w: Vec3 = [w0[0], w0[1] * c - w0[2] * s, w0[1] * s + w0[2] * c];
  const far = (b: number) => Math.hypot(...toolFrom(tool, b));
  // the elbow: the bend at which the end of the tool is as far from the shoulder as the point (it comes nearer as the
  // arm bends)
  let elbow = 0;
  if (dist < far(0)) {
    if (far(most) >= dist) elbow = most;
    else { let lo = 0, hi = most; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (far(m) > dist) lo = m; else hi = m; } elbow = (lo + hi) / 2; }
  }
  const [down, ahead] = toolFrom(tool, elbow), reach = Math.hypot(down, ahead);
  // the arm forward until the end of the tool is as far under the shoulder as the point, then round the shoulder to
  // the point's side (the joint's third angle: a turn of the whole arm about the torso's own up)
  const fwd = deg(Math.acos(clamp(-w[1] / dist, -1, 1)) - Math.atan2(ahead, down));
  const turn = Math.hypot(w[0], w[2]) < 1e-9 ? 0 : deg(Math.atan2(-w[0], -w[2]));
  return { shoulder: [fwd, 0, side === 'Right' ? turn : -turn], elbow, short: Math.abs(dist - reach) };
}
/** The bow of a body that digs at a point (in the frame of its upright torso): the least lean (from `least` to `most`
 *  degrees) at which the tool reaches the deepest and the farthest point of its stroke with the arm almost straight. */
export function digLean(point: Vec3, side: Side, body: ReachBody, tool: ToolEnd, k = 1, least = 20, most = 55): number {
  const sx = side === 'Right' ? 1 : -1, len = toolReach(tool) * 0.985;
  let lean = least;
  for (const p of [DIG.plunge, DIG.scoop]) { const v = digPath(p, k); lean = Math.max(lean, leanFor([point[0] + sx * v[0], point[1] + v[1], point[2] - v[2]], body, len, most)); }
  return lean;
}
