// Shots of a horizontal cartoon by recipes (ADR 0012, decision 31): a step of a script is a few beats, each a shot
// whose lens comes from a recipe and moves by default (a push, a turn round the hero, a run beside it), never from
// coordinates set by hand. The stage remembers where every actor stands, how it is posed and what it holds, so a beat
// names only what changes; a beat with a line lasts as long as the take of its voice. The result is the plan
// render-blocky draws. Pure: the takes are looked up through a function the caller gives.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { StepLook } from '@sancho/core';
import { norm } from './standard.ts';
import { STYLES, boundPose, coversFace, listenActs, mergeActs, namedActs, seedOf, speakActs, wordsOfTake, type Alignment, type GestureAct, type Word } from './gestures.ts';
import { autoEffects, type Acting } from './effects.ts';
import { spokenAlignment, spokenText } from './speech.ts';
import { cutBreaks, splitShot, type PlanShot } from './split.ts';
import { actionPosesOf, isActionPose } from './posehold.ts';

type Act = Record<string, unknown> & { t?: number };
type Place = [number, number, number, number?];
/** `wear`: what the actor has on (props of the library on a part of its body, as render-blocky takes them) */
export interface Standing { place: Place; pose?: string; face?: string; props?: Record<string, unknown>[]; wear?: Record<string, unknown>[]; life?: boolean }
/** the recipes of the lens: how near, from where, and how it moves when the beat does not say */
export type Lens = 'face' | 'close' | 'medium' | 'full' | 'wide' | 'low' | 'worm' | 'high' | 'top' | 'side' | 'behind' | 'point';
export type Move = 'push' | 'pull' | 'orbit' | 'still';

export interface Beat {
  lens: Lens;
  /** the hero of the shot: the lens is set by it */
  on: string;
  /** seconds; without it the length of the line's take plus a breath, or the recipe's own */
  dur?: number;
  /** who is in the shot besides the hero (default: everyone standing in the place) */
  cast?: string[];
  /** the side of the lens in degrees round the hero from its face (to its left hand more than zero) */
  az?: number;
  move?: Move; amount?: number;
  /** a line: who says what; `t` when in the beat (default: the stage's `lineAt`) */
  say?: Say;
  /** further lines of the same shot, in their order: each starts when the one before it ends (a breath of a dialogue),
   *  at its own `t`, or `over` seconds after the start of the one before it (a chase talks over itself) */
  more?: Say[];
  /** false: no effects of the map by themselves in this shot (a freeze: nothing moves) */
  effects?: boolean;
  /** false: no gestures by themselves in this shot (a freeze, a pose held on purpose) */
  auto?: boolean;
  /** who is carried by whom in this beat (the engine's carry, carry.ts): `{ JJ: { by: 'MIKV', grip: 'under_arms' } }`.
   *  Written on the held hero's actor of the shot; neither the held one nor who holds it gets a gesture or a start by
   *  itself, the arms of the grip stay (the test minute of 2 Dec 2026: a gesture on «EAT» and «BACK!» took the hands
   *  0.7 to 1.1 studs off the held body) */
  held?: Record<string, { by: string; grip?: string }>;
  /** the one gesture of a line in the manner `purpose` (the default since 3 Dec 2026): a pose that means something
   *  (shows, gives, pushes away), on the stressed word of the line, the hands back after it. A name: for who says the
   *  beat's first line; a record: by who says it. Without it a line is said with the mouth alone */
  gesture?: string | Record<string, string>;
  /** what the actors do in the beat: actions with times from its start */
  acts?: Record<string, Act[]>;
  /** a change of standing at the start of the beat (a new pose, a face, a place, what is held) */
  set?: Record<string, Partial<Standing>>;
  fx?: Record<string, unknown>[]; props?: Record<string, unknown>[]; light?: string;
  /** a beam of sun through a window (src/beam.ts): from where, the point of the floor, its creep; the shot's own */
  beam?: Record<string, unknown>;
  snd?: [number, string, number?][]; /** a title of the shot: from, to, words, colour, and the colour of a frame filled under it (a black screen) */ title?: [number, number, string, string?, string?][];
  /** a badge at the top of the frame: from, to, the words, how high the sun of its icon stands (1 noon, 0 the horizon) */
  badge?: [number, number, string, number?][];
  /** a counter at the top of the frame (HIDING SPOT #1, PLAN A): from, to, the words, the colour; a plate without the sun */
  tag?: [number, number, string, string?][];
  /** without the props the scene keeps in every shot (an insert in another corner of the place) */
  bare?: boolean;
  /** an explicit lens for `point`: the eye and the look in the place, the angle of view */
  eye?: [number, number, number]; look?: [number, number, number]; fov?: number;
  /** more fields of the camera as the engine takes them (shake, punch) */
  cam?: Record<string, unknown>;
  /** where the heroes look together (decision 53): a point of the place or a hero; `who` (default: everyone in the shot
   *  but the one looked at) turn their bodies to it at the start of the beat and their heads all the way */
  gaze?: Look;
  /** hands of the heroes on each other (decision 53): a thing given from hand to hand, a hand on another, a pull, a push,
   *  a hug; the bodies turn to each other and come near enough, the hands reach out at the moment */
  touch?: Touch | Touch[];
  /** a second angle inside the shot: the moment and the lens of it (or several). Without it a shot with a line that is
   *  longer than the standard lets is cut by the stage itself, on a word, by a lens of another size; `false`: this
   *  shot is never cut (a freeze, a flight in one piece) */
  cut?: false | Cut | Cut[];
  /** the decision of the rules of faces for this beat, taken from a plan already approved (stagekit --freeze-lens):
   *  `'keep'`: the face or close lens stays whatever the count of faces says now; `'medium: <reason>'`: it is opened to
   *  a medium shot as the rule opened it then, with the reason it gave. The takes change how many shots a scene has
   *  and the rules count by shots and by what is heard: without the decision a fit by takes turned a face into a
   *  medium shot, or back, in a fifth of the scenes of episode 1, and the approval of the animation did not hold. */
  lensRule?: string;
}
/** a second angle inside a shot: `at` seconds from its start (default: a word near the middle), the lens (default: a
 *  step nearer or wider than the first), its hero (default: who speaks at that moment) */
export interface Cut { at?: number; lens?: Lens; on?: string; az?: number; move?: Move; amount?: number; eye?: [number, number, number]; look?: [number, number, number]; fov?: number; cam?: Record<string, unknown> }
/** the lens of a second angle by the lens of the first: a step nearer, or back from a face */
/** the poses that throw the arms up or out toward the lens (the vampires' animator, 1 Dec 2026, by the rule lens) */
export const ARMS_AT_LENS = /^(scared_hands_up|scream_arms_up|cheer_arms_up|power_spread|throw_up_r|hands_up_small|point_laugh|pull_back|push_hands|angry_fists|hug|open_palms_explain|cop_stop|eat_bite|hold_up_trophy|laugh_bend|jolt_startle|wave_hi)$/;
const NEXT: Record<Lens, Lens> = { wide: 'full', full: 'medium', medium: 'close', close: 'medium', face: 'medium', low: 'medium', worm: 'medium', high: 'full', top: 'full', side: 'medium', behind: 'medium', point: 'medium' };

/** where heroes look together: a point of the place (x, y, z; y is the height over the ground of the place) or a hero */
export interface Look { at?: [number, number, number]; on?: string; who?: string[] }
/** a hand of a hero on another: `give` hands the thing `item` (default: the first thing `who` holds) to `to` at `at`
 *  seconds; `touch` puts a hand on `to` (a shoulder, an arm); `pull` pulls `to` nearer by its hands; `push` pushes it
 *  away; `hug` hugs it. `dur`: how long the hand stays (touch, hug) */
export interface Touch { kind: 'give' | 'touch' | 'pull' | 'push' | 'hug'; who: string; to: string; at?: number; item?: string; dur?: number }
/** how near the bodies stand for a kind of touch (middle to middle, studs, a hero of 5 studs) and the pose of the hand */
const TOUCH: Record<Touch['kind'], { near: number; pose: string; other?: string }> = {
  give: { near: 2.6, pose: 'hold_out_r', other: 'hold_out_r' }, touch: { near: 2.0, pose: 'hold_out_r' }, pull: { near: 2.2, pose: 'pull_back' },
  push: { near: 1.9, pose: 'push_hands' }, hug: { near: 1.6, pose: 'hug', other: 'hug' },
};

/** `sub: false`: the words are not written at the bottom (a title of the shot shows them) */
export interface Say { who: string; text: string; t?: number; over?: number; sub?: boolean }
/** something small that moves in the air of a scene while the heroes do not fill the frame (butterflies, petals,
 *  hearts): `count` things of a `kind` of the library, at `height` over the ground, of a `scale` */
export interface Ambient { kind?: string; count?: number; scale?: number; height?: [number, number]; /** an effect of the game in every shot of the scene instead (`{ type: 'petals', rate: 7 }`) */ fx?: Record<string, unknown> & { type: string } }

/** the frames of a beat of a bat's wings and how long each is shown (the owner after video 10, 2 Dec 2026: «мышь летит
 *  без анимации»): a bat of the plan with no frames of its own that flies to a point, or is the plain flying `bat`,
 *  shows them in turn; a frame named by the plan (`bat_hang`, `bat_up`) stays as it is */
export const FLAP_FRAMES = ['up', 'mid', 'down', 'rise'], FLAP_EVERY = 0.06;
/** `has`: whether the library has a kind. Only the frames it has are taken; with fewer than two the bat keeps its own
 *  kind (video 8, v15, 3 Dec 2026: its library had only `bat_mail_up`, the frames it lacked would have blinked) */
