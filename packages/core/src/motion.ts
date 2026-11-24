// Motion of the heroes inside a shot, on their own words (ADR 0008). Pure: everything it needs comes in as arguments.
//
// Growth: an actor's size changes over the shot, not only from shot to shot. ActorInShot.grow is the factor on the
// cast scale at the start of the shot; every action with `grow` takes it to a new factor on its word, over `dur` with a
// "pop" by default (a little past the new size and back), so several of them make a growth by steps (each snore
// bigger). The camera frames the shot on the largest size of the shot, so the hero grows into the frame instead of the
// framing taking the growth back.

import type { CFrame, PartRecord, Vec3 } from '@sancho/schema';
import { add, cross, scale, unit } from './cframe.ts';

/** A size key: on time t (seconds from the shot start) the factor goes to `grow` over `dur` seconds. */
export interface GrowKey { t: number; grow: number; dur?: number; ease?: string }

export const GROW_DUR = 0.45;

/** The easing of every change on a word (ShotRig's): snap, linear, out, smooth by default; 'pop' overshoots. */
export function ease(u: number, kind?: string): number {
  u = Math.min(1, Math.max(0, u));
  if (kind === 'pop') return popEase(u);
  if (kind === 'snap') return 1 - (1 - Math.min(1, Math.max(0, u * 2.5))) ** 3;
  if (kind === 'linear') return u;
  if (kind === 'out') return 1 - (1 - u) ** 3;
  return u * u * (3 - 2 * u);
}

/** Ease out with an overshoot (easeOutBack): about 10% past the target at 60% of the way, then back to it. */
export function popEase(x: number): number {
  const u = Math.min(1, Math.max(0, x));
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * (u - 1) ** 3 + c1 * (u - 1) ** 2;
}

/** The size keys of an actor in a shot: the start factor and the actions that carry `grow`, in time order. */
export function growKeys(spec: { grow?: unknown; act?: { t?: number; grow?: unknown; dur?: unknown; ease?: unknown }[] } | undefined): { g0: number; keys: GrowKey[] } {
  const g0 = typeof spec?.grow === 'number' && spec.grow > 0 ? spec.grow : 1;
  const keys = (spec?.act ?? [])
    .filter((a) => typeof a.grow === 'number' && (a.grow as number) > 0)
    .map((a) => ({ t: a.t ?? 0, grow: a.grow as number, ...(typeof a.dur === 'number' ? { dur: a.dur } : {}), ...(typeof a.ease === 'string' ? { ease: a.ease } : {}) }))
    .sort((a, b) => a.t - b.t);
  return { g0, keys };
}

/** The size factor at time u of the shot. Each key starts from the size its moment has (a key that comes while the
 *  previous one is still under way takes over from where that one is), `ease` 'pop' unless the key names another. */
export function growthAt(u: number, g0: number, keys: readonly GrowKey[], ease: (x: number, kind?: string) => number): number {
  const at = (x: number, n: number): number => {
    let v = g0;
    for (let i = 0; i < n; i++) {
      const k = keys[i];
      if (x < k.t) break;
      const from = at(k.t, i);
      const w = (k.ease ?? 'pop') === 'pop' ? popEase((x - k.t) / Math.max(k.dur ?? GROW_DUR, 0.01)) : ease((x - k.t) / Math.max(k.dur ?? GROW_DUR, 0.01), k.ease);
      v = from + (k.grow - from) * w;
    }
    return v;
  };
  return at(u, keys.length);
}

/** The largest size of the shot (start or any key): the camera frames on it. */
export function growthMax(g0: number, keys: readonly GrowKey[]): number {
  return Math.max(g0, ...keys.map((k) => k.grow));
}

/** The size the camera frames on, when the shot asks it to follow the growth (cam.grow 'follow'): the growth a little
 *  later and slower, without the pop, so the hero reads at its size before the word, bursts out of the frame on it and
 *  the camera pulls back to it. Otherwise the largest size of the shot. */
export const FOLLOW_LAG = 0.08, FOLLOW_SLOW = 1.6;
export function cameraGrowth(u: number, g0: number, keys: readonly GrowKey[], follow: boolean): number {
  if (!follow || !keys.length) return growthMax(g0, keys);
  return growthAt(u - FOLLOW_LAG, g0, keys.map((k) => ({ t: k.t, grow: k.grow, dur: (k.dur ?? GROW_DUR) * FOLLOW_SLOW, ease: 'smooth' })), ease);
}

