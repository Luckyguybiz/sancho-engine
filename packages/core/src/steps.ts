// Planted steps (ADR 0012, decision 27): a walk whose feet stand where they stepped. The way of a walk key is rounded
// at its corners, the body speeds up and brakes over a time of its own, turns on the spot with two small steps before
// it goes, and every foot is either planted at a point of the ground or swings to its next one; the legs reach their
// feet with a knee (two halves of equal length), the hips rise over the standing leg and sink between two steps. A run
// has a flight between the steps, a lean, bent elbows and a longer step. Pure: no time, no state, every frame from the
// key and the moment. Off unless the context asks (`steps`): the swing of ADR 0008 stays what it was.
import type { CFrame, Vec3 } from '@sancho/schema';
import { GAIT, type WalkKey } from './motion.ts';

export type Side = 'Right' | 'Left';
/** The legs of a body at its size: the length from the hip to the sole, half the distance between the hips, the half
 *  width and half depth of the sole. Studs. */
export interface Legs { len: number; hip: number; halfX: number; halfZ: number }

/** How the upper body goes with the steps, a gait at a time: the swing of the arms (degrees a side at the full stride
 *  of a walk long enough; a shorter step swings less), the lean of the torso and the bend of the elbows, degrees. */
/** `dip` (a run): how far the hips go down in the middle of a stance, a share of the leg's length; RUN_DIP unless said.
 *  The dip is the knee of the standing leg: 0.05 of the leg is a knee of 36 degrees, and a stance of a run is two or
 *  three frames long, so the knee is thrown for one frame at every step (the owner, 26 Nov 2026: «дёргаются коленки»;
 *  measured on eight scenes: every run). A look with `dip: 0` runs on a standing leg that is straight, as the cartoons
 *  made from skins do; the leg in the air bends as before. What it does not take away: the knee of the leg that leaves
 *  the ground, 40 to 50 degrees in the first frame of its swing and straight for the three frames of the flight after
 *  (the foot is lifted half a leg at once while the hips are at their lowest): that is the swing's own curve. */
/** `brake` (a run): degrees the body leans back over the last steps of its way, as a runner stops (the owner's test of
 *  2 Dec 2026: «вбегают в кадр и тормозят с наклоном назад»); `lookBack`: degrees the head turns over the shoulder about
 *  every six steps of a run (a chase: «оглядывается»). A look without them runs as before. */
export interface GaitLook { arms: number; lean: number; elbow: number; dip?: number; brake?: number; lookBack?: number }
/** The look of the steps: a walk and a run. The engine's own (DEFAULT_STEP_LOOK) is a natural gait; the cartoons made
 *  from skins swing straight arms wide and keep the body upright (REFERENCE_STEP_LOOK). */
export interface StepLook { walk: GaitLook; run: GaitLook }
export const DEFAULT_STEP_LOOK: StepLook = { walk: { arms: 20, lean: 4, elbow: 10 }, run: { arms: 38, lean: 14, elbow: 70 } };
/** measured on the reference cartoon (Takuto, «Dark JJ Sister Is Marrying JJ?!», 1:19.4-1:20.1, side view, 1080p): a
 *  step 0.27 s, the arms swing as far as the legs, about 34 degrees a side, straight, the body upright. A run is not in
 *  the measured frames: its arms swing wider and it leans a little, its elbows bend less than the engine's own. */