export function flapping(p: Record<string, unknown>, has?: (kind: string) => boolean): Record<string, unknown> {
  const kind = String(p.kind ?? '');
  if (p.frames !== undefined || !/^bat(_[a-z0-9]+)*$/.test(kind) || /_(up|mid|down|rise|hang|spread)$/.test(kind)) return p;
  if (kind !== 'bat' && p.to === undefined) return p;
  const frames = FLAP_FRAMES.map((f) => `${kind}_${f}`).filter((k) => !has || has(k));
  return frames.length < 2 ? p : { ...p, frames, every: FLAP_EVERY };
}

/** the run of the reference look made lively: the reference's own walk (Takuto, measured), a run that leans forward
 *  a quarter (the chase of MSToons «LOVE CURSE», 0:07.5-0:08.9: the runner leans and looks back) and swings its arms
 *  wide with the elbows half bent; a straight standing leg as before (dip 0: «дёргаются коленки») */
export const LIVELY_STEP_LOOK: StepLook = { walk: { arms: 34, lean: 0, elbow: 0 }, run: { arms: 70, lean: 24, elbow: 45, dip: 0, brake: 18, lookBack: 70 } };
/** the poses of a strong reaction: they take a crouch before them and go past their mark (the references' «whole body»
 *  reaction: a wind-up, the move, an overshoot, then it stands) */
export const STRONG_POSES = new Set(['scared_hands_up', 'scream_arms_up', 'cheer_arms_up', 'power_spread', 'fist_pump', 'jolt_startle', 'hands_to_face_shock', 'angry_shout_point', 'angry_fists', 'point_laugh', 'throw_up_r', 'pull_back', 'push_hands', 'hold_up_trophy', 'laugh_bend', 'cast_hearts']);
/** a crouch before a strong pose: how deep (blocks of lift, downward) and how long */
export const WINDUP = { lift: -0.12, dur: 0.12 };
/** how fast a strong pose comes (seconds): the references' moves are 0.13-0.17 s with the peak in 0.03-0.07 s; ours took
 *  0.2-0.3 s with a small angle (the measure of 2 Dec 2026: the fastest moves of videos 9 and 10 were half the
 *  references'). Only the moves that mean something are this fast: a strong pose, a fright, the answer to a line */
export const STRONG_DUR = 0.14;
/** the faces of a fright or a surprise: the whole body jolts with them (a pose of its own, then back) */
export const FRIGHT_FACES = new Set(['fear', 'surprise', 'shock', 'scared']);
/** how long a body holds the jolt of a fright before it stands as it stood */
export const STARTLE_HOLD = 0.6;
/** a hero jolts at most once in so many seconds (the coordinator, 2 Dec 2026: a fright is in almost every scene of
 *  video 10, a jolt at each would be the jumpy heroes again) */
export const JOLT_EVERY = 3;
/** A face that turns to a fright or a surprise with no pose of the body near (0.4 s) jolts the whole body: the pose
 *  jolt_startle, fast and past its mark, held STARTLE_HOLD, then the body's own pose again (the references: the
 *  reaction is of the whole body, not the face alone). Nothing else is added: a body at rest stays at rest. */
export function startle<T extends { t?: number; pose?: unknown; face?: unknown; walk?: unknown; move?: unknown; enter?: unknown; lift?: unknown }>(acts: readonly T[], base: string, dur: number, o: { face?: string; since?: number } = {}): T[] & { last?: number } {
  // only a fright that comes after a calm face (not a fright held on), and not oftener than JOLT_EVERY a hero: `face` is
  // the face before the shot, `since` the seconds since the hero's last jolt (Infinity: none)
  const out = [...acts] as T[] & { last?: number };
  let face = o.face, lastAt = -(o.since ?? Infinity);
  for (const a of [...acts].sort((p, q) => (p.t ?? 0) - (q.t ?? 0))) {
    if (typeof a.face !== 'string') continue;
    const was = face, t = a.t ?? 0;
    face = a.face;
    if (!FRIGHT_FACES.has(a.face) || (was !== undefined && FRIGHT_FACES.has(was)) || t - lastAt < JOLT_EVERY) continue;
    if (t > dur - 0.3 || acts.some((b) => (b.pose !== undefined || b.walk !== undefined || b.move !== undefined || b.enter !== undefined) && Math.abs((b.t ?? 0) - t) < 0.4)) continue;
    out.push({ t: Math.round(t * 100) / 100, pose: 'jolt_startle', dur: STRONG_DUR, ease: 'pop' } as unknown as T);
    if (t + STARTLE_HOLD < dur - 0.2) out.push({ t: Math.round((t + STARTLE_HOLD) * 100) / 100, pose: base, dur: 0.3 } as unknown as T);
    lastAt = t;
  }
  out.sort((p, q) => (p.t ?? 0) - (q.t ?? 0));
  if (lastAt >= 0) out.last = lastAt;
  return out;
}
/** The acts of a body with its strong poses made whole-body: a crouch WINDUP.dur before the pose (where no jump, step
 *  or move of its own is near) and the pose eased `pop` (past the mark and back), at least 0.22 s long. */
export function punchy<T extends { t?: number; pose?: unknown; lift?: unknown; walk?: unknown; move?: unknown; enter?: unknown; dur?: unknown; ease?: unknown }>(acts: readonly T[]): T[] {
  const out: T[] = [];
  for (const a of acts) {
    if (typeof a.pose !== 'string' || !STRONG_POSES.has(a.pose) || a.ease !== undefined) { out.push(a); continue; }
    const t = a.t ?? 0, busy = acts.some((b) => b !== a && (b.lift !== undefined || b.walk !== undefined || b.move !== undefined || b.enter !== undefined) && Math.abs((b.t ?? 0) - t) < 0.3);
    if (!busy && t >= WINDUP.dur) out.push({ t: Math.round((t - WINDUP.dur) * 100) / 100, lift: WINDUP.lift, dur: WINDUP.dur, ease: 'linear' } as unknown as T);
    out.push({ ...a, ease: 'pop', dur: STRONG_DUR });
  }
  return out.sort((p, q) => (p.t ?? 0) - (q.t ?? 0));
}

/** a talk cut (StageOptions.intercut): a line longer than TALK_LONG, or the speaker in the frame in a row (all the shots
 *  on it before, of action too) and with this line longer than TALK_RUN while the line itself is at least TALK_LEAST;
 *  a piece about TALK_PIECE; the listener at most TALK_NEAR studs away */
export const TALK_LONG = 3.6, TALK_RUN = 4.0, TALK_LEAST = 1.4, TALK_PIECE = 1.8, TALK_NEAR = 14, TALK_CLOSE = 4.5;
/** The cuts of a talk (the animator of video 9, 2 Dec 2026, made them; the engine has them since): the listener's face
 *  seen from the speaker's side a little aside, a full shot of both from aside of the line between them, far enough for
 *  both whole, the speaker's face from the listener's side; by turns. All on one side of the line (`side` ±1); each
 *  carries the same shot from the other side (`cam.alt`), and render-blocky takes the other side for all the cuts of a
 *  talk (`cam.talk`) when this one stands in a wall or sees a hero through one. Lenses by where the two stand, not by a
 *  recipe's side: a reaction from the back of the head is no reaction. */
export function talkCuts(me: readonly number[], him: readonly number[], who: string, ear: string, n: number, group: number): Cut[] {
  const dx = me[0] - him[0], dz = me[1] - him[1], d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const lens = (side: number) => {
    // (a pair that stands close, under TALK_CLOSE: the lens of a face goes aside of the line, a three-quarter face, so
    // the other one is beside it and not at the lens: b15 and b20 of video 10, the speaker's back filled the listener's face)
    const px = -uz * side, pz = ux * side, close = d < TALK_CLOSE, near = close ? Math.min(0.8, d * 0.25) : Math.min(2.8, d * 0.6), aside = close ? 3.2 : 1.3;
    const face = (A: readonly number[], B: readonly number[]) => ({ eye: [r3(A[0] + ((B[0] - A[0]) / d) * near + px * aside), 4.4, r3(A[1] + ((B[1] - A[1]) / d) * near + pz * aside)] as [number, number, number], look: [r3(A[0]), 4.0, r3(A[1])] as [number, number, number], fov: 40 });
    const mid = [(me[0] + him[0]) / 2, (me[1] + him[1]) / 2], back = d * 1.1 + 6;
    const full = { eye: [r3(mid[0] + px * back), 4.6, r3(mid[1] + pz * back)] as [number, number, number], look: [r3(mid[0]), 2.6, r3(mid[1])] as [number, number, number], fov: 50 };
    return [{ on: ear, ...face(him, me) }, { on: who, ...full }, { on: who, ...face(me, him) }];
  };
  const one = lens(1), two = lens(-1);
  return Array.from({ length: n - 1 }, (_, k) => {
    const a = one[k % 3], b = two[k % 3];
    return { lens: 'point' as Lens, on: a.on, eye: a.eye, look: a.look, fov: a.fov, cam: { talk: group, alt: { eye: b.eye, look: b.look } } };
  });
}

/** a run cut into short shots (the reference's chase: a cut every 0.4-0.6 s): the length of a piece, the least run
 *  that is cut, and the lenses taken in turn: from behind, from the side, from the front as the hero comes on */
export const ACTION_PIECE = 0.5, ACTION_LEAST = 1.0;
/** how near the lens of a piece of a run stands (a share of its rig's distance): the runner about half the frame tall, as
 *  the chase of the reference has it (at the recipes' own 1.15-1.25 it was a third) */
export const ACTION_DIST = 0.8;
export const ACTION_LENSES: readonly Lens[] = ['behind', 'side', 'full'];
const GAITS_FAST = new Set(['run', 'sprint', 'flee', 'chase']);
/** The cuts of a beat whose hero runs (a walk of a fast gait, or `run`) for ACTION_LEAST seconds and more: one every
 *  ACTION_PIECE seconds over the run, each a lens of ACTION_LENSES in turn riding beside the runner (`cam.track`,
 *  render-blocky's standing lens moves with the hero instead of turning after it). Never where a cut would break an
 *  entrance (cutBreaks), never leaving a piece under 0.4 s. */