type ShotActors = { actors: Record<string, Parameters<typeof growKeys>[0]> };

/** The largest size of an actor in a resolved shot (cast scale times its largest growth): what staging and the walls
 *  check measure it at (4.6), as the camera does. 0 when the actor is not in the shot. */
export function maxScale(shot: ShotActors, actor: string, castScale = 1): number {
  const spec = shot.actors[actor];
  if (!spec) return 0;
  const g = growKeys(spec);
  return castScale * growthMax(g.g0, g.keys);
}

/** The size of an actor u seconds into a resolved shot (cast scale times its growth then), as evaluate draws it. */
export function scaleAt(shot: ShotActors, actor: string, castScale: number, u: number): number {
  const spec = shot.actors[actor];
  if (!spec) return 0;
  const g = growKeys(spec);
  return castScale * (g.keys.length || g.g0 !== 1 ? growthAt(u, g.g0, g.keys, ease) : 1);
}

// ---------------------------------------------------------------- body actions on words

/** Joint offsets in degrees, added to the pose of the moment (the pose library's joints and signs: torso x forward, neck x
 *  negative looks up, shoulder x forward). */
export type JointOffsets = Partial<Record<'neck' | 'rshoulder' | 'lshoulder' | 'rhip' | 'lhip' | 'torso', [number, number, number]>>;

/** A body action of a phrase: from t (seconds into the shot) for dur seconds, with the starts of the phrase's words inside
 *  it as its beats (each word is a push of the shout, a breath of the snore). */
export interface BodyAction { do: string; t: number; dur: number; beats: number[]; to?: string; rel?: number; lying?: boolean }

export const ACTIONS = ['shout', 'snore', 'knocked', 'whisper'] as const;

/** Eyelids (ADR 0008, eyes). An actor's eyes are open unless the plan closes them: `eyes: 'closed'` on the actor for
 *  the start of the shot, `eyes` on an action from its word on, `do: 'blink'` for one short blink on a word, and a snoring
 *  actor sleeps with its eyes shut. The lids take EYES_MOVE seconds to go down or up; a blink goes down, holds and comes
 *  back in BLINK_LEN. Returns how far the lids are down, 0 open to 1 closed. */
export const EYES_MOVE = 0.08, BLINK_DOWN = 0.07, BLINK_HOLD = 0.05, BLINK_UP = 0.09, BLINK_LEN = BLINK_DOWN + BLINK_HOLD + BLINK_UP;
export function eyesAt(u: number, spec: { eyes?: unknown; act?: readonly { t?: number; eyes?: unknown; do?: unknown; ddur?: unknown }[] } | undefined, shotDur: number): number {
  const acts = [...(spec?.act ?? [])].sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
  // the state the plan names: the shot's start, then every `eyes` and every snore as a closed stretch
  let from = spec?.eyes === 'closed' ? 1 : 0, lid = from;
  const to = (target: number, t: number) => { lid = from + (target - from) * Math.min(1, Math.max(0, (u - t) / EYES_MOVE)); from = target; };
  const keys: { t: number; v: number }[] = [];
  for (const a of acts) {
    const t = a.t ?? 0;
    if (a.eyes === 'closed' || a.eyes === 'open') keys.push({ t, v: a.eyes === 'closed' ? 1 : 0 });
    if (a.do === 'snore') {
      const end = t + (typeof a.ddur === 'number' && a.ddur > 0 ? a.ddur : Math.max(0, shotDur - t));
      keys.push({ t, v: 1 });
      if (end < shotDur - 1e-9) keys.push({ t: end, v: spec?.eyes === 'closed' ? 1 : 0 });
    }
  }
  for (const k of keys.sort((a, b) => a.t - b.t)) { if (u < k.t) break; to(k.v, k.t); }
  // a blink goes over whatever the lids are doing
  for (const a of acts) {
    if (a.do !== 'blink') continue;
    const x = u - (a.t ?? 0);
    if (x <= 0 || x >= BLINK_LEN) continue;
    const b = x < BLINK_DOWN ? x / BLINK_DOWN : x < BLINK_DOWN + BLINK_HOLD ? 1 : 1 - (x - BLINK_DOWN - BLINK_HOLD) / BLINK_UP;
    lid = Math.max(lid, b);
  }
  return Math.round(Math.min(1, Math.max(0, lid)) * 1e6) / 1e6;
}