// (dip 0 since 30 Nov 2026: the run of the cartoons made from skins stands on a straight leg. With the engine's own
// dip the knee of the standing leg was thrown for one frame at every step of every run: the owner, 26 Nov 2026,
// «дёргаются коленки»; the rule knee named about twenty such frames on eight scenes, none a fault of the staging)
export const REFERENCE_STEP_LOOK: StepLook = { walk: { arms: 34, lean: 0, elbow: 0 }, run: { arms: 50, lean: 8, elbow: 30, dip: 0 } };

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => { const v = clamp01(x); return v * v * (3 - 2 * v); };
const deg = (r: number) => (r * 180) / Math.PI, rad = (d: number) => (d * Math.PI) / 180;
/** the short way round from one yaw to another, degrees */
const turnTo = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;
/** yaw 0 looks to -Z: the yaw of a direction (dx, dz) */
const yawOf = (d: readonly [number, number]) => deg(Math.atan2(-d[0], -d[1]));
/** the direction a yaw looks to, and the right hand of it */
const dirOf = (yaw: number): [number, number] => [-Math.sin(rad(yaw)), -Math.cos(rad(yaw))];
const rightOf = (d: readonly [number, number]): [number, number] => [-d[1], d[0]];

// ---------------------------------------------------------------- the way

interface Piece { len: number; from: [number, number]; dir: [number, number]; arc?: { c: [number, number]; r: number; a0: number; sweep: number } }
/** A way over the ground: straight pieces joined by arcs. */
export interface Route { pieces: Piece[]; len: number }

/** The way through points with its corners rounded by arcs of `radius` (less where the pieces are short). */
export function roundRoute(pts: readonly (readonly [number, number])[], radius: number): Route {
  const p = pts.filter((q, i) => i === 0 || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 1e-6).map((q) => [q[0], q[1]] as [number, number]);
  const pieces: Piece[] = [];
  let at = p[0] ?? [0, 0];
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i], l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), d1: [number, number] = [(b[0] - a[0]) / l1, (b[1] - a[1]) / l1];
    let end = b, arc: Piece | null = null;
    if (i + 1 < p.length) {
      const c = p[i + 1], l2 = Math.hypot(c[0] - b[0], c[1] - b[1]), d2: [number, number] = [(c[0] - b[0]) / l2, (c[1] - b[1]) / l2];
      const cross = d1[0] * d2[1] - d1[1] * d2[0], theta = Math.acos(Math.min(1, Math.max(-1, d1[0] * d2[0] + d1[1] * d2[1])));
      if (theta > rad(3)) {
        const tan = Math.tan(Math.min(theta, rad(176)) / 2), t = Math.min(radius * tan, 0.45 * l1, 0.45 * l2), r = t / tan, sgn = cross >= 0 ? 1 : -1;
        const p1: [number, number] = [b[0] - d1[0] * t, b[1] - d1[1] * t];
        const cen: [number, number] = [p1[0] - d1[1] * r * sgn, p1[1] + d1[0] * r * sgn];
        end = p1;
        arc = { len: r * theta, from: p1, dir: d1, arc: { c: cen, r, a0: Math.atan2(p1[1] - cen[1], p1[0] - cen[0]), sweep: sgn * theta } };
      }
    }
    const len = Math.hypot(end[0] - at[0], end[1] - at[1]);
    if (len > 1e-9) pieces.push({ len, from: at, dir: d1 });
    at = end;
    if (arc) {
      pieces.push(arc);
      const q = arc.arc!, a1 = q.a0 + q.sweep;
      at = [q.c[0] + q.r * Math.cos(a1), q.c[1] + q.r * Math.sin(a1)];
    }
  }
  return { pieces, len: pieces.reduce((s, q) => s + q.len, 0) };
}

/** The point of a way at a distance along it and the direction it goes there. */
export function routeAt(route: Route, d: number): { x: number; z: number; dir: [number, number] } {
  let left = Math.min(Math.max(0, d), route.len);
  for (const [i, q] of route.pieces.entries()) {
    if (left > q.len && i + 1 < route.pieces.length) { left -= q.len; continue; }
    const f = Math.min(left, q.len);
    if (!q.arc) return { x: q.from[0] + q.dir[0] * f, z: q.from[1] + q.dir[1] * f, dir: q.dir };
    const a = q.arc.a0 + q.arc.sweep * (f / q.len), s = Math.sign(q.arc.sweep);
    return { x: q.arc.c[0] + q.arc.r * Math.cos(a), z: q.arc.c[1] + q.arc.r * Math.sin(a), dir: [-Math.sin(a) * s, Math.cos(a) * s] };
  }
  return { x: 0, z: 0, dir: [0, -1] };
}