export function actionCuts(shot: PlanShot, on: string): (Cut & { at: number })[] {
  const acts = ((shot.actors[on]?.act ?? []) as { t?: number; dur?: number; walk?: unknown; gait?: string; run?: unknown }[]);
  const runs = acts.filter((x) => x.run !== undefined || (x.walk !== undefined && GAITS_FAST.has(String(x.gait ?? '')))).map((x) => [x.t ?? 0, Math.min(shot.dur, (x.t ?? 0) + (typeof x.dur === 'number' ? x.dur : shot.dur))] as [number, number]);
  const out: (Cut & { at: number })[] = [];
  let k = 0, last = 0;
  for (const [r0, r1] of runs) {
    if (r1 - r0 < ACTION_LEAST - 1e-6) continue;
    for (let t = Math.max(r0 + ACTION_PIECE, last + 0.4); t < Math.min(r1, shot.dur - 0.4) + 1e-6; t += ACTION_PIECE) {
      const at = Math.round(t * GRID) / GRID;
      if (at - last < 0.4 - 1e-6 || shot.dur - at < 0.4 - 1e-6 || cutBreaks(shot, at)) continue;
      out.push({ at, on, lens: ACTION_LENSES[k++ % ACTION_LENSES.length], cam: { track: true, action: true, dist: ACTION_DIST } });
      last = at;
    }
  }
  return out;
}

/** the most a standing lens comes nearer in a shot a beat pushes (a share of its distance): a slow push, not a fly-in */
export const HOLD_PUSH = 0.08;

interface LensRecipe { rig?: string; dist: number; aim?: number; az: number; move: Move; amount: number; dur: number }
/** distance is in shares of the rig's own; the default motion is what keeps the frame alive */
const LENSES: Record<Exclude<Lens, 'point'>, LensRecipe> = {
  // the head a little over half of the frame's height, as a close shot of the references has it (Takuto: 45-60%; the
  // owner of 26 Nov 2026: «делать как в рефах надо»; measured on the film's shots 101-112: dist 1.3 gives a head of 37%
  // of the frame, 1.2 of 40%, 1.0 of 48%, 0.85 of 57%); a little wider (the head about 44%); a third (at the waist);
  // the body whole. Until 26 Nov the two stood at 1.2 and 1.3 and the film had one close shot of 735
  face: { rig: 'face', dist: 0.9, aim: -0.45, az: 8, move: 'push', amount: 0.1, dur: 1.4 },
  close: { rig: 'face', dist: 1.1, aim: -0.45, az: 14, move: 'push', amount: 0.12, dur: 1.6 },
  medium: { rig: 'close', dist: 0.9, az: 20, move: 'orbit', amount: 16, dur: 1.9 },
  full: { rig: 'medium', dist: 1.0, az: 24, move: 'push', amount: 0.16, dur: 2.0 },
  wide: { rig: 'wide', dist: 0.78, az: 28, move: 'push', amount: 0.2, dur: 2.2 },
  low: { rig: 'low', dist: 0.9, az: 16, move: 'orbit', amount: 18, dur: 1.8 },
  worm: { rig: 'worm', dist: 1, az: 10, move: 'push', amount: 0.14, dur: 1.5 },
  high: { rig: 'high', dist: 1, az: 20, move: 'orbit', amount: 20, dur: 1.9 },
  top: { rig: 'top', dist: 1.25, az: 0, move: 'push', amount: 0.14, dur: 1.8 },
  side: { rig: 'medium', dist: 1.25, az: 80, move: 'push', amount: 0.1, dur: 1.8 },
  behind: { rig: 'medium', dist: 1.15, az: 158, move: 'push', amount: 0.14, dur: 1.8 },
};

export interface Take { file: string; seconds: number; alignment?: Alignment | null }
export interface StageOptions {
  id: string; fps?: number; width?: number; height?: number;
  cast: Record<string, unknown>; speakers?: Record<string, { color: string; voice?: string }>;
  /** the model and settings of the voices: with the voice of the speaker and the text they make the key of a take */
  voice?: { model: string; stability?: number; similarity?: number };
  /** the take of a key, when it is recorded */
  take?: (key: string) => Take | null;
  /** where a sound of the game lies, by its name in the game (`random/eat1`): the effects of the map bring their sounds */
  sound?: (name: string) => string | null | undefined;
  /** the folder of the film's library: the frames the stager adds by itself (a bat's wings) are only those it has */
  lib?: string;
  /** seconds after which a pose of an action (posehold.ts: hands up, a trophy, a point, a fright) goes back by itself to
   *  the pose before it (the coordinator, 4 Dec 2026: a pose set once in the script stayed to the end of the scene). Without
   *  it the pose stays as the script has it and the stage's notes name where it is held longer than the standard */
  poseBack?: number;
  life?: boolean | { breath?: number; sway?: number; look?: number };
  /** planted steps (on unless false); `{ look: 'reference' }` swings straight arms wide with an upright body (the
   *  cartoons made from skins, core StepLook) */
  steps?: boolean | { look: 'reference' | StepLook };
  /** how lively the lens is: every amount of motion (of a recipe or of a beat) times this (default 1) */
  motion?: number;
  /** degrees a lens that pushes or pulls also turns round what it looks at, to one side and the other by turns: the
   *  ground behind a hero slides, so a shot of a line does not stand (the measure of motion counts it) */
  swing?: number;
  /** how the lens stands. `hold` (the default since 1 Dec 2026): the lens stands where its shot begins and the hero
   *  moves in the frame; when the hero walks off, the lens turns after it slowly, a little late (render-blocky reads the
   *  plan's `lens: 'hold'`); no orbit round the hero, no push of a recipe, no `swing`. A push or an orbit is drawn only
   *  where a beat names it (`move`), a push slow and short. The owner of 1 Dec 2026 on the draft of video 9 (0:51, a
   *  wide shot of the sister with a push and an orbit: she stood in the middle and the world swam round her): «Вот это
   *  закрепление камеры мне вообще не нравится». `alive`: the lens of before (each recipe's push or orbit, the swing). */
  lens?: 'hold' | 'alive';
  /** how the heroes move with their words (gestures.ts): `calm` (the default since 2 Dec 2026, the owner after video 10:
   *  «персонажи балуются»): a pose of the hands not oftener than every 1.2 s, a jump only on a word in capitals, a
   *  listener answers a line with a pose, not a jump; between them the body breathes (the life of the render). `lively`:
   *  the manner of before (a spring on every word, a jump at every end of a line). `purpose` (the default since 3 Dec
   *  2026; the owner after compare.mp4 of the test minute: «слишком много рандомных движений… в рефе всё по существу»):
   *  a body moves only by what its beat asks. No gesture by itself (a line is said with the mouth; a gesture only where
   *  the beat names it, `gesture`), no listening poses, no start of the whole body at a change of the face, no look
   *  back in a run; in the render no nod of the head with the words, no turn of it to who speaks, no breath and no sway
   *  (the plan's `life` is { breath: 0, sway: 0, look: 0 }: the eyes blink and the mouth speaks, nothing else) */
  manner?: 'purpose' | 'calm' | 'lively';
  /** a run of the hero of a beat is cut into short shots from behind, the side and the front, the lens riding beside
   *  the runner (ACTION_PIECE; the owner after video 10, 2 Dec 2026: «намного хуже, чем в референсе»: the reference's
   *  chase cuts every 0.4-0.6 s, the hero half the frame; ours ran small in one wide shot of 1.5 s). On unless false. */
  action?: boolean;
  /** how big the body moves: `lively` (the default since 2 Dec 2026; the owner after video 10: «намного хуже, чем в
   *  референсе»; the fastest moves of our bodies were 4-9 %W/s against 17-21 of the references): the run of the
   *  reference look leans and swings wide (LIVELY_STEP_LOOK), a strong pose comes with a crouch before it and goes past
   *  its mark and back (`pop`). `plain`: as before. */
  body?: 'lively' | 'plain';
  /** a talk cut like the references' (the coordinator, 2 Dec 2026, video 9 c04: «Майки один средним планом 12 с почти
   *  одинаковых кадров»; the animator of video 9 made the rule in its stage.mjs, the engine has it since): a line held by
   *  one speaker long (TALK_LONG) or the speaker's time in the frame in a row too long (TALK_RUN) is cut about every
   *  TALK_PIECE seconds to the listener's face, a full shot of both and back to the speaker. On unless false. */
  intercut?: boolean;
  /** the manner of every hero (a name of gestures.ts STYLES): with it, who speaks moves with its words and who listens
   *  shifts its weight and answers the lines, by themselves (the standard: no body stands while a face talks) */
  gestures?: Record<string, string>;
  /** how a hero listens: `loop` (the default) shifts its weight from pose to pose all the time it is silent; `react`
   *  answers the end of a line it hears with one short pose and stands (gestures.ts listenActs). A plan staged without
   *  the field is the same byte for byte. */
  listen?: 'loop' | 'react';
  /** hold the standard's rules of the shots while building: a face asked for a shot with an action of a body, for the
   *  second face in a row with one of them silent, or past the share of faces, becomes a shot to the waist (`notes`) */
  rules?: boolean;
  /** where a line starts in its shot when the beat does not say (default 0.15; the standard lets 0.2) */
  lineAt?: number;
  /** the breath after the last line of a shot before the cut (default 0.3); less than zero: the cut comes that long
   *  before the line ends and its last sound goes over the next shot (a dialogue without pauses); the line of the next
   *  shot still waits for that sound to end */
  breath?: number;
  /** a shot with a line lasts as long as its lines, not as long as the recipe of its lens would hold it */
  tight?: boolean;
  /** a shot with a line longer than this many seconds is cut in two by a second angle (default with `rules`: the
   *  standard's `split`; 0: never) */
  split?: number;
}

