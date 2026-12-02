// Flight (the owner, 2 Dec 2026, video 10 at 8:27: the vampire «идёт по воздуху»: a body lifted by its place walked its
// steps in the air). An act `fly: [[x, z, h], ...]` with `dur`: the body goes along the way at the height h over its
// ground, smoothly gathering speed and settling, with no step of the legs; it leans into its way by its speed (more as
// it dives, less as it climbs), the arms forward, the legs together behind, the head up to see where it goes; slow, it
// hovers upright with the arms out. Pure: the way, the moment, nothing else.

export type FlyPoint = [number, number, number];
export interface FlyState {
  x: number; z: number; h: number;
  /** the heading of the way (degrees, 0 looks to -z as a place's yaw), or null where it goes straight up or down */
  yaw: number | null;
  /** how fast along the way and how fast up (studs a second; down is negative) */
  speed: number; climb: number;
  /** how much of the flight's look is on: it comes in over FLY_IN after the start and goes over FLY_OUT after the end */
  on: number;
}
export const FLY_IN = 0.2, FLY_OUT = 0.3;
/** the most a body that carries another in flight leans (degrees): its arms stay in their grip */
export const FLY_CARRY_LEAN = 12;

const smooth = (x: number) => { const v = Math.min(1, Math.max(0, x)); return v * v * (3 - 2 * v); };

/** where along a way of points a share `f` of its length is */
function along(path: readonly FlyPoint[], f: number): FlyPoint {
  if (path.length === 1) return path[0];
  const lens = path.slice(1).map((q, i) => Math.hypot(q[0] - path[i][0], q[1] - path[i][1], q[2] - path[i][2]));
  const total = lens.reduce((a, b) => a + b, 0);
  if (total < 1e-9) return path[path.length - 1];
  let left = Math.min(1, Math.max(0, f)) * total;
  for (let i = 0; i < lens.length; i++) {
    if (left <= lens[i] || i === lens.length - 1) {
      const k = lens[i] < 1e-9 ? 1 : Math.min(1, left / lens[i]), a = path[i], b = path[i + 1];
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    }
    left -= lens[i];
  }
  return path[path.length - 1];
}

/** the flight at the moment u (seconds of the shot) of an act that starts at t and lasts dur */
export function flyAt(path: readonly FlyPoint[], t: number, dur: number, u: number, ease = 'smooth'): FlyState {
  // (`out`: fast from the start and settling at the end, a dive to a landing; `in`: gathering speed, a take-off;
  // `linear`: even; else smooth at both ends)
  const shape = (x: number) => { const v = Math.min(1, Math.max(0, x)); return ease === 'linear' ? v : ease === 'out' ? 1 - (1 - v) * (1 - v) : ease === 'in' ? v * v : smooth(v); };
  const d = Math.max(dur, 0.05), f = (x: number) => shape((x - t) / d);
  const p = along(path, f(u)), dt = 1 / 60, q0 = along(path, f(u - dt)), q1 = along(path, f(u + dt));
  const vx = (q1[0] - q0[0]) / (2 * dt), vz = (q1[1] - q0[1]) / (2 * dt), vy = (q1[2] - q0[2]) / (2 * dt), hs = Math.hypot(vx, vz);
  const yaw = hs > 0.2 ? (Math.atan2(-vx, -vz) * 180) / Math.PI : null;
  const on = u < t ? 0 : u <= t + d ? smooth((u - t) / FLY_IN) : 1 - smooth((u - t - d) / FLY_OUT);
  return { x: p[0], z: p[1], h: p[2], yaw, speed: Math.hypot(hs, vy), climb: vy, on };
}

/** how far the body leans into its way (degrees forward): by its speed along the ground, more diving, less climbing,
 *  at most 75. A body that goes along leans at least FLY_LEAST, one that dives as it goes at least FLY_DIVE (the
 *  coordinator, 3 Dec 2026, the test minute: a slow dive came down standing with the arms half up); one that only goes
 *  up or down, or hangs, stays upright */
export const FLY_LEAST = 30, FLY_DIVE = 45;
export function flyLean(speed: number, climb: number): number {
  const along = Math.sqrt(Math.max(0, speed * speed - climb * climb));
  if (along < 1) return 0;
  let lean = Math.min(60, (along / 10) * 55) + Math.max(-20, Math.min(25, (-climb / 8) * 25));
  if (along >= 1.5) lean = Math.max(lean, climb < -0.5 ? FLY_DIVE : FLY_LEAST);
  return Math.max(0, Math.min(75, lean));
}

/** the joints of a falling body that flails (a moment `v` seconds into the fall): the arms up and wide, swinging fast
 *  against each other, the legs kicking, the head back a little */
export function flailJoints(v: number): { rshoulder: [number, number, number]; lshoulder: [number, number, number]; rhip: [number, number, number]; lhip: [number, number, number]; neck: [number, number, number] } {
  const a = Math.sin(v * 2 * Math.PI * 3.2), b = Math.sin(v * 2 * Math.PI * 2.6 + 1.1);
  return {
    rshoulder: [150 + 30 * a, 45 + 15 * b, 0], lshoulder: [150 - 30 * a, 45 - 15 * b, 0],
    rhip: [30 * b, 10, 0], lhip: [-30 * b, -10, 0], neck: [12, 0, 0],
  };
}

/** the joints of a body in flight at a lean (degrees): the arms forward along the way, a little apart, the legs
 *  together and a little behind, the head up to see ahead; at no lean, a hover: the arms down and a little out (not
 *  out to the sides: a T in a close shot, the coordinator, 3 Dec 2026) */
export function flyJoints(lean: number): { rshoulder: [number, number, number]; lshoulder: [number, number, number]; rhip: [number, number, number]; lhip: [number, number, number]; neck: [number, number, number]; torso: [number, number, number] } {
  const k = smooth((lean - 12) / 22);
  const arm = 100 + lean * 0.9, out = 16 * (1 - k) + 8 * k, up = 10 * (1 - k) + arm * k;
  return {
    rshoulder: [up, out, 0], lshoulder: [up, out, 0],
    rhip: [-6 - lean * 0.12, 0, 0], lhip: [-6 - lean * 0.12, 0, 0],
    neck: [-Math.min(55, lean * 0.7), 0, 0], torso: [0, 0, 0],
  };
}