/** A beat (x seconds after its word): a burst of 0.25 s, up to its peak in 0.08 s and back to nothing in 0.17 s; the
 *  body holds its pose between bursts (coordinator: a burst on the word, a held pose between them; the B15 gate counts
 *  the held stretches). */
export const BEAT_RISE = 0.08, BEAT_LEN = 0.25, BEAT_GAP = 0.4;
export function beatPulse(x: number): number {
  if (x <= 0 || x >= BEAT_LEN) return 0;
  const s = (v: number) => v * v * (3 - 2 * v);
  return x < BEAT_RISE ? s(x / BEAT_RISE) : 1 - s((x - BEAT_RISE) / (BEAT_LEN - BEAT_RISE));
}

/** In over 0.12 s, out over the last 0.15 s: the action leaves the pose where it found it. */
function envelope(u: number, a: BodyAction): number {
  const x = u - a.t;
  if (x < 0 || x > a.dur) return 0;
  return Math.min(1, x / 0.12, (a.dur - x) / 0.15);
}

/** The strongest beat of an action at u, 0 outside it. */
export function actionPulse(u: number, a: BodyAction): number {
  const env = envelope(u, a);
  if (!env) return 0;
  return env * Math.max(0, ...a.beats.filter((b) => b <= u + 1e-9).map((b) => beatPulse(u - b)));
}

/** Joint offsets of the body actions at u. A shout: leaning in for the whole phrase, and on every word the torso
 *  pushes forward, the head goes back at the peak, the pointing arm jabs. Nothing outside the action: no idle sway. */
export function actionOffsets(u: number, actions: readonly BodyAction[]): JointOffsets {
  const out: JointOffsets = {};
  const add = (j: keyof JointOffsets, v: [number, number, number]) => { const o = out[j] ?? [0, 0, 0]; out[j] = [o[0] + v[0], o[1] + v[1], o[2] + v[2]]; };
  for (const a of actions) {
    const env = envelope(u, a);
    if (!env) continue;
    if (a.do === 'whisper') {
      // to the partner's ear: the head turns most of the way to it, the torso the rest, leaning in, the hand on the
      // partner's side cupped at the mouth, a small nod on every word (quietly, no burst)
      const rel = Math.max(-80, Math.min(80, a.rel ?? 0)), p = actionPulse(u, a);
      add('neck', [5 * p, rel * 0.7 * env, 0]);
      add('torso', [12 * env, rel * 0.3 * env, 0]);
      add(rel >= 0 ? 'lshoulder' : 'rshoulder', [124 * env, 0, 40 * env]);
    } else if (a.do === 'snore') {
      // the chest heaves and the head goes back on the snore, then down over the exhale; who lies on its back (the
      // owner, 24.11: a sleeper's head went into the pillow) lifts the chin to the chest instead, the body stays down
      const b = snoreBreath(u, a) * env;
      if (a.lying) add('neck', [10 * b, 0, 0]);
      else { add('torso', [-7.5 * b, 0, 0]); add('neck', [-15 * b, 0, 0]); }
      add('rshoulder', [6 * b, 0, 0]);
      add('lshoulder', [6 * b, 0, 0]);
    } else if (a.do === 'shout') {
      const p = actionPulse(u, a);
      // a burst on the word, not a slow sway (the references peak hard between pauses): measured on the 1b and 3a stills
      add('torso', [5 * env + 14 * p, 0, 0]);
      add('neck', [-24 * p, 0, 0]);
      add('rshoulder', [22 * p, 0, 0]);
      add('lshoulder', [10 * p, 0, 0]);
    }
  }
  return out;
}

/** The body actions of an actor in a shot: `do` on its word for `ddur` seconds (to the end of the shot by default; `dur`
 *  stays the time of the pose change, as for every action), the word starts inside it as beats (the action's own start
 *  always one). `wordTimes` are word starts in seconds into the shot. */