export const takeKey = (voiceId: string, model: string, stability: number, similarity: number, text: string): string =>
  createHash('sha256').update(JSON.stringify([voiceId, model, stability, similarity, 1, text])).digest('hex').slice(0, 20);

const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** every shot lasts a whole count of frames of this rate, so a cut stands on the same moment whatever rate the film is
 *  drawn at (30 or 60), and a line of words that ends with its shot never shows on the first frame of the next */
export const GRID = 30;

export class Stage {
  private readonly o: StageOptions;
  private at: number[] = [0, 0, 0, 0];
  private light: string | undefined;
  private base: Record<string, unknown>[] = [];
  private actors = new Map<string, Standing>();
  private readonly shots: Record<string, unknown>[] = [];
  private readonly lines: Record<string, unknown>[] = [];
  private readonly captions: Record<string, unknown>[] = [];
  /** when the last line said so far ends */
  private heard = -Infinity;
  /** who walked to the end of the beat before, and at which gait */
  private readonly walked = new Map<string, string>();
  /** the last line of every speaker and when it ends */
  private readonly lastLine = new Map<string, { rec: Record<string, unknown>; end: number }>();
  private readonly cues: Record<string, unknown>[] = [];
  /** the lines whose takes are not recorded yet: for the file voice-lines.ts takes */
  readonly wanted: { id: string; voice: string; text: string; label: string }[] = [];
  private t = 0;
  /** the moment of each hero's last jolt of a fright (stager clock, seconds): not oftener than JOLT_EVERY */
  private readonly jolts = new Map<string, number>();
  private frames = 0;
  private n = 0;
  private stepOf: { id: string; t: number }[] = [];
  private ambient: Ambient | undefined;
  /** the block the ground of the scene crumbles into under a run, a landing, a drag */
  private ground = 'dirt';
  private faces = 0;
  private lastFace: { voiced: boolean } | null = null;
  /** what the stage changed by the rules of the standard, in words */
  readonly notes: string[] = [];
  private place: string | undefined;
  /** the things in the hands of a shot when a touch changes them (a thing given), and what each hand holds after it */
  private readonly shotProps = new Map<string, Record<string, unknown>[]>();
  private readonly afterProps = new Map<string, Record<string, unknown>[]>();
  private readonly places: Record<string, { at: number[]; main?: { at: number[]; size: number } }> = {};

  constructor(o: StageOptions) { this.o = o; }
  /** a pose of an action standing on a hero: since when (seconds of the stage), the plan it began in, the pose to go back to */
  private readonly poseHeld = new Map<string, { pose: string; since: number; shot: number; back?: string; told?: boolean }>();
  /** the poses of the library (`lib`) that are an action by their arms (posehold.ts armsOut): reach_window, hold_out_r... */
  private actionsRead?: Set<string>;
  private get actions(): Set<string> | undefined {
    if (!this.o.lib) return undefined;
    if (!this.actionsRead) {
      const all: Record<string, unknown> = {};
      for (const f of ['poses.json', 'engine-poses.json', 'blocky-poses.json']) {
        const p = path.join(this.o.lib, 'poses', f);
        if (fs.existsSync(p)) Object.assign(all, JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, unknown>);
      }
      this.actionsRead = actionPosesOf(all);
    }
    return this.actionsRead;
  }
  private holdPose(name: string, pose: unknown, at: number, was: string | undefined): void {
    const h = this.poseHeld.get(name);
    if (h && h.pose === pose) return;
    if (isActionPose(pose, this.actions)) this.poseHeld.set(name, { pose, since: at, shot: this.shots.length + 1, back: h ? h.back : isActionPose(was, this.actions) ? undefined : was });
    else this.poseHeld.delete(name);
  }
  /** whether the library of the stage (`lib`) has a kind: undefined without one (every kind is taken as there) */
  private readonly kinds = new Map<string, boolean>();
  private get has(): ((kind: string) => boolean) | undefined {
    const lib = this.o.lib;
    if (!lib) return undefined;
    return (kind) => {
      if (!this.kinds.has(kind)) this.kinds.set(kind, /^[A-Za-z0-9_]+$/.test(kind) && fs.existsSync(path.join(lib, 'props', `${kind}.json`)));
      return this.kinds.get(kind)!;
    };
  }

  /** a new place: where it stands in the world, its light, who stands where (the stage is cleared) */
  scene(at: number[], who: Record<string, Standing>, light?: string, o: { ambient?: Ambient; ground?: string; place?: string; main?: { at: [number, number, number]; size: number } } = {}): this {
    this.ground = o.ground ?? 'dirt';
    // the place and its main building (decision 53, the rule `establishing`): the first shot of a place shows it whole
    this.place = o.place;
    if (o.place) this.places[o.place] = { at: at.slice(0, 3), ...(o.main ? { main: { at: [at[0] + o.main.at[0], (at[1] ?? 0) + o.main.at[1], at[2] + o.main.at[2]], size: o.main.size } } : {}) };
    this.at = at; this.light = light; this.base = []; this.actors = new Map(Object.entries(who).map(([k, v]) => [k, { ...v }]));
    this.ambient = o.ambient;
    return this;
  }
  /** the props every shot of the scene has from now on (the grass over a pit not yet dug, then its carpet) */
  keep(props: Record<string, unknown>[]): this { this.base = props; return this; }
  /** a change of standing between beats */
  put(who: Record<string, Partial<Standing> | null>): this {
    for (const [k, v] of Object.entries(who)) { if (v === null) this.actors.delete(k); else this.actors.set(k, { ...(this.actors.get(k) ?? { place: [0, 0, 0] }), ...v } as Standing); }
    return this;
  }
  get now(): number { return this.t; }
  /** marks the start of a step of the script (for the report: where each step begins) */
  step(id: string): this { this.stepOf.push({ id, t: this.t }); return this; }

