// evaluate(t): the whole scene of one frame as data. Port of tools/shots/ShotRig.luau R.frame and the pose math of
// staging-lib/StagingRig.luau S.apply: poses and actions on words, run cycles, jumps and falls, faces, price tags, hand
// props, the camera rig with auto framing for the Shorts safe zone, moves, soft cut on the key word, hits, and the
// part effects (cash, flash, dust, fire, poof, sparkles). Pure: everything it needs comes in as arguments.
import type { CFrame, Vec3, RGB, Episode, Resolved, ResolvedShot, SceneState, ActorState, PropState, LabelState, FxState, LightState, PartRecord, R6Joint, R6Part } from '@sancho/schema';
import { IDENTITY, add, sub, scale, dot, cross, len, unit, UP, cf, at, mul, chain, inv, point, position, rotation, angles, rad, deg, lookAt, fromAxisAngle, vector } from './cframe.ts';
import { actionOffsets, angleTo, beatPulse, bodyActions, cameraGrowth, ease, eyesAt, gaitOffsets, growKeys, growthAt, knockedAt, snoreZs, walkAt, walkKeys } from './motion.ts';
import { DEFAULT_STEP_LOOK, REFERENCE_STEP_LOOK, legTo, soleUp, standing, stepsAt, turnOnSpot, turnSteps, type Legs, type Side, type StepLook, type StepState } from './steps.ts';
import { FLY_CARRY_LEAN, flailJoints, flyAt, flyJoints, flyLean, type FlyPoint } from './fly.ts';
import { DIG_GRIP, LIE_GRIP, gameHold, gripTurn, isTool, itemArm, toolTip, type ItemDisplay } from './hold.ts';
import { DIG, DIG_EVERY, actDur, digAt, digLean, digPath, digToss, digTurn, digUp, reachTo, reachWeight, toolTo, type ToolEnd } from './reach.ts';

// ---------------------------------------------------------------- inputs

export type Joint3 = [number, number, number];
/** relbow, lelbow: how far the elbow is bent, degrees (ADR 0012): for a body drawn with elbows; the forearm and what the hand holds turn with it.
 *  rknee, lknee: the same for the knees (who sits on a chair has its shins down) */
export interface Pose { neck?: Joint3; rshoulder?: Joint3; lshoulder?: Joint3; rhip?: Joint3; lhip?: Joint3; torso?: Joint3; root?: Joint3; drop?: number; relbow?: number; lelbow?: number; rknee?: number; lknee?: number; [k: string]: unknown }
export type PoseLibrary = Record<string, Pose>;

/** Body of one dressed warehouse actor at scale 1 (backends/studio/data/rigs-*.json). */
export interface RigMetrics {
  torso_size: Vec3; head_size: Vec3; arm_size: Vec3;
  torso_rel: CFrame;                     // torso relative to the ground point under the model
  rest: Partial<Record<R6Part, CFrame>>; // limbs relative to the torso at rest
  extras?: { name: string; follow: string; rest: CFrame; size: Vec3 }[]; // accessory handles: rest relative to the torso, followed limb
  /** the head with everything on it (hair, hats, glasses) as drawn, in the Head frame (rigs data, from the asset library) */
  head_zone?: { center: Vec3; size: Vec3 };
  /** a body that is not the R6 (the blocky player, ADR 0012): the points its limbs turn about, relative to the torso
   *  centre at scale 1, and the half sizes of its parts (for the floor under a posed body). Absent: the R6's own. */
  pivots?: Partial<Record<R6Part, Vec3>>;
  half?: Partial<Record<R6Part, Vec3>>;
}

export interface EvalContext {
  episode: Episode;
  resolved: Resolved;
  poses: PoseLibrary;
  rigs: Record<string, RigMetrics>;      // by warehouse model name, role__outfit
  frame: { top: number; head_target: number; hero_target: number; head_min?: number; right?: number; left?: number; establish_head_min?: number; caption_band?: number[] };
  light?: LightState;
  /** reproduce ShotRig of 13 Nov 2026 exactly (golden tests against Studio): the pose drop switches at once and the punch
   *  side follows the subject every frame. Off by default: both made jumps the motion gates catch (6.2, 4.6). */
  compat?: boolean;
  /** warehouse props (ServerStorage.WH.Props, backends/studio/tools/prop_metrics.py): held the way Warehouse.luau WH.prop holds them */
  whProps?: Record<string, WarehouseProp>;
  /** planted steps (ADR 0012): a walk whose feet stand where they stepped, with knees, a turn on the spot before the
   *  way and arcs at its corners (steps.ts). Off: the swing of ADR 0008, frame for frame. `stepLook` is how the upper body
   *  goes with them: 'reference' (wide straight arms, an upright body: the cartoons made from skins) or its own numbers;
   *  the engine's own look unless said. */
  steps?: boolean;
  stepLook?: 'reference' | StepLook;
}

/** `display`: an item of the game (ADR 0014): held and worn as the game holds and wears it (hold.ts), not by the grip */
export interface WarehouseProp { scale: number; box_center: Vec3; box_size: Vec3; grip: Vec3 | null; hold: boolean; display?: ItemDisplay; turn?: number[]; size?: number }

// ---------------------------------------------------------------- helpers (ShotRig)

const JOINTS = ['neck', 'rshoulder', 'lshoulder', 'rhip', 'lhip', 'torso', 'root'] as const;
type FullPose = Record<(typeof JOINTS)[number], Joint3>;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const lua = (x: unknown) => x !== undefined && x !== null && x !== false;

function mix(a: Pose, b: Pose, w: number): FullPose {
  const out = {} as FullPose;
  for (const j of JOINTS) {
    const pa = (a[j] as Joint3) ?? [0, 0, 0], pb = (b[j] as Joint3) ?? [0, 0, 0];
    out[j] = [pa[0] + (pb[0] - pa[0]) * w, pa[1] + (pb[1] - pa[1]) * w, pa[2] + (pb[2] - pa[2]) * w];
  }
  return out;
}
/** how much of the reach of an act is on at the moment `u` of its shot (`dur`: the whole way there and back, 1 s;
 *  `hold`: how long the hand stays on the point, 0.2 s) */
function reachOn(a: { reach?: unknown; hold?: unknown; dur?: unknown; t?: number }, u: number): number {
  if (!Array.isArray(a.reach) || a.reach.length < 3) return 0;
  const hold = Math.max(0, (a.hold as number) ?? 0.2), whole = Math.max((a.dur as number) ?? 1, hold + 0.2);
  return reachWeight(u, a.t ?? 0, (whole - hold) / 2, hold);
}
/** the dig of an act at the moment `u` of its shot (reach.ts, digAt): how much of it is on, the stroke, the phase */
function digOn(a: { dig?: unknown; dur?: unknown; every?: unknown; t?: number }, u: number): { w: number; stroke: number; p: number } {
  if (!Array.isArray(a.dig) || a.dig.length < 3) return { w: 0, stroke: 0, p: 0 };
  const every = Math.max(0.4, (a.every as number) ?? DIG_EVERY);
  return digAt(u, a.t ?? 0, (a.dur as number) ?? every, every);
}
/** How much the hand of a pose is tucked against the body, 0-1 (the owner, 26 Nov 2026, eight notes of one viewing:
 *  «лопата в руке, а не в кисти»): the game holds an item at the end of a straight arm, out of the body's outline; a
 *  pose that bends the arm (a run, arms crossed, a hand on the chest) brought the item to the chest and the chin, where
 *  it reads as tucked under the arm. `sh`: the shoulder's angles of the pose, degrees; `elbow`: its bend. The hand in
 *  the torso's own frame of an R6 body at scale 1 (a torso 2 x 2 x 1, an arm 2 long from its pivot half a stud under
 *  the shoulder's top, forward is -z). Not tucked, the plan's pose stays: a hand held out (the arm nearly straight, the
 *  hand a stud and more before the body on its own side: it gives, shows, points, carries), raised to the face or over
 *  the head (it eats, drinks, calls, cheers), out to a side, down by the knee. Everything else is tucked: a bent arm
 *  with its fist before the chest, an arm across the body, a hand behind the back. */
export function tuckedHand(sh: readonly number[], elbow: number, side: 'Right' | 'Left'): number {
  const left = side === 'Left', name = left ? 'lshoulder' : 'rshoulder';
  const h = point(chain(at([left ? -1.5 : 1.5, 0.5, 0]), jointCF(name, [sh[0] ?? 0, sh[1] ?? 0, sh[2] ?? 0]), at([0, -0.5, 0]), angles(rad(elbow || 0), 0, 0)), [0, -1.15, 0]);
  const fade = (v: number, a: number, b: number) => 1 - clamp((v - a) / (b - a), 0, 1);
  const own = h[0] * (left ? -1 : 1), reach = Math.hypot(own - 1.5, h[1] - 0.5, h[2]) / 1.65;
  const heldOut = (1 - fade(reach, 0.75, 0.9)) * (1 - fade(-h[2], 1.0, 1.4)) * (1 - fade(own, 0.2, 0.8));
  // (at the mouth: the elbow folded, the fist up before the face on the middle of the body; arms crossed keep the
  // elbow open)
  const atMouth = (1 - fade(elbow || 0, 60, 90)) * (1 - fade(h[1], 0.4, 0.8)) * fade(Math.abs(h[0]), 1.0, 1.4);
  return (1 - heldOut) * (1 - atMouth) * fade(Math.abs(h[0]), 2.2, 2.8) * fade(h[1], 1.1, 1.4) * fade(-h[1], 1.4, 1.8);
}
/** a pose of a gait: a body on its way (run_happy, run_scared, walk_step), by its name or by its own mark `gait` */
const isGaitPose = (name: unknown, pose: Pose): boolean => (pose as { gait?: boolean }).gait === true || (typeof name === 'string' && /^(run|walk|jog|sprint)(_|$)/.test(name));
const rnd = (seed: number) => { const x = Math.sin(seed * 12.9898) * 43758.5453; return x - Math.floor(x); };

// ---------------------------------------------------------------- rig (StagingRig.apply)

const LIMBS: [R6Part, keyof FullPose, Vec3][] = [
  ['Head', 'neck', [0, 1, 0]], ['Right Arm', 'rshoulder', [1.5, 0.5, 0]], ['Left Arm', 'lshoulder', [-1.5, 0.5, 0]],
  ['Right Leg', 'rhip', [0.5, -1, 0]], ['Left Leg', 'lhip', [-0.5, -1, 0]],
];
function jointCF(name: string, a?: Joint3): CFrame {
  const [x, y, z] = (a ?? [0, 0, 0]).map(rad);
  if (name === 'neck') return chain(angles(0, y, 0), angles(-x, 0, 0), angles(0, 0, -z));
  if (name === 'rshoulder' || name === 'rhip') return chain(angles(0, z, 0), angles(x, 0, 0), angles(0, 0, y));
  if (name === 'lshoulder' || name === 'lhip') return chain(angles(0, -z, 0), angles(x, 0, 0), angles(0, 0, -y));
  return cf(0, 0, 0);
}
// standard R6 Motor6D C0 (at scale 1); joint transform = C0^-1 * motion * C0 makes a Motor6D rig match StagingRig
const C0: Record<string, CFrame> = {
  Neck: [0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 1, 0],
  'Right Shoulder': [1, 0.5, 0, 0, 0, 1, 0, 1, 0, -1, 0, 0],
  'Left Shoulder': [-1, 0.5, 0, 0, 0, -1, 0, 1, 0, 1, 0, 0],
  'Right Hip': [1, -1, 0, 0, 0, 1, 0, 1, 0, -1, 0, 0],
  'Left Hip': [-1, -1, 0, 0, 0, -1, 0, 1, 0, 1, 0, 0],
};
const JOINT_OF: Record<string, R6Joint> = { Head: 'Neck', 'Right Arm': 'Right Shoulder', 'Left Arm': 'Left Shoulder', 'Right Leg': 'Right Hip', 'Left Leg': 'Left Hip' };

export interface Body { torso: CFrame; parts: Record<R6Part, CFrame>; joints: Partial<Record<R6Joint, CFrame>>; k: number; headSizeY: number; armSizeY: number }

/** rig at uniform scale s */
export interface ScaledRig { k: number; torsoRel: CFrame; rest: Record<R6Part, CFrame>; headSizeY: number; armSizeY: number; headSize: Vec3; extras: { follow: string; rest: CFrame; size: Vec3 }[]; headZone?: { center: Vec3; size: Vec3 };
  pivots?: Partial<Record<R6Part, Vec3>>; half?: Partial<Record<R6Part, Vec3>> }
/** body metrics of a cast member (role and outfit, a scale variant takes its base's): an asset the warehouse does not
 *  have is an error with its requirement number, never another outfit in its place (audit K4) */
export function rigMetricsOf(rigs: Record<string, RigMetrics>, cast: Record<string, { role?: string; outfit?: number | string }>, name: string): RigMetrics {
  const c = cast[name];
  if (!c) throw new Error(`4.2: no actor ${name} in the cast`);
  const key = `${c.role}__${c.outfit ?? 1}`;
  const m = rigs[key];
  if (!m) throw new Error(`4.2: no body metrics for ${name} (${key}) in the warehouse`);
  return m;
}

export function scaleRig(m: RigMetrics, s: number): ScaledRig {
  const sc = (c: CFrame): CFrame => [c[0] * s, c[1] * s, c[2] * s, c[3], c[4], c[5], c[6], c[7], c[8], c[9], c[10], c[11]];
  const rest = {} as Record<R6Part, CFrame>;
  for (const [p, c] of Object.entries(m.rest)) rest[p as R6Part] = sc(c as CFrame);
  rest.Torso = cf(0, 0, 0);
  return { k: (m.torso_size[1] * s) / 2, torsoRel: sc(m.torso_rel), rest, headSizeY: m.head_size[1] * s, armSizeY: m.arm_size[1] * s, headSize: scale(m.head_size, s),
    extras: (m.extras ?? []).map((e) => ({ follow: e.follow, rest: sc(e.rest), size: scale(e.size, s) })),
    ...(m.head_zone ? { headZone: { center: scale(m.head_zone.center, s), size: scale(m.head_zone.size, s) } } : {}),
    ...(m.pivots ? { pivots: Object.fromEntries(Object.entries(m.pivots).map(([p, v]) => [p, scale(v as Vec3, s)])) } : {}),
    ...(m.half ? { half: Object.fromEntries(Object.entries(m.half).map(([p, v]) => [p, scale(v as Vec3, s)])) } : {}) };
}

export function applyPose(rig: ScaledRig, pose: Pose, place: CFrame): Body {
  const rt = (pose.root as Joint3) ?? [0, 0, 0];
  place = chain(place, cf(rt[0] ?? 0, 0, rt[1] ?? 0), angles(0, rad(rt[2] ?? 0), 0));
  const tp = (pose.torso as Joint3) ?? [0, 0, 0];
  const k = rig.k;
  const hip = cf(0, -1 * k, 0);
  const torsoRot = chain(angles(0, rad(tp[1] ?? 0), 0), angles(-rad(tp[0] ?? 0), 0, 0), angles(0, 0, -rad(tp[2] ?? 0)));
  const T = chain(place, rig.torsoRel, hip, torsoRot, inv(hip));
  const parts = { Torso: T } as Record<R6Part, CFrame>;
  const joints: Partial<Record<R6Joint, CFrame>> = {};
  for (const [limb, j, off] of LIMBS) {
    // the body's own pivot when it names one (ADR 0012); its Motor6D then has its C0 there, with the R6 rotation
    const own = rig.pivots?.[limb];
    const piv = own ? cf(own[0], own[1], own[2]) : cf(off[0] * k, off[1] * k, off[2] * k);
    const motion = chain(piv, jointCF(j, pose[j] as Joint3), inv(piv));
    parts[limb] = chain(T, motion, rig.rest[limb] ?? cf(0, 0, 0));
    const c0 = C0[JOINT_OF[limb]];
    const c0s: CFrame = own ? [own[0], own[1], own[2], c0[3], c0[4], c0[5], c0[6], c0[7], c0[8], c0[9], c0[10], c0[11]]
      : [c0[0] * k, c0[1] * k, c0[2] * k, c0[3], c0[4], c0[5], c0[6], c0[7], c0[8], c0[9], c0[10], c0[11]];
    joints[JOINT_OF[limb]] = chain(inv(c0s), motion, c0s);
  }
  return { torso: T, parts, joints, k, headSizeY: rig.headSizeY, armSizeY: rig.armSizeY };
}

/** How far over a flat floor the drop of a pose leaves a body, studs at the rig's size (the owner's notes on bodies that
 *  hang over the ground, #260 and 22 more; the beach, 26 Nov 2026: who sits `sit_relaxed` hung 0.19 over the sand, who
 *  hides `crouch_hide` 0.90). The drop of a pose is a number someone wrote by eye; where the body ends is known: the
 *  lowest corner of its torso and its legs (a bent leg is two halves, the lower turned at the knee) against the soles
 *  of the same body standing. Only a pose that goes down (`drop` over 0) is brought the rest of the way: a jump and a
 *  hover are in the air by their own will. A body that lies rests on its head and its back, not on its torso's lowest
 *  corner: left as its pose has it. A drop that sinks the body is somebody's decision too: never raised. */
