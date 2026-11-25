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
export function reachTo(point: Vec3, side: Side, body: ReachBody, most = 55): Reach {
  // the shoulder after a lean of `a` degrees about the hips (forward is -z), in the frame of the upright torso
  const shoulderAt = (a: number): Vec3 => {
    const r = [body.shoulder[0] - body.hips[0], body.shoulder[1] - body.hips[1], body.shoulder[2] - body.hips[2]], c = Math.cos(rad(a)), s = Math.sin(rad(a));
    return [body.hips[0] + r[0], body.hips[1] + r[1] * c + r[2] * s, body.hips[2] - r[1] * s + r[2] * c];
  };
  const far = (a: number) => { const p = shoulderAt(a); return Math.hypot(point[0] - p[0], point[1] - p[1], point[2] - p[2]); };
  let lean = 0;
  // (a point behind the body is not leaned to: the body should have turned to it)
  if (far(0) > body.arm && point[2] < body.hips[2]) {
    let best = 0, least = far(0);
    for (let a = 2; a <= most + 1e-9; a += 2) { const f = far(a); if (f < least - 1e-9) { least = f; best = a; } if (f <= body.arm) { best = a; break; } }
    lean = best;
  }
  const sh = shoulderAt(lean), dist = far(lean);
  // the point in the frame of the leaned torso (the arm's angles are told in it)
  const c = Math.cos(rad(lean)), s = Math.sin(rad(lean));
  const w: Vec3 = [point[0] - sh[0], point[1] - sh[1], point[2] - sh[2]];
  const d: Vec3 = [w[0], w[1] * c - w[2] * s, w[1] * s + w[2] * c];
  const j = armAlong(d, side);
  // nearer than the arm: the elbow bends, the upper arm drops by half of it, so the hand stays on the line to the point
  const elbow = dist < body.arm ? deg(2 * Math.acos(clamp(dist / body.arm, 0, 1))) : 0;
  return { shoulder: [j[0] - elbow / 2, j[1], 0], elbow, lean, short: Math.max(0, dist - body.arm) };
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