  beat(beat0: Beat): this {
    let b = beat0;
    // the faces before the beat sets its own: a face the beat changes carries its effect (anger, fear, love)
    const facesBefore = new Map([...this.actors].map(([k, v]) => [k, v.face]));
    const posesBefore = new Map([...this.actors].map(([k, v]) => [k, v.pose]));
    if (b.set) this.put(b.set);
    for (const [name, v] of Object.entries(b.set ?? {})) if (v && v.pose !== undefined) this.holdPose(name, v.pose, this.t, posesBefore.get(name));
    // a look together and the touches turn the bodies and bring them near before the shot is built
    let gaze: { at?: number[]; on?: string; who: string[] } | null = null;
    if (b.gaze) gaze = this.lookOf(b);
    const touchActs = this.touchesOf(b);
    if (touchActs.length) b = { ...b, acts: { ...(b.acts ?? {}) } };
    for (const { who, acts } of touchActs) (b.acts as Record<string, Act[]>)[who] = [...(b.acts?.[who] ?? []), ...acts];
    const hero = this.actors.get(b.on);
    if (!hero) throw new Error(`план ${this.shots.length + 1}: героя ${b.on} нет на сцене`);
    const k = this.n++;
    // (the talks heard so far: who has a line of its own in this stage is a listener before a villager with none)
    const talkers = new Set([...this.lines.map((l) => l.who as string), ...(b.say ? [b.say.who] : []), ...(b.more ?? []).map((m) => m.who)]);
    // the lines and their takes: the first at its moment, each next when the one before it ends (or over it)
    let lineDur = 0;
    const heardBefore = this.heard;
    const spoken: { who: string; t0: number; end: number; words: Word[]; text: string }[] = [];
    for (const [i, say] of [...(b.say ? [b.say] : []), ...(b.more ?? [])].entries()) {
      const sp = this.o.speakers?.[say.who], v = this.o.voice, before = spoken[i - 1];
      // (the first line of a shot never starts under the last sound of the shot before it: a cut that comes before a line
      // ends moves the picture, not the voices, and one voice never says two words at once)
      const t0 = say.t ?? (!before ? Math.max(this.o.lineAt ?? 0.15, r3(this.heard - this.t + 0.02)) : say.over !== undefined ? before.t0 + say.over : before.end + 0.12);
      let take: Take | null = null;
      if (sp?.voice && v) {
        const key = takeKey(sp.voice, v.model, v.stability ?? 0.5, v.similarity ?? 0.75, say.text);
        take = this.o.take?.(key) ?? null;
        if (!take) this.wanted.push({ id: `${this.shots.length + 1}-${say.who}`, voice: sp.voice, text: say.text, label: say.who });
      }
      // (the audio tags of the take, [laughs], are played by the voice and never shown or spoken as words: speech.ts)
      const heard = spokenText(say.text);
      const seconds = take?.seconds ?? Math.min(4.2, Math.max(1.0, 0.4 + 0.06 * heard.length));
      spoken.push({ who: say.who, t0, end: t0 + seconds, words: wordsOfTake(heard, seconds, spokenAlignment(say.text, take?.alignment)), text: heard });
      lineDur = Math.max(lineDur, t0 + seconds + (this.o.breath ?? 0.3));
      this.heard = Math.max(this.heard, this.t + t0 + seconds);
      // one voice never says two words at once: a line of a hero that starts while its own line before still sounds
      // breaks that line off there (a shout cut by a blow)
      const mine = this.lastLine.get(say.who), startAt = r3(this.t + t0);
      if (mine && mine.end > startAt + 0.02) mine.rec.stop = r3(startAt - (mine.rec.t as number));
      const rec: Record<string, unknown> = { t: startAt, who: say.who, text: heard, ...(take ? { voice: take.file } : {}), ...(say.sub === false ? { sub: false } : {}) };
      this.lines.push(rec);
      this.lastLine.set(say.who, { rec, end: this.t + t0 + seconds });
    }
    // a talk held by one speaker too long: cut to the listener, a full shot of both and back (StageOptions.intercut)
    // (`cut: false` in a beat says no cut at all: `!b.cut` let a talk cut through it, the animator of video 9, c10)
    if (this.o.intercut !== false && b.say && b.cut === undefined && b.lens !== 'point' && spoken.length) {
      const who = b.say.who, len = spoken[0].end - spoken[0].t0, me = this.actors.get(who)?.place;
      let run = 0;
      for (let q = this.shots.length - 1; q >= 0 && (this.shots[q].cam as { on?: unknown }).on === who; q--) run += this.shots[q].dur as number;
      if (me && (len > TALK_LONG || (run + len > TALK_RUN && len >= TALK_LEAST))) {
        // (the listener is one the beat shows: a hero the beat leaves out of its shot stays out, the cuts do not bring it in;
        // and one who has talked in this stage: a villager without lines, asleep or hanging on someone, is no reaction, c10
        // and c11 of video 9 got a sleeping trader and the back of a villager's head)
        const near = [...this.actors].filter(([id, a]) => id !== who && talkers.has(id) && (!b.cast || b.cast.includes(id)) && a.place && Math.hypot(a.place[0] - me[0], a.place[1] - me[1]) <= TALK_NEAR)
          .map(([id, a]) => ({ id, p: a.place, d: Math.hypot(a.place[0] - me[0], a.place[1] - me[1]), talks: talkers.has(id) }))
          .sort((p, q) => Number(q.talks) - Number(p.talks) || p.d - q.d);
        if (near.length) {
          const ear = near[0], n = Math.max(2, Math.ceil(len / TALK_PIECE));
          b = { ...b, cut: talkCuts(me as unknown as number[], ear.p as unknown as number[], who, ear.id, n, this.shots.length + 1) };
          this.notes.push(`план ${this.shots.length + 1}: разговор ${who} ${len.toFixed(1)} с разрезан на ${n} планов: слушатель ${ear.id}, общий план, говорящий`);
        }
      }
    }
    // the rules of the shots (the standard): a face is for a line or for a short reaction, never for a body in action,
    // never twice in a row with one of the two silent, and not more often than the share of faces lets
    const bodyActs = Object.values(b.acts ?? {}).some((acts) => acts.some((x) => x.walk !== undefined || x.enter !== undefined || x.move !== undefined || (typeof x.lift === 'number' && Math.abs(x.lift) >= 1)) || acts.filter((x) => x.pose !== undefined).length >= 3);
    let lens = b.lens, beat = b;
    const isFace = (l: Lens) => l === 'face' || l === 'close';
    // (a line of the shot before that still sounds under this one is its voice too: a face that listens to its end)
    const voiced = spoken.length > 0 || heardBefore > this.t + 0.4;
    if (this.o.rules && isFace(lens)) {
      const cap = norm('faces').max - 0.03, n = this.shots.length;
      // (a decision taken from an approved plan stands in place of the count: '' keeps the lens, a reason opens it)
      const decided = b.lensRule === 'keep' ? '' : b.lensRule?.startsWith('medium') ? b.lensRule.slice('medium'.length).replace(/^:\s*/, '') || 'так решено в одобренном плане' : null;
      const why = decided ?? (bodyActs ? 'в плане действие тела' : this.lastFace && (!voiced || !this.lastFace.voiced) ? 'второе лицо подряд, одно из двух без реплики'
        : n >= 6 && (this.faces + 1) / (n + 1) > cap ? `лиц уже ${this.faces} из ${n}, больше доли стандарта` : !voiced && (b.dur ?? LENSES[lens as 'face'].dur) > norm('empty').reaction + 1e-6 ? 'лицо без реплики дольше секунды' : '');
      if (why) { this.notes.push(`план ${n + 1}: объектив ${lens} заменён на medium: ${why}`); lens = 'medium'; const { move: _m, amount: _a, ...rest } = b; beat = rest as Beat; }
    }
    // a face or close lens on a hero whose own pose of the beat throws the arms up or out: the arms come at the lens and
    // cover a quarter to a half of the frame (the rule lens, 1 Dec 2026: 21 lines on the prison and the vampires; the
    // vampires' animator opened such beats one step wider in his stage.mjs, the rule is the stager's own now)
    if (this.o.rules && isFace(lens) && b.lensRule !== 'keep') {
      const flung = (b.acts?.[b.on] ?? []).find((x) => typeof x.pose === 'string' && ARMS_AT_LENS.test(x.pose))?.pose
        ?? (typeof b.set?.[b.on]?.pose === 'string' && ARMS_AT_LENS.test(b.set[b.on]!.pose as string) ? b.set[b.on]!.pose as string : undefined);
      if (flung) { const wider: Lens = lens === 'face' ? 'close' : 'medium'; this.notes.push(`план ${this.shots.length + 1}: объектив ${lens} заменён на ${wider}: поза ${flung} кидает руки к объективу`); lens = wider; }
    }
    this.lastFace = isFace(lens) ? { voiced } : null;
    if (isFace(lens)) this.faces++;
    const rec = lens === 'point' ? null : LENSES[lens];
    // who walks or runs is never shot from straight above: a body seen on its head reads as lying on the ground
    // (the coordinator's note to the pilot). A high lens at an angle shows the same way and the legs with it
    const goes = Object.values(b.acts ?? {}).some((acts) => acts.some((x) => x.walk !== undefined || x.enter !== undefined));
    const steep = lens === 'top' || (lens === 'point' && !!b.eye && !!b.look && Math.atan2(b.eye[1] - b.look[1], Math.hypot(b.eye[0] - b.look[0], b.eye[2] - b.look[2])) > (norm('top walk').degrees * Math.PI) / 180);
    if (goes && steep) throw new Error(`план ${this.shots.length + 1}: идущих и бегущих строго сверху не снимаем (выглядят лежащими): возьми объектив high или точку под углом до ${norm('top walk').degrees} градусов`);
    // a length the beat names is rounded to the grid of frames; one taken from a line is rounded up (the take fits)
    const least = this.o.tight && spoken.length ? 0.7 : rec?.dur ?? 1.6;
    const count = Math.max(1, b.dur !== undefined ? Math.round(b.dur * GRID) : Math.ceil(Math.max(lineDur, least) * GRID - 1e-6));
    const dur = count / GRID;
    // the lens: the recipe's rig round the hero, on the side the beat names or the recipe's own (mirrored every
    // other beat, so two shots of one kind do not look the same), moving unless told to stand
    // (who looks with the others does not turn to the lens: the cheat to the lens is off for the hero of a look)
    const cam = this.lensCam(lens, b.on, k, { az: b.az, move: beat.move, amount: beat.amount, eye: b.eye, look: b.look, fov: b.fov, cam: gaze?.who.includes(b.on) ? { ...(b.cam ?? {}), back: true } : b.cam });
    const names = b.cast ? [b.on, ...b.cast.filter((x) => x !== b.on)] : [...this.actors.keys()];
    const actors: Record<string, unknown> = {}, paceOn = new Map<string, string>(), backed = new Map<string, string | undefined>();
    for (const name of names) {
      const a = this.actors.get(name);
      if (!a) throw new Error(`план ${this.shots.length + 1}: актёра ${name} нет на сцене`);
      let own = [...(b.acts?.[name] ?? [])].sort((p, q) => (p.t ?? 0) - (q.t ?? 0));
      // a pose of an action held long enough goes back by itself (`poseBack`): in this shot, or at the start of the next
      const held = this.poseHeld.get(name);
      if (this.o.poseBack && held && a.pose === held.pose) {
        const u = r3(Math.max(0.1, held.since + this.o.poseBack - this.t));
        if (u < dur - 0.1 && !own.some((x) => x.pose !== undefined && (x.t ?? 0) <= u)) { own = [...own, { t: u, pose: held.back ?? 'rest', dur: 0.35, ease: 'smooth' }].sort((p, q) => (p.t ?? 0) - (q.t ?? 0)); backed.set(name, held.back); }
      }
      // a step goes on over a cut: who walked or ran to the end of the shot before and goes on at once in this one
      // comes into it already at its pace. Its way starts a little behind where it stands and a little before the
      // shot, so at the first frame it is where the stage has it and moving (the engine speeds a walk up over its
      // first 15%: a walk begun on the cut would start from a standstill)
      const went = this.walked.get(name), first = own.find((x) => x.walk !== undefined);
      // (a walk without a length takes the time its gait needs: the engine's 8 studs a second at a walk, 15 at a run)
      const wayOf = (x: Act) => { const w = x.walk as number[] | number[][], pts = (Array.isArray(w[0]) ? w : [w]) as number[][]; let len = 0, px = a.place[0], pz = a.place[1]; for (const q of pts) { len += Math.hypot(q[0] - px, q[1] - pz); px = q[0]; pz = q[1]; } return { pts, len, dur: typeof x.dur === 'number' ? x.dur : len / (x.gait === 'run' ? 15 : 8) }; };
      if (went && first && (first.t ?? 0) <= 0.2 && ((first.gait as string | undefined) ?? 'walk') === went && b.set?.[name]?.place === undefined) {
        const { pts, len, dur: wd } = wayOf(first), dx = pts[0][0] - a.place[0], dz = pts[0][1] - a.place[1], seg = Math.hypot(dx, dz);
        const lead = 0.3, f = lead / (wd + lead), vmax = 1 / (1 - 0.15 / 2 - 0.2 / 2), share = f < 0.15 ? (vmax * f * f) / 0.3 : vmax * (0.075 + (f - 0.15)), back = (share * len) / (1 - share);
        if (seg > 1e-6 && back > 0.05 && back < len) {
          a.place = [r3(a.place[0] - (dx / seg) * back), r3(a.place[1] - (dz / seg) * back), a.place[2], a.place[3]];
          own = own.map((x) => (x === first ? { ...x, t: r3((first.t ?? 0) - lead), dur: r3(wd + lead) } : x));
        }
      }
      // who goes to the end of this beat (or all but) hands its pace on to the next one
      for (const x of own) if (x.walk !== undefined && (x.t ?? 0) + wayOf(x).dur >= dur - 0.15) paceOn.set(name, (x.gait as string | undefined) ?? 'walk');
      // gestures by themselves: who speaks moves with its words, who does not shifts its weight and answers the lines.
      // A body the plan moves itself (a walk, a pose after a pose) keeps what the author wrote, with a spring at most
      const style = STYLES[this.o.gestures?.[name] ?? ''];
      let auto: GestureAct[] = [];
      const grips = !!b.held && (!!b.held[name] || Object.values(b.held).some((h) => h.by === name));
      const purpose = (this.o.manner ?? 'purpose') === 'purpose';
      const named = typeof b.gesture === 'string' ? (spoken[0]?.who === name ? b.gesture : undefined) : b.gesture?.[name];
      if (purpose && named && a.life !== false && !grips) {
        const base = a.pose ?? 'rest';
        for (const l of spoken.filter((x) => x.who === name)) auto.push(...namedActs(l.words, named, { base, from: l.t0, strong: STRONG_POSES.has(named) }));
      }
      if (!purpose && style && b.auto !== false && a.life !== false && !grips) {
        // while the plan itself carries the body (a walk, a slide) nothing is added; before and after it the body lives
        // (a hand held out to another, a hug: the pose is kept as long as the touch lasts)
        const carried = own.filter((x) => x.walk !== undefined || x.enter !== undefined || x.move !== undefined || typeof x.keep === 'number').map((x) => [x.t ?? 0, (x.t ?? 0) + (typeof x.keep === 'number' ? x.keep : typeof x.dur === 'number' ? x.dur : dur)] as [number, number]);
        const inCarry = (t: number) => carried.some(([p, q]) => t >= p - 0.1 && t < q + 0.05);
        const poses = !boundPose(a.pose) && !(a.props?.length) && !own.some((x) => x.pose !== undefined) && !carried.length, base = a.pose ?? 'rest';
        const mine = spoken.filter((l) => l.who === name), seed = seedOf(`${name}${this.shots.length}`);
        // no gesture of the hero of the shot brings a hand over its face for the side the lens stands on (with the
        // turn the lens makes round it during the shot)
        const azNow = (cam.az as number | undefined) ?? 0, turn = Math.abs((cam.orbit as number | undefined) ?? 0);
        const avoid = name === b.on ? (p: string) => coversFace(p, azNow) || coversFace(p, azNow - turn) || coversFace(p, azNow + turn) : undefined;
        const calm = (this.o.manner ?? 'calm') === 'calm';
        for (const l of mine) auto.push(...speakActs(l.words, style, { base, seed: seedOf(l.text), from: l.t0, poses, avoid, calm }));
        auto.push(...listenActs(dur, style, { base, seed, ends: spoken.filter((l) => l.who !== name).map((l) => l.end), busy: [...mine.map((l) => [l.t0, l.end] as [number, number]), ...carried], poses: poses && !mine.length, avoid, mode: this.o.listen, calm }));
        auto = auto.filter((g) => !inCarry(g.t));
      }
      let acts = (auto.length ? mergeActs(own, auto.filter((g) => g.t < dur - 0.05)) : own) as Act[];
      if ((this.o.body ?? 'lively') === 'lively' && !grips && purpose) acts = punchy(acts);
      else if ((this.o.body ?? 'lively') === 'lively' && !grips) {
        // (a face the beat sets for the whole shot counts as a change at its start, when it was another before)
        const was = facesBefore.get(name), now = a.face as string | undefined, faced = now && was !== undefined && was !== now ? [{ t: 0.05, face: now } as Act, ...acts] : acts;
        const since = this.jolts.has(name) ? this.t - this.jolts.get(name)! : Infinity;
        const jolted = startle(faced, (a.pose as string | undefined) ?? 'rest', dur, { face: was, since });
        if (jolted.last !== undefined) this.jolts.set(name, this.t + jolted.last);
        acts = punchy(faced === acts ? jolted : jolted.filter((x) => !(x.t === 0.05 && x.face === now && Object.keys(x).length === 2)));
      }
      // in a shot of a face a jump of its hero is a low one: a high one takes the head out of the frame
      const cap = name === b.on && lens === 'face' ? norm('headroom').face : name === b.on && lens === 'close' ? norm('headroom').close : 0;
      if (cap) acts = acts.map((x) => (typeof x.lift === 'number' && x.lift > cap && x.lift < 1 ? { ...x, lift: cap } : x));
      const props = this.shotProps.get(name) ?? a.props;
      actors[name] = { place: a.place[3] === undefined || a.place[3] === null ? a.place.slice(0, 3) : a.place, ...(a.pose ? { pose: a.pose } : {}), face: a.face ?? 'calm', ...(props?.length ? { props } : {}), ...(a.wear?.length ? { wear: a.wear } : {}), ...(a.life === false ? { life: false } : {}), ...(acts.length ? { act: acts } : {}), ...(b.held?.[name] ? { held: { ...b.held[name] } } : {}) };
    }
    const props = [...(b.bare ? [] : this.base), ...(b.props ?? [])];
    // the air of the scene lives where the heroes do not fill the frame: a few small things fly about the hero
    if (this.ambient?.kind && !b.bare && !isFace(lens) && lens !== 'medium') {
      const am = this.ambient as Ambient & { kind: string }, [h0, h1] = am.height ?? [1.5, 5];
      let x = seedOf(`${this.shots.length}${am.kind}`);
      const rnd = () => { x = (Math.imul(x ^ (x >>> 15), 2246822507) ^ Math.imul(x ^ (x >>> 13), 3266489909)) >>> 0; return x / 4294967296; };
      for (let i = 0; i < (am.count ?? 3); i++) {
        const from = [hero.place[0] + (rnd() * 2 - 1) * 9, h0 + rnd() * (h1 - h0), hero.place[1] + (rnd() * 2 - 1) * 7];
        props.push({ kind: am.kind, at: from, scale: am.scale ?? 0.1, to: [from[0] + (rnd() * 2 - 1) * 7, h0 + rnd() * (h1 - h0), from[2] + (rnd() * 2 - 1) * 5], tm: 0, dur, arc: 0.5 + rnd(), spin: 160, ease: 'linear' });
      }
    }
    // the effects: the ones the beat names, and the ones the map of actions asks for (a run, a drag, a landing, a
    // bite, a dig, a strong face), each with the game's sound. A face the beat has just set counts as a change of it
    const map: Record<string, Acting> = {};
    for (const [name, spec] of Object.entries(actors as Record<string, Acting>)) {
      const was = facesBefore.get(name), now = spec.face;
      map[name] = was !== undefined && now !== undefined && was !== now ? { ...spec, face: was, act: [{ t: 0.05, face: now }, ...(spec.act ?? [])] } : spec;
    }
    const auto = b.effects === false ? { fx: [], snd: [] } : autoEffects(map, dur, { ground: this.ground });
    const GROUNDED = new Set(['dust', 'crumbs', 'land', 'kick', 'drag', 'explosion']);
    // (what the beat stages itself is not doubled: its own hearts over a head, its own bites with their sounds)
    const own = (type: string, on: unknown) => (b.fx ?? []).some((g) => g.type === type && g.on === on);
    // the air of the scene as the game's particles (the petals of a wedding) is in every shot of it, round its hero
    const air = this.ambient?.fx && !b.bare ? [{ ...this.ambient.fx, on: b.on, t: 0, dur, key: 'air' }] : [];
    const fx = ([...(b.fx ?? []), ...air, ...auto.fx.filter((f) => !((f.type === 'hearts' || f.type === 'eat') && own(f.type, f.on)))] as Record<string, unknown>[])
      .map((f, i) => ({ ...(GROUNDED.has(f.type as string) && f.tex === undefined ? { tex: this.ground } : {}), ...f, seed: (this.shots.length + 1) * 131 + i }));
    for (const [u, name, gain, on, key] of auto.snd) { const file = key === 'eat' && own('eat', on) ? null : this.o.sound?.(name); if (file) this.cues.push({ t: r3(this.t + u), file, gain }); }
    // a bat that flies beats its wings (the frames the library makes beside a flying creature, blocky-library.ts)
    for (const [i, p] of props.entries()) {
      props[i] = flapping(p, this.has);
      const want = flapping(p);
      if (this.o.lib && want !== p && props[i] !== want) {
        const lack = (want.frames as string[]).filter((k) => !this.has!(k));
        const note = `${p.kind}: в библиотеке нет кадров ${lack.join(', ')}; ${props[i] === p ? 'летит своим кадром' : `машет кадрами ${(props[i].frames as string[]).join(', ')}`}`;
        if (!this.notes.includes(note)) this.notes.push(note);
      }
    }
    const whole = { dur, at: this.at, actors, cam, ...(fx.length ? { fx } : {}), ...(props.length ? { props } : {}), ...(b.light ?? this.light ? { light: b.light ?? this.light } : {}), ...(b.beam ? { beam: b.beam } : {}), ...(gaze ? { gaze } : {}), ...(this.place ? { place: this.place } : {}) } as PlanShot;
    // a second angle inside the shot: the ones the beat names, or the stage's own where a shot with a line is long
    const pieces: PlanShot[] = [whole];
    let from = 0, lensNow = lens;
    const cuts = this.cutsOf(b, whole, spoken);
    // (the pieces of a run cut by the stager are one action: its sound is in the first, the checks know them by `action`)
    if (cuts.some((c) => c.cam?.action)) whole.cam = { ...whole.cam, action: true };
    for (const c of cuts) {
      const said = spoken.find((l) => l.t0 <= c.at + 0.12 && l.end > c.at + 0.12), on = c.on ?? (said && actors[said.who] ? said.who : b.on);
      let next = c.lens ?? NEXT[lensNow];
      // the share of faces holds here too: a second angle goes to a face only while the standard lets it
      if (this.o.rules && !c.lens && isFace(next) && (isFace(lensNow) || (this.faces + 1) / (this.shots.length + pieces.length + 1) > norm('faces').max - 0.03)) next = lensNow === 'medium' ? 'full' : 'medium';
      // (the pieces stand on the grid of frames, as every shot does)
      const cutAt = Math.round(c.at * GRID), was = Math.round(from * GRID);
      const [a, rest] = splitShot(pieces.pop()!, (cutAt - was) / GRID, this.lensCam(next, on, this.n++, { az: c.az, move: c.move, amount: c.amount, eye: c.eye, look: c.look, fov: c.fov, cam: c.cam }));
      pieces.push({ ...a, dur: (cutAt - was) / GRID }, { ...rest, dur: (count - cutAt) / GRID });
      if (!b.cut) this.notes.push(`план ${this.shots.length + pieces.length - 1}: ${c.cam?.track ? 'бег' : 'длинный план с репликой'} разрезан на ${c.at.toFixed(2)} с ракурсом ${next}`);
      if (isFace(next)) this.faces++;
      this.lastFace = isFace(next) ? { voiced: true } : null;
      from = c.at; lensNow = next;
    }
    this.shots.push(...pieces);
    for (const [u, file, gain] of b.snd ?? []) this.cues.push({ t: r3(this.t + u), file, gain: gain ?? -8 });
    for (const [u0, u1, text, color, back] of b.title ?? []) this.captions.push({ t0: r3(this.t + u0), t1: r3(this.t + u1), text, color: color ?? '#ffffff', ...(back ? { back } : {}) });
    // a badge does not outlive its shot, and the same badge over the next shot is one badge that stays (it does not
    // blink at the cut)
    for (const [u0, u1, text, sun] of b.badge ?? []) {
      const t0 = r3(this.t + u0), t1 = r3(this.t + Math.min(u1, dur));
      let last: Record<string, unknown> | undefined;
      for (const c of this.captions) if (c.icon === 'sun') last = c;
      if (last && last.text === text && t0 - (last.t1 as number) < 0.05) last.t1 = t1;
      else this.captions.push({ t0, t1, text, color: '#ffff55', at: 'top', icon: 'sun', sun: sun ?? 0.6 });
    }
    for (const [u0, u1, text, color] of b.tag ?? []) this.captions.push({ t0: r3(this.t + u0), t1: r3(this.t + u1), text, color: color ?? '#ffffff', at: 'top' });
    // what the beat leaves behind: where a walk ended and how it faced, the last pose and face
    for (const [name, acts] of Object.entries(b.acts ?? {})) {
      const a = this.actors.get(name);
      if (!a) continue;
      for (const x of [...acts].sort((p, q) => (p.t ?? 0) - (q.t ?? 0))) {
        const walk = x.walk as number[] | number[][] | undefined;
        if (walk) {
          const pts = (Array.isArray(walk[0]) ? walk : [walk]) as number[][], from = pts.length > 1 ? pts[pts.length - 2] : [a.place[0], a.place[1]], to = pts[pts.length - 1];
          a.place = [to[0], to[1], r3((Math.atan2(-(to[0] - from[0]), -(to[1] - from[1])) * 180) / Math.PI), a.place[3]];
        }
        if (typeof x.turn === 'number') a.place = [a.place[0], a.place[1], a.place[2] + x.turn, a.place[3]];
        if (Array.isArray(x.move)) a.place = [a.place[0] + (x.move[0] as number), a.place[1] + (x.move[1] as number), a.place[2] + ((x.move[2] as number) ?? 0), a.place[3]];
        if (typeof x.pose === 'string') { this.holdPose(name, x.pose, this.t + (x.t ?? 0), a.pose); a.pose = x.pose; }
        if (typeof x.face === 'string') a.face = x.face;
      }
    }
    // a pose of an action gone back (`poseBack`) stands back after the shot, unless the script set another after it
    for (const [name, back] of backed) { const a = this.actors.get(name), h = this.poseHeld.get(name); if (a && h && a.pose === h.pose) { a.pose = back; this.poseHeld.delete(name); } }
    // a thing given stays in the hand that took it
    for (const [name, props] of this.afterProps) { const a = this.actors.get(name); if (a) a.props = props; }
    this.shotProps.clear(); this.afterProps.clear();
    this.walked.clear();
    for (const [name, gait] of paceOn) this.walked.set(name, gait);
    this.frames += count;
    this.t = this.frames / GRID;
    // a pose of an action held longer than the standard, or through the lines of others (posehold.ts): told once in the notes
    const ph = norm('posehold') as { seconds: number; lines: number };
    for (const [name, h] of this.poseHeld) {
      if (h.told || this.actors.get(name)?.pose !== h.pose) continue;
      const others = this.lines.filter((l) => l.who !== name && (l.t as number) >= h.since && (l.t as number) < this.t);
      if (this.t - h.since > ph.seconds + 1e-6 || others.length >= ph.lines) {
        h.told = true;
        this.notes.push(`план ${h.shot}: поза ${h.pose} у ${name} держится ${(this.t - h.since).toFixed(1)} с и дальше (с ${h.since.toFixed(1)} с)${others.length ? `, через реплики ${[...new Set(others.map((l) => l.who))].join(', ')}` : ''}: верни позу после действия (pose rest) или poseBack в опциях стейджера`);
      }
    }
    return this;
  }