// ---------------------------------------------------------------- the walk of a key

/** a place where a foot stands: where, at what distance of the way that is, from what distance of the body's way the
 *  foot stands there, at what distance it lifts */
interface Plant { at: [number, number]; s: number; land: number; lift: number }
interface StepWalk {
  route: Route; run: boolean; legs: Legs;
  /** seconds of the turn on the spot before the way, of the way, of the turn after it */
  turnIn: number; way: number; turnOut: number;
  yaw0: number; yawIn: number; yawEnd: number; yawOut: number;
  /** the shares of the way's time the body speeds up and brakes over */
  up: number; down: number;
  /** the length of a step, how far before the body a foot lands and how far behind it lifts */
  step: number; a: number; b: number; count: number;
  first: Side; plants: Record<Side, Plant[]>;
}

/** How far the hips come down, in leg lengths: in a walk as the weight comes onto the front foot (its knee gives a
 *  little), in a run in the middle of the stance (the knee bends about thirty five degrees). */
const WALK_DIP = 0.035, RUN_DIP = 0.05;
/** The height of the hips over a foot that stands `d` before or behind them on a straight leg. The sole is a
 *  rectangle and the leg has no ankle: a leg that leans stands on the edge of its sole (the heel in front, the toe
 *  behind), so the middle of the sole is `soleUp` over the ground and the hips sink less than an arc would take them. */
export const soleUp = (d: number, legs: Legs) => legs.halfZ * Math.min(0.7, Math.abs(d) / legs.len);
const hipOver = (d: number, legs: Legs) => Math.sqrt(Math.max(0.01, legs.len ** 2 - Math.min(Math.abs(d), 0.95 * legs.len) ** 2)) + soleUp(d, legs);
/** steps a second by the speed in leg lengths a second */
const cadence = (run: boolean, v: number) => (run ? 3.0 + 0.16 * v : 2.4 + 0.375 * v);