export function poseLack(rig: ScaledRig, pose: Pose): number {
  const drop = ((pose.drop as number) || 0) * (rig.headSizeY / 1.2);
  if (!(drop > 0)) return 0;
  const low = (p: Pose): number | null => {
    const b = applyPose(rig, p, cf(0, 0, 0));
    if (Math.abs(b.torso[7]) < 0.5) return null;
    let y = Infinity;
    for (const part of ['Torso', 'Right Leg', 'Left Leg'] as R6Part[]) {
      const c = b.parts[part];
      if (!c) continue;
      const h: Vec3 = rig.half?.[part] ?? (part === 'Torso' ? [rig.k, rig.k, rig.k / 2] : [rig.k / 2, rig.k, rig.k / 2]);
      const bend = part === 'Right Leg' ? (p.rknee as number) || 0 : part === 'Left Leg' ? (p.lknee as number) || 0 : 0;
      const q: Vec3 = [h[0], h[1] / 2, h[2]];
      const boxes: [CFrame, Vec3][] = bend ? [[mul(c, cf(0, h[1] / 2, 0)), q], [mul(mul(c, angles(rad(-bend), 0, 0)), cf(0, -h[1] / 2, 0)), q]] : [[c, h]];
      for (const [f, hs] of boxes) y = Math.min(y, f[1] - (Math.abs(f[6]) * hs[0] + Math.abs(f[7]) * hs[1] + Math.abs(f[8]) * hs[2]));
    }
    return y;
  };
  const posed = low(pose), stood = low({});
  if (posed === null || stood === null || !Number.isFinite(posed) || !Number.isFinite(stood)) return 0;
  const lack = posed - drop - stood;
  return lack > 0.02 ? lack : 0;
}

/** The legs of a rig at its size, for the planted steps. */
function legsOf(rig: ScaledRig): Legs {
  const h = rig.half?.['Right Leg'];
  return { len: 2 * rig.k, hip: Math.abs(rig.pivots?.['Right Leg']?.[0] ?? 0.5 * rig.k), halfX: h?.[0] ?? rig.k / 2, halfZ: h?.[2] ?? rig.k / 2 };
}
/** the point a leg turns about, in the torso's frame */
const hipPoint = (rig: ScaledRig, side: Side): Vec3 => rig.pivots?.[`${side} Leg`] ?? [(side === 'Right' ? 0.5 : -0.5) * rig.k, -rig.k, 0];
/** A limb set to a frame by hand (a leg put to its foot): the part and the joint that gives it, as a posed joint would. */
function setLimb(rig: ScaledRig, body: Body, limb: R6Part, part: CFrame): void {
  const own = rig.pivots?.[limb], k = rig.k, c0 = C0[JOINT_OF[limb]];
  const c0s: CFrame = own ? [own[0], own[1], own[2], c0[3], c0[4], c0[5], c0[6], c0[7], c0[8], c0[9], c0[10], c0[11]]
    : [c0[0] * k, c0[1] * k, c0[2] * k, c0[3], c0[4], c0[5], c0[6], c0[7], c0[8], c0[9], c0[10], c0[11]];
  const motion = chain(inv(body.torso), part, inv(rig.rest[limb] ?? cf(0, 0, 0)));
  body.parts[limb] = part;
  body.joints[JOINT_OF[limb]] = chain(inv(c0s), motion, c0s);
}

// ---------------------------------------------------------------- camera rigs (ShotRig RIG)

type RigFn = (h: Vec3, f: Vec3, k: number, g: Vec3) => [Vec3, Vec3, number];
const off = (b: Vec3, f: Vec3, d: number, y: number, k: number): Vec3 => add(add(b, scale(f, d * k)), [0, y * k, 0]);
export const RIGS: Record<string, RigFn> = {
  face: (h, f, k) => [off(h, f, 3.4, -0.2, k), add(h, [0, 0.2 * k, 0]), 40],
  close: (h, f, k) => [off(h, f, 6.0, -0.5, k), add(h, [0, -0.6 * k, 0]), 44],
  medium: (h, f, k) => [off(h, f, 10, -1.2, k), add(h, [0, -1.6 * k, 0]), 46],
  low: (h, f, k, g) => [off(g, f, 8.0, 0.8, k), add(h, [0, 0.4 * k, 0]), 58],
  worm: (h, f, k, g) => [off(g, f, 4.6, 0.35, k), add(h, [0, 0.9 * k, 0]), 70],
  high: (h, f, k, g) => [off(h, f, 7.0, 8.5, k), add(g, [0, 1.6 * k, 0]), 56],
  top: (h, f, k, g) => [off(g, f, 1.2, 16, k), add(g, [0, 0, 0]), 60],
  wide: (h, f, k, g) => [off(g, f, 24, 3.6, k), add(g, [0, 3.0 * k, 0]), 52],
};
const rotY = (deg_: number, v: Vec3): Vec3 => vector(angles(0, rad(deg_), 0), v);

// ---------------------------------------------------------------- props and effects as parts

const part = (shape: PartRecord['shape'], c: CFrame, size: Vec3, color: RGB, material = 'SmoothPlastic', transparency = 0): PartRecord =>
  ({ shape, cf: c, size, color, material, transparency, reflectance: 0, castShadow: false });
const PROP: Record<string, { shape: PartRecord['shape']; size: Vec3; color: RGB; material: string; transparency?: number; drop?: number }> = {
  bill: { shape: 'box', size: [0.9, 0.04, 0.45], color: [104, 178, 96], material: 'SmoothPlastic' },
  bills: { shape: 'box', size: [1.0, 0.25, 0.5], color: [96, 168, 88], material: 'SmoothPlastic' },
  bag: { shape: 'ball', size: [1.3, 1.5, 1.1], color: [28, 30, 34], material: 'Plastic', drop: -0.7 },
  jar: { shape: 'cylinder', size: [1.0, 1.3, 1.0], color: [200, 230, 240], material: 'Glass', transparency: 0.45 },
};

/** what the engine can draw: prop kinds held in a hand and effect types (anything else is a plan error, gate 4.2) */
export const PROP_KINDS: readonly string[] = Object.keys(PROP);
export const FX_TYPES: readonly string[] = ['cash', 'fire', 'flash', 'dust', 'poof', 'sparkles', 'hearts', 'heart_shot'];

function fxCash(center: Vec3, u: number, k = 1, n = 26): PartRecord[] {
  const out: PartRecord[] = [];
  for (let i = 1; i <= n; i++) {
    const dir = unit([rnd(i) - 0.5, 0.9 + rnd(i * 2), rnd(i * 3) - 0.5]);
    const sp = (5 + rnd(i * 4) * 4) * k;
    const pos = add(add(center, scale(dir, sp * u)), [0, -6 * u * u * k, 0]);
    out.push(part('box', mul(at(pos), angles(u * (3 + i), u * (2 + rnd(i) * 4), u * 5)), [0.7 * k, 0.03 * k, 0.34 * k], [104, 178, 96]));
  }
  return out;
}
function fxFlash(center: Vec3, u: number, k: number, col: RGB): PartRecord[] {
  if (u > 0.32) return [];
  const e = u / 0.32, out: PartRecord[] = [];
  for (let i = 1; i <= 18; i++) {
    const a = (i / 18) * 6.283 + rnd(i) * 0.4;
    const el = (rnd(i * 3) - 0.5) * 1.6;
    const dir: Vec3 = [Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)];
    const r = (0.3 + 2.2 * (1 - (1 - e) ** 2)) * k;
    const s2 = (0.35 * (1 - e) + 0.05) * k;
    out.push(part('box', lookAt(add(center, scale(dir, r)), add(center, scale(dir, r + 1))), [s2, s2, s2 * 3], col, 'Neon'));
  }
  return out;
}
function fxDust(center: Vec3, u: number, k: number): PartRecord[] {
  if (u > 0.7) return [];
  const e = u / 0.7, out: PartRecord[] = [];
  for (let i = 1; i <= 16; i++) {
    const a = (i / 16) * 6.283;
    const r = (0.3 + 1.4 * (1 - (1 - e) ** 2)) * k;
    const s2 = (0.35 + 0.5 * e) * k * (0.7 + rnd(i) * 0.6);
    out.push(part('ball', at(add(center, [Math.cos(a) * r, (0.2 + rnd(i * 2) * 0.5) * k + e * 0.4 * k, Math.sin(a) * r])), [s2, s2, s2], [200, 192, 178], 'SmoothPlastic', 0.2 + 0.8 * e));
  }
  return out;
}
function fxFire(center: Vec3, u: number, sc: number): PartRecord[] {
  const out: PartRecord[] = [];
  for (let i = 1; i <= 34; i++) {
    const life = 0.45 + rnd(i) * 0.35;
    const age = (((u + rnd(i * 9) * life) % life) + life) % life / life;
    const a = rnd(i * 7) * 6.283;
    const r = (0.25 + rnd(i * 3) * 0.45) * (1 - age) * sc;
    const s = (0.55 - 0.4 * age) * sc;
    out.push(part('ball', at(add(center, [Math.cos(a) * r, age * 1.6 * sc, Math.sin(a) * r])), [s, s, s],
      [255, Math.round((0.85 - 0.6 * age) * 255), Math.round(Math.max(0, 0.25 - 0.2 * age) * 255)], 'Neon'));
  }
  return out;
}
const lerpRGB = (a: RGB, b: RGB, w: number): RGB => [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
/** a puff of smoke; k scales it with the actor it comes from (a tiny one's puff is tiny: at the size of a person it
 *  filled the close-up of a tiny one with pink) */
function fxPoof(center: Vec3, u: number, col: RGB, sc = 1, ctxCompatPoof = true): PartRecord[] {
  if (u < 0) return [];
  const out: PartRecord[] = [];
  // the bright core: ShotRig's grew to 30 studs a second and covered the hero on the key word; off ShotRig mode it stays
  // under two head heights and is gone in 0.13 s
  const fs = (sc === 1 && ctxCompatPoof ? 1 + u * 30 : 0.6 + u * 8) * sc;
  out.push(part('ball', at(add(center, [0, 2.6 * sc, 0])), [fs, fs, fs], [255, 235, 255], 'Neon', clamp(ctxCompatPoof ? 0.15 + u / 0.25 : 0.4 + u / 0.2, 0, 1)));
  for (let i = 1; i <= 60; i++) {
    const dir = unit([rnd(i) - 0.25, rnd(i * 2) * 0.9, (rnd(i * 3) - 0.5) * 0.6]);
    const speed = (2.5 + rnd(i * 4) * 3.5) * sc;
    const k = 1 - Math.exp(-u * 3.2);
    const pos = add(add(add(center, [0, 2.2 * sc, 0]), scale(dir, speed * k * 0.9)), [0, u * 0.6 * sc, 0]);
    const s = (0.7 + rnd(i * 5) * 1.1 + u * 1.6) * sc;
    out.push(part('ball', at(pos), [s, s, s], lerpRGB(col, [255, 153, 255], rnd(i * 6) * 0.5), 'SmoothPlastic', clamp(0.25 + u * 0.38 + rnd(i * 7) * 0.15, 0, 1)));
  }
  return out.filter((p) => p.transparency < 0.999);
}
function fxSparkles(center: Vec3, u: number, grow: number, col: RGB, radius: number): PartRecord[] {
  const out: PartRecord[] = [];
  for (let i = 1; i <= 46; i++) {
    const born = (i / 46) * grow;
    if (u < born) continue;
    const life = 0.9 + rnd(i) * 0.6;
    const age = (((u - born) % life) + life) % life;
    const a = rnd(i * 7) * 2 * Math.PI + age * 2.2;
    const r = radius * (0.45 + rnd(i * 3) * 0.6);
    const y = 0.2 + (age / life) * 3.2 + rnd(i * 5) * 0.4;
    const s = 0.05 + 0.13 * Math.sin((age / life) * Math.PI);
    out.push(part('box', mul(at(add(center, [Math.cos(a) * r, y, Math.sin(a) * r])), angles(age * 3, age * 2, 0.785)), [s, s, s], col, 'Neon', 0.1 + 0.8 * (age / life) ** 2));
  }
  return out;
}

// The effects off ShotRig mode (coordinator, 14 Nov: pink clouds over the heroes, sparks as big glowing boxes): small,
// short and sized by the actor's head height hh, so they sit beside the hero, not over it.
function fxPuff(center: Vec3, u: number, hh: number): PartRecord[] {
  if (u < 0 || u > 0.45) return [];
  const e = u / 0.45, out: PartRecord[] = [];
  for (let i = 1; i <= 7; i++) {
    const a = (i / 7) * 6.283 + rnd(i) * 0.6, r = (0.3 + 0.6 * (1 - (1 - e) ** 2)) * hh * (0.7 + rnd(i * 2) * 0.3);
    const s2 = (0.25 + rnd(i * 3) * 0.2) * hh * (0.8 + 0.4 * e);
    out.push(part('ball', at(add(center, [Math.cos(a) * r, (0.1 + rnd(i * 5) * 0.4) * hh + e * 0.2 * hh, Math.sin(a) * r * 0.6])), [s2, s2, s2], [245, 244, 238], 'SmoothPlastic', 0.35 + 0.65 * e));
  }
  return out;
}
/** poof off ShotRig mode: a burst of dust around the hero's feet and behind it, away from the lens, that billows out
 *  and up to the knees and fades in about half a second. It frames the legs and the silhouette instead of lying on the
 *  torso (coordinator 15 Nov: the cloud read as a translucent disc on the chest). `away` is the horizontal direction from
 *  the lens to the hero. */
function fxPoofCloud(ground: Vec3, u: number, hh: number, away: Vec3): PartRecord[] {
  if (u < 0 || u > 0.55) return [];
  const e = u / 0.55, grow = 1 - (1 - e) ** 3, out: PartRecord[] = [];
  const c = add(ground, scale(away, 0.45 * hh));
  for (let i = 1; i <= 12; i++) {
    const a = (i / 12) * 6.283 + rnd(i) * 0.5;
    const r = (0.9 + 1.2 * grow) * hh * (0.8 + rnd(i * 2) * 0.3);
    const y = (0.15 + rnd(i * 5) * 0.6) * hh + grow * 0.4 * hh;
    const s = (0.5 + rnd(i * 3) * 0.35) * hh * (0.6 + 0.7 * grow);
    out.push(part('ball', at(add(c, [Math.cos(a) * r, y, Math.sin(a) * r * 0.75])), [s, s, s], [245, 244, 238], 'SmoothPlastic', clamp(0.2 + 0.8 * e ** 1.6, 0, 1)));
  }
  return out;
}
function fxStars(center: Vec3, u: number, hh: number): PartRecord[] {
  if (u < 0 || u > 0.7) return [];
  const out: PartRecord[] = [];
  for (let i = 1; i <= 10; i++) {
    const born = rnd(i) * 0.15, age = u - born;
    if (age < 0) continue;
    const life = 0.5 + rnd(i * 2) * 0.2;
    if (age > life) continue;
    const e = age / life, a = rnd(i * 7) * 6.283, r = (0.3 + rnd(i * 3) * 0.5) * hh;
    const sz = (0.06 + rnd(i * 4) * 0.06) * hh * Math.sin(Math.PI * Math.min(1, e * 1.2));
    const c = mul(at(add(center, [Math.cos(a) * r, (0.2 + e * 1.0) * hh, Math.sin(a) * r])), angles(0, age * 4, 0.785));
    // a star: two thin bars crossed
    out.push(part('box', c, [sz, sz * 0.18, sz * 0.18], [255, 244, 200], 'Neon', 0.15 + 0.6 * e));
    out.push(part('box', mul(c, angles(0, 0, 1.571)), [sz, sz * 0.18, sz * 0.18], [255, 244, 200], 'Neon', 0.15 + 0.6 * e));
  }
  return out;
}
function fxRays(center: Vec3, u: number, hh: number, col: RGB): PartRecord[] {
  if (u < 0 || u > 0.2) return [];
  const e = u / 0.2, out: PartRecord[] = [];
  for (let i = 1; i <= 12; i++) {
    const a = (i / 12) * 6.283, el = (rnd(i * 3) - 0.5) * 1.2;
    const dir: Vec3 = [Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)];
    const len = (0.6 + 1.0 * e) * hh, from = (0.5 + 0.6 * e) * hh;
    out.push(part('box', lookAt(add(center, scale(dir, from + len / 2)), add(center, scale(dir, from + len))), [0.03 * hh, 0.03 * hh, len], col, 'Neon', 0.2 + 0.7 * e));
  }
  return out;
}

