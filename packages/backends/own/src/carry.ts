// One hero holds another (the owner after video 10, 2 Dec 2026: «переноска с воздухом между героями»). The plans made a
// carry of two bodies lifted each on its own (JJ carries Mikey in the air: both rose by `lift`), with air between the
// hands and the body. The plan names it now on the held one, `held: { by: 'JJ', grip: 'under_arms' }`: every frame the
// held body is moved whole so that its point of the grip lies in the hands of who holds it; it goes, rises and flies
// with them. The poses stay the plan's (who holds: carry_front, carry_box, hold_item_forward; who is held: its own).
//   arms        on the forearms in front (a bride's carry, a child): the held body's hips on the middle of the fists
//   under_arms  lifted from behind under the arms (a flight up with someone): the held body's armpits at the fists
//   back        on the back (piggyback): the held body's chest against the holder's back
//   hand        by the hand (led, dragged): the held body's left fist in the holder's right fist
//   lift        lifted by both hands from above (a flight with someone below, a pull out of a pit): the held body's
//               two fists in the holder's two fists, it hangs under them (the held pose has its arms up). The big
//               heads of the game stand clear by themselves: the held one is lower
import { lookVector, position } from '@sancho/core';
import type { CFrame, R6Part, Vec3 } from '@sancho/schema';
import { fistBox } from './plan-checks.ts';
import type { Obb } from '@sancho/assets/blocky-solid';

export type Grip = 'arms' | 'under_arms' | 'back' | 'hand' | 'lift';
export const GRIPS: readonly Grip[] = ['arms', 'under_arms', 'back', 'hand', 'lift'];
type Half = Partial<Record<R6Part, Vec3>>;
type Body = { scale: number; parts?: Partial<Record<R6Part, CFrame>>; bend?: Partial<Record<R6Part, number>> } & Record<string, unknown>;

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mulv = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const mid = (a: Vec3, b: Vec3): Vec3 => mulv(add(a, b), 0.5);
/** the up axis of a turned part (the second column of its rotation) */
const upOf = (cf: CFrame): Vec3 => [cf[4], cf[7], cf[10]];

/** where the grip of `who` (the hands that hold) is in the world */
export function holdPoint(who: Body, half: Half, grip: Grip): Vec3 | null {
  const T = who.parts?.Torso, h = half.Torso;
  if (!T || !h) return null;
  if (grip === 'back') {
    // a stud of the held one's chest behind the holder's back, a little over the middle of its torso
    const back = mulv(lookVector(T), -1);
    return add(add(position(T), mulv(back, h[2] * who.scale)), mulv(upOf(T), h[1] * who.scale * 0.25));
  }
  const r = fistBox(who as never, half, 'Right'), l = fistBox(who as never, half, 'Left');
  if (!r) return null;
  if (grip === 'hand' || !l) return position(r.cf);
  return mid(position(r.cf), position(l.cf));
}

/** where the held body is gripped, in the world */
export function heldPoint(who: Body, half: Half, grip: Grip): Vec3 | null {
  const T = who.parts?.Torso, h = half.Torso;
  if (!T || !h) return null;
  const k = who.scale, up = upOf(T);
  if (grip === 'under_arms') return add(position(T), mulv(up, h[1] * k * 0.55));
  if (grip === 'arms') return add(position(T), mulv(up, -h[1] * k * 0.9));
  if (grip === 'lift') { const r = fistBox(who as never, half, 'Right'), l = fistBox(who as never, half, 'Left'); return r && l ? mid(position(r.cf), position(l.cf)) : r ? position(r.cf) : null; }
  if (grip === 'back') return add(position(T), mulv(lookVector(T), h[2] * k));
  const l = fistBox(who as never, half, 'Left');
  return l ? position(l.cf) : null;
}