function planWalk(from: readonly [number, number, number], key: WalkKey, size: number, legs: Legs): StepWalk | null {
  const enter = (key as WalkKey & { enter?: boolean }).enter;
  const pts: [number, number][] = enter ? key.path : [[from[0], from[1]], ...key.path];
  const speed = GAIT[key.gait].speed * size;
  const route = roundRoute(pts, key.gait === 'run' ? 2.6 * size : 1.6 * size);
  const L = route.len;
  if (L < 1e-6) return null;
  const total = key.dur ?? L / speed;
  const yawIn = yawOf(routeAt(route, 0).dir), yawEnd = yawOf(routeAt(route, L).dir);
  const yaw0 = enter ? yawIn : from[2], dIn = turnTo(yaw0, yawIn);
  // a turn of more than a few degrees is made on the spot first, with two small steps: faster than 540 degrees a second
  // nobody turns
  const turnIn = Math.abs(dIn) > 8 ? Math.min(0.33, Math.max(0.12, Math.abs(dIn) / 540), 0.4 * total) : 0;
  const way = total - turnIn;
  const dOut = enter ? turnTo(yawEnd, from[2]) : 0;
  const turnOut = Math.abs(dOut) > 8 ? Math.min(0.33, Math.max(0.12, Math.abs(dOut) / 540)) : 0;
  const run0 = key.gait === 'run';
  const up = Math.min(run0 ? 0.2 : 0.28, 0.3 * way) / way, down = Math.min(run0 ? 0.26 : 0.3, 0.35 * way) / way;
  const cruise = L / way / (1 - up / 2 - down / 2);
  // a walk too fast for feet that never leave the ground is run
  const run = run0 || cruise / cadence(false, cruise / legs.len) > 1.35 * legs.len;
  const count = Math.max(1, Math.round(L / (cruise / cadence(run, cruise / legs.len))));
  const step = L / count;
  // a walk passes the weight from one foot to the other half way between them: the front foot comes down a moment
  // before, the back one leaves the ground as the weight goes (on its toe's edge it could only fold)
  const ahead = run ? Math.min(0.38 * legs.len, 0.4 * step) : step * 0.54, behind = run ? ahead : step * 0.5;
  const first: Side = dIn > 0 ? 'Left' : 'Right', second: Side = first === 'Right' ? 'Left' : 'Right';
  const sideOf = (s: Side) => (s === 'Right' ? 1 : -1) * legs.hip;
  const home = (d: number, s: Side): [number, number] => { const q = routeAt(route, d), r = rightOf(q.dir); return [q.x + r[0] * sideOf(s), q.z + r[1] * sideOf(s)]; };
  const startYaw = turnIn ? yawIn : yaw0, r0 = rightOf(dirOf(startYaw)), p0 = routeAt(route, 0);
  const plants: Record<Side, Plant[]> = {
    [first]: [{ at: [p0.x + r0[0] * sideOf(first), p0.z + r0[1] * sideOf(first)], s: 0, land: -Infinity, lift: 0 }],
    [second]: [{ at: [p0.x + r0[0] * sideOf(second), p0.z + r0[1] * sideOf(second)], s: 0, land: -Infinity, lift: behind }],
  } as Record<Side, Plant[]>;
  for (let k = 1; k <= count; k++) {
    const s = k % 2 ? first : second;
    plants[s].push({ at: home(k * step, s), s: k * step, land: k * step - ahead, lift: k < count ? k * step + behind : Infinity });
  }
  // the other foot comes beside the last step as the body stops
  const closing = count % 2 ? second : first, list = plants[closing];
  list[list.length - 1].lift = (count - 1) * step + behind;
  list.push({ at: home(L, closing), s: L, land: L, lift: Infinity });
  return { route, run, legs, turnIn, way, turnOut, yaw0, yawIn, yawEnd, yawOut: enter ? from[2] : yawEnd, up, down, step, a: ahead, b: behind, count, first, plants };
}

/** how a foot goes from one place to the next over the share p of its swing: it leaves the ground and comes down
 *  onto it before and after it moves over it */
const carry = (p: number) => smooth((p - 0.1) / 0.8);

/** A foot of a moment: where the middle of its sole is over the ground (x, z) and how high (`up`, studs); `clear` is
 *  how high its lowest edge is to be at least (a foot in the air folds at the knee, its toe hangs lower than its middle). */
export interface Foot { x: number; z: number; up: number; clear: number; planted: boolean }
export interface StepState {
  x: number; z: number; yaw: number;
  /** is the key at work at this moment (from its word to the end of its last turn) */
  active: boolean;
  /** a turn on the spot (turnOnSpot): its hips stand as a standing body's, not as a walk's */
  spot?: boolean;
  /** how far the hips are from their standing height (down is less than zero), studs */
  lift: number;
  feet: Record<Side, Foot>;
  /** what the walk adds to the pose: the swing of the arms (the shoulder forward, degrees a side), the lean of the
   *  torso, the bend of the elbows; `go` is how much of the gait is on (0 standing, 1 in full stride) */
  swing: Record<Side, number>; lean: number; elbow: number; go: number; run: boolean;
  /** the turn of the head over the shoulder (degrees, GaitLook.lookBack) */
  look?: number;
  /** the distance gone and the whole way, studs */
  dist: number; length: number;
}

/** The body and the feet of an actor that walks by a key, x seconds after its word. `from` is its place and facing
 *  before the walk, `size` its scale. Null: the key moves nobody (no way). */