export function bodyActions(acts: readonly { t?: number; do?: unknown; ddur?: unknown; to?: unknown; lying?: unknown }[] | undefined, shotDur: number, wordTimes: readonly number[]): BodyAction[] {
  return (acts ?? []).filter((a) => typeof a.do === 'string').map((a) => {
    const t = a.t ?? 0, dur = typeof a.ddur === 'number' && a.ddur > 0 ? a.ddur : Math.max(0, shotDur - t);
    // one burst a word, but never closer than 0.4 s: words faster than that get one burst for two
    const beats: number[] = [t];
    for (const w of wordTimes) if (w > t + 0.05 && w < t + dur && w - beats[beats.length - 1] >= BEAT_GAP - 1e-9) beats.push(w);
    return { do: a.do as string, t, dur, beats, ...(typeof a.to === 'string' ? { to: a.to } : {}), ...(a.lying === true ? { lying: true } : {}) };
  });
}

/** The angle from an actor's facing to a point of the location, degrees, positive to its left (yaw 0 looks to -Z). */
export function angleTo(from: [number, number], yaw: number, to: [number, number]): number {
  const d = [to[0] - from[0], to[1] - from[1]];
  if (Math.hypot(d[0], d[1]) < 1e-6) return 0;
  const target = (Math.atan2(-d[0], -d[1]) * 180) / Math.PI;
  return ((((target - yaw) % 360) + 540) % 360) - 180;
}

// ---------------------------------------------------------------- snore

/** One snore a cycle (0.9 s); a Z leaves the head on every exhale and lives 1.1 s. */
export const SNORE_PERIOD = 0.9, Z_LIFE = 1.1;

/** The breath of a snore at u: 0 at the start of a cycle, 1 at the end of the inhale (60% of it), down over the exhale. */
export function snoreBreath(u: number, a: BodyAction): number {
  const x = u - a.t;
  if (x < 0 || x > a.dur) return 0;
  const f = (x / SNORE_PERIOD) % 1;
  const s = (v: number) => v * v * (3 - 2 * v);
  return f < 0.6 ? s(f / 0.6) : 1 - s((f - 0.6) / 0.4);
}

/** The moments a Z leaves: the start of every exhale inside the snore. */
export function snoreZTimes(a: BodyAction): number[] {
  const out: number[] = [];
  for (let k = 0; a.t + (k + 0.6) * SNORE_PERIOD <= a.t + a.dur; k++) out.push(a.t + (k + 0.6) * SNORE_PERIOD);
  return out;
}

/** A box of length `l` along `dir`, facing the camera (its Z axis is the camera's back vector). */
function bar(center: Vec3, dir: Vec3, back: Vec3, l: number, th: number, color: [number, number, number], material: string, transparency: number): PartRecord {
  const X = unit(dir), Z = back, Y = unit(cross(Z, X));
  const cf = [center[0], center[1], center[2], X[0], Y[0], Z[0], X[1], Y[1], Z[1], X[2], Y[2], Z[2]] as unknown as CFrame;
  return { shape: 'box', cf, size: [l, th, th * 0.4], color, material, transparency, reflectance: 0, castShadow: false } as PartRecord;
}

/** Three letters a snore, one after another up a staircase (each later, higher, further aside and bigger). */
export const Z_LETTERS = 3, Z_STEP = 0.14;
const Z_WHITE: [number, number, number] = [255, 255, 255], Z_EDGE: [number, number, number] = [25, 25, 35];

/** The Zs of a snore at u over the head, as the references draw them: bold white letters with a dark outline, turned
 *  to the camera (right, up, back are its axes), three on every exhale up a staircase beside the head (not on the face),
 *  each rising, growing as it rises, solid most of its life and fading at the end. hh is the head height. */
export function snoreZs(u: number, a: BodyAction, head: Vec3, right: Vec3, up: Vec3, back: Vec3, hh: number): PartRecord[] {
  const out: PartRecord[] = [];
  for (const t0 of snoreZTimes(a)) {
    for (let i = 0; i < Z_LETTERS; i++) {
      const e = (u - t0 - i * Z_STEP) / Z_LIFE;
      if (e < 0 || e >= 1) continue;
      const z = hh * (0.8 + 0.25 * i) * (0.32 + 0.25 * e);
      // (a head of a sleeper by a wall: the letters stand a head in front of it, towards the lens, not in the wall)
      // (up over the head, hardly to the side: beside a wall the letters went over it, the owner 24.11)
      const p = add(add(add(head, scale(up, hh * (0.7 + 0.55 * i + 0.9 * e))), scale(right, hh * (0.12 + 0.15 * i + 0.1 * e))), scale(back, hh * 1.1));
      const tr = e < 0.6 ? 0 : (e - 0.6) / 0.4, th = 0.24 * z, o = 0.07 * z;
      const behind = scale(back, -th * 0.5);
      const strokes: [Vec3, Vec3, number][] = [[add(p, scale(up, z / 2)), right, z], [add(p, scale(up, -z / 2)), right, z], [p, add(right, up), z * Math.SQRT2]];
      for (const [c, d, l] of strokes) out.push(bar(add(c, behind), d, back, l + 2 * o, th + 2 * o, Z_EDGE, 'SmoothPlastic', tr));
      for (const [c, d, l] of strokes) out.push(bar(c, d, back, l, th, Z_WHITE, 'Neon', tr));
    }
  }
  return out;
}