/** how far the held body is moved this frame so its grip lies in the holder's (null: a body without parts) */
export function carryShift(holder: Body, holderHalf: Half, held: Body, heldHalf: Half, grip: Grip): Vec3 | null {
  const to = holdPoint(holder, holderHalf, grip), from = heldPoint(held, heldHalf, grip);
  if (!to || !from) return null;
  const d: [number, number, number] = [...sub(to, from)] as [number, number, number];
  // the held body never goes lower than the feet of who holds it (hands at the waist would put its legs in the
  // ground): the hands then stay under its grip, and the check `carry` names the air, a pose that holds higher cures it
  const fh = feetOf(holder, holderHalf), fd = feetOf(held, heldHalf);
  // a hand in a hand: the held fist under the holder's, touching, not in it (the check bodies named an arm in an arm,
  // the animator of video 10, 2 Dec 2026)
  if (grip === 'hand' || grip === 'lift') {
    const a = fistBox(holder as never, holderHalf, 'Right'), b = fistBox(held as never, heldHalf, 'Left');
    if (a && b) d[1] -= a.half[0] + b.half[0];
  }
  if (grip !== 'lift' && fh !== null && fd !== null && fd + d[1] < fh) d[1] = fh - fd;
  // the heads of the game are big (a head as wide as the torso, deeper than it): a grip by the hands or the torso put
  // the held one's head into the holder's (the animator of video 10, 2 Dec 2026: «Head JJ в Head MIKV до 1.2-1.5»).
  // The held body goes forward (in the arms, under the arms) or back (on the back) till the heads stand clear; where
  // the hands then do not reach its body, the check `carry` names the air (a pose that reaches farther cures it)
  if (grip !== 'hand' && grip !== 'lift') {
    const Hh = holder.parts?.Head, Hd = held.parts?.Head, hh = holderHalf.Head, hd = heldHalf.Head, T = holder.parts?.Torso;
    if (Hh && Hd && hh && hd && T) {
      const lv = lookVector(T), f: Vec3 = (() => { const l = Math.hypot(lv[0], lv[2]) || 1; return [lv[0] / l, 0, lv[2] / l]; })();
      const sign = grip === 'back' ? -1 : 1, rel = sub(add(position(Hd), d), position(Hh));
      const clearY = (hh[1] * holder.scale + hd[1] * held.scale) - Math.abs(rel[1]);
      // (a head turned to who speaks shows its corner: its reach on the ground is up to the half diagonal)
      const need = Math.hypot(hh[0], hh[2]) * holder.scale + Math.hypot(hd[0], hd[2]) * held.scale + HEAD_CLEAR;
      const sep = sign * (rel[0] * f[0] + rel[2] * f[2]);
      // (a holder much bigger than the held one, CLOSE_RATIO: the small head stands under the big one, and a little
      // overlap comes of the holder looking down at it, its head going down and forward. The held body goes down
      // till the heads clear when that is less than the way forward and its torso stays in the hands (the hands from
      // its hips up to the top of its chest, 1.8 of its half height): the golem of
      // video 5 holding the baby, 4 Dec 2026, put it 1.64 studs forward out of its hands for an overlap of 0.22)
      // (the drop is measured on the heads as turned: a head bent down to look stands taller than its box; the
      // bottom of the holder's head over the top of the held one's)
      const tallY = (c: CFrame, h: Vec3, k: number) => (Math.abs(c[6]) * h[0] + Math.abs(c[7]) * h[1] + Math.abs(c[8]) * h[2]) * k;
      const drop = tallY(Hh, hh, holder.scale) + tallY(Hd, hd, held.scale) - Math.abs(rel[1]) + HEAD_CLEAR;
      // (and only a held torso already in front of the holder's: a body dropped inside the holder's stays inside, the
      // way forward is the cure then)
      const Td = held.parts?.Torso, tt = holderHalf.Torso, td = heldHalf.Torso;
      const front = !!(Td && tt && td) && sign * ((Td[0] + d[0] - T[0]) * f[0] + (Td[2] + d[2] - T[2]) * f[2]) >= tt![2] * holder.scale + td![2] * held.scale - 1e-6;
      const small = grip !== 'back' && holder.scale >= held.scale * CLOSE_RATIO && rel[1] <= 0 && front;
      if (clearY > 0 && sep < need && small && drop < need - sep && drop <= (heldHalf.Torso?.[1] ?? 0) * held.scale * 1.8) d[1] -= drop;
      else if (clearY > 0 && sep < need) { d[0] += sign * f[0] * (need - sep); d[2] += sign * f[2] * (need - sep); }
    }
  }
  // lift: the held one hangs under the hands, and with the holder's arms down its head went into the holder's torso
  // or legs (the animator of video 10, 2 Dec 2026, b18, b19: «голова JJ в торсе Майки до 1,05 стада»). It hangs in
  // front of the holder's body, its head clear of the torso by its half diagonal; a pose that holds the arms down and
  // forward reaches it there, one with the arms down at the sides leaves the air the check `carry` names
  if (grip === 'lift') {
    const Hd = held.parts?.Head, hd = heldHalf.Head, T = holder.parts?.Torso, ht = holderHalf.Torso;
    if (Hd && hd && T && ht) {
      const lv = lookVector(T), l = Math.hypot(lv[0], lv[2]) || 1, f: Vec3 = [lv[0] / l, 0, lv[2] / l];
      const rel = sub(add(position(Hd), d), position(T));
      const need = ht[2] * holder.scale + Math.hypot(hd[0], hd[2]) * held.scale + HEAD_CLEAR;
      const sep = rel[0] * f[0] + rel[2] * f[2];
      if (sep < need) { d[0] += f[0] * (need - sep); d[2] += f[2] * (need - sep); }
    }
  }
  return d;
}
/** How much bigger the holder must be than the held one before its arms close in (a ratio of scales). A holder of the
 *  held one's size keeps the plan's pose exactly: the carries of videos 6-10 are all of one size and stay as drawn. */