  /** the turn (degrees, the stage's way: 0 looks to -z, 90 to -x) of a body at `from` that faces `to` (x, z) */
  private static yawTo(from: readonly (number | undefined)[], to: readonly (number | undefined)[]): number { return r3((Math.atan2(-(to[0]! - from[0]!), -(to[1]! - from[1]!)) * 180) / Math.PI); }
  private scaleOf(name: string): number { return ((this.o.cast[name] as { scale?: number } | undefined)?.scale) ?? 1; }

  /** A look together: every looker's body turns to the point (or the hero looked at); the heads turn in the tool. */
  private lookOf(b: Beat): { at?: number[]; on?: string; who: string[] } {
    const g = b.gaze!, names = b.cast ? [b.on, ...b.cast.filter((x) => x !== b.on)] : [...this.actors.keys()];
    if (g.on && !this.actors.has(g.on)) throw new Error(`план ${this.shots.length + 1}: смотреть на ${g.on}, а его нет на сцене`);
    if (!g.on && !g.at) throw new Error(`план ${this.shots.length + 1}: у взгляда нет ни точки (at), ни героя (on)`);
    const who = (g.who ?? names).filter((x) => x !== g.on);
    for (const name of who) {
      const a = this.actors.get(name);
      if (!a) throw new Error(`план ${this.shots.length + 1}: смотрит ${name}, а его нет на сцене`);
      const p = g.on ? this.actors.get(g.on)!.place : [g.at![0], g.at![2]];
      if (Math.hypot(p[0] - a.place[0], p[1] - a.place[1]) > 0.3) a.place = [a.place[0], a.place[1], Stage.yawTo(a.place, p), a.place[3]];
    }
    return { ...(g.on ? { on: g.on } : { at: g.at }), who };
  }

