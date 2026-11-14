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
export interface BodyAction { do: string; t: number; dur: number; beats: number[] }

export const ACTIONS = ['shout', 'snore', 'knocked'] as const;

/** A beat: up to its peak in 0.09 s, then down over about 0.3 s (x seconds after the beat). */
export function beatPulse(x: number, rise = 0.09): number {
  if (x < 0) return 0;
  const y = x / rise;
  return y * Math.exp(1 - y);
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
    if (a.do === 'snore') {
      // the chest heaves and the head goes back on the snore, then down over the exhale
      const b = snoreBreath(u, a) * env;
      add('torso', [-7.5 * b, 0, 0]);
      add('neck', [-15 * b, 0, 0]);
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
export function bodyActions(acts: readonly { t?: number; do?: unknown; ddur?: unknown }[] | undefined, shotDur: number, wordTimes: readonly number[]): BodyAction[] {
  return (acts ?? []).filter((a) => typeof a.do === 'string').map((a) => {
    const t = a.t ?? 0, dur = typeof a.ddur === 'number' && a.ddur > 0 ? a.ddur : Math.max(0, shotDur - t);
    const beats = [t, ...wordTimes.filter((w) => w > t + 0.05 && w < t + dur)];
    return { do: a.do as string, t, dur, beats };
  });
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
      const p = add(add(head, scale(up, hh * (0.55 + 0.5 * i + 0.9 * e))), scale(right, hh * (0.4 + 0.45 * i + 0.25 * e)));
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