// ---------------------------------------------------------------- knocked back by a sound

/** Knocked back: on its word the body is thrown back along its facing, slipping, arms flung forward, and falls on its
 *  back over about 0.6 s, then lies there to the end of the action. back and lift are in torso half sizes (rig k), tip
 *  in degrees (positive falls backwards), joints are offsets over the pose. */
export const KNOCK_BACK = 2.4, KNOCK_TIP = 82;
export function knockedAt(u: number, a: BodyAction): { back: number; lift: number; tip: number; joints: JointOffsets } {
  const x = u - a.t;
  if (a.do !== 'knocked' || x < 0) return { back: 0, lift: 0, tip: 0, joints: {} };
  const c = (v: number) => Math.min(1, Math.max(0, v));
  const out = (v: number) => 1 - (1 - c(v)) ** 3, smooth = (v: number) => { const w = c(v); return w * w * (3 - 2 * w); };
  const fling = out(x / 0.12);                       // the blow: arms forward, torso back
  const back = KNOCK_BACK * out(x / 0.55);           // the slide back
  const lift = 0.35 * Math.sin(Math.PI * c(x / 0.3)); // off the ground for an instant
  const tip = KNOCK_TIP * smooth((x - 0.12) / 0.5);  // onto the back
  return { back, lift, tip, joints: { rshoulder: [80 * fling, 0, 0], lshoulder: [80 * fling, 0, 0], torso: [-15 * fling, 0, 0], neck: [18 * fling, 0, 0] } };
}

// ---------------------------------------------------------------- walking and entering the frame

/** A walk on a word: along a path of points of the location (x, z) from where the actor is, over dur (by default the
 *  length over the gait's speed), facing the way it goes, speeding up and stopping; the steps go with the distance, so
 *  the feet keep their pace (no sliding). enter is a walk from an offset of its place into the place. */
export interface WalkKey { t: number; path: [number, number][]; dur?: number; gait: 'walk' | 'run' }

/** Speed in studs a second at scale 1 and the swing of the hips, degrees. */
export const GAIT = { walk: { speed: 8, swing: 26 }, run: { speed: 15, swing: 45 } } as const;

/** The walk keys of an actor in a shot: `walk` ([x, z] or a list of them) and `enter` ([dx, dz] from its place), in time
 *  order. `place` is the actor's place [x, z, yaw] at the start of the shot. */
export function walkKeys(acts: readonly { t?: number; walk?: unknown; enter?: unknown; dur?: unknown; gait?: unknown }[] | undefined, place: [number, number, number]): WalkKey[] {
  const keys: WalkKey[] = [];
  for (const a of acts ?? []) {
    const gait = a.gait === 'run' ? 'run' : 'walk';
    const dur = typeof a.dur === 'number' && a.dur > 0 ? a.dur : undefined;
    const pts = (v: unknown): [number, number][] | null => Array.isArray(v) && v.length ? (Array.isArray(v[0]) ? (v as [number, number][]) : [v as [number, number]]) : null;
    const walk = pts(a.walk), enter = pts(a.enter);
    if (walk) keys.push({ t: a.t ?? 0, path: walk, ...(dur ? { dur } : {}), gait });
    else if (enter) keys.push({ t: a.t ?? 0, path: [[place[0] + enter[0][0], place[1] + enter[0][1]], [place[0], place[1]]], ...(dur ? { dur } : {}), gait, enter: true } as WalkKey);
  }
  return keys.sort((x, y) => x.t - y.t);
}