export const CLOSE_RATIO = 1.15;
/** the largest turn of an arm about its shoulder that closes it in (radians, 45 degrees) */
export const CLOSE_MAX = Math.PI / 4;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** a CFrame turned by `ang` radians about the unit axis `u` through `pivot` (Rodrigues) */
function turnedAxis(c: CFrame, pivot: Vec3, u: Vec3, ang: number): CFrame {
  const co = Math.cos(ang), si = Math.sin(ang), t = 1 - co, [x, y, z] = u;
  const M: [Vec3, Vec3, Vec3] = [
    [t * x * x + co, t * x * y - si * z, t * x * z + si * y],
    [t * x * y + si * z, t * y * y + co, t * y * z - si * x],
    [t * x * z - si * y, t * y * z + si * x, t * z * z + co],
  ];
  const ap = (v: Vec3): Vec3 => [dot(M[0], v), dot(M[1], v), dot(M[2], v)];
  const p = add(pivot, ap(sub([c[0], c[1], c[2]], pivot)));
  const R = [[c[3], c[4], c[5]], [c[6], c[7], c[8]], [c[9], c[10], c[11]]];
  const out = [0, 1, 2].map((i) => [0, 1, 2].map((j) => M[i][0] * R[0][j] + M[i][1] * R[1][j] + M[i][2] * R[2][j]));
  return [...p, ...out[0], ...out[1], ...out[2]] as unknown as CFrame;
}
/** The holder's arms closed in on a narrower held body (the animator of video 5, 4 Dec 2026: the golem 1.45 holds the
 *  baby 0.6 on its palms, «ладони GOL в 1.0-1.3 стада от тела»; an adult with a baby 0.66-1.19). The fists of a pose stand
 *  as wide as the holder's shoulders, the held body is put between them and is narrower: air on both sides. Each arm
 *  turns about its shoulder till its fist touches the held torso's side (arms, under_arms) or stands over the held
 *  one's fist (lift), at most CLOSE_MAX. Only a holder bigger than the held one by CLOSE_RATIO: the others are the
 *  plan's pose as it was. Returns the holder's new parts, or null when nothing changes. */