export function stepsAt(x: number, from: readonly [number, number, number], key: WalkKey, size: number, legs: Legs, look: StepLook = DEFAULT_STEP_LOOK): StepState | null {
  const w = planWalk(from, key, size, legs);
  if (!w) return null;
  const enter = (key as WalkKey & { enter?: boolean }).enter, L = w.route.len, Lg = legs.len;
  const stands = (at: { x: number; z: number }, yaw: number): StepState => ({ ...standing(at.x, at.z, yaw, legs), run: w.run, length: L });
  const start = routeAt(w.route, 0), end = routeAt(w.route, L);
  if (x < 0) return enter ? stands(start, w.yawIn) : stands({ x: from[0], z: from[1] }, from[2]);
  const second: Side = w.first === 'Right' ? 'Left' : 'Right';
  const pivot = (at: { x: number; z: number }, yawA: number, yawB: number, f: number): StepState => ({ ...turnOnSpot(at.x, at.z, yawA, turnTo(yawA, yawB), f, legs), run: w.run, length: L });
  if (x < w.turnIn) return pivot(start, w.yaw0, w.yawIn, x / w.turnIn);
  const t = x - w.turnIn;
  if (t >= w.way) {
    const after = t - w.way;
    if (w.turnOut && after < w.turnOut) return pivot(end, w.yawEnd, w.yawOut, after / w.turnOut);
    return stands(end, w.yawOut);
  }
  // the way: the distance is the integral of a trapezoid of speed
  const f = t / w.way, up = w.up, down = w.down, vmax = 1 / (1 - up / 2 - down / 2);
  const s = L * (f < up ? (vmax * f * f) / (2 * up) : f < 1 - down ? vmax * (up / 2 + (f - up)) : 1 - (vmax * (1 - f) ** 2) / (2 * down));
  const here = routeAt(w.route, s);
  let yaw = yawOf(here.dir);
  // a small difference between the facing and the way is taken up in the first steps
  if (!w.turnIn) yaw += turnTo(yaw, w.yaw0) * (1 - smooth(t / 0.18)) * (Math.abs(turnTo(w.yawIn, w.yaw0)) <= 8 ? 1 : 0);
  const high = Lg * (w.run ? 0.5 : 0.16);
  const feet = {} as Record<Side, Foot>;
  for (const side of ['Right', 'Left'] as const) {
    const list = w.plants[side];
    let j = 0;
    while (j + 1 < list.length && s >= list[j + 1].land) j++;
    const now = list[j], next = list[j + 1];
    if (!next || s < now.lift) { feet[side] = { x: now.at[0], z: now.at[1], up: 0, clear: 0, planted: true }; continue; }
    const p = clamp01((s - now.lift) / Math.max(1e-9, next.land - now.lift)), e = carry(p);
    const far = Math.hypot(next.at[0] - now.at[0], next.at[1] - now.at[1]) / (2 * w.step);
    // a run folds the leg early (the heel goes up behind), a walk lifts the foot in the middle of the swing
    const shape = Math.sin(Math.PI * (w.run ? p ** 0.75 : p));
    // it leaves the ground from the edge it stood on and comes down onto the edge it will stand on
    const edge = soleUp(now.lift - now.s, legs) * (1 - smooth(p / 0.35)) + soleUp(next.s - next.land, legs) * smooth((p - 0.65) / 0.35);
    const clear = high * shape * Math.sqrt(Math.min(1, far));
    feet[side] = { x: now.at[0] + (next.at[0] - now.at[0]) * e, z: now.at[1] + (next.at[1] - now.at[1]) * e, up: clear + edge, clear, planted: false };
  }
  // the hips: over the standing leg, which is straight but for the moment the weight comes onto it; in a run down in
  // the middle of the stance and up through the flight
  const k = Math.min(w.count, Math.max(0, Math.round(s / w.step))), xk = s - k * w.step;
  let hip: number;
  if (!w.run) {
    // xk < 0: the foot of this step is still ahead, the weight is coming onto it
    hip = hipOver(xk, legs) - (xk < 0 ? WALK_DIP * Lg * Math.sin((Math.PI * -xk) / (w.step / 2)) ** 2 : 0);
  } else {
    // the first and the last stance are the standing start and stop: no dip there
    const dip = k > 0 && k < w.count ? (look.run.dip ?? RUN_DIP) * Lg : 0;
    const stance = (d: number) => hipOver(d, legs) - dip * (1 - Math.min(1, (d / w.a) ** 2)) ** 2;
    if (Math.abs(xk) <= w.a) hip = stance(xk);
    else {
      // in the air between the step behind and the step ahead
      const k0 = xk > 0 ? k : k - 1, s0 = k0 * w.step + w.a, flight = w.step - 2 * w.a, p = clamp01((s - s0) / Math.max(1e-9, flight));
      hip = stance(w.a) + 0.11 * flight * 4 * p * (1 - p);
    }
  }
  const go = smooth(s / (0.35 * w.step)) * smooth((L - s) / (0.35 * w.step));
  const lift = hip - Lg;
  // the arms against the legs: the arm of a side is forward when its foot is behind
  const i = Math.min(w.count - 1, Math.max(0, Math.floor(s / w.step))), q = Math.sin((Math.PI * (s - i * w.step)) / w.step) * (i % 2 ? -1 : 1) * go;
  const g = w.run ? look.run : look.walk;
  const amp = w.run ? g.arms : g.arms * Math.min(1, w.step / (0.9 * Lg));
  const swing = { [w.first]: -amp * q, [second]: amp * q } as Record<Side, number>;
  // (a run that stops leans back over its last steps; one that goes on looks back now and then)
  const xb = w.run && g.brake ? 1 - (L - s) / (3 * w.step) : -1, bs = xb > 0 ? Math.sin(Math.PI * Math.min(1, xb) * 0.9) : 0, brake = bs * (g.brake ?? 0);
  const cyc = (s / (6 * w.step)) % 1, back = w.run && g.lookBack && L - s > 2 * w.step && cyc > 0.45 && cyc < 0.8 ? Math.sin((Math.PI * (cyc - 0.45)) / 0.35) * g.lookBack * go : 0;
  return { x: here.x, z: here.z, yaw, active: true, lift, feet, swing, lean: g.lean * go * (1 - bs) - brake, elbow: g.elbow * go, go, run: w.run, dist: s, length: L, ...(back ? { look: back } : {}) };
}