  /** The touches of a beat: the bodies turned to each other and brought near enough (a step when there is time for it),
   *  the hands reaching out at the moment, a thing given leaving one hand and coming into the other. */
  private touchesOf(b: Beat): { who: string; acts: Act[] }[] {
    const list = b.touch ? (Array.isArray(b.touch) ? b.touch : [b.touch]) : [], out: { who: string; acts: Act[] }[] = [];
    const add = (who: string, ...acts: Act[]) => out.push({ who, acts });
    for (const t of list) {
      const a = this.actors.get(t.who), o = this.actors.get(t.to), spec = TOUCH[t.kind];
      if (!a || !o) throw new Error(`план ${this.shots.length + 1}: ${t.kind} ${t.who} -> ${t.to}: ${!a ? t.who : t.to} нет на сцене`);
      if (!spec) throw new Error(`план ${this.shots.length + 1}: касания «${t.kind}» нет (есть: ${Object.keys(TOUCH).join(', ')})`);
      const at = t.at ?? 0.6, k = (this.scaleOf(t.who) + this.scaleOf(t.to)) / 2, need = spec.near * k;
      const dx = o.place[0] - a.place[0], dz = o.place[1] - a.place[1], d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
      // near enough: a step to the place in front of the other when the beat has time for it, otherwise it stands there
      // from the cut
      const spot = [r3(o.place[0] - ux * need), r3(o.place[1] - uz * need)];
      if (Math.abs(d - need) > 0.3) {
        const walkFor = at - 0.35;
        if (d > need && walkFor >= (d - need) / 10 && walkFor > 0.25) add(t.who, { t: 0, walk: spot, dur: r3(walkFor) });
        else a.place = [spot[0], spot[1], a.place[2], a.place[3]];
      }
      // facing each other; two right hands that meet turn a little to the left, so the hands come together
      const meet = t.kind === 'give' ? r3((Math.atan((0.94 * k) / (need / 2)) * 180 / Math.PI) * 0.8) : 0;
      a.place = [a.place[0], a.place[1], r3(Stage.yawTo([a.place[0], a.place[1]], o.place) + meet), a.place[3]];
      if (spec.other) o.place = [o.place[0], o.place[1], r3(Stage.yawTo(o.place, [a.place[0], a.place[1]]) + meet), o.place[3]];
      const base = (x: Standing) => x.pose ?? 'rest', hold = t.dur ?? (t.kind === 'hug' ? 1.0 : 0.9);
      if (t.kind === 'give') {
        const mine = this.shotProps.get(t.who) ?? a.props ?? [], i = mine.findIndex((p) => (!t.item || p.kind === t.item) && p.t1 === undefined);
        if (i < 0) throw new Error(`план ${this.shots.length + 1}: ${t.who} отдаёт ${t.item ?? 'вещь'}, а в руке у него ${t.item ? 'её нет' : 'ничего нет'}`);
        // (a thing in the left hand goes to the right one that reaches out: the hold of the other hand)
        const thing: Record<string, unknown> = { ...mine[i], hand: 'Right' }, { t0: _t0, t1: _t1, ...kept } = thing;
        this.shotProps.set(t.who, mine.map((p, j) => (j === i ? { ...thing, t1: r3(at) } : p)));
        this.shotProps.set(t.to, [...(this.shotProps.get(t.to) ?? o.props ?? []), { ...kept, t0: r3(at) }]);
        this.afterProps.set(t.who, mine.filter((_, j) => j !== i));
        this.afterProps.set(t.to, [...(this.afterProps.get(t.to) ?? o.props ?? []), kept]);
        add(t.who, { t: r3(Math.max(0, at - 0.35)), pose: spec.pose, dur: 0.3, keep: 0.65 }, { t: r3(at + 0.3), pose: base(a), dur: 0.3 });
        // (who takes draws the thing to itself at once: a thing in a hand held out stands up before its own face)
        add(t.to, { t: r3(Math.max(0, at - 0.25)), pose: spec.other!, dur: 0.25, keep: 0.05 }, { t: r3(at + 0.05), pose: base(o), dur: 0.25 });
        const pop = this.o.sound?.('random/pop');
        if (pop) this.cues.push({ t: r3(this.t + at), file: pop, gain: -10 });
      } else if (t.kind === 'push') {
        add(t.who, { t: r3(Math.max(0, at - 0.15)), pose: spec.pose, dur: 0.15, keep: 0.6 }, { t: r3(at + 0.45), pose: base(a), dur: 0.3 });
        add(t.to, { t: r3(at), move: [r3(ux * 1.6 * k), r3(uz * 1.6 * k)], dur: 0.35 });
      } else if (t.kind === 'pull') {
        add(t.who, { t: r3(Math.max(0, at - 0.2)), pose: spec.pose, dur: 0.2, keep: 0.8 }, { t: r3(at + 0.6), pose: base(a), dur: 0.3 });
        add(t.to, { t: r3(at), move: [r3(-ux * 0.9 * k), r3(-uz * 0.9 * k)], dur: 0.4 });
      } else {
        add(t.who, { t: r3(Math.max(0, at - 0.3)), pose: spec.pose, dur: 0.3, keep: hold + 0.3 }, { t: r3(at + hold), pose: base(a), dur: 0.3 });
        if (spec.other) add(t.to, { t: r3(Math.max(0, at - 0.3)), pose: spec.other, dur: 0.3, keep: hold + 0.3 }, { t: r3(at + hold), pose: base(o), dur: 0.3 });
      }
    }
    return out;
  }