export function closeArms(holder: Body, holderHalf: Half, held: Body, heldHalf: Half, grip: Grip): Body['parts'] | null {
  if (grip !== 'arms' && grip !== 'under_arms' && grip !== 'lift') return null;
  if (!(holder.scale >= held.scale * CLOSE_RATIO)) return null;
  const T = holder.parts?.Torso, ht = heldHalf.Torso;
  if (!T || !ht) return null;
  let want: number;
  if (grip === 'lift') {
    const a = fistBox(held as never, heldHalf, 'Right'), b = fistBox(held as never, heldHalf, 'Left');
    if (!a || !b) return null;
    { const d = sub(position(a.cf), position(b.cf)); want = Math.hypot(d[0], d[1], d[2]) / 2; }
  } else want = ht[0] * held.scale;
  const right: Vec3 = [T[3], T[6], T[9]], center = position(T);
  let parts = { ...holder.parts }, changed = false;
  for (const side of ['Right', 'Left'] as const) {
    const pn = `${side} Arm` as R6Part, h = holderHalf[pn];
    if (!parts[pn] || !h) continue;
    let used = 0;
    // (twice: a turn keeps the arm's length, so the first one lands near the side, the second on it)
    for (let i = 0; i < 2; i++) {
      const c = parts[pn]!, f = fistBox({ ...holder, parts } as never, holderHalf, side);
      if (!f) break;
      const fist = position(f.cf), lat = dot(sub(fist, center), right), sign = side === 'Right' ? 1 : -1;
      const over = sign * lat - (want + (grip === 'lift' ? 0 : f.half[0]));
      if (over <= 0.01) break;
      const pivot = add(position(c), mulv(upOf(c), (h[1] - h[0]) * holder.scale));
      const v = sub(fist, pivot), w = sub(sub(fist, mulv(right, sign * over)), pivot), ax = cross(v, w), n = Math.hypot(...ax);
      if (n < 1e-9) break;
      const ang = Math.min(Math.acos(Math.max(-1, Math.min(1, dot(v, w) / (Math.hypot(...v) * Math.hypot(...w))))), CLOSE_MAX - used);
      if (ang <= 1e-6) break;
      used += ang;
      changed = true;
      parts = { ...parts, [pn]: turnedAxis(c, pivot, mulv(ax, 1 / n), ang) };
    }
  }
  return changed ? parts : null;
}
/** the lowest point of the legs of a body (its feet), for a held body set on the ground */
export const feetY = (who: Body, half: Half): number | null => feetOf(who, half);
/** the room left between the two heads of a carry (studs) */
export const HEAD_CLEAR = 0.1;
/** the lowest point of a body's legs (the bottom of the lower leg box) */
function feetOf(who: Body, half: Half): number | null {
  let low: number | null = null;
  for (const leg of ['Right Leg', 'Left Leg'] as const) {
    const c = who.parts?.[leg], h = half[leg];
    if (!c || !h) continue;
    const k = who.scale, y = c[1] - (Math.abs(c[4]) * h[1] + Math.abs(c[3]) * h[0] + Math.abs(c[5]) * h[2]) * k;
    low = low === null ? y : Math.min(low, y);
  }
  return low;
}

/** The turn (radians, about the vertical) that sets the held body the holder's way before it is put in the grip: a
 *  body held at another heading than its holder's had its fists across the holder's and an arm in its torso (b18 of
 *  video 10, 2 Dec 2026: JJ at -90 degrees, Mikey at -61, «ладони MIKV в 0.80 стада»). In the arms, under the arms
 *  and on the back the held one faces the holder's way; lifted by the hands, the nearer of the holder's way and the
 *  opposite one; led by the hand, it keeps its own. */
