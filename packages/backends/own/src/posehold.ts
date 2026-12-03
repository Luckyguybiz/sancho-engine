// A pose of an action held on and on. A pose the script sets once (`set JJ pose=scared_hands_up`) stays the standing
// pose of its hero to the end of the scene: video 9 c08, the hands of JJ and Mikey up for about 10 s; video 6 m11, JJ
// held the trophy up 18 s and the potion in that hand covered up to 27% of the close frames (the coordinator, 4 Dec
// 2026). Hands up, a trophy, a point, a fright with the hands are a moment: they go back when the action is over.

/** the poses of an action: arms up or out, a point, a fright, a blow (a hug, a bite, a talk with open palms are not) */
export const ACTION_POSES = new Set([
  'scared_hands_up', 'scream_arms_up', 'cheer_arms_up', 'power_spread', 'throw_up_r', 'hands_up_small', 'point_laugh', 'pull_back', 'push_hands',
  'angry_fists', 'cop_stop', 'hold_up_trophy', 'jolt_startle', 'wave_hi', 'fist_pump', 'hands_to_face_shock', 'angry_shout_point', 'cast_hearts',
]);
export const isActionPose = (pose: unknown): pose is string => typeof pose === 'string' && (ACTION_POSES.has(pose) || /^point_/.test(pose));

export interface PoseHold { who: string; pose: string; /** seconds of the plan */ from: number; seconds: number; /** 1-based */ shot: number; /** who else speaks in it */ over: string[] }

/** The runs of one action pose of a hero across the shots of a plan (from the shot's pose and the poses of its acts) that
 *  last longer than `seconds` or go on through `lines` (two or more) of the others. A hero out of a shot ends its run. */
export function poseHolds(shots: readonly { dur: number; actors?: Record<string, unknown> }[], lines: readonly { t: number; who?: string }[], o: { seconds: number; lines?: number }): PoseHold[] {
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
    if (isActionPose(pose)) open.set(who, { pose, from: at, shot });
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