  /** The lens of a shot by its recipe: the rig round the hero, on the side the beat names or the recipe's own (mirrored
   *  every other shot, so two shots of one kind do not look the same), moving unless told to stand. */
  /** the lens stands (StageOptions.lens) */
  private get held(): boolean { return (this.o.lens ?? 'hold') === 'hold'; }

  private lensCam(lens: Lens, on: string, k: number, o: { az?: number; move?: Move; amount?: number; eye?: number[]; look?: number[]; fov?: number; cam?: Record<string, unknown> }): Record<string, unknown> {
    const rec = lens === 'point' ? null : LENSES[lens];
    const flip = k % 2 ? -1 : 1, move = o.move ?? rec?.move ?? 'push';
    // (a lens at a face comes nearer only a little: the head already fills the frame, a long push takes the eyes out of it)
    const amount = lens === 'face' && move !== 'orbit' ? Math.min(norm('headroom').push, (o.amount ?? rec?.amount ?? 0.12) * (this.o.motion ?? 1)) : (o.amount ?? rec?.amount ?? 0.12) * (this.o.motion ?? 1);
    const swing = this.o.swing ? { orbit: this.o.swing * flip } : {};
    const motion = this.held
      // (a standing lens: only a move the beat names; a push of it is slow and short, an orbit carries its reason)
      ? (o.move === 'push' || o.move === 'pull' ? { push: (o.move === 'pull' ? -1 : 1) * Math.min(HOLD_PUSH, Math.abs(amount)), ease: 'smooth' } : o.move === 'orbit' ? { orbit: amount * flip, why: 'beat' } : {})
      : move === 'push' ? { push: amount, ...swing, ease: 'smooth' } : move === 'pull' ? { push: -amount, ...swing, ease: 'smooth' } : move === 'orbit' ? { orbit: amount * flip, push: 0.05 } : {};
    return rec
      ? { on, rig: rec.rig, auto: false, az: o.az ?? rec.az * flip, dist: rec.dist, ...(rec.aim !== undefined ? { aim: rec.aim } : {}), ...motion, ...(o.cam ?? {}) }
      : { on, eye: o.eye, look: o.look, fov: o.fov ?? 40, ...motion, ...(o.cam ?? {}) };
  }

  /** Where a shot is cut by a second angle: at the moments the beat names, or, for a shot with a line longer than the
   *  standard lets, at a word near each even share of it (the start of a next line first), never inside a flight and
   *  never leaving a piece too short to read. */
  private cutsOf(b: Beat, shot: PlanShot, spoken: readonly { t0: number; end: number; words: Word[] }[]): (Cut & { at: number })[] {
    if (b.cut === false) return [];
    if (!b.cut && this.o.action !== false) { const run = actionCuts(shot, b.on); if (run.length) return run; }
    const dur = shot.dur, least = norm('split').piece, grid = (x: number) => Math.round(x * GRID) / GRID;
    const named = b.cut ? (Array.isArray(b.cut) ? b.cut : [b.cut]) : null, limit = this.o.split ?? (this.o.rules ? norm('split').max : 0);
    const n = named ? named.length + 1 : limit > 0 && spoken.length && dur > limit + 1e-6 ? Math.ceil(dur / limit - 1e-6) : 1;
    // the moments a cut reads well: a breath before a word, best before the first word of a next line
    const speechEnd = Math.max(0, ...spoken.map((l) => l.end));
    const words = spoken.flatMap((l, i) => l.words.map((w, j) => ({ t: l.t0 + w.t0 - 0.05, line: i > 0 && j === 0 }))).filter((w) => w.t > least && w.t < dur - least);
    const out: (Cut & { at: number })[] = [];
    let last = 0;
    for (let i = 1; i < n; i++) {
      const c = named?.[i - 1] ?? {}, target = c.at ?? (dur * i) / n;
      let at = c.at !== undefined ? grid(c.at) : NaN;
      if (c.at === undefined) {
        // (a piece after the cut keeps 0.4 s of a line: a second angle on the breath after the last word is an empty shot)
        const fits = (t: number) => t - last >= least - 1e-6 && dur - t >= least - 1e-6 && !cutBreaks(shot, t) && speechEnd - t >= 0.4;
        const near = words.map((w) => ({ t: grid(w.t), far: Math.abs(w.t - target) - (w.line ? 0.3 : 0) })).filter((w) => fits(w.t) && Math.abs(w.t - target) <= (dur / n) * 0.45).sort((p, q) => p.far - q.far)[0];
        at = near ? near.t : fits(grid(target)) ? grid(target) : NaN;
      }
      if (!(at > last + 1e-6 && at < dur - 1e-6)) continue;
      out.push({ ...c, at });
      last = at;
    }
    return out;
  }

  /** The plan for render-blocky, with the audio the caller gives (music, steps, sources) and its known gaps. */
  plan(audio: Record<string, unknown> = {}, accept: { gap: string; why: string }[] = []): Record<string, unknown> {
    const { cues = [], ...rest } = audio as { cues?: Record<string, unknown>[] };
    return {
      id: this.o.id, fps: this.o.fps ?? 30, width: this.o.width ?? 1920, height: this.o.height ?? 1080, cast: this.o.cast,
      speakers: Object.fromEntries(Object.entries(this.o.speakers ?? {}).map(([k, v]) => [k, { color: v.color }])),
      life: this.lifeOf(), ...(this.o.steps ?? true ? { steps: typeof this.o.steps === 'object' ? this.livelySteps(this.o.steps) : true } : {}),
      shots: this.shots, lines: this.lines, captions: this.captions,
      audio: { ...rest, cues: [...cues, ...this.cues].sort((p, q) => (p.t as number) - (q.t as number)) },
      ...(this.held ? { lens: 'hold' } : {}),
      accept, _steps: this.stepOf, ...(this.notes.length ? { _notes: this.notes } : {}), ...(Object.keys(this.places).length ? { places: this.places } : {}),
    };
  }
  /** the life of the pauses the plan asks the render for. In the manner `purpose` the life is the eyes and the mouth
   *  alone ({ breath: 0, sway: 0, look: 0 }), also where the stage says `life: true` (every stage.mjs of the films said
   *  it when it was the default: the nod, the breath and the sway came back by that word, the test minute m01 of 3 Dec
   *  2026); a stage that wants them gives their shares itself */
  private lifeOf(): boolean | { breath?: number; sway?: number; look?: number } {
    const purpose = (this.o.manner ?? 'purpose') === 'purpose', life = this.o.life ?? true;
    return purpose && life === true ? { breath: 0, sway: 0, look: 0 } : life;
  }
  /** the reference look of the steps made lively (LIVELY_STEP_LOOK) unless the body is `plain` */
  private livelySteps(steps: { look: 'reference' | StepLook }): { look: 'reference' | StepLook } {
    if (steps.look !== 'reference' || (this.o.body ?? 'lively') !== 'lively') return steps;
    // (purpose: the runner looks back only where its beat says so; the reference's runners look ahead)
    if ((this.o.manner ?? 'purpose') === 'purpose') { const { lookBack: _, ...run } = LIVELY_STEP_LOOK.run!; return { ...steps, look: { ...LIVELY_STEP_LOOK, run } }; }
    return { ...steps, look: LIVELY_STEP_LOOK };
  }
  get seconds(): number { return this.t; }
  get count(): number { return this.shots.length; }
}