// Hearts (ADR 0012): a pixel heart of seven bars turned to the lens. `hearts` rise around a hero in love, `heart_shot`
// flies them one after another from one hero (or a point of the place) to another. `size` makes them larger (a wide
// shot shows a heart of a third of a head as a dot), `trail` leaves that many smaller fading hearts behind each.
const HEART_ROWS = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];
export const HEART_PINK: RGB = [255, 84, 150];
function heart(center: Vec3, size: number, right: Vec3, up: Vec3, back: Vec3, color: RGB, transparency: number): PartRecord[] {
  const px = size / 7, out: PartRecord[] = [];
  HEART_ROWS.forEach((row, j) => {
    for (const m of row.matchAll(/X+/g)) {
      const x = (m.index! + m[0].length / 2 - 3.5) * px, y = (2.5 - j) * px;
      const c = add(add(center, scale(right, x)), scale(up, y));
      out.push(part('box', [c[0], c[1], c[2], right[0], up[0], back[0], right[1], up[1], back[1], right[2], up[2], back[2]] as unknown as CFrame, [m[0].length * px, px, px], color, 'Neon', transparency));
    }
  });
  return out;
}
/** hearts that rise around a point: `rate` a second for `dur` seconds, each lives a second, sways and fades */
function fxHearts(center: Vec3, u: number, hh: number, right: Vec3, up: Vec3, back: Vec3, color: RGB, o: { rate?: number; dur?: number; r?: number; size?: number }): PartRecord[] {
  const rate = o.rate ?? 5, dur = o.dur ?? 1.2, life = 1.0, out: PartRecord[] = [];
  for (let i = 0; i < Math.ceil(rate * dur); i++) {
    const age = u - i / rate;
    if (age < 0 || age > life) continue;
    const e = age / life, a = rnd(i * 7 + 3) * 6.283, r = (o.r ?? 0.9) * hh * (0.5 + rnd(i * 3 + 1) * 0.6);
    const sway = Math.sin(age * 5 + i) * 0.12 * hh;
    const c = add(add(add(center, scale(right, Math.cos(a) * r + sway)), [0, (0.1 + e * 1.5) * hh + Math.sin(a) * 0.25 * hh, 0]), scale(back, 0.75 * hh));
    // (smaller since 24.11, the owner: «ту мач»)
    out.push(...heart(c, (0.15 + rnd(i * 5 + 2) * 0.1) * hh * (o.size ?? 1) * Math.min(1, age / 0.12), right, up, back, color, e > 0.7 ? (e - 0.7) / 0.3 : 0));
  }
  return out;
}
/** hearts that fly from one point to another, one after another: `count` of them, each `flight` seconds on a low arc */
function fxHeartShot(from: Vec3, to: Vec3, u: number, hh: number, right: Vec3, up: Vec3, back: Vec3, color: RGB, o: { count?: number; flight?: number; gap?: number; size?: number; trail?: number }): PartRecord[] {
  const n = o.count ?? 5, flight = o.flight ?? 0.45, gap = o.gap ?? 0.1, size = o.size ?? 1, trail = o.trail ?? 0, out: PartRecord[] = [];
  const where = (i: number, age: number): Vec3 => {
    const e = age / flight;
    return add(add(from, scale(sub(to, from), e)), [0, (0.5 + rnd(i + 1) * 0.5) * hh * 4 * e * (1 - e) * 0.5 + Math.sin(i * 2.4) * 0.15 * hh, 0]);
  };
  for (let i = 0; i < n; i++) {
    const age = u - i * gap;
    if (age < 0 || age > flight) continue;
    // the trail: smaller and fainter hearts where this one was a moment ago, the farthest first
    for (let k = trail; k >= 1; k--) {
      const was = age - k * 0.04;
      if (was > 0) out.push(...heart(where(i, was), 0.3 * hh * size * 0.82 ** k, right, up, back, color, 0.25 + (0.6 * k) / (trail + 1)));
    }
    out.push(...heart(where(i, age), (0.3 + 0.1 * Math.sin(age * 30 + i)) * hh * size, right, up, back, color, 0));
  }
  return out;
}

/** A prop that stands in the place of a shot (ADR 0012): a carpet over a pit, a cake on a table. `at` and `to` are
 *  [x, y, z] in the place (y over its ground); shown from t0 to t1; from tm it moves to `to` over dur on an arc. */
/** `frames`, `every`: a creature that moves by the frames of its model (crab, crab_step1...): the kinds shown in turn,
 *  each for `every` seconds (0.12), as one prop for its whole time, so it is there from its first moment to its last
 *  (the owner, 26 Nov 2026: «краб пропадает», «краб без анимации»). `ground`: it stands on what is under it (a backend
 *  that knows the ground puts it there: «краб левитирует»). */
/** `from`, `into` (ADR 0018): the hand a thrown thing leaves and the hand that catches it, `"JJ"` (the right hand) or
 *  `"JJ.Left"`: the thing is in the first hand until `tm`, flies its arc for `dur`, and is in the second hand after. */
export interface SetProp { kind: string; at: number[]; yaw?: number; scale?: number; t0?: number; t1?: number; to?: number[]; tm?: number; dur?: number; ease?: string; arc?: number; spin?: number; frames?: string[]; every?: number; ground?: boolean; from?: string; into?: string }
/** the kind a prop of frames shows at the moment `u` of its shot */
export const propFrame = (pr: Pick<SetProp, 'kind' | 'frames' | 'every' | 't0'>, u: number): string =>
  (pr.frames?.length ? pr.frames[Math.floor(Math.max(0, u - (pr.t0 ?? 0)) / Math.max(pr.every ?? 0.12, 0.02) + 1e-9) % pr.frames.length] : pr.kind);

// ---------------------------------------------------------------- evaluate

const TAG_BG: RGB = [250, 244, 222], TAG_FG: RGB = [28, 26, 24], SOLD_BG: RGB = [214, 38, 42], SOLD_FG: RGB = [255, 255, 255];

/** The shot of a moment. The starts of the shots are kept to four places (resolve.ts), a frame's time is not: a shot
 *  that starts at 1.0666667 s is kept as 1.0667, and its first frame, 0.03 ms before that, was given to the shot
 *  before it: one frame of the old picture after about a third of the cuts of a film on the grid of frames. A moment
 *  within the rounding of a start belongs to the shot that starts there. */
const START_ROUNDING = 6e-5;
/** the least bend of the knee of a foot in a step's swing, degrees a leg's length of the foot's height (a run lifts its
 *  foot half a leg: a knee of at least 90; a walk a sixth: at least 29) */
const SWING_FOLD = 180;
export function shotIndexAt(shots: ResolvedShot[], t: number): number {
  for (let i = shots.length - 1; i >= 0; i--) if (t >= shots[i].t0 - START_ROUNDING) return i;
  return 0;
}
/** The time of a moment in its shot. On the grid of frames it is a whole count of frames (the rounding of the shot's
 *  start is taken out), so a body does the same at the same frame of its shot wherever the shot stands in the film: a
 *  shot made longer earlier in the film moved the starts of all the later ones by a part of a millisecond, an act that
 *  begins on a frame began a frame later or earlier, and half the shots of a piece were drawn anew. */
export function shotTime(t: number, t0: number, fps: number): number {
  const x = (t - t0) * fps, k = Math.round(x);
  return Math.abs(x - k) < 0.01 ? Math.max(0, k) / fps : Math.max(0, t - t0);
}


/** the turn of a head from the lens on the ground plane, degrees (as the frame gate 5.4 measures it) */
function headTurn(st: SceneState, who: string): { turn: number; sign: number } {
  const a = st.actors.find((x) => x.id === who && x.visible && x.parts?.Head);
  if (!a) return { turn: 0, sign: 0 };
  const hc = a.parts!.Head as CFrame;
  const look: Vec3 = [-hc[5], -hc[8], -hc[11]];
  const to: Vec3 = [st.camera.cf[0] - hc[0], 0, st.camera.cf[2] - hc[2]];
  const lf = Math.hypot(look[0], look[2]), lt = Math.hypot(to[0], to[2]);
  if (Math.abs(look[1]) > 0.6 || lf < 1e-6 || lt < 1e-6) return { turn: 0, sign: 0 };
  const cosA = (look[0] * to[0] + look[2] * to[2]) / (lf * lt);
  const crossY = look[2] * to[0] - look[0] * to[2]; // > 0: the lens is to the head's left (a positive yaw turns it there)
  return { turn: (Math.acos(Math.max(-1, Math.min(1, cosA))) * 180) / Math.PI, sign: crossY > 0 ? 1 : -1 };
}

/** The frame at time t. Off ctx.compat, the camera subject "cheats" to the lens like an actor on a set: when its face
 *  turns more than 30 degrees from the camera (a look off screen, a camera orbiting from the side), the neck and then the
 *  torso turn it back to 30 (gate 5.4 allows 35). */
/** the angle in space between a face turned up or down and the way to the lens (as gate 5.4 measures it), else null */
function faceAway(st: SceneState, who: string): number | null {
  const f = faceTilt(st, who);
  return f && f.up > 0.6 ? f.away : null;
}
/** how far a face is turned up or down (`up`: the height of its look, 0 level, 1 straight up or down) and the angle
 *  between its look and the way to the lens, degrees */
function faceTilt(st: SceneState, who: string): { up: number; away: number } | null {
  const a = st.actors.find((x) => x.id === who && x.visible && x.parts?.Head);
  if (!a) return null;
  const hc = a.parts!.Head as CFrame;
  const look: Vec3 = [-hc[5], -hc[8], -hc[11]];
  const to: Vec3 = [st.camera.cf[0] - hc[0], st.camera.cf[1] - hc[1], st.camera.cf[2] - hc[2]];
  const l = Math.hypot(...look), d = Math.hypot(...to);
  if (l < 1e-6 || d < 1e-6) return null;
  return { up: Math.abs(look[1]) / l, away: (Math.acos(Math.max(-1, Math.min(1, (look[0] * to[0] + look[1] * to[1] + look[2] * to[2]) / (l * d)))) * 180) / Math.PI };
}

export function evaluate(ctx: EvalContext, t: number): SceneState {
  const sink0: { side?: number; reach?: number } = {};
  const st = evaluateRaw(ctx, t, 0, sink0);
  if (ctx.compat) return st;
  const cam = ctx.resolved.shots[Number(st.shot) - 1]?.cam;
  // a shot from behind on purpose (`back`: what a hero hides behind its back is the point of the frame): no cheat
  if (cam?.back === true) return st;
  const subj = cam?.on;
  const ep = ctx.episode.cast[subj];
  const blocky = !!(ep && ctx.rigs[`${ep.role}__${ep.outfit ?? 1}`]?.half);
  // A body of blocks whose hand goes to a thing (the act reach) looks at its work: the turn and the tilt to the lens
  // are those it would have without its reach, taken off by how much of the reach is on. Measured on the bowed body
  // itself they jumped: the turn switches off as the head's look passes 0.6 of the way down, and a hero cheated 74
  // degrees to the lens snapped back within one frame of its bow.
  const work = blocky ? clamp(sink0.reach ?? 0, 0, 1) : 0;
  const raw = (cheat: number, pitch: number): SceneState => evaluateRaw(ctx, t, cheat, undefined, pitch, work > 0);
  const st0 = work > 0 ? raw(0, 0) : st;
  // a face turned up or down (arms up to the sky, lying) tilts back towards the lens, the neck up to 35 degrees: a tiny
  // one cheering at the sky showed its chin (5.4)
  // (a body of blocks that lies is not tilted to the lens: its head turned to the lens went into the sand and the floor
  // under the body then lifted it whole, 0.8 studs over a towel; the owner's notes #97, #85 of 25 Nov 2026. The R6 body
  // of gate 5.4 keeps its tilt)
  const lying = st0.actors.find((x) => x.id === subj && x.visible)?.parts?.Torso as CFrame | undefined;
  // A body of blocks tilts its face back to the lens by an amount that grows with how far the face is turned up or down
  // and away from the lens, not by one of four ready angles: taken as the best of 35, -35, 20 and -20 degrees the neck
  // jumped by 20 degrees and more within one frame as a body bowed (look_down, laugh_bend): the «рывок головы» of the
  // rule jerk. The turn of the head to the lens below goes on over it. The R6 body of gate 5.4 keeps its four angles.
  let pitch = 0, base = st0;
  if (blocky) {
    const f = lying && Math.abs(lying[7]) < 0.5 ? null : faceTilt(st0, subj);
    const amount = f ? Math.min(35, Math.max(0, f.away - 50)) * clamp((f.up - 0.6) / 0.15, 0, 1) : 0;
    if (f && amount > 0.05) {
      const up = raw(0, amount), down = raw(0, -amount);
      const au = faceTilt(up, subj)?.away ?? 999, ad = faceTilt(down, subj)?.away ?? 999;
      if (Math.min(au, ad) < f.away) { pitch = au <= ad ? amount : -amount; base = au <= ad ? up : down; }
    }
  } else {
    const away = faceAway(st, subj);
    if (away !== null && away > 50) {
      let best = { st, away };
      for (const p of [35, -35, 20, -20]) {
        const st2 = evaluateRaw(ctx, t, 0, undefined, p);
        const a2 = faceAway(st2, subj) ?? 0;
        if (a2 < best.away) best = { st: st2, away: a2 };
      }
      return best.st;
    }
  }
  // the turn of the head to the lens: the cheat that brings the face within 30 degrees of it
  const settle = (): { st: SceneState; cheat: number } => {
    const { turn, sign } = headTurn(base, subj);
    const limit = 30;
    if (turn <= limit) return { st: base, cheat: 0 };
    let cheat = sign * (turn - limit);
    for (let i = 0; i < 2; i++) {
      const st2 = raw(cheat, pitch);
      const r = headTurn(st2, subj);
      if (r.turn <= limit + 0.5) return { st: st2, cheat };
      const was = cheat;
      cheat += r.sign * (r.turn - limit);
      if (i === 1) { const st3 = raw(cheat, pitch); return headTurn(st3, subj).turn < r.turn ? { st: st3, cheat } : { st: st2, cheat: was }; }
    }
    return { st: base, cheat: 0 };
  };
  const done = settle();
  if (!blocky) return done.st;
  if (work > 0) return done.cheat || pitch ? evaluateRaw(ctx, t, done.cheat * (1 - work), undefined, pitch * (1 - work)) : st;
  // A body of blocks is turned to the lens less and less as its face goes down or up. The turn used to switch off
  // within one frame as the look of the head passed 0.6 of the way down (headTurn): a hero cheated to the lens snapped
  // back as a pose bowed it, head and body, the «рывок головы» and «рывок разворота тела» of the rule jerk.
  const up = faceTilt(base, subj)?.up ?? 0, fade = 1 - clamp((up - 0.45) / 0.15, 0, 1), k = fade * fade * (3 - 2 * fade);
  if (k >= 1 - 1e-6 || !done.cheat) return done.st;
  return evaluateRaw(ctx, t, done.cheat * k, undefined, pitch);
}

