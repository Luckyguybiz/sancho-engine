// A pose of an action held on and on. A pose the script sets once (`set JJ pose=scared_hands_up`) stays the standing
// pose of its hero to the end of the scene: video 9 c08, the hands of JJ and Mikey up for about 10 s; video 6 m11, JJ
// held the trophy up 18 s and the potion in that hand covered up to 27% of the close frames (the coordinator, 4 Dec
// 2026). Hands up, a trophy, a point, a fright with the hands are a moment: they go back when the action is over.

/** the poses of an action: arms up or out, a point, a fright, a blow (a hug, a bite, a talk with open palms are not) */
export const ACTION_POSES = new Set([
  'scared_hands_up', 'scream_arms_up', 'cheer_arms_up', 'power_spread', 'throw_up_r', 'hands_up_small', 'point_laugh', 'pull_back', 'push_hands',
  'angry_fists', 'cop_stop', 'hold_up_trophy', 'jolt_startle', 'wave_hi', 'fist_pump', 'hands_to_face_shock', 'angry_shout_point', 'cast_hearts',
]);
export const isActionPose = (pose: unknown, also?: ReadonlySet<string>): pose is string => typeof pose === 'string' && (ACTION_POSES.has(pose) || /^point_/.test(pose) || !!also?.has(pose));

type Joint = readonly number[] | undefined;
/** where the hand of an arm of a pose is, in the frame of the torso (Roblox units: the torso 2 tall, the shoulder's pivot
 *  at (±1.5, 0.5, 0), 0.5 down to the elbow, about 0.7 on to the middle of the hand); the joints as core evaluate turns a
 *  shoulder (z, then x, then y: Ry(z)·Rx(x)·Rz(y)), the elbow bends the forearm forward */
export function handOf(shoulder: Joint, elbow: number | undefined, side: 1 | -1): [number, number, number] {
  const r = (d: number | undefined) => ((d ?? 0) * Math.PI) / 180;
  // (the left arm's y and z are the right's mirrored: arms to the face twist both inward by a positive z)
  const [x, y, z] = [r(shoulder?.[0]), r(shoulder?.[1]), side * r(shoulder?.[2])], e = r(elbow);
  const a = 0.5 + 0.7 * Math.cos(e);
  let X = side * Math.sin(y) * a, Y = -Math.cos(y) * a, Z = -0.7 * Math.sin(e);
  [Y, Z] = [Y * Math.cos(x) - Z * Math.sin(x), Y * Math.sin(x) + Z * Math.cos(x)];
  [X, Z] = [X * Math.cos(z) + Z * Math.sin(z), -X * Math.sin(z) + Z * Math.cos(z)];
  return [side * 1.5 + X, 0.5 + Y, Z];
}
/** the poses whose body goes on doing something by design (a carry, a hug, a hang, a creep, a seat at a desk, a run, a
 *  walk, a dig, an umbrella, a phone looked at): their arms are out the whole time they last */
export const STATE_POSES = /^(carry_|lift_carry|hang_|hug|handshake|trance_walk|vamp_creep|sit_desk|run_|.*_walk$|dig$|umbrella_up|look_at_phone|kneel_beg|float_hover|fly)/;
/** a pose of an action by its arms, not by its name (the coordinator, 4 Dec 2026, video 6 m14: JJ held a key out in
 *  reach_window 13 s and no list knew the pose): a hand over the shoulder or reached out forward, not at the face (crying
 *  into the hands, a salute, a phone, a hand at the mouth stay), and not a pose that goes on by design (STATE_POSES) */
export function armsOut(pose: { rshoulder?: Joint; lshoulder?: Joint; relbow?: number; lelbow?: number } | undefined, name = ''): boolean {
  if (!pose || STATE_POSES.test(name)) return false;
  return ([[pose.rshoulder, pose.relbow, 1], [pose.lshoulder, pose.lelbow, -1]] as const).some(([s, e, side]) => {
    if (!s) return false;
    const [hx, hy, hz] = handOf(s, e, side);
    const face = Math.hypot(hx, hy - 1.67, hz + 0.3) < 1.25;
    return !face && (hy > 1.0 || -hz > 1.0);
  });
}
/** the names of the poses of a library (poses/*.json, as cartoon-studio libraryPoses reads them) that are an action by
 *  their arms */
export function actionPosesOf(poses: Record<string, unknown>): Set<string> {
  return new Set(Object.entries(poses).filter(([k, v]) => !k.startsWith('_') && v && typeof v === 'object' && armsOut(v as never, k)).map(([k]) => k));
}

/** the poses whose hands are on another body (a hug, a handshake, the cheeks, a blow, a push, a hold of another hero) */
export const TOUCH_POSES = /^(hug|handshake|cheeks_grab|punch_r|push_hands|lift_carry|kiss)/;

export interface PoseHold { who: string; pose: string; /** seconds of the plan */ from: number; seconds: number; /** 1-based */ shot: number; /** who else speaks in it */ over: string[] }

/** The runs of one action pose of a hero across the shots of a plan (from the shot's pose and the poses of its acts) that
 *  last longer than `seconds` or go on through `lines` (two or more) of the others. A hero out of a shot ends its run. */
export function poseHolds(shots: readonly { dur: number; actors?: Record<string, unknown> }[], lines: readonly { t: number; who?: string }[], o: { seconds: number; lines?: number; actions?: ReadonlySet<string> }): PoseHold[] {
  const out: PoseHold[] = [];
  const open = new Map<string, { pose: string; from: number; shot: number }>();
  const close = (who: string, at: number) => {
    const r = open.get(who);
    open.delete(who);
    if (!r) return;
    const seconds = at - r.from, over = [...new Set(lines.filter((l) => l.who !== who && l.t >= r.from && l.t < at).map((l) => String(l.who)))];
    const many = lines.filter((l) => l.who !== who && l.t >= r.from && l.t < at).length;
    if (seconds > o.seconds + 1e-6 || many >= (o.lines ?? 2)) out.push({ who, pose: r.pose, from: Math.round(r.from * 100) / 100, seconds: Math.round(seconds * 100) / 100, shot: r.shot, over });
  };
  const set = (who: string, pose: unknown, at: number, shot: number) => {
    const r = open.get(who);
    if (r && r.pose === pose) return;
    close(who, at);
    if (isActionPose(pose, o.actions)) open.set(who, { pose, from: at, shot });
  };
  let t = 0;
  for (const [i, sh] of shots.entries()) {
    const here = sh.actors ?? {};
    for (const who of [...open.keys()]) if (!(who in here)) close(who, t);
    for (const [who, spec0] of Object.entries(here)) {
      const spec = spec0 as { pose?: unknown; act?: { t?: number; pose?: unknown }[] };
      set(who, spec.pose ?? 'rest', t, i + 1);
      for (const x of [...(spec.act ?? [])].filter((x) => x.pose !== undefined).sort((p, q) => (p.t ?? 0) - (q.t ?? 0))) if ((x.t ?? 0) < sh.dur) set(who, x.pose, t + (x.t ?? 0), i + 1);
    }
    t += sh.dur;
  }
  for (const who of [...open.keys()]) close(who, t);
  return out.sort((p, q) => p.from - q.from);
}