/** A turn on the spot with two small steps: the foot of the side it turns to goes to its new place over the first half
 *  of the turn, the other over the second half, each from where it stood. `by` is the turn in degrees (more than zero
 *  to the left), f its share done. */
/** Is a turn on the spot (`turn` degrees over `dur` seconds) made with steps? At least 20 degrees, at most 120, and no
 *  faster than 0.7 s (two steps of a third of a second). A faster one turns on its feet, as a body does in the game: its
 *  feet swivel under it (the plan check does not count them as feet that slide). */
export function turnSteps(turn: number, dur: number): boolean {
  const by = Math.abs(turn);
  return by >= 20 && by <= 120 && dur >= 0.7;
}
/** Is the actor turning on its feet (a turn too fast for steps, see turnSteps) at the moment `u` of its shot? */
export function swivels(act: readonly { t?: number; turn?: unknown; dur?: unknown }[] | undefined, u: number): boolean {
  return (act ?? []).some((a) => typeof a.turn === 'number' && Math.abs(a.turn) >= 20 && u >= (a.t ?? 0) && u <= (a.t ?? 0) + ((a.dur as number) ?? 0.22) + 1e-6 && !turnSteps(a.turn, (a.dur as number) ?? 0.22));
}

export function turnOnSpot(x: number, z: number, yaw: number, by: number, f: number, legs: Legs, up0 = 0, gentle = false): StepState {
  const st = standing(x, z, yaw + by * smooth(f), legs, up0), a = standing(x, z, yaw, legs), b = standing(x, z, yaw + by, legs);
  // `gentle` (a turn on the spot of a plan, evaluate.ts): a shuffle, not a march: the foot clears the ground by a few
  // hundredths of the leg (0.3 stud of before was a knee of 60 degrees in a step of a quarter of a second); a turn too
  // fast for steps is not stepped at all. The turn before a walk's way keeps its own steps (its feet measured as not
  // sliding in the films)
  const high = legs.len * (gentle ? 0.05 + 0.05 * Math.min(1, Math.abs(by) / 90) : 0.05 + 0.1 * Math.min(1, Math.abs(by) / 90));
  const lead: Side = by > 0 ? 'Left' : 'Right', trail: Side = lead === 'Right' ? 'Left' : 'Right';
  for (const [s, p] of [[lead, clamp01(f * 2)], [trail, clamp01(f * 2 - 1)]] as [Side, number][]) {
    // (the foot goes across only while it is well off the ground, the middle of the step: it does not drag)
    const e = gentle ? smooth((p - 0.35) / 0.3) : carry(p);
    // (sin² and not sin: the foot leaves the ground and lands with no speed, so the knee starts and ends its bend
    // gently; sin put a third of the height into the first frame of a step)
    const up = high * (gentle ? Math.sin(Math.PI * p) ** 2 : Math.sin(Math.PI * p)) + up0;
    st.feet[s] = { x: a.feet[s].x + (b.feet[s].x - a.feet[s].x) * e, z: a.feet[s].z + (b.feet[s].z - a.feet[s].z) * e, up, clear: up, planted: p <= 0 || p >= 1 };
  }
  st.active = true;
  if (gentle) st.spot = true;
  return st;
}