const pathLen = (p: [number, number][]) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0);
function pointAt(p: [number, number][], d: number): { x: number; z: number; dir: [number, number] } {
  let left = d;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-9) continue;
    const dir: [number, number] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    if (left <= l || i === p.length - 1) { const f = Math.min(1, Math.max(0, left / l)); return { x: a[0] + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, dir }; }
    left -= l;
  }
  return { x: p[p.length - 1][0], z: p[p.length - 1][1], dir: [0, -1] };
}

/** Where a walking actor is at u: the place (x, z), the yaw it faces (degrees, yaw 0 looks to -Z), the distance gone
 *  (the steps follow it) and how fast it goes now as a share of the gait's speed (0 standing). `from` is its place before
 *  the walk, `size` its scale (a giant's stride is longer). Before the key: from, untouched. */
export function walkAt(u: number, from: [number, number, number], key: WalkKey, size = 1): { x: number; z: number; yaw: number; dist: number; pace: number } {
  const enter = (key as WalkKey & { enter?: boolean }).enter;
  const path: [number, number][] = enter ? key.path : [[from[0], from[1]], ...key.path];
  const L = pathLen(path);
  const x = u - key.t;
  const yawOf = (d: [number, number]) => (Math.atan2(-d[0], -d[1]) * 180) / Math.PI;
  if (L < 1e-6) return { x: from[0], z: from[1], yaw: from[2], dist: 0, pace: 0 };
  // an entering actor waits at its start (off the frame) until its word, facing the way in
  if (x < 0) return enter ? { x: path[0][0], z: path[0][1], yaw: yawOf(pointAt(path, 0).dir), dist: 0, pace: 0 } : { x: from[0], z: from[1], yaw: from[2], dist: 0, pace: 0 };
  const dur = key.dur ?? L / (GAIT[key.gait].speed * size);
  // speed up over the first 15% and stop over the last 20%: the distance is the integral of a trapezoid of speed
  const a = 0.15, b = 0.2, f = Math.min(1, x / dur), vmax = 1 / (1 - a / 2 - b / 2);
  const s = f < a ? vmax * f * f / (2 * a) : f < 1 - b ? vmax * (a / 2 + (f - a)) : 1 - vmax * (1 - f) ** 2 / (2 * b);
  const pace = x > dur ? 0 : (f < a ? f / a : f < 1 - b ? 1 : (1 - f) / b) * vmax * (L / dur) / (GAIT[key.gait].speed * size);
  const at = pointAt(path, s * L);
  // yaw 0 looks to -Z: the yaw of a direction (dx, dz) is atan2(-dx, -dz)
  let yaw = yawOf(at.dir);
  if (enter && x > dur) {
    // arrived: turn to the place's own facing over 0.3 s (the short way round)
    const w = Math.min(1, (x - dur) / 0.3), sm = w * w * (3 - 2 * w);
    const d = ((((from[2] - yaw) % 360) + 540) % 360) - 180;
    yaw += d * sm;
  }
  return { x: at.x, z: at.z, yaw, dist: s * L, pace: Math.min(1.6, pace) };
}

/** The steps of a walk: hips and arms swing against each other with a phase set by the distance gone (two steps a
 *  stride of the swing's length, so the feet keep pace), the torso leans in a run, the body bobs; nothing standing.
 *  legK is the rig's torso half size (a leg is 2 legK long). lift is in studs. */
export function gaitOffsets(dist: number, pace: number, gait: 'walk' | 'run', legK: number): { joints: JointOffsets; lift: number } {
  if (pace <= 0.01) return { joints: {}, lift: 0 };
  const sw = GAIT[gait].swing, leg = 2 * legK;
  const stride = 2 * leg * Math.sin((sw * Math.PI) / 180); // the feet's reach of one step
  const ph = (dist / (2 * stride)) * 2 * Math.PI;
  const k = Math.min(1, pace);
  const s = Math.sin(ph) * sw * k;
  const joints: JointOffsets = { rhip: [s, 0, 0], lhip: [-s, 0, 0], rshoulder: [-s * 1.1, 0, 0], lshoulder: [s * 1.1, 0, 0], ...(gait === 'run' ? { torso: [12 * k, 0, 0] } : {}) };
  return { joints, lift: (gait === 'run' ? 0.25 : 0.08) * legK * Math.abs(Math.sin(ph)) * k };
}