export function alignTurn(holder: Body, held: Body, grip: Grip): number {
  const A = holder.parts?.Torso, B = held.parts?.Torso;
  if (!A || !B || grip === 'hand') return 0;
  const la = lookVector(A), lb = lookVector(B), ya = Math.atan2(la[0], la[2]), yb = Math.atan2(lb[0], lb[2]);
  const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
  const same = wrap(ya - yb);
  if (grip !== 'lift') return same;
  const opposite = wrap(ya + Math.PI - yb);
  return Math.abs(same) <= Math.abs(opposite) ? same : opposite;
}
/** a CFrame turned about the vertical through a pivot by `a` radians (its place and its rotation) */
export function turnedAbout(cf: CFrame, pivot: Vec3, a: number): CFrame {
  if (!a) return cf;
  const c = Math.cos(a), s = Math.sin(a), x = cf[0] - pivot[0], z = cf[2] - pivot[2];
  const r = cf.slice(3) as number[];
  // R' = Ry(a) R, rows of R are [r0 r1 r2], [r3 r4 r5], [r6 r7 r8]; Ry = [[c 0 s] [0 1 0] [-s 0 c]]
  const row = (i: number) => [r[i * 3], r[i * 3 + 1], r[i * 3 + 2]];
  const r0 = row(0), r1 = row(1), r2 = row(2);
  const n0 = r0.map((v, k) => c * v + s * r2[k]), n2 = r2.map((v, k) => -s * r0[k] + c * v);
  return [pivot[0] + c * x + s * z, cf[1], pivot[2] - s * x + c * z, ...n0, ...r1, ...n2] as unknown as CFrame;
}
/** a CFrame moved by a step */
export const moved = (cf: CFrame, d: Vec3): CFrame => [cf[0] + d[0], cf[1] + d[1], cf[2] + d[2], ...cf.slice(3)] as unknown as CFrame;

/** the distance of a point from a turned box (0 inside) */
export function boxGap(p: Vec3, box: Obb): number {
  const c = box.cf, d = sub(p, [c[0], c[1], c[2]]);
  // the box's axes are the columns of its rotation
  const ax: Vec3[] = [[c[3], c[6], c[9]], [c[4], c[7], c[10]], [c[5], c[8], c[11]]];
  let s = 0;
  for (let i = 0; i < 3; i++) { const q = d[0] * ax[i][0] + d[1] * ax[i][1] + d[2] * ax[i][2], o = Math.max(0, Math.abs(q) - box.half[i]); s += o * o; }
  return Math.sqrt(s);
}

/** the air between the hands that hold and the held body: the larger of the two fists' gaps to the held body's torso
 *  (studs), for the grips that hold with both hands; 0 for back and hand (the body itself is put there) */
export function carryGap(holder: Body, holderHalf: Half, held: Body, heldHalf: Half, grip: Grip): number | null {
  if (grip === 'back' || grip === 'hand') return 0;
  if (grip === 'lift') {
    // fist to fist: the held body's two fists in the holder's (it faces the holder's way or toward it: the nearer pairing)
    const gapOf = (cross: boolean) => {
      let worst = 0;
      for (const side of ['Right', 'Left'] as const) {
        const a = fistBox(holder as never, holderHalf, side), b = fistBox(held as never, heldHalf, cross === (side === 'Right') ? 'Left' : 'Right');
        if (a && b) { const p = position(a.cf), q = position(b.cf); worst = Math.max(worst, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) - a.half[0] - b.half[0]); }
      }
      return worst;
    };
    return Math.max(0, Math.min(gapOf(true), gapOf(false)));
  }
  const T = held.parts?.Torso, h = heldHalf.Torso;
  if (!T || !h) return null;
  const torso: Obb = { cf: T, half: mulv(h, held.scale) };
  let worst = 0;
  for (const side of ['Right', 'Left'] as const) {
    const f = fistBox(holder as never, holderHalf, side);
    if (f) worst = Math.max(worst, boxGap(position(f.cf), torso) - Math.max(f.half[0], f.half[2]));
  }
  return Math.max(0, worst);
}