/** An actor that stands: its feet under its hips where its place faces, `up` over the ground (a hop). The torso may
 *  turn and lean over them (a look to the lens, a bow): the feet stay where they stand. */
export function standing(x: number, z: number, yaw: number, legs: Legs, up = 0): StepState {
  const r = rightOf(dirOf(yaw));
  const foot = (s: Side): Foot => ({ x: x + r[0] * (s === 'Right' ? 1 : -1) * legs.hip, z: z + r[1] * (s === 'Right' ? 1 : -1) * legs.hip, up, clear: up, planted: up <= 0 });
  return { x, z, yaw, active: false, lift: 0, feet: { Right: foot('Right'), Left: foot('Left') }, swing: { Right: 0, Left: 0 }, lean: 0, elbow: 0, go: 0, run: false, dist: 0, length: 0 };
}

// ---------------------------------------------------------------- a leg to its foot

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const n = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };

/** A leg of two equal halves from its hip to its sole: the frame of the leg (its middle, the knee, is the origin; its
 *  upper half lies along +Y to the hip) and how far the knee is bent, degrees. The knee points where the body looks.
 *  A sole farther than the leg is long is reached as far as the leg goes. */
export function legTo(hip: Vec3, sole: Vec3, forward: Vec3, length: number): { cf: CFrame; bend: number } {
  let v = sub(sole, hip);
  const d = Math.min(length, Math.max(length * 0.08, Math.hypot(v[0], v[1], v[2])));
  v = unit(v);
  let n = sub(forward, [v[0] * dot(forward, v), v[1] * dot(forward, v), v[2] * dot(forward, v)]);
  if (Math.hypot(n[0], n[1], n[2]) < 1e-6) n = sub([0, 1, 0], [v[0] * v[1], v[1] * v[1], v[2] * v[1]]);
  n = unit(n);
  const half = Math.acos(Math.min(1, d / length)), c = Math.cos(half), s = Math.sin(half);
  const thigh: Vec3 = [v[0] * c + n[0] * s, v[1] * c + n[1] * s, v[2] * c + n[2] * s];
  const knee: Vec3 = [hip[0] + thigh[0] * length / 2, hip[1] + thigh[1] * length / 2, hip[2] + thigh[2] * length / 2];
  const right = cross(v, n), up: Vec3 = [-thigh[0], -thigh[1], -thigh[2]], back = cross(right, up);
  return { cf: [knee[0], knee[1], knee[2], right[0], up[0], back[0], right[1], up[1], back[1], right[2], up[2], back[2]], bend: deg(2 * half) };
}