/** one frame; `sink` receives the punch side when t is the punch moment of its shot (no state is kept between calls) */
function evaluateRaw(ctx: EvalContext, t: number, cheat: number, sink?: { side?: number; reach?: number; exact?: boolean }, pitch = 0, noReach = false): SceneState {
  const { episode: ep, resolved, poses, frame: Fz } = ctx;
  const shots = resolved.shots;
  const si = shotIndexAt(shots, t);
  const s = shots[si];
  const u = sink?.exact ? t - s.t0 : shotTime(t, s.t0, ep.fps);
  const dur = s.t1 - s.t0;
  const poseOf = (name?: string): Pose => {
    const p = poses[name ?? 'rest'];
    if (!p) throw new Error(`unknown pose ${name}`);
    return p;
  };
  const sat = s.at;
  const rigs: Record<string, ScaledRig> = {};
  // an actor that grows in this shot (ADR 0008): the rig here is at the largest size of the shot, which the camera and
  // the tag framing use; the body is drawn at the size of the moment
  const growthOf = (name: string) => growKeys(s.actors[name] as Parameters<typeof growKeys>[0]);
  const rigOf = (name: string): ScaledRig => {
    if (rigs[name]) return rigs[name];
    const c = ep.cast[name];
    const g = growthOf(name);
    return (rigs[name] = scaleRig(rigMetricsOf(ctx.rigs, ep.cast, name), (c.scale ?? 1) * cameraGrowth(u, g.g0, g.keys, s.cam.grow === 'follow')));
  };
  const grown: Record<string, number> = {}, camBodies: Record<string, Body> = {};
  /** the hand of an actor whose tool digs now, and how far it is turned blade down, degrees */
  const digGrip: Record<string, { side: Side; grip: number }> = {};
  /** how far each actor's elbows are bent at this moment, degrees (absent: straight arms) */
  const bends: Record<string, { Right: number; Left: number }> = {};
  /** how far each actor's knees are bent at this moment (planted steps), degrees */
  const knees: Record<string, { Right: number; Left: number }> = {};
  // starts of the words in seconds into this shot: the beats of the body actions (ADR 0008)
  const shotWords = ep.words.map((w) => w.start - (ep.start ?? 0) - s.t0).filter((x) => x > -0.01 && x < dur + 0.01);

  // actors
  const facing: Record<string, CFrame> = {};
  const bodies: Record<string, Body> = {}, placed: Record<string, CFrame> = {}, tagText: Record<string, string | null> = {}, faces: Record<string, string | undefined> = {};
  const actors: ActorState[] = [];
  for (const name of Object.keys(ep.cast)) {
    const spec = s.actors[name];
    const c = ep.cast[name];
    if (!spec) {
      actors.push({ id: name, character: c.role ?? name, outfit: String(c.outfit ?? 1), root: cf(0, -600, 0), scale: c.scale ?? 1, joints: {}, face: 'calm', visible: false });
      continue;
    }
    const rigCam = rigOf(name);
    const gk = growthOf(name), gNow = gk.keys.length || gk.g0 !== 1 ? growthAt(u, gk.g0, gk.keys, ease) : 1;
    const gCam = cameraGrowth(u, gk.g0, gk.keys, s.cam.grow === 'follow');
    const rig = gNow === gCam ? rigCam : scaleRig(rigMetricsOf(ctx.rigs, ep.cast, name), (c.scale ?? 1) * gNow);
    grown[name] = (c.scale ?? 1) * gNow;
    let pose: Pose = poseOf(spec.pose);
    /** how much of the pose of this moment is a pose of a gait (run_*, walk_*: a body on its way) */
    let gaitW = isGaitPose(spec.pose, pose) ? 1 : 0;
    let face = spec.face;
    let tag: string | null | undefined = (spec as { tag?: string }).tag;
    if (tag === undefined) tag = c.tag ?? null;
    let place = [...(spec.place ?? [0, 0, 0])];
    let lift = 0, tip = 0;
    /** a turn on the spot that is under way (planted steps): the facing it began from, the degrees, the share done */
    let turning: { yaw: number; by: number; f: number } | null = null;
    const acts = spec.act ?? [];
    for (const a of acts) {
      const at_ = (a.t ?? 0);
      const prevPose = pose;
      if (u >= at_) {
        const w = ease((u - at_) / Math.max(actDur(a), 0.01), (a.ease as string) ?? 'out');
        // Lua truth: only nil and false are false (0 and "" count), as in ShotRig
        if (lua(a.pose)) {
          pose = mix(pose, poseOf(a.pose), w);
          gaitW += ((isGaitPose(a.pose, poseOf(a.pose)) ? 1 : 0) - gaitW) * w;
          if (!ctx.compat && ((a.ease as string) ?? 'out') === 'snap') {
            // the legs carry the body: they turn on an S curve over at least 0.3 s even on a snap (a kneel to stand
            // on a snap lifted a tiny Lily 0.3 studs in one frame, gate 4.6); the arms and the head keep the snap
            const wl = ease((u - at_) / Math.max((a.dur as number) ?? 0.22, 0.3), 'smooth');
            const legs = mix(prevPose, poseOf(a.pose), wl);
            pose = { ...pose, rhip: legs.rhip, lhip: legs.lhip, root: legs.root };
          }
        }
        if (lua(a.face)) face = a.face;
        if (lua(a.tag)) tag = a.tag;
        if (lua(a.move)) { const mv = a.move as number[]; place = [place[0] + mv[0] * w, place[1] + mv[1] * w, (place[2] ?? 0) + (mv[2] ?? 0) * w, place[3]]; }
        if (lua(a.turn)) {
          // planted steps: a turn of the body on the spot is made with two small steps, the feet do not slide round
          const x = (u - at_) / Math.max((a.dur as number) ?? 0.22, 0.01);
          // ... but only a turn slow enough for steps: at most 120 degrees in two steps of at least a third of a second.
          // A faster one (a spin of 248 degrees in 0.4 s, a twirl of 360 in 0.6 s) was two steps of 3-6 frames: the
          // trailing foot stayed while the body turned 120 degrees away, the hips dropped to reach it and the knees went
          // from 0 to 50-87 degrees and back in a few frames (the owner, 26 Nov 2026, #238, #251: «дёргаются коленки
          // везде у всех»; 107 such kicks in the beach film). It turns on its feet as a body does in the game.
          if (ctx.steps && x < 1 && turnSteps(a.turn as number, (a.dur as number) ?? 0.22)) turning = { yaw: place[2] ?? 0, by: a.turn as number, f: x };
          place = [place[0], place[1], (place[2] ?? 0) + (a.turn as number) * w, place[3]];
        }
        if (lua(a.lift)) lift = (a.lift as number) * 4 * w * (1 - w) * ((u - at_) < actDur(a) ? 1 : 0);
        if (lua(a.tip)) tip = (a.tip as number) * w;
      }
    }
    // an arm that holds an item of the game takes the game's pose for it (ArmPose.ITEM, ADR 0014): how much, by the
    // pose of the plan before its cycles and steps (an arm the pose raises, carries or points with is left alone, the
    // same measure as the free arm of a walk), over a fifth of a second as the item comes into the hand and goes
    // A hand the pose tucks against the body with an item in it (tuckedHand): that arm straightens as the game's arm is
    // (no elbow, no turn out or round) and takes the game's angle. An arm at work with its item (reach, dig) is left.
    const itemW = { Right: 0, Left: 0 }, tuckW = { Right: 0, Left: 0 };
    const atWork = acts.reduce((m, a) => Math.max(m, reachOn(a, u), digOn(a, u).w), 0);
    for (const pr of spec.props ?? []) {
      // (a thing worn on the head asks nothing of the arms)
      if (!ctx.whProps?.[pr.kind]?.display || pr.pose === false || pr.hand === 'Head') continue;
      // (a body that lies keeps its arm on the ground beside it: the game's arm, raised forward, is raised to the sky)
      if (Math.abs(((pose.torso as Joint3 | undefined) ?? [0, 0, 0])[0]) > 60) continue;
      const sm = (x: number) => { const v = clamp(x, 0, 1); return v * v * (3 - 2 * v); };
      const on = (pr.t0 === undefined ? 1 : sm((u - pr.t0) / 0.2)) * (pr.t1 === undefined ? 1 : sm((pr.t1 - u) / 0.2));
      const left = pr.hand === 'Left', sh = ((left ? pose.lshoulder : pose.rshoulder) as Joint3 | undefined) ?? [0, 0, 0], elbow = ((left ? pose.lelbow : pose.relbow) as number) || 0;
      const free = 1 - clamp((Math.abs(sh[0]) + Math.abs(sh[1]) + Math.abs(sh[2]) + elbow - 10) / 25, 0, 1);
      itemW[left ? 'Left' : 'Right'] = Math.max(itemW[left ? 'Left' : 'Right'], on * free);
      if (!ctx.compat) tuckW[left ? 'Left' : 'Right'] = Math.max(tuckW[left ? 'Left' : 'Right'], on * (1 - free) * (1 - atWork) * tuckedHand(sh, elbow, left ? 'Left' : 'Right'));
    }
    for (const a of acts) {
      const at_ = a.t ?? 0;
      if (a.cycle && u >= at_ && u < at_ + ((a.cdur as number) ?? 99)) {
        const ph = (u - at_) * 2 * Math.PI * ((a.hz as number) ?? 3.2);
        const q = mix(pose, pose, 0);
        if (a.cycle === 'run') {
          q.rhip[0] += 45 * Math.sin(ph); q.lhip[0] -= 45 * Math.sin(ph);
          q.rshoulder[0] -= 50 * Math.sin(ph); q.lshoulder[0] += 50 * Math.sin(ph);
          q.torso[0] += 12; q.root = [0, 0, 0];
          lift += 0.25 * Math.abs(Math.sin(ph));
        } else if (a.cycle === 'wave') {
          // the arm up beside the head whatever the pose had it doing (a pose that raised it already took it on round
          // through the body), waved from side to side about twice a second (the owner, 24.11: it jerked)
          q.rshoulder[1] = 150; q.rshoulder[2] = 22 * Math.sin(ph * 0.7);
        } else if (a.cycle === 'shake') {
          q.neck[1] += 30 * Math.sin(ph * 1.6); q.torso[2] += 6 * Math.sin(ph * 1.6);
        }
        pose = q;
      }
    }
    // flight (fly.ts; the owner, 2 Dec 2026: «идёт по воздуху»): the body along its way at its height, no steps, leaning
    // into the way by its speed (a negative tip leans forward: a positive one lays the body on its back), the arms
    // forward, the legs together; it hovers upright when slow, and lands in FLY_OUT after the end
    for (const a of acts) {
      const fp = (a as { fly?: unknown }).fly;
      if (!Array.isArray(fp) || !fp.length || u < (a.t ?? 0)) continue;
      const path = (fp as number[][]).map((q) => [q[0], q[1], q[2] ?? 0] as FlyPoint), t0 = a.t ?? 0, dur = typeof a.dur === 'number' ? a.dur : 1;
      const ez = typeof a.ease === 'string' ? a.ease : 'smooth', fs = flyAt(path, t0, dur, u, ez), heading = fs.yaw ?? flyAt(path, t0, dur, Math.min(u, t0 + dur - 0.02), ez).yaw ?? (place[2] ?? 0);
      place = [fs.x, fs.z, heading, fs.h];
      // (`flail`: a fall, the arms and the legs thrown about fast, the body upright and turning a little: the owner's test
      // of 2 Dec 2026, «JJ падает, машет руками и ногами»)
      if ((a as { flail?: unknown }).flail) { tip = 0; pose = mix(pose, { ...pose, ...flailJoints(u - t0) }, fs.on); continue; }
      // (who carries another in flight keeps the arms of its grip and leans little: the hover's arms out and the dive's
      // arms forward took the hands off the held body, the test minute of 2 Dec 2026, carry gaps of 1.6 to 2 studs)
      const holds = Object.entries(s.actors).some(([k, x]) => k !== name && (x as { held?: { by?: unknown } } | undefined)?.held?.by === name);
      const lean = Math.min(holds ? FLY_CARRY_LEAN : 90, flyLean(fs.speed, fs.climb)) * fs.on, fj = flyJoints(lean);
      tip = -lean;
      pose = mix(pose, holds ? { ...pose, rhip: fj.rhip, lhip: fj.lhip, neck: fj.neck } : { ...pose, ...fj }, fs.on);
    }
    // body actions of the phrase on their words (shout ...): joint offsets over the pose, nothing outside them
    // walking and entering the frame (ADR 0008): the place and the facing along the path, the steps with the distance
    const start = spec.place ?? [0, 0, 0];
    /** the planted steps of this moment (ctx.steps), and the bend the walk gives each free elbow */
    let stepNow: StepState | null = null;
    const walkElbow = { Right: 0, Left: 0 };
    const wkeys = walkKeys(acts, [start[0] ?? 0, start[1] ?? 0, start[2] ?? 0]);
    /** how much of the gait is on at this moment (the planted steps: 0 standing, 1 in full stride) */
    let goNow = 0;
    for (const wkey of wkeys) {
      if (ctx.steps) {
        if (u < wkey.t && !(wkey as { enter?: boolean }).enter) continue;
        const look = ctx.stepLook === 'reference' ? REFERENCE_STEP_LOOK : ctx.stepLook ?? DEFAULT_STEP_LOOK;
        const st = stepsAt(u - wkey.t, [place[0], place[1], place[2] ?? 0], wkey, (c.scale ?? 1) * gNow, legsOf(rig), look);
        if (!st) continue;
        place = [st.x, st.z, st.yaw, place[3]];
        stepNow = st.active ? st : null;
        goNow = st.active ? st.go : 0;
        walkElbow.Right = walkElbow.Left = 0;
        if (!st.active) continue;
        lift += st.lift;
        const q = mix(pose, pose, 0);
        // an arm the pose holds up or forward (it carries, it points) does not swing with the steps
        const free = (sh: Joint3, elbow: unknown) => 1 - Math.min(1, Math.max(0, (Math.abs(sh[0]) + Math.abs(sh[1]) + Math.abs(sh[2]) + ((elbow as number) || 0) - 10) / 25));
        const fr = free(q.rshoulder, pose.relbow), fl = free(q.lshoulder, pose.lelbow);
        q.rshoulder[0] += st.swing.Right * fr; q.lshoulder[0] += st.swing.Left * fl;
        q.torso[0] += st.lean; q.neck[0] -= st.lean * 0.8;
        if (st.look) { q.neck[1] += st.look; q.torso[1] += st.look * 0.25; }
        walkElbow.Right = st.elbow * fr; walkElbow.Left = st.elbow * fl;
        pose = { ...pose, ...q };
        continue;
      }
      const w = walkAt(u, [place[0], place[1], place[2] ?? 0], wkey, (c.scale ?? 1) * gNow);
      if (u < wkey.t && !(wkey as { enter?: boolean }).enter) continue;
      place = [w.x, w.z, w.yaw, place[3]];
      const g = gaitOffsets(w.dist, w.pace, wkey.gait, rig.k);
      lift += g.lift;
      if (Object.keys(g.joints).length) { const q = mix(pose, pose, 0); for (const [j, v] of Object.entries(g.joints)) for (let i = 0; i < 3; i++) q[j as keyof FullPose][i] += v![i]; pose = q; }
    }
    // A pose of a gait is a body on its way. In a shot where the body walks, it stands while it does not go: before
    // its way begins and after it has ended the legs come together, the torso straightens and the arms that swung
    // hang, by how little of the gait is on (the owner's note #142 of 25 Nov 2026, «странный стоп кадр»: a hero that
    // had run to its place stood frozen in the pose of a run to the end of the shot; the rule midstride found 44 such
    // places). A body with a pose of a gait and no way in its shot is left as the plan has it (the rule tells it),
    // and so is a run on the spot (the cycle).
    if (ctx.steps && gaitW > 1e-3 && wkeys.length && !acts.some((a) => a.cycle === 'run' && u >= (a.t ?? 0) && u < (a.t ?? 0) + ((a.cdur as number) ?? 99))) {
      const rest = gaitW * (1 - clamp(goNow, 0, 1)), k = 1 - rest;
      if (rest > 1e-4) {
        const q = mix(pose, pose, 0);
        for (let i = 0; i < 3; i++) { q.rhip[i] *= k; q.lhip[i] *= k; }
        q.torso[0] *= k;
        // (arms that swing, one forward and one back; arms that carry or point, both the same way, stay)
        if (q.rshoulder[0] * q.lshoulder[0] < 0) for (let i = 0; i < 3; i++) { q.rshoulder[i] *= k; q.lshoulder[i] *= k; }
        pose = { ...pose, ...q, ...(pose.rknee ? { rknee: (pose.rknee as number) * k } : {}), ...(pose.lknee ? { lknee: (pose.lknee as number) * k } : {}) };
      }
    }
    // the item pose over the plan's pose, its cycles and its steps: the swing of the arm is halved, 18 degrees forward
    if (itemW.Right > 0 || itemW.Left > 0 || tuckW.Right > 0 || tuckW.Left > 0) {
      const q = mix(pose, pose, 0);
      for (let i = 1; i < 3; i++) { q.rshoulder[i] *= 1 - tuckW.Right; q.lshoulder[i] *= 1 - tuckW.Left; }
      q.rshoulder[0] = itemArm(q.rshoulder[0], Math.max(itemW.Right, tuckW.Right)); q.lshoulder[0] = itemArm(q.lshoulder[0], Math.max(itemW.Left, tuckW.Left));
      pose = { ...pose, ...q };
    }
    const doing = bodyActions(acts, dur, shotWords);
    for (const a of doing) {
      if (a.do !== 'knocked') continue;
      // knocked back by a sound: thrown back along its facing (yaw 0 looks to -Z), off the ground, onto its back
      const kn = knockedAt(u, a);
      const yw = rad(place[2] ?? 0);
      place = [place[0] + Math.sin(yw) * kn.back * rig.k, place[1] + Math.cos(yw) * kn.back * rig.k, place[2], place[3]];
      // the knock replaces the plan's own fall from its word on (a tip on top of it turned the body over)
      lift += kn.lift * rig.k;
      if (u >= a.t) tip = kn.tip;
      const q = mix(pose, pose, 0);
      for (const [j, v] of Object.entries(kn.joints)) for (let i = 0; i < 3; i++) q[j as keyof FullPose][i] += v![i];
      pose = q;
    }
    // a whisper turns to its partner: the angle from this actor's place and facing to the partner's place in the plan
    for (const a of doing) {
      const pp = a.to ? (s.actors[a.to] as { place?: number[] } | undefined)?.place : undefined;
      if (a.do === 'whisper' && pp) a.rel = angleTo([place[0], place[1]], place[2] ?? 0, [pp[0] ?? 0, pp[1] ?? 0]);
    }
    if (doing.length) {
      const off = actionOffsets(u, doing);
      if (Object.keys(off).length) {
        const q = mix(pose, pose, 0);
        for (const [j, v] of Object.entries(off)) for (let i = 0; i < 3; i++) q[j as keyof FullPose][i] += v![i];
        pose = q;
      }
    }
    const neckAdd = (spec as { neck?: number[] }).neck;
    if (neckAdd) { const q = mix(pose, pose, 0); for (let i = 0; i < 3; i++) q.neck[i] += neckAdd[i] ?? 0; pose = q; }
    // (how much of a reach of the hero of the shot is on: evaluate() turns it to the lens less by that much)
    if (sink && name === s.cam.on) sink.reach = acts.reduce((m, a) => Math.max(m, reachOn(a, u), digOn(a, u).w), 0);
    if (cheat && name === s.cam.on) {
      // the cheat to the lens: the neck turns up to 50 degrees more, the torso takes the rest. In full stride of the
      // planted steps a body looks where it goes: the cheat comes back as it stops
      const q = mix(pose, pose, 0);
      const turned = cheat * (1 - (stepNow?.go ?? 0));
      const neckPart = Math.max(-50, Math.min(50, turned));
      q.neck[1] += neckPart; q.torso[1] += turned - neckPart;
      pose = q;
    }
    if (pitch && name === s.cam.on) { const q = mix(pose, pose, 0); q.neck[0] += pitch; pose = q; }
    // the drop of a sitting or kneeling pose blends with the pose (ShotRig switched it at once: the body fell 1.25 studs in a frame)
    const dropOf = (n?: string) => ((poses[n ?? 'rest']?.drop as number) || 0);
    let drop = dropOf(spec.pose);
    // (what the drop of the pose leaves between the body and the floor, blended as the drop is: poseLack. Not for a body
    // the plan put at a height itself, a seat, a sledge, a tower: its author looked at it there)
    const lackOf = (n?: string) => (ctx.compat || place[3] ? 0 : poseLack(rig, (poses[n ?? 'rest'] ?? {}) as Pose));
    let lack = lackOf(spec.pose);
    for (const a of acts) {
      const at_ = a.t ?? 0;
      // the body goes down and up on an S curve over at least 0.3 s: a snap moved it 80% in one frame, an ease out 30%
      // (a pop, gate 4.6)
      if (lua(a.pose) && u >= at_) { const w = ctx.compat ? 1 : ease((u - at_) / Math.max((a.dur as number) ?? 0.22, 0.3), 'smooth'); drop += (dropOf(a.pose) - drop) * w; lack += (lackOf(a.pose) - lack) * w; }
    }
    // the elbows of a pose bend with the pose, on its own curve (ADR 0012); a pose without them leaves the arms straight
    const bendOf = (n: unknown, k: 'relbow' | 'lelbow' | 'rknee' | 'lknee') => ((poses[typeof n === 'string' ? n : 'rest']?.[k] as number) || 0);
    let bendR = bendOf(spec.pose, 'relbow'), bendL = bendOf(spec.pose, 'lelbow'), kneeR = bendOf(spec.pose, 'rknee'), kneeL = bendOf(spec.pose, 'lknee');
    for (const a of acts) {
      const at_ = a.t ?? 0;
      if (!lua(a.pose) || u < at_) continue;
      const w = ease((u - at_) / Math.max((a.dur as number) ?? 0.22, 0.01), (a.ease as string) ?? 'out');
      bendR += (bendOf(a.pose, 'relbow') - bendR) * w; bendL += (bendOf(a.pose, 'lelbow') - bendL) * w;
      kneeR += (bendOf(a.pose, 'rknee') - kneeR) * w; kneeL += (bendOf(a.pose, 'lknee') - kneeL) * w;
    }
    bendR += walkElbow.Right; bendL += walkElbow.Left;
    // (the game's arm with an item has no elbow: neither the pose's bend of a tucked arm nor the bend of a walk's swing)
    bendR *= 1 - Math.max(itemW.Right, tuckW.Right); bendL *= 1 - Math.max(itemW.Left, tuckW.Left);
    if (bendR || bendL) bends[name] = { Right: bendR, Left: bendL };
    const y = (sat[1] ?? 0) + (place[3] ?? 0) - drop * (rig.headSizeY / 1.2) - lack;
    const yaw = (sat[3] ?? 0) + (place[2] ?? 0);
    const origin = mul(cf(sat[0], 0, sat[2]), angles(0, rad(sat[3] ?? 0), 0));
    const p = point(origin, [place[0], 0, place[1]]);
    const placeCF = chain(cf(p[0], y + lift, p[2]), angles(0, rad(yaw), 0), angles(rad(tip), 0, 0));
    // A hand that goes to a thing (the act `reach`, reach.ts; the owner, 25 Nov 2026: «если персонаж что-то делает, он
    // должен это делать»): `reach` is the point [x, y, z] in the studs of the scene, `hand` the arm (Right by default),
    // `dur` the whole way there and back (1 s), `hold` how long the hand stays on the point (0.2 s). The torso leans as
    // far as the point needs, the arm turns to it and bends at the elbow when it is near; over the pose of the plan.
    for (const a of acts) {
      const pt = a.reach as number[] | undefined;
      if (!Array.isArray(pt) || pt.length < 3) continue;
      const w = noReach && name === s.cam.on ? 0 : reachOn(a, u);
      if (w <= 0) continue;
      const side: Side = a.hand === 'Left' ? 'Left' : 'Right', limb = `${side} Arm` as R6Part, joint = side === 'Right' ? 'rshoulder' : 'lshoulder';
      // the torso upright, with the twist the pose gives it: the frame the reach is told in
      const tp = (pose.torso as Joint3) ?? [0, 0, 0];
      const upright = applyPose(rig, { ...pose, torso: [0, tp[1] ?? 0, 0] }, placeCF).torso;
      const g = point(origin, [pt[0], 0, pt[2]]);
      const local = point(inv(upright), [g[0], (sat[1] ?? 0) + pt[1], g[2]]);
      const piv: Vec3 = rig.pivots?.[limb] ?? [(side === 'Right' ? 1.5 : -1.5) * rig.k, 0.5 * rig.k, 0];
      // the arm from its pivot to the middle of its hand (half its width over its end)
      const armLen = piv[1] - ((rig.rest[limb]?.[1] ?? 0) - rig.armSizeY / 2) - (rig.half?.[limb]?.[0] ?? rig.k / 2);
      const r = reachTo(local, side, { shoulder: piv, arm: armLen, hips: [0, -rig.k, 0] });
      const q = mix(pose, pose, 0);
      for (let i = 0; i < 3; i++) q[joint][i] += (r.shoulder[i] - q[joint][i]) * w;
      // (a pose that leans further than the reach needs keeps its lean)
      q.torso[0] += (Math.max(r.lean, q.torso[0]) - q.torso[0]) * w;
      pose = { ...pose, ...q };
      const b = bends[name] ?? { Right: 0, Left: 0 };
      b[side] += (r.elbow - b[side]) * w;
      bends[name] = b;
    }
    // A tool that digs (the act `dig`, reach.ts; the owner, 25 Nov 2026: «если они копают, очевидно лопаты должны в
    // песок вставляться»): `dig` is the point [x, y, z] on the ground, `dur` the whole dig, `every` one stroke. The
    // torso bows as far as the blade needs to go into the ground there, the arm takes the end of its tool round the
    // stroke; the tool is held blade down for as long as it digs (the props below turn it by `digGrip`).
    // (who stands on straight legs, on the ground, with no step in hand, may sit down to its dig: the legs of a body
    // that sits, lies, walks or hangs are not this act's)
    const sits = !!ctx.steps && !stepNow && drop === 0 && tip === 0 && lift >= 0 && (['rhip', 'lhip'] as const).every((j) => ((pose[j] as Joint3) ?? [0, 0, 0]).every((v) => Math.abs(v) < 0.5));
    let squat = 0;
    for (const a of acts) {
      const pt = a.dig as number[] | undefined;
      if (!Array.isArray(pt) || pt.length < 3) continue;
      const d = digOn(a, u), w = noReach && name === s.cam.on ? 0 : d.w;
      if (w <= 0) continue;
      const side: Side = a.hand === 'Left' ? 'Left' : 'Right', limb = `${side} Arm` as R6Part, joint = side === 'Right' ? 'rshoulder' : 'lshoulder';
      const k = grown[name] ?? 1;
      const piv: Vec3 = rig.pivots?.[limb] ?? [(side === 'Right' ? 1.5 : -1.5) * rig.k, 0.5 * rig.k, 0];
      // the tool in that hand: its end in the frame of the half of the arm that carries it. A bare hand digs with
      // the end of its arm.
      const elbowAt = piv[1] - (rig.rest[limb]?.[1] ?? 0);
      let tool: ToolEnd = { tip: [rig.armSizeY / 2, 0], elbow: elbowAt };
      const pr = (spec.props ?? []).find((x) => x.hand !== 'Head' && (x.hand === 'Left' ? 'Left' : 'Right') === side && (x.t0 === undefined || u >= x.t0) && (x.t1 === undefined || u < x.t1) && !!ctx.whProps?.[x.kind]?.display && isTool(ctx.whProps[x.kind].display!));
      if (pr) {
        const W = ctx.whProps![pr.kind];
        const h = gameHold(IDENTITY, side, W.display!, rig.armSizeY, k, { turn: (pr.turn as number[] | undefined) ?? W.turn, size: ((pr.size as number | undefined) ?? 1) * (W.size ?? 1) });
        const end = toolTip(gripTurn(h.cf, IDENTITY, rig.armSizeY, DIG_GRIP), h.scale, rig.armSizeY, k);
        tool = { tip: [-end[1], -end[2]], elbow: elbowAt };
        digGrip[name] = { side, grip: DIG_GRIP * w };
      }
      // the torso upright, with the twist the pose gives it: the frame the dig is told in
      const tp = (pose.torso as Joint3) ?? [0, 0, 0], sx = side === 'Right' ? 1 : -1;
      const torsoAt = (yaw: number): CFrame => applyPose(rig, { ...pose, torso: [0, yaw, 0] }, placeCF).torso, base = torsoAt(tp[1] ?? 0);
      const inTorso = (torso: CFrame, p: readonly number[]): Vec3 => { const g = point(origin, [p[0], 0, p[2]]); return point(inv(torso), [g[0], (sat[1] ?? 0) + p[1], g[2]]); };
      const local0 = inTorso(base, pt);
      // where the sand is thrown: out to the side of the hand, or to the place the plan names (another heap); the
      // body turns to its throw (the manager's note #200, the beach: «сделай более качественную анимацию
      // перекладывания песка из одной кучи в другую»)
      const heap = a.heap as number[] | undefined;
      let toss: Vec3 | undefined;
      if (Array.isArray(heap) && heap.length >= 3) { const t0 = inTorso(base, heap); toss = digToss([((t0[0] - local0[0]) * sx) / k, (t0[1] - local0[1]) / k, -(t0[2] - local0[2]) / k]); }
      const thrown = toss ?? digPath(DIG.toss), aim: Vec3 = [local0[0] + sx * thrown[0] * k, 0, local0[2] - thrown[2] * k];
      const twist = clamp(deg(Math.atan2(-aim[0], -aim[2])), -DIG.turn, DIG.turn) * digTurn(d.p) * w;
      const yaw = (tp[1] ?? 0) + twist, turned = torsoAt(yaw), local = inTorso(turned, pt);
      // it sits down to its dig (the manager's note #193, the beach: «добавь им позу копания в присяде на песке»):
      // the hips come down by a part of the leg's length, a little less as the blade comes up; the legs bend to
      // feet that stand (below, with the planted steps)
      // (it sits down over half a second, slowly at first: a leg that begins to bend bends fast, a hundredth of its
      // length is 16 degrees of the knee; until it sits it bows deeper, so the blade is in the ground from the first stroke)
      const sit = Math.min(w, ease((u - (a.t ?? 0)) / 0.45, 'smooth')) ** 2;
      const low = (sits ? clamp(typeof a.squat === 'number' ? a.squat : DIG.squat, 0, 0.45) * 2 * rig.k : 0) * sit;
      const down = low * (1 - 0.3 * digUp(d.p));
      squat = Math.max(squat, down);
      const frame = { shoulder: piv, arm: 0, hips: [0, -rig.k, 0] as Vec3 };
      // the bow: as far as the blade's deepest point needs from where the body sits, a little less while the blade is up
      const lean = tp[0] + (digLean([local[0], local[1] + low, local[2]], side, frame, tool, k) - 8 * digUp(d.p) - tp[0]) * w;
      // (the way of the blade is told about the point in the axes of the body before its turn)
      const v = digPath(d.p, k, toss), way = point(inv(turned), point(base, [local0[0] + sx * v[0], local0[1] + v[1], local0[2] - v[2]]));
      const r = toolTo([way[0], way[1] + down, way[2]], side, frame, lean, tool);
      const q = mix(pose, pose, 0);
      for (let i = 0; i < 3; i++) q[joint][i] += (r.shoulder[i] - q[joint][i]) * w;
      q.torso[0] = lean; q.torso[1] = yaw;
      pose = { ...pose, ...q };
      const b = bends[name] ?? { Right: 0, Left: 0 };
      b[side] += (r.elbow - b[side]) * w;
      bends[name] = b;
    }
    let body = applyPose(rig, pose, placeCF);
    let usedCF = placeCF;
    // planted steps: who stands on straight legs keeps its feet where they stand while the torso turns over them (the
    // cheat to the lens, a twist of a pose), so nothing jumps as a walk ends
    const hipsStraight = (['rhip', 'lhip'] as const).every((j) => ((pose[j] as Joint3) ?? [0, 0, 0]).every((v) => Math.abs(v) < 0.5));
    if (ctx.steps && !stepNow && hipsStraight && drop === 0 && tip === 0 && lift >= 0) {
      // (a hop during a turn turns with its steps in the air: it used to switch to a plain stand for the frames of the
      // hop, and on the frame the hop's height passed zero the foot of the step came back for one frame, a knee from 0
      // to 45-60 degrees and back: the beach, 26 Nov 2026)
      stepNow = turning ? turnOnSpot(place[0], place[1], turning.yaw, turning.by, turning.f, legsOf(rig), lift, true) : standing(place[0], place[1], place[2] ?? 0, legsOf(rig), lift);
    }
    if (stepNow) {
      // planted steps: the hips come down to a standing foot they cannot reach, then each leg goes to its foot
      const legs = legsOf(rig), floor = (sat[1] ?? 0) + (place[3] ?? 0);
      const fwd = vector(chain(cf(0, 0, 0), angles(0, rad(yaw), 0)), [0, 0, -1]);
      // a foot that stands is a rectangle on a leg with no ankle: under hips that are before or behind it, it stands
      // on its edge and its middle is that much over the ground (the roll from the heel to the toe)
      // A hop of a body that stands (a small lift of a gesture, a jump on the spot): the whole body is up by the same
      // height, feet and all, so its legs are as they stood, on a floor raised by the hop. (The feet of a hop used to
      // be feet in the air, each held to its height by a few corrections of its lowest edge: under a torso that leans
      // or turns a little these did not settle, and a knee bent by 4, 13 or more degrees for one frame and stood
      // straight in the next: the owner's note #150 «у всех во всём видео дрожат колени», the manager's #174 and
      // #177 «артефакты на коленях»; 11 thousand such frames in the first film.)
      const hop = !stepNow.active && !stepNow.feet.Right.planted && !stepNow.feet.Left.planted && stepNow.feet.Right.up > 0 && Math.abs(stepNow.feet.Right.up - stepNow.feet.Left.up) < 1e-9;
      const stands = (side: Side) => stepNow!.feet[side].planted || hop;
      const sole = (side: Side, hip: Vec3): Vec3 => {
        const f = stepNow!.feet[side], w = point(origin, [f.x, 0, f.z]);
        return [w[0], floor + f.up + (stands(side) ? soleUp(Math.hypot(w[0] - hip[0], w[2] - hip[2]), legs) : 0), w[2]];
      };
      // the hips over the feet that stand. A leg behind the hips stands on the edge of its toe and cannot give at the
      // knee (the toe would go into the ground): in a walk the hips are exactly as high as that leg is long. A leg in
      // front may give: the hips are no higher than it can reach. In a run the standing leg gives by the gait's own dip.
      let rear = -Infinity, front = Infinity, least = Infinity, most = -Infinity;
      for (const side of ['Right', 'Left'] as const) {
        if (!stands(side)) continue;
        const h = point(body.torso, hipPoint(rig, side)), s = sole(side, h);
        const high = s[1] + Math.sqrt(Math.max(0, legs.len ** 2 - (s[0] - h[0]) ** 2 - (s[2] - h[2]) ** 2)) - h[1];
        if (!stepNow.run && (s[0] - h[0]) * fwd[0] + (s[2] - h[2]) * fwd[2] <= 0.02 * legs.len) rear = Math.max(rear, high); else front = Math.min(front, high);
        least = Math.min(least, high); most = Math.max(most, high);
      }
      let move = rear > -Infinity ? rear : Math.min(0, front);
      // A body that stands (no step in hand; a hop too) under a torso that leans or turns a little: its hips are as
      // high as both legs stand straight, and the foot of the leg that is a hair short hangs that hair over the
      // ground. Only when one leg is short by more than a twentieth of its length does the other give at the knee,
      // more and more. (Which leg set the height used to be told by which foot was behind its hip: as the torso
      // turned through the middle the answer changed in one frame, and a knee went from straight to 23 degrees in
      // that frame; a leg 1% too long for its place is a knee bent 16 degrees.)
      // (a turn on the spot too: with the walk's rule its hips dropped to the rear foot in the first frame of the turn
      // and rose in the last, a knee from 0 to 35-50 degrees in one frame at both ends)
      if ((!stepNow.active || stepNow.spot) && most > -Infinity) {
        const gap = most - least, give = clamp((gap - 0.05 * legs.len) / (0.15 * legs.len), 0, 1);
        // (a body that sits down to its work, the act `dig`: its hips are that much lower, both legs bend)
        move = most - gap * give * give * (3 - 2 * give) - squat;
      }
      if (Math.abs(move) > 1e-6) body = applyPose(rig, pose, mul(cf(0, move, 0), placeCF));
      const bent = { Right: 0, Left: 0 };
      for (const side of ['Right', 'Left'] as const) {
        const h = point(body.torso, hipPoint(rig, side)), to = [...sole(side, h)] as [number, number, number], wanted = floor + stepNow.feet[side].clear;
        let leg = legTo(h, to, fwd, legs.len);
        // a foot in the air (a step's swing; not a hop, whose feet are as they stood): its lowest edge, not its
        // middle, keeps the height of the swing (a few corrections)
        // (it comes in with the foot's rise: in full from a twentieth of the leg up. In full from the first frame of the
        // step it put the foot up a tenth of a stud at once, a knee from 0 to 38 degrees in one frame at the start of
        // every step of a turn and back at its end: the beach, 26 Nov 2026, #238, #251)
        // Near the ground it is the foot that stands (on the roll of its sole, as `sole` puts a standing foot), so a
        // step leaves the ground and lands where the standing foot was and is, with no jump at either end.
        // (A step of a turn on the spot is corrected once, not four times: the correction fed itself, a raised foot
        // tilted the shin, the tilted shin raised the foot, up to a knee of 90 for a foot a tenth of a stud up.)
        if (!stands(side)) {
          const into = clamp(stepNow.feet[side].clear / (0.05 * legs.len), 0, 1), base = to[1];
          for (let pass = 0; pass < (stepNow.spot ? 1 : 4); pass++) {
            const low = mul(leg.cf, angles(-rad(leg.bend), 0, 0)), edge = point(low, [0, -legs.len / 2, 0])[1] - Math.abs(low[6]) * legs.halfX - Math.abs(low[8]) * legs.halfZ;
            if (edge >= wanted) break;
            to[1] += wanted - edge;
            leg = legTo(h, to, fwd, legs.len);
          }
          // A foot in the swing of a walk or a run is never on a straight leg: the knee folds at least as far as the
          // foot is up (SWING_FOLD degrees a leg's length of height). In a fast gait the foot that leaves the ground
          // stays where it stood for the first tenth of its swing while the hips go on: it was out of the leg's reach,
          // the leg straightened, and the knee went 0, 45, 0, 0, 100 degrees in five frames (the rule knee, 1 Dec 2026:
          // all 136 lines of the films in a walk or a run). The fold lifts the heel behind, as a run does.
          if (!stepNow.spot) {
            const fold = Math.min(150, (SWING_FOLD * stepNow.feet[side].clear) / legs.len);
            if (leg.bend < fold) {
              const v = [to[0] - h[0], to[1] - h[1], to[2] - h[2]], d = Math.hypot(v[0], v[1], v[2]) || 1, k = (legs.len * Math.cos(rad(fold / 2))) / d;
              leg = legTo(h, [h[0] + v[0] * k, h[1] + v[1] * k, h[2] + v[2] * k], fwd, legs.len);
            }
          }
          // (only for the steps of a turn on the spot: the steps of a walk stay as they were, their feet measured in the
          // films as not sliding)
          if (stepNow.spot && into < 1) {
            const roll = soleUp(Math.hypot(to[0] - h[0], to[2] - h[2]), legs);
            to[1] = base + (to[1] - base) * into + roll * (1 - into);
            leg = legTo(h, to, fwd, legs.len);
          }
        }
        // a leg bent under a body that sits (a dig): its shin leans back and the toe of its foot would go into the
        // ground; the foot comes up onto its toe. Only for a body that sits well down: there the correction settles
        // (for a leg almost straight it does not, see the hop above); it comes in gradually as the hips go from 2 to 8
        // hundredths of the leg down (by how low the body sits, not by the knee: by the knee it fed itself and the
        // knee went from 18 to 49 degrees in a frame)
        if (squat > 0 && stands(side)) for (let pass = 0; pass < 3; pass++) {
          const on = clamp((squat / legs.len - 0.02) / 0.06, 0, 1);
          if (on <= 0) break;
          const low = mul(leg.cf, angles(-rad(leg.bend), 0, 0)), edge = point(low, [0, -legs.len / 2, 0])[1] - Math.abs(low[6]) * legs.halfX - Math.abs(low[8]) * legs.halfZ;
          const short = floor + stepNow.feet[side].up - edge;
          if (short <= 1e-4) break;
          to[1] += short * on;
          leg = legTo(h, to, fwd, legs.len);
        }
        setLimb(rig, body, `${side} Leg`, leg.cf);
        bent[side] = leg.bend;
      }
      if (bent.Right > 0.05 || bent.Left > 0.05) knees[name] = bent;
    } else if (!ctx.compat) {
      // the body never goes under the floor: a sit or a kneel lowers the hips before the legs have turned, a fall turns the
      // body around the hips (ShotRig let the feet sink 0.4 studs into the shop floor as Dad sat down, gate 4.6)
      // the floor under the feet: the placed surface for a standing actor (a bed, a pillow), the zone floor for a sitting
      // one (its ground point is the seat top and its legs hang below it)
      const groundY = (sat[1] ?? 0) + (drop > 0.01 ? 0 : (place[3] ?? 0));
      // Who sits with his legs out before him has them on the ground. A torso that leans takes the legs with it (a
      // pose is hips of 90 and a torso of 6): their far end went under the floor, the whole body was lifted by that
      // much below, and its seat hung over the ground on its heels: 0.19 studs under a lean of 6 degrees, the lines
      // of float «до 0.19 стада над блоком» of both films (26 Nov 2026). A leg that lies and dips is turned at its
      // hip until it lies flat; what is deeper than a leg can dip by a lean (a fall, a sit that begins) is the lift's.
      {
        const legLow = (b: Body, limb: R6Part): number => { const c = b.parts[limb], h: Vec3 = rig.half?.[limb] ?? [rig.k / 2, rig.k, rig.k / 2]; return c ? c[1] - Math.abs(c[6]) * h[0] - Math.abs(c[7]) * h[1] - Math.abs(c[8]) * h[2] : Infinity; };
        let turned = false;
        // (only who sits, his torso up: a body that lies or swims has its legs where its pose kicks them)
        for (const [limb, j] of Math.abs(body.torso[7]) >= 0.5 ? ([['Right Leg', 'rhip'], ['Left Leg', 'lhip']] as const) : []) {
          const c = body.parts[limb];
          if (!c || Math.abs(c[7]) > 0.6) continue;
          const dip = groundY - legLow(body, limb);
          if (dip < 1e-4 || dip > 0.6 * rig.k) continue;
          const was = (pose[j] as Joint3) ?? [0, 0, 0], d = deg(Math.asin(Math.min(1, dip / (2 * rig.k))));
          let best: FullPose | null = null, bestLow = legLow(body, limb);
          for (const sgn of [1, -1]) {
            const p2 = { ...pose, [j]: [was[0] + sgn * d, was[1], was[2]] } as FullPose, l = legLow(applyPose(rig, p2, placeCF), limb);
            if (l > bestLow + 1e-9) { best = p2; bestLow = l; }
          }
          if (best) { pose = best; turned = true; }
        }
        if (turned) body = applyPose(rig, pose, placeCF);
      }
      let low = Infinity;
      for (const [pn, c] of Object.entries(body.parts)) {
        const half: Vec3 = rig.half?.[pn as R6Part] ?? (pn === 'Head' ? [rig.headSize[0] / 2, rig.headSize[1] / 2, rig.headSize[2] / 2] : pn === 'Torso' ? [rig.k, rig.k, rig.k / 2] : [rig.k / 2, rig.k, rig.k / 2]);
        low = Math.min(low, c[1] - Math.abs(c[6]) * half[0] - Math.abs(c[7]) * half[1] - Math.abs(c[8]) * half[2]);
      }
      if (low < groundY - 0.02 * rig.k) { usedCF = mul(cf(0, groundY - low, 0), placeCF); body = applyPose(rig, pose, usedCF); }
    }
    // the knees of a pose (who sits on a chair); the planted steps have set their own
    if (!knees[name] && (kneeR > 0.05 || kneeL > 0.05)) knees[name] = { Right: kneeR, Left: kneeL };
    // planted steps: who sits turns and leans with its shoulders and head, the legs stay where they lie (the body
    // has no pelvis of its own: its legs hang from the torso and went round with it)
    const hipOf = (j: 'rhip' | 'lhip') => Math.abs(((pose[j] as Joint3) ?? [0, 0, 0])[0]);
    const torsoOf = (pose.torso as Joint3) ?? [0, 0, 0];
    if (ctx.steps && !stepNow && hipOf('rhip') > 60 && hipOf('lhip') > 60 && torsoOf.some((v) => Math.abs(v) > 0.05)) {
      const flat = applyPose(rig, { ...pose, torso: [0, 0, 0] }, usedCF);
      for (const side of ['Right', 'Left'] as const) setLimb(rig, body, `${side} Leg`, flat.parts[`${side} Leg`]);
    }
    bodies[name] = body; placed[name] = placeCF; tagText[name] = tag ?? null; faces[name] = face;
    if (rig !== rigCam) camBodies[name] = applyPose(rigCam, pose, placeCF);
    facing[name] = chain(cf(p[0], y + lift, p[2]), angles(0, rad(yaw), 0)); // without the tip: where the actor faces on the ground
    // eyelids: closed by the plan, a blink on its word, shut while snoring (ADR 0008); absent when open
    const lids = ctx.compat ? 0 : eyesAt(u, spec, dur);
    // a bent elbow goes to the renderer beside the schema's fields (ADR 0012): the blocky player draws its arms in two halves
    const r2 = (x: number) => Math.round(x * 100) / 100;
    const bend = bends[name] || knees[name] ? ({ bend: {
      ...(bends[name] ? { 'Right Arm': r2(bends[name].Right), 'Left Arm': r2(bends[name].Left) } : {}),
      ...(knees[name] ? { 'Right Leg': r2(knees[name].Right), 'Left Leg': r2(knees[name].Left) } : {}),
    } } as object) : {};
    actors.push({ id: name, character: c.role ?? name, outfit: String(c.outfit ?? 1), root: body.torso, scale: grown[name], joints: body.joints,
      face: face ?? 'calm', visible: true, parts: body.parts, ...(lids > 0 ? { eyes: Math.round(lids * 1000) / 1000 } : {}), ...bend });
  }
  const headPos = (n: string) => position(bodies[n].parts.Head);

  // hand props
  const props: PropState[] = [];
  /** the frame of the half of an arm that carries the hand: the arm's own, turned at its middle by the elbow's bend */
  const foreArm = (n: string, side: string): CFrame => {
    const arm = bodies[n].parts[`${side} Arm` as R6Part], b = bends[n]?.[side === 'Left' ? 'Left' : 'Right'] ?? 0;
    return b ? mul(arm, angles(rad(b), 0, 0)) : arm;
  };
  const handPoint = (n: string, side?: string): [Vec3, CFrame] => {
    const arm = foreArm(n, side ?? 'Right');
    return [point(arm, [0, -bodies[n].armSizeY / 2 - 0.15, 0]), arm];
  };
  for (const [name, spec] of Object.entries(s.actors)) {
    (spec.props ?? []).forEach((pr, i) => {
      const show = (pr.t0 === undefined || u >= pr.t0) && (pr.t1 === undefined || u < pr.t1);
      const P = PROP[pr.kind];
      const W = P ? undefined : ctx.whProps?.[pr.kind];
      if (!show || (!P && !W)) return;
      if (pr.hand === 'Head') {
        // worn on the head (video 4 s26, 4 Dec 2026: a butterfly net put on a villager's head; a cap, a bucket): the
        // thing's bottom on the crown, `sink` of the head's height down over it (0.15; 0.5 a bucket over the head,
        // below 0 it floats over), turned by `turn` [x, y, z] degrees about its bottom; scaled as in the hand
        const ka = grown[name] ?? ep.cast[name].scale ?? 1, hy = bodies[name].headSizeY, sink = (pr.sink as number | undefined) ?? 0.15;
        const tn = (pr.turn as number[] | undefined) ?? [0, 0, 0];
        const sc = W?.display ? gameHold(foreArm(name, 'Right'), 'Right', W.display, bodies[name].armSizeY, ka, { size: ((pr.size as number | undefined) ?? 1) * (W.display ? (W.size ?? 1) : 1) }).scale : ka * ((pr.scale as number) ?? 1);
        const low = W && !W.display ? (W.box_center[1] - W.box_size[1] / 2) * sc : 0;
        const hcf = chain(bodies[name].parts.Head, cf(0, hy / 2 - sink * hy - low, 0), angles(rad(tn[0] ?? 0), rad(tn[1] ?? 0), rad(tn[2] ?? 0)));
        if (W) props.push({ id: `${name}${i + 1}${pr.kind}`, asset: `wh:${pr.kind}`, cf: hcf, scale: sc, visible: true });
        else props.push({ id: `${name}${i + 1}${pr.kind}`, asset: 'part', cf: hcf, visible: true, part: part(P!.shape, hcf, P!.size, P!.color, P!.material, P!.transparency ?? 0) });
        return;
      }
      if (W?.display) {
        // an item of the game (ADR 0014): where the game's hand holds it, at the game's size for the actor's scale. A
        // plan's `scale` of an item is not used (the game's size is the size); `size` scales it, `turn` turns it
        const side = pr.hand === 'Left' ? 'Left' : 'Right', k = grown[name] ?? ep.cast[name].scale ?? 1;
        const fa = foreArm(name, side), h = gameHold(fa, side, W.display, bodies[name].armSizeY, k, { turn: (pr.turn as number[] | undefined) ?? W.turn, size: ((pr.size as number | undefined) ?? 1) * (W.size ?? 1) });
        // (a tool that digs is held blade down for as long as it digs)
        // (a body that lies holds its tool along its arm, on the ground: LIE_GRIP)
        const dg = digGrip[name], lies = Math.abs(bodies[name].torso[7]) < 0.5;
        const held = dg && dg.side === side && isTool(W.display) ? gripTurn(h.cf, fa, bodies[name].armSizeY, dg.grip) : lies && isTool(W.display) ? gripTurn(h.cf, fa, bodies[name].armSizeY, LIE_GRIP) : h.cf;
        props.push({ id: `${name}${i + 1}${pr.kind}`, asset: `wh:${pr.kind}`, cf: held, scale: h.scale, visible: true });
        return;
      }
      if (W) {
        // WH.prop: scaled with the actor, its pivot past the fingertips along the arm and a little in front of the palm
        const arm = foreArm(name, (pr.hand as string) ?? 'Right');
        const k = (grown[name] ?? ep.cast[name].scale ?? 1) * ((pr.scale as number) ?? 1);
        let pcf = mul(arm, cf(0, -(1 * k + W.box_size[1] * k * 0.42), -0.2 * k));
        if (W.grip) pcf = mul(pcf, cf(-W.grip[0] * k, -W.grip[1] * k, -W.grip[2] * k));
        props.push({ id: `${name}${i + 1}${pr.kind}`, asset: `wh:${pr.kind}`, cf: pcf, scale: k, visible: true });
        return;
      }
      const [hp, arm] = handPoint(name, pr.hand);
      const pcf = chain(at(hp), rotation(arm), angles(0, 0, rad(90)), cf(0, P.drop ?? 0, 0));
      props.push({ id: `${name}${i + 1}${pr.kind}`, asset: 'part', cf: pcf, visible: true, part: part(P.shape, pcf, P.size, P.color, P.material, P.transparency ?? 0) });
    });
  }

  // props standing in the place
  const place3 = mul(cf(sat[0], sat[1] ?? 0, sat[2]), angles(0, rad(sat[3] ?? 0), 0));
  ((s as { props?: SetProp[] }).props ?? []).forEach((pr, i) => {
    if ((pr.t0 !== undefined && u < pr.t0) || (pr.t1 !== undefined && u >= pr.t1)) return;
    // (a throw from a hand into a hand, ADR 0018: the ends of the flight are where the hands are this frame, so the thing
    // is in the thrower's hand before its flight and in the catcher's after it, whatever the bodies do meanwhile)
    const handIn = (ref?: string): Vec3 | undefined => {
      const [who, side] = (ref ?? '').split('.');
      return who && bodies[who] ? point(inv(place3), handPoint(who, side === 'Left' ? 'Left' : 'Right')[0]) : undefined;
    };
    const at0 = pr.at ?? [0, 0, 0], end: readonly number[] | undefined = handIn(pr.into) ?? pr.to;
    let p3: Vec3 = handIn(pr.from) ?? [at0[0], at0[1] ?? 0, at0[2]], turn = pr.yaw ?? 0;
    if (end && u >= (pr.tm ?? 0)) {
      const w = ease((u - (pr.tm ?? 0)) / Math.max(pr.dur ?? 0.4, 0.01), pr.ease ?? 'linear');
      p3 = [p3[0] + (end[0] - p3[0]) * w, p3[1] + ((end[1] ?? 0) - p3[1]) * w + (pr.arc ?? 0) * 4 * w * (1 - w), p3[2] + (end[2] - p3[2]) * w];
      turn += (pr.spin ?? 0) * w;
    }
    props.push({ id: `set${i + 1}${pr.kind}`, asset: `wh:${propFrame(pr, u)}`, cf: chain(place3, cf(p3[0], p3[1], p3[2]), angles(0, rad(turn), 0)), scale: pr.scale ?? 1, visible: true });
  });

  // camera: framed on the largest size of a growing actor (its camera body), the real bodies come back after it
  const realBodies: Record<string, Body> = {};
  for (const [n, cb] of Object.entries(camBodies)) { realBodies[n] = bodies[n]; bodies[n] = cb; }
  const c = s.cam;
  const subj = c.on;
  const k = bodies[subj].headSizeY / 1.2;
  const h = headPos(subj);
  const g = position(placed[subj]);
  // the rig stands in front of where the subject faces on the ground: a falling actor (tip 80) turned ShotRig's camera
  // straight down onto the floor (a tiny hero on tiles, an empty frame, 5.6)
  let f = vector(mul(ctx.compat ? placed[subj] : facing[subj], angles(0, rad(c.az ?? 0), 0)), [0, 0, -1]);
  const origin3 = mul(cf(sat[0], sat[1] ?? 0, sat[2]), angles(0, rad(sat[3] ?? 0), 0));
  if (c.toward) {
    const tw = c.toward as number[];
    const tp = point(origin3, [tw[0], 0, tw[1]]);
    const d: Vec3 = [tp[0] - g[0], 0, tp[2] - g[2]];
    if (len(d) > 0.01) f = unit(d);
  }
  let eye: Vec3, look: Vec3, fov: number;
  if (c.eye) {
    eye = point(origin3, c.eye as unknown as Vec3); look = point(origin3, c.look as unknown as Vec3); fov = c.fov ?? 50;
  } else {
    const rf = RIGS[c.rig as string];
    if (!rf) throw new Error(`unknown camera rig ${c.rig}`);
    [eye, look, fov] = rf(h, f, k, g);
    if (c.over) {
      const o = headPos(c.over);
      const dir = sub(o, h);
      const side = scale(unit(cross(dir, UP)), (c.side as number) ?? 1);
      eye = add(add(add(o, scale(unit(dir), 3.2 * k)), scale(side, 1.6 * k)), [0, 0.4 * k, 0]);
      look = add(h, [0, -0.2 * k, 0]);
      fov = 44;
    }
    if (c.dist) eye = add(look, scale(sub(eye, look), c.dist));
    if (c.up) eye = add(eye, [0, c.up * k, 0]);
    if (c.aim) look = add(look, [0, c.aim * k, 0]);
    fov = c.fov ?? fov;
    if (Fz && c.auto !== false) {
      const Hh = bodies[subj].headSizeY * 1.2;
      let dir = sub(eye, look);
      let D = len(dir);
      const th = Math.tan(rad(fov) / 2);
      const pushEnd = Math.max(c.push ?? 0, (c.move === 'push' && (c.amt ?? 0.12)) || 0, 0);
      const shrink = (1 - pushEnd) * (1 - (c.punch ?? 0)) * (1 - (c.zoom ?? 0));
      const target = s.hero ? Fz.hero_target : Fz.head_target;
      let Dmin = Hh / (2 * th * target * Math.max(shrink, 0.3));
      const w2 = c.with as string | undefined;
      if (w2 && bodies[w2]) {
        const h2 = headPos(w2);
        const mid = scale(add(headPos(subj), h2), 0.5);
        const shift: Vec3 = [mid[0] - look[0], 0, mid[2] - look[2]];
        look = add(look, shift); eye = add(eye, shift);
        const wt = tagText[w2] ? Math.max(1.4, 0.35 + 0.36 * (tagText[w2] as string).length) * k * (ep.cast[w2].tag_scale ?? 1) : Hh * 1.4;
        const hs = headPos(subj);
        const sep = len([h2[0] - hs[0], 0, h2[2] - hs[2]]) + wt;
        const thw = (th * 9) / 16;
        Dmin = Math.max(Dmin, sep / (2 * thw * 0.62 * Math.max(shrink, 0.3)));
        dir = sub(eye, look); D = len(dir);
      }
      if (!(s.establish || s.scale_shot) && Fz.head_min) {
        const Dmax = Hh / (2 * th * Fz.head_min);
        if (D > Dmax) { eye = add(look, scale(unit(dir), Dmax)); D = Dmax; }
      }
      if (D < Dmin) { eye = add(look, scale(unit(dir), Dmin)); D = Dmin; }
      if (s.establish && !s.scale_shot && !ctx.compat && !c.group && !w2) {
        // an establishing wide shot of one subject still keeps the head at 12% of the frame at least (coordinator 14 Nov,
        // gate 5.3), also at the end of a pull; a group shot keeps the whole group in (heads under the captions otherwise)
        const pull = Math.max(0, -(c.push ?? 0), c.move === 'pull' ? ((c.amt as number) ?? 0.12) : 0);
        const Dmax = (Hh / (2 * th * ((Fz.establish_head_min ?? 0.12) + 0.01))) * (1 - pull);
        if (D > Dmax) { eye = add(look, scale(unit(dir), Dmax)); D = Dmax; }
      }
      let top = -Infinity;
      for (const an of Object.keys(s.actors)) {
        const b = bodies[an];
        const ak = b.headSizeY / 1.2;
        const hp = headPos(an);
        const atop = hp[1] + b.headSizeY * 0.6 + (tagText[an] ? (0.9 + 0.72) * ak * (ep.cast[an].tag_scale ?? 1) : 0.15 * ak);
        if (hp[1] > -500 && (an === subj || c.group || an === w2)) top = Math.max(top, atop);
      }
      const frameH = 2 * D * th;
      // the top of the head (or its tag) sits below the safe line with room for the whole push and punch of the shot:
      // ShotRig left 0.06 at the start, and a push of 10% plus a 6% punch carried a bare head over the line by the end
      const off = ctx.compat ? 0.5 - (Fz.top + 0.06) : Math.min(0.5 - (Fz.top + 0.06), (0.5 - (Fz.top + 0.025)) * Math.max(shrink, 0.3));
      const wantY = top - off * frameH;
      const dy = wantY - look[1];
      if (c.rig === 'low' || c.rig === 'worm' || c.rig === 'high' || c.rig === 'top') look = add(look, [0, dy, 0]);
      else { look = add(look, [0, dy, 0]); eye = add(eye, [0, dy, 0]); }
    }
  }
  // the camera moves, then holds (cam.hold: the share at the end of the shot it stands still, the engine's rules give the
  // motion layer one: a picture that never stops never reads as a pause, coordinator 15 Nov)
  const hold = Math.max(0, Math.min(0.8, (c.hold as number | undefined) ?? 0));
  const m = ease(Math.min(1, u / (dur * (1 - hold))), (c.ease as string) ?? 'linear');
  let push = c.push ?? 0, orbit = c.orbit ?? 0, pan = c.pan ?? 0, tilt = c.tilt ?? 0, rise = c.rise ?? 0, zoom = c.zoom ?? 0;
  const mv = c.move, amt = c.amt ?? 0.12;
  if (mv === 'push') push += amt; else if (mv === 'pull') push -= amt;
  else if (mv === 'drift_l') { pan += amt * 0.5; orbit -= amt * 40; } else if (mv === 'drift_r') { pan -= amt * 0.5; orbit += amt * 40; }
  else if (mv === 'rise') rise += amt; else if (mv === 'sink') rise -= amt;
  else if (mv === 'tilt_up') tilt += amt * 1.6; else if (mv === 'zoom') zoom += amt;
  else if (mv === 'orbit') orbit += (c.deg as number) ?? 14;
  let sweepAmt = (c.sweep as number) ?? 0;
  // the floor of a calm turn (rules turn_min, frame widths a second): the layer's sweep turns at least that fast through
  // the shot, whatever share of the layer fitLayer kept (a turn under about 7% of the width a second reads as frozen)
  const turnMin = (c.turn_min as number | undefined) ?? 0;
  const moveDur = dur * (1 - hold);
  if (turnMin > 0 && hold > 0 && sweepAmt !== 0) sweepAmt = Math.sign(sweepAmt) * Math.max(Math.abs(sweepAmt), turnMin * moveDur);
  /** the camera of the shot at move phase mm (0 start, 1 end), before the punch, whip and shake */
  /** mm moves the lens (orbit, dolly, rise, zoom: what makes parallax), mr turns it (pan, tilt, sweep): a hold stops the
   *  move and lets the turn run on, so the picture never freezes while the scene holds still (coordinator 15 Nov) */
  const moved = (e0: Vec3, l0: Vec3, fov0: number, mm: number, mr = mm): [Vec3, Vec3, number] => {
    let back = sub(e0, l0);
    const dist = len(back);
    const right = unit(cross(back, UP));
    back = rotY(orbit * (mm - 0.5), back);
    back = scale(back, 1 - push * mm);
    const e = add(add(l0, back), [0, dist * rise * (mm - 0.5), 0]);
    let l = add(add(l0, scale(right, dist * pan * (mr - 0.5))), [0, dist * tilt * (mr - 0.5), 0]);
    if (c.sweep && c.sweep !== 0) {
      const hfw = 2 * dist * Math.tan(rad(fov0) / 2) * 9 / 16;
      l = add(l, scale(right, hfw * (sweepAmt * (mr - 0.5) + ((c.sweep_bias as number) ?? 0.04))));
    }
    return [e, l, fov0 * (1 - zoom * mm)];
  };
  /** the cut-in punch: a narrower lens, the lens turned punch_az around the aim point, and moved to one side by punch_dx
   *  of the frame width (side +1 when the subject sits right of 0.46); returns the camera and the side used */
  const punchCut = (e0: Vec3, l0: Vec3, fv0: number, side?: number, o: { punch?: number; az?: number; dx?: number } = {}): [Vec3, Vec3, number, number] => {
    const fv = fv0 * (1 - (o.punch ?? c.punch ?? 0));
    let e = add(l0, rotY(o.az ?? c.punch_az ?? 9, sub(e0, l0)));
    let l = l0;
    let sd = side ?? 0;
    const pdx = o.dx ?? c.punch_dx;
    if (pdx && pdx !== 0) {
      const b3 = sub(e, l);
      const r3 = unit(cross(b3, UP));
      const hw = Math.tan(rad(fv) / 2) * 9 / 16;
      const wv = 2 * len(b3) * hw;
      if (side === undefined) {
        const fwd = unit(sub(l, e));
        const rr = unit(cross(fwd, UP));
        const hv = sub(headPos(subj), e);
        const xf = 0.5 + (dot(hv, rr) / Math.max(dot(hv, fwd), 0.01)) / (2 * hw);
        sd = xf > 0.46 ? 1 : -1;
      }
      const sh = scale(r3, -wv * Math.abs(pdx) * sd);
      e = add(e, sh); l = add(l, sh);
    }
    return [e, l, fv, sd];
  };
  if (!ctx.compat && Fz && c.auto !== false && !c.eye) {
    // the whole path: the top of the subject's head (or tag) stays under the safe line at the start, the middle and the
    // end of the shot (a tilt up, a rise, an orbit from below or the punch carried it over the line at one end)
    const b = bodies[subj];
    // the head's top with the hat and the hair that follow it (as the gates measure the head's place)
    const sr = rigOf(subj);
    // the box of the head as drawn with all it wears (rigs data); without it, the accessory handles that follow the head
    const zoneBoxes: { c: CFrame; size: Vec3 }[] = ctx.compat ? [] : sr.headZone ? [{ c: mul(b.parts.Head, cf(...(sr.headZone.center as [number, number, number]))), size: sr.headZone.size }]
      : sr.extras.filter((e) => e.follow === 'Head').map((e) => ({ c: mul(mul(b.parts.Head, inv(sr.rest.Head)), e.rest), size: e.size }));
    const hatCorners: Vec3[] = zoneBoxes.flatMap(({ c, size }) =>
      [-1, 1].flatMap((sx) => [-1, 1].flatMap((sz) => [point(c, [sx * size[0] / 2, size[1] / 2, sz * size[2] / 2]), point(c, [sx * size[0] / 2, -size[1] / 2, sz * size[2] / 2])])));
    // the tag hangs at its own height over the bare head (not over the hat): the top is the higher of the two
    const hatTop = Math.max(-Infinity, ...hatCorners.map((p) => p[1]));
    // the tag with its outline (0.068 studs outside the part at the tag's size, as Studio draws it)
    const topY = Math.max(hatTop + 0.15 * k, h[1] + b.headSizeY * 0.6 + (tagText[subj] ? (0.9 + 0.72 + 0.068) * k * (ep.cast[subj].tag_scale ?? 1) : 0.15 * k));
    const P: Vec3 = [h[0], topY, h[2]];
    const floorY = (sat[1] ?? 0) + 0.3 * k;
    const limit = Fz.top + 0.02;
    const lowRig = c.rig === 'low' || c.rig === 'worm' || c.rig === 'high' || c.rig === 'top';
    /** the highest point of the head with its hat and the lowest of the bare head over the path, as frame fractions */
    const extentV = (): { top: number; bottom: number } => {
      let top = Infinity, bottom = -Infinity;
      const pm = c.punch && c.punch_t !== undefined ? clamp(c.punch_t / dur, 0, 1) : 2;
      let side: number | undefined;
      if (pm <= 1 && c.punch_cut) { const [pe, pl, pf] = moved(eye, look, fov, pm); side = punchCut(pe, pl, pf)[3]; }
      for (const mm of [0, 0.5, 1, ...(pm <= 1 ? [pm] : [])]) {
        let [e1, l1, f1] = moved(eye, look, fov, mm);
        if (mm >= pm - 1e-9) {
          if (c.punch_cut) [e1, l1, f1] = punchCut(e1, l1, f1, side);
          else f1 = f1 * (1 - (c.punch ?? 0));
        }
        const e: Vec3 = e1[1] < floorY ? [e1[0], floorY, e1[2]] : e1;
        const fwd = unit(sub(l1, e)), rv = unit(cross(fwd, UP)), upv = cross(rv, fwd);
        const th2 = Math.tan(rad(f1) / 2);
        const yOf = (p: Vec3) => { const q = sub(p, e), z = dot(q, fwd); return z > 0.1 ? 0.5 - dot(q, upv) / (z * 2 * th2) : NaN; };
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const yt = yOf(point(b.parts.Head, [sx * b.headSizeY * 0.625, b.headSizeY * 0.6, sz * b.headSizeY * 0.625]));
          const yb = yOf(point(b.parts.Head, [sx * b.headSizeY * 0.625, -b.headSizeY * 0.6, sz * b.headSizeY * 0.625]));
          if (Number.isFinite(yt)) top = Math.min(top, yt);
          if (Number.isFinite(yb)) bottom = Math.max(bottom, yb);
        }
        for (const hp of hatCorners) { const y = yOf(hp); if (Number.isFinite(y)) top = Math.min(top, y); }
        if (tagText[subj]) { const y = yOf(P); if (Number.isFinite(y)) top = Math.min(top, y); }
      }
      return { top, bottom };
    };
    const measureV = (): { need: number; depth: number; tanH: number; valid: number } => {
      let need = 0, depth = 1, tanH = 1, valid = 0;
      // the punch from its word on (often the first word of the shot): the same cut-in as the frame, with its side
      const pm = c.punch && c.punch_t !== undefined ? clamp(c.punch_t / dur, 0, 1) : 2;
      let side: number | undefined;
      if (pm <= 1 && c.punch_cut) { const [pe, pl, pf] = moved(eye, look, fov, pm); side = punchCut(pe, pl, pf)[3]; }
      for (const mm of [0, 0.5, 1, ...(pm <= 1 ? [pm] : [])]) {
        let [e1, l1, f1] = moved(eye, look, fov, mm);
        if (mm >= pm - 1e-9) {
          if (c.punch_cut) [e1, l1, f1] = punchCut(e1, l1, f1, side);
          else f1 = f1 * (1 - (c.punch ?? 0));
        }
        const e: Vec3 = e1[1] < floorY ? [e1[0], floorY, e1[2]] : e1;
        const at = mm * dur;
        const fv = f1;
        const fwd = unit(sub(l1, e)), rv = unit(cross(fwd, UP)), upv = cross(rv, fwd);
        // the highest of the head box corners as the gates measure it (seen from below the near top corner rises), or
        // the tag's top
        let q = sub(P, e), z = dot(q, fwd), yq = dot(q, upv) / Math.max(z, 1e-6);
        const tops = [...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => point(b.parts.Head, [sx * b.headSizeY * 0.625, b.headSizeY * 0.6, sz * b.headSizeY * 0.625]))), ...hatCorners];
        for (const tp of tops) {
          const cq = sub(tp, e), cz = dot(cq, fwd);
          if (cz > 0.1 && dot(cq, upv) / cz > yq) { q = cq; z = cz; yq = dot(cq, upv) / cz; }
        }
        if (z <= 0.1) continue;
        valid++;
        const th2 = Math.tan(rad(fv) / 2);
        // a little room for the shake on the key word (0.6 of its swing, at most 5% of the frame): a full swing lowered the
        // whole shot so far that heads under a price tag went under the captions; a tag keeps its own room above the head
        const shakeRoom = !tagText[subj] && c.shake && c.shake_t !== undefined && Math.abs(at - c.shake_t) < 0.6 ? Math.min((0.6 * c.shake * k) / (2 * z * th2), 0.05) : 0;
        const y = 0.5 - dot(q, upv) / (z * 2 * th2);
        const n = limit + shakeRoom - y;
        if (n > need) { need = n; depth = lowRig ? len(sub(l1, e)) : z; tanH = th2; }
      }
      return { need, depth, tanH, valid };
    };
    const fitVertical = () => {
      // move the aim (and for an eye-level rig the lens) up until the head clears the line; a step that loses the head
      // (a worm camera turned past it) or makes it worse is taken back and halved
      let cur = measureV(), scale1 = 1;
      for (let it = 0; it < 8 && cur.need > 0 && cur.valid > 0; it++) {
        const d = (cur.need + 0.004) * 2 * cur.depth * cur.tanH * scale1;
        const keep: [Vec3, Vec3] = [look, eye];
        look = add(look, [0, d, 0]);
        if (!lowRig) eye = add(eye, [0, d, 0]);
        const next = measureV();
        if (next.valid < cur.valid || next.need > cur.need) { [look, eye] = keep; scale1 *= 0.5; continue; }
        cur = next;
      }
    };
    // across: the head and its tag stay between the left and right safe lines over the path (the sweep, the orbit and the
    // punch's side shift carried a head 0.6 of the width across and out on the right, 5.1 and 5.5)
    const tagW = tagText[subj] ? (Math.max(1.4, 0.3 + 0.3 * (tagText[subj] as string).length) + 2 * 0.068) * k * (ep.cast[subj].tag_scale ?? 1) : 0;
    const headCF = b.parts.Head, hsY = b.headSizeY, tk = k * (ep.cast[subj].tag_scale ?? 1);
    const lo = (Fz.left ?? 0) + 0.02, hi = 1 - (Fz.right ?? 0.12) - 0.02;
    const across = (): [number, number] => {
      let L = Infinity, R = -Infinity;
      const pm = c.punch && c.punch_t !== undefined ? clamp(c.punch_t / dur, 0, 1) : 2;
      let side: number | undefined;
      if (pm <= 1 && c.punch_cut) { const [pe, pl, pf] = moved(eye, look, fov, pm); side = punchCut(pe, pl, pf)[3]; }
      for (const mm of [0, 0.25, 0.5, 0.75, 1, ...(pm <= 1 ? [pm] : [])]) {
        let [e1, l1, f1] = moved(eye, look, fov, mm);
        if (mm >= pm - 1e-9) {
          if (c.punch_cut) [e1, l1, f1] = punchCut(e1, l1, f1, side);
          else f1 = f1 * (1 - (c.punch ?? 0));
        }
        const e: Vec3 = e1[1] < floorY ? [e1[0], floorY, e1[2]] : e1;
        const fwd = unit(sub(l1, e)), rv = unit(cross(fwd, UP));
        const tw = Math.tan(rad(f1) / 2) * 9 / 16;
        const xOf = (pt: Vec3) => { const q = sub(pt, e), z = dot(q, fwd); return z > 0.05 ? 0.5 + dot(q, rv) / (z * 2 * tw) : NaN; };
        // the head box as the gates measure it (8 corners, 1.25 x 1.2 x 1.25 of the head height), the tag facing the lens
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
          const x = xOf(point(headCF, [sx * hsY * 0.625, sy * hsY * 0.6, sz * hsY * 0.625]));
          if (Number.isFinite(x)) { L = Math.min(L, x); R = Math.max(R, x); }
        }
        // the hat and the hair that follow the head (the gates put them in the head's place too)
        for (const hp of hatCorners) { const x = xOf(hp); if (Number.isFinite(x)) { L = Math.min(L, x); R = Math.max(R, x); } }
        if (tagW) {
          const tc: Vec3 = [h[0], h[1] + hsY * 0.5 + 0.9 * tk, h[2]];
          const q = sub(tc, e), z = dot(q, fwd);
          if (z > 0.05) { const x = 0.5 + dot(q, rv) / (z * 2 * tw), half = tagW / 2 / (z * 2 * tw); L = Math.min(L, x - half); R = Math.max(R, x + half); }
        }
      }
      return [L, R];
    };
    const fitAcross = () => { for (let it = 0; it < 5; it++) {
      const [L, R] = across();
      if (!Number.isFinite(L)) return;
      if (R - L > hi - lo && sweepAmt !== 0) { sweepAmt *= Math.max(0, ((hi - lo) / (R - L)) * 0.9); continue; }
      const shift = R > hi ? R - hi + 0.004 : L < lo ? -(lo - L + 0.004) : 0;
      if (shift === 0) return;
      // turn the lens (move the aim point), not the lens itself: the angle to the face stays (5.4)
      const fwd0 = unit(sub(look, eye)), rv0 = unit(cross(fwd0, UP));
      const d = shift * len(sub(look, eye)) * 2 * Math.tan(rad(fov) / 2) * 9 / 16;
      look = add(look, scale(rv0, d));
    } };
    fitVertical(); fitAcross(); fitVertical();
    // the caption band: with the hat under the top line a tall hat pushed the head down under the one-word caption (5.5);
    // the camera then pulls back along its line (the head gets smaller, never under the shot's smallest head) and the
    // head is framed again
    const cb = Fz.caption_band;
    if (cb && !s.scale_shot) {
      const Hh2 = b.headSizeY * 1.2;
      const Dmax = !s.establish && Fz.head_min ? Hh2 / (2 * Math.tan(rad(fov) / 2) * Fz.head_min) : Infinity;
      for (let it = 0; it < 3; it++) {
        const v = extentV();
        if (!(v.bottom > cb[0] - 0.005) || !Number.isFinite(v.top)) break;
        const room = cb[0] - 0.012 - v.top;
        const D = len(sub(eye, look));
        if (room <= 0.02 || D >= Dmax - 1e-6) break;
        const f = Math.min((v.bottom - v.top) / room, Dmax / D);
        if (f <= 1.001) break;
        eye = add(look, scale(sub(eye, look), f));
        fitVertical(); fitAcross(); fitVertical();
      }
    }
  }
  if (!ctx.compat && (rise < 0 || rise > 0)) {
    // a rise or sink that would start (or end) under the floor is lifted as a whole: the clamp below held a worm camera
    // still for half the shot (6.2)
    const floor0 = (sat[1] ?? 0) + 0.3 * k;
    const lowest = Math.min(moved(eye, look, fov, 0)[0][1], moved(eye, look, fov, 1)[0][1]);
    if (lowest < floor0) eye = add(eye, [0, floor0 - lowest, 0]);
  }
  // the turn eases with the travel but never slows under turn_min before the hold: the eased path and an even one mixed
  // so that its speed at the hold is the floor; in the hold the camera stands (v9 eased both to a stop and froze 23% of
  // the picture; v10 turned on through the hold, froze 1%, but media saw the heroes never still: a turning lens over the
  // sharp ground leaves more than its still threshold after the camera is taken out)
  const even = turnMin > 0 && hold > 0 && sweepAmt !== 0 ? clamp((turnMin * moveDur) / Math.abs(sweepAmt), 0, 1) : 0;
  const mr = even > 0 ? m * (1 - even) + even * clamp(u / moveDur, 0, 1) : m;
  [eye, look, fov] = moved(eye, look, fov, m, mr);
  if (c.punch && c.punch_t !== undefined && u >= c.punch_t) {
    if (c.punch_cut) {
      // the side is the one at the punch moment for the whole shot (ShotRig chose it every frame: a moving subject flipped
      // the camera mid-shot). It comes from the plan (cam.punch_side, written when a plan is finished) or is worked out
      // from the frame at the punch moment, with no state kept between calls (an evaluate that depends on the order of
      // calls would let a preview differ from the final, audit K5)
      let side: number | undefined = ctx.compat ? undefined : (c.punch_side as number | undefined);
      const atPunch = u - c.punch_t < 1e-5;
      if (!ctx.compat && side === undefined && !atPunch) {
        // (the moment of the punch itself, to the microsecond: `exact` keeps it off the grid of frames)
        const got: { side?: number; exact?: boolean } = { exact: true };
        evaluateRaw(ctx, s.t0 + c.punch_t + 1e-6, 0, got);
        side = got.side;
      }
      // the second punch cut (punch2_t, the shot's second stressed word): a soft cut back out to the middle, half the zoom
      // (the hook of Gneef jumps more than once a shot). Until 15 Nov it went over to the other side: a jump of both
      // offsets at once (16-28 px on v9), which the video read as a cut
      // a second word before the first (plans of 15 Nov: 7, 8, 9, 12) would cut straight to the middle: no jump at all
      const second = c.punch2_t !== undefined && (c.punch2_t as number) > c.punch_t && u >= (c.punch2_t as number);
      const r = second
        ? punchCut(eye, look, fov, -(side ?? 1), { punch: (c.punch2 as number | undefined) ?? c.punch * 0.5, az: 0, dx: 0 })
        : punchCut(eye, look, fov, side);
      [eye, look, fov] = r;
      if (atPunch && sink) sink.side = r[3];
    } else {
      const pu = clamp((u - c.punch_t) / 0.12, 0, 1);
      fov = fov * (1 - c.punch * (1 - (1 - pu) ** 3));
    }
  }
  if (c.whip_deg && c.whip_dur && u < c.whip_dur) {
    const w = 1 - ease(u / c.whip_dur, 'out');
    const dir = sub(look, eye);
    let a = rad(c.whip_deg) * w;
    let axis: Vec3;
    if (c.whip_dir === 'down') { axis = unit(cross(dir, UP)); a = -a; }
    else if (c.whip_dir === 'up') axis = unit(cross(dir, UP));
    else if (c.whip_dir === 'left') axis = UP;
    else { axis = UP; a = -a; }
    look = add(eye, vector(fromAxisAngle(axis, a), dir));
  }
  let roll = (c.roll as number) ?? 0;
  // a hit on the word, not a tremor (coordinator 15 Nov: a shake longer than 0.2 s reads as a trembling camera, gate 6.2);
  // the Studio parity keeps shots.py's 0.35 s
  const SHAKE_S = ctx.compat ? 0.35 : 0.2;
  // a shake or a shout's jolt on the word of a punch cut starts a tenth of a second after the cut: the frames around the
  // cut stay calm, so the video sees the cut as a jump (refkit: its neighbours under half of it; v10 lost 7 of 23)
  const PUNCH_CLEAR = ctx.compat ? 0 : 0.1;
  const cutsAt = c.punch && c.punch_cut ? [c.punch_t, c.punch2_t as number | undefined].filter((x): x is number => x !== undefined) : [];
  const afterPunch = (b: number) => { for (const p of cutsAt) if (b >= p - 0.05 && b < p + PUNCH_CLEAR) return p + PUNCH_CLEAR; return b; };
  if (c.shake) {
    const su = u - afterPunch(c.shake_t ?? 0);
    if (su >= 0 && su < SHAKE_S) {
      const e = (1 - su / SHAKE_S) * c.shake * k;
      eye = add(eye, [Math.sin(su * 91) * e, Math.cos(su * 77) * e, Math.sin(su * 63) * e * 0.5]);
      roll += Math.sin(su * 70) * c.shake * 6 * (1 - su / SHAKE_S);
    }
  }
  // the camera starts on every word the hero shouts (ADR 0008): a short jolt in time with the phrase, smaller than a
  // key-word shake
  for (const a of bodyActions(s.actors[subj]?.act, dur, shotWords)) {
    if (a.do !== 'shout' || u < a.t || u > a.t + a.dur) continue;
    for (const b of a.beats) {
      const su = u - afterPunch(b);
      if (su < 0 || su >= SHAKE_S) continue;
      const e = 0.12 * k * beatPulse(su + 0.08);
      eye = add(eye, [Math.sin(su * 91 + b) * e, Math.cos(su * 77 + b) * e, Math.sin(su * 63 + b) * e * 0.5]);
      roll += Math.sin(su * 70 + b) * 1.2 * (1 - su / SHAKE_S);
    }
  }
  const floor = (sat[1] ?? 0) + 0.3 * k;
  if (eye[1] < floor) eye = [eye[0], floor, eye[2]];
  const camCF = mul(lookAt(eye, look), angles(0, 0, rad(roll)));
  Object.assign(bodies, realBodies);

  // price tags: a board over the head, turned to the camera around Y only
  const labels: LabelState[] = [];
  for (const name of Object.keys(ep.cast)) {
    const text = s.actors[name] ? tagText[name] : null;
    if (!text) continue;
    const b = bodies[name];
    const sold = text === 'SOLD';
    const w = Math.max(1.4, 0.3 + 0.3 * text.length);
    const kk = (b.headSizeY / 1.2) * (ep.cast[name].tag_scale ?? 1);
    const hp = headPos(name);
    const top = add(hp, [0, b.headSizeY * 0.5 + 0.9 * kk, 0]);
    const d = sub(eye, top);
    labels.push({ id: `Tag_${name}`, text, cf: lookAt(top, add(top, [d[0], 0, d[2]])), size: [w * kk, 0.72 * kk, 0.1 * kk],
      style: { font: 'GothamBlack', fg: sold ? SOLD_FG : TAG_FG, bg: sold ? SOLD_BG : TAG_BG, stroke: { px: 9, color: [40, 32, 26] }, pixelsPerStud: 110 / kk, lit: false },
      faces: ['Front', 'Back'], visible: true });
  }

  // effects
  const camRight: Vec3 = [camCF[3], camCF[6], camCF[9]], camUp: Vec3 = [camCF[4], camCF[7], camCF[10]], camBack: Vec3 = [camCF[5], camCF[8], camCF[11]];
  const fx: FxState[] = [];
  (s.fx ?? []).forEach((e, n) => {
    const eu = u - (e.t ?? 0);
    if (eu < 0) return;
    let atp: Vec3;
    if (e.on) {
      const b = bodies[e.on];
      atp = e.hand ? handPoint(e.on, e.hand as string)[0] : add(position(placed[e.on]), [0, ((e.h as number) ?? 2.6) * b.headSizeY / 1.2, 0]);
    } else atp = point(origin3, e.at as unknown as Vec3);
    const col: RGB = (e.color as RGB) ?? [255, 240, 200];
    const ek = e.on ? bodies[e.on].headSizeY / 1.2 : 1;
    let inst: PartRecord[] = [];
    let kind: FxState['kind'] = 'sparks';
    // effects grow with the actor they come from (not in ShotRig mode: its effects had one size)
    const fk = ctx.compat ? 1 : ek;
    // off ShotRig mode a few small bills fly up and out from the hand, not a cloud of them over the hero
    if (e.type === 'cash') { inst = ctx.compat ? fxCash(atp, eu, fk) : fxCash(atp, eu, fk * 0.6, 14); kind = 'money'; }
    else if (e.type === 'fire') { inst = fxFire(atp, eu, (e.scale as number) ?? 1); kind = 'fire'; }
    const hh = 1.2 * ek; // the actor's head height
    if (ctx.compat) {
      if (e.type === 'flash') { inst = fxFlash(atp, eu, ek, e.color ? col : [255, 250, 225]); kind = 'flash'; }
      else if (e.type === 'dust') { inst = fxDust(e.on ? position(placed[e.on]) : atp, eu, ek); kind = 'smoke'; }
      else if (e.type === 'poof') { inst = fxPoof(sub(atp, [0, 2.2 * fk, 0]), eu, col, fk, true); kind = 'smoke'; }
      else if (e.type === 'sparkles') { inst = fxSparkles(sub(atp, [0, 2.6 * ek, 0]), eu, (e.grow as number) ?? 0.5, col, ((e.r as number) ?? 1.4) * ek); kind = 'sparks'; }
    } else if (e.type === 'flash') { inst = fxRays(atp, eu, hh, e.color ? col : [255, 250, 225]); kind = 'flash'; }
    else if (e.type === 'dust') { inst = fxPuff(e.on ? position(placed[e.on]) : atp, eu, hh).map((p) => ({ ...p, color: [196, 186, 170] as RGB })); kind = 'smoke'; }
    else if (e.type === 'poof') {
      const base = e.on && e.h === undefined ? position(placed[e.on]) : atp;
      const fl = [base[0] - eye[0], 0, base[2] - eye[2]] as Vec3;
      inst = fxPoofCloud(base, eu, hh, len(fl) > 1e-6 ? unit(fl) : [0, 0, -1]); kind = 'smoke';
    }
    else if (e.type === 'sparkles') { inst = fxStars(sub(atp, [0, 2.6 * ek, 0]), eu, hh); kind = 'sparks'; }
    if (e.type === 'hearts') inst = fxHearts(e.on ? headPos(e.on) : atp, eu, hh, camRight, camUp, camBack, e.color ? col : HEART_PINK, e as { rate?: number; dur?: number; r?: number; size?: number });
    else if (e.type === 'heart_shot' && (e.on || e.at)) {
      // from a hero (its head or a hand) or from a point of the place, to a hero's head or to a point of the place
      const target: unknown = e.to;
      const to = typeof target === 'string' ? (bodies[target] ? headPos(target) : undefined) : Array.isArray(target) ? point(origin3, target as unknown as Vec3) : undefined;
      if (to) inst = fxHeartShot(e.on ? (e.hand ? handPoint(e.on, e.hand as string)[0] : headPos(e.on)) : atp, to, eu, hh, camRight, camUp, camBack, e.color ? col : HEART_PINK, e as { count?: number; flight?: number; gap?: number; size?: number; trail?: number });
    }
    fx.push({ id: `${e.type}${si + 1}_${n + 1}`, kind, cf: at(atp), age: eu, seed: si * 100 + n, params: { u: eu }, instances: inst });
  });
  // the Zs of a snoring actor rise over its head, turned to the camera (ADR 0008)
  for (const [name, spec] of Object.entries(s.actors)) {
    for (const a of bodyActions(spec.act, dur, shotWords)) {
      if (a.do !== 'snore') continue;
      const inst = snoreZs(u, a, headPos(name), camRight, camUp, camBack, bodies[name].headSizeY);
      if (inst.length) fx.push({ id: `snore_${name}`, kind: 'sparks', cf: at(headPos(name)), age: u - a.t, seed: 0, params: { u: u - a.t }, instances: inst });
    }
  }

  return {
    version: 1, t, frame: Math.floor(t * ep.fps + 1e-6), fps: ep.fps, shot: String(si + 1), zone: zoneName(sat),
    camera: { cf: camCF, fovY: fov, target: look }, actors, props, labels, fx, light: ctx.light ?? DEFAULT_LIGHT,
  };
}

function zoneName(atp: number[]): string { return `at:${atp.slice(0, 3).map((x) => Math.round(x)).join(',')}`; }

export const DEFAULT_LIGHT: LightState = {
  preset: 'unknown', sunDirection: [-0.45, 0.885, 0.113], brightness: 3, ambient: [128, 128, 128], outdoorAmbient: [128, 128, 128], exposure: 0,
  envDiffuse: 0.5, envSpecular: 0.3, shadowSoftness: 0.2, clockTime: 14, colorCorrection: [],
};

/** Studio's landscape camera for a portrait state (studio-rec rolls 90 degrees and crops the middle 9:16). */
export function studioCamera(state: SceneState, viewport: [number, number]): { cf: CFrame; fieldOfView: number } {
  const vf = 2 * Math.atan(Math.tan(rad(state.camera.fovY) / 2) * viewport[1] / Math.max(viewport[0], 1));
  return { cf: mul(state.camera.cf, angles(0, 0, rad(90))), fieldOfView: deg(vf) };
}
