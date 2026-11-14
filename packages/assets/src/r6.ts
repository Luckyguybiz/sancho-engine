// Classic R6 rig: part sizes and Motor6D offsets of the default Roblox R6 character, forward kinematics
// (root + joint transforms -> part CFrames) and the inverse (part CFrames from a Studio dump -> joint transforms).
// Part1.CFrame = Part0.CFrame * C0 * Transform * C1:Inverse(), offsets scale with the rig.

import { IDENTITY, inv, mul, type CFrame, type Vec3 } from './cframe.ts';
import type { R6Joint, R6Part } from './contract.ts';

export const PART_SIZE: Record<R6Part, Vec3> = {
  Head: [2, 1, 1], Torso: [2, 2, 1], 'Left Arm': [1, 2, 1], 'Right Arm': [1, 2, 1], 'Left Leg': [1, 2, 1], 'Right Leg': [1, 2, 1],
};

interface Motor { part0: R6Part | 'HumanoidRootPart'; part1: R6Part; c0: CFrame; c1: CFrame }

const ROT_ROOT = [-1, 0, 0, 0, 0, 1, 0, 1, 0];
const ROT_R = [0, 0, 1, 0, 1, 0, -1, 0, 0];
const ROT_L = [0, 0, -1, 0, 1, 0, 1, 0, 0];
const c = (x: number, y: number, z: number, r: number[]): CFrame => [x, y, z, r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]];

export const MOTORS: Record<R6Joint, Motor> = {
  Root: { part0: 'HumanoidRootPart', part1: 'Torso', c0: c(0, 0, 0, ROT_ROOT), c1: c(0, 0, 0, ROT_ROOT) },
  Neck: { part0: 'Torso', part1: 'Head', c0: c(0, 1, 0, ROT_ROOT), c1: c(0, -0.5, 0, ROT_ROOT) },
  'Right Shoulder': { part0: 'Torso', part1: 'Right Arm', c0: c(1, 0.5, 0, ROT_R), c1: c(-0.5, 0.5, 0, ROT_R) },
  'Left Shoulder': { part0: 'Torso', part1: 'Left Arm', c0: c(-1, 0.5, 0, ROT_L), c1: c(0.5, 0.5, 0, ROT_L) },
  'Right Hip': { part0: 'Torso', part1: 'Right Leg', c0: c(1, -1, 0, ROT_R), c1: c(0.5, 1, 0, ROT_R) },
  'Left Hip': { part0: 'Torso', part1: 'Left Leg', c0: c(-1, -1, 0, ROT_L), c1: c(-0.5, 1, 0, ROT_L) },
};

/** Joint order that guarantees part0 is solved before part1. */
export const JOINT_ORDER: readonly R6Joint[] = ['Root', 'Neck', 'Right Shoulder', 'Left Shoulder', 'Right Hip', 'Left Hip'];

const scaled = (a: CFrame, s: number): CFrame => [a[0] * s, a[1] * s, a[2] * s, a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11]];

/** Motor offsets of one body: the default R6, or the character's own (child and crowd bodies differ). */
export type Motors = Partial<Record<R6Joint, { c0: CFrame; c1: CFrame }>>;

export function partCFrames(root: CFrame, joints: Partial<Record<R6Joint, CFrame>>, scale = 1, own?: Motors): Record<R6Part, CFrame> {
  const out = { HumanoidRootPart: root } as Record<R6Part | 'HumanoidRootPart', CFrame>;
  for (const j of JOINT_ORDER) {
    const m = { ...MOTORS[j], ...(own?.[j] ?? {}) };
    const t = joints[j] ?? IDENTITY;
    const ts: CFrame = scale === 1 ? t : scaled(t, scale);
    out[m.part1] = mul(mul(mul(out[m.part0], scaled(m.c0, scale)), ts), inv(scaled(m.c1, scale)));
  }
  const { HumanoidRootPart: _root, ...parts } = out;
  return parts;
}

/** Joint transforms that reproduce the given part CFrames. root defaults to the Torso CFrame (Root transform = identity). */
export function solveJoints(parts: Partial<Record<R6Part, CFrame>>, scale = 1, root?: CFrame): { root: CFrame; joints: Partial<Record<R6Joint, CFrame>> } {
  const torso = parts.Torso;
  if (!torso) throw new Error('R6: нет Torso, позу не восстановить');
  const r = root ?? torso;
  const all: Partial<Record<R6Part | 'HumanoidRootPart', CFrame>> = { ...parts, HumanoidRootPart: r };
  const joints: Partial<Record<R6Joint, CFrame>> = {};
  for (const j of JOINT_ORDER) {
    const m = MOTORS[j];
    const p0 = all[m.part0], p1 = all[m.part1];
    if (!p0 || !p1) continue;
    const t = mul(mul(mul(inv(scaled(m.c0, scale)), inv(p0)), p1), scaled(m.c1, scale));
    joints[j] = scale === 1 ? t : scaled(t, 1 / scale);
  }
  return { root: r, joints };
}

export function partSize(part: R6Part, scale = 1): Vec3 {
  const s = PART_SIZE[part];
  return [s[0] * scale, s[1] * scale, s[2] * scale];
}
