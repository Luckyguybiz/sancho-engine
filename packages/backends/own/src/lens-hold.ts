// A standing lens (the plan's `lens: 'hold'`, the stager's default since 1 Dec 2026). The owner on the draft of video 9
// (0:51, a wide shot of the sister): «Вот это закрепление камеры мне вообще не нравится». The lens was framed on the
// hero's head every frame and also pushed and orbited, so the hero stood in the middle of the frame and the world swam
// round her. Now the lens stands where the shot begins: the hero moves in the frame, and when the hero walks off, the
// lens only turns after the hero, smoothly and a little late. A push the beat names still comes nearer (slowly).
import type { Vec3 } from '@sancho/schema';

/** how far (studs, on the ground) the hero goes from where the shot began before the lens starts to turn after it */
export const HOLD_DEAD = 1.5;
/** how late the lens turns after the hero (seconds: the time constant of each of its two smoothings) */
export const HOLD_LAG = 0.35;

/** Where the lens looks over the shot, as an offset of its first aim: the hero's way on the ground (`samples`: the
 *  moment in the shot and where the hero's body is), less a dead zone round where the hero began, smoothed twice (a
 *  turn that starts softly and ends softly, never a jerk). The same samples give the same offsets at every moment. */
export function holdTrack(samples: readonly { u: number; at: Vec3 }[], o: { dead?: number; lag?: number } = {}): (u: number) => Vec3 {
  const dead = o.dead ?? HOLD_DEAD, lag = Math.max(1e-3, o.lag ?? HOLD_LAG);
  if (samples.length < 2) return () => [0, 0, 0];
  const a0 = samples[0].at;
  // (up and down too, past the same dead zone: a hop or a step stays under it, a flight that dives or climbs is followed;
  // the owner's test of 2 Dec 2026, a vampire diving 12 studs left a lens on the sky)
  const want = samples.map(({ at }) => {
    const dx = at[0] - a0[0], dz = at[2] - a0[2], dy = at[1] - a0[1], d = Math.hypot(dx, dz);
    const k = d > dead ? (d - dead) / d : 0, y = Math.abs(dy) > dead ? dy - Math.sign(dy) * dead : 0;
    return [dx * k, y, dz * k] as Vec3;
  });
  const one: Vec3[] = [[0, 0, 0]], two: Vec3[] = [[0, 0, 0]];
  for (let i = 1; i < samples.length; i++) {
    const g = 1 - Math.exp(-(samples[i].u - samples[i - 1].u) / lag);
    const p = one[i - 1], q = two[i - 1];
    one.push([p[0] + (want[i][0] - p[0]) * g, p[1] + (want[i][1] - p[1]) * g, p[2] + (want[i][2] - p[2]) * g]);
    two.push([q[0] + (one[i][0] - q[0]) * g, q[1] + (one[i][1] - q[1]) * g, q[2] + (one[i][2] - q[2]) * g]);
  }
  return (u: number) => {
    if (u <= samples[0].u) return two[0];
    const n = samples.length - 1;
    if (u >= samples[n].u) return two[n];
    let i = 0;
    while (samples[i + 1].u < u) i++;
    const w = (u - samples[i].u) / Math.max(1e-9, samples[i + 1].u - samples[i].u), p = two[i], q = two[i + 1];
    return [p[0] + (q[0] - p[0]) * w, p[1] + (q[1] - p[1]) * w, p[2] + (q[2] - p[2]) * w];
  };
}

/** The standing lens at a moment: its eye where the shot began (nearer by the share `push` of the way to its aim, eased
 *  over the shot), its aim the first one moved by the track's offset. */
export function heldLens(eye0: Vec3, look0: Vec3, off: Vec3, push = 0, m = 0, ride = false): { eye: Vec3; look: Vec3 } {
  const k = push * Math.max(0, Math.min(1, m)), e = ride ? off : [0, 0, 0];
  // (the eye goes up and down with a body that flies, as it goes along with a runner: the look alone tilting up to a
  // body high over it looked at it from under its feet)
  return { eye: [eye0[0] + (look0[0] - eye0[0]) * k + e[0], eye0[1] + (look0[1] - eye0[1]) * k + off[1], eye0[2] + (look0[2] - eye0[2]) * k + e[2]], look: [look0[0] + off[0], look0[1] + off[1], look0[2] + off[2]] };
}
/** a lens that rides beside a runner (`cam.track`, a piece of a run the stager cut): no dead zone, a short lag, and
 *  the eye goes along with the aim */
export const RIDE_LAG = 0.12;
