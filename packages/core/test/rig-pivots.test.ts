// A body with its own pivots (ADR 0012, the blocky player): the limbs turn about the points the body names, the R6
// keeps its own, the joint transforms rebuild the parts with a Motor6D whose C0 is at the pivot, and the body's own
// half sizes carry the floor check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, R6Part, Vec3 } from '@sancho/schema';
import { applyPose, poseLack, scaleRig, type RigMetrics } from '../src/evaluate.ts';
import { cf, inv, mul, point } from '../src/cframe.ts';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (v: Vec3): CFrame => [v[0], v[1], v[2], ...I] as unknown as CFrame;
const near = (a: readonly number[], b: readonly number[], e = 1e-9) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= e);

// the blocky player's numbers (packages/assets/src/blocky-player.ts), written out: the core imports nothing above it
const PX = 5 / 32;
const REST: Record<string, Vec3> = { Head: [0, 10 * PX, 0], 'Right Arm': [6 * PX, 0, 0], 'Left Arm': [-6 * PX, 0, 0], 'Right Leg': [2 * PX, -12 * PX, 0], 'Left Leg': [-2 * PX, -12 * PX, 0] };
const PIVOT: Record<string, Vec3> = { Head: [0, 6 * PX, 0], 'Right Arm': [6 * PX, 4 * PX, 0], 'Left Arm': [-6 * PX, 4 * PX, 0], 'Right Leg': [2 * PX, -6 * PX, 0], 'Left Leg': [-2 * PX, -6 * PX, 0] };
const player: RigMetrics = {
  torso_size: [8 * PX, 12 * PX, 4 * PX], head_size: [8 * PX, 8 * PX, 8 * PX], arm_size: [4 * PX, 12 * PX, 4 * PX], torso_rel: at([0, 18 * PX, 0]),
  rest: Object.fromEntries(Object.entries(REST).map(([p, v]) => [p, at(v)])), pivots: PIVOT,
  half: { Head: [4 * PX, 4 * PX, 4 * PX], Torso: [4 * PX, 6 * PX, 2 * PX], 'Right Arm': [2 * PX, 6 * PX, 2 * PX], 'Left Arm': [2 * PX, 6 * PX, 2 * PX], 'Right Leg': [2 * PX, 6 * PX, 2 * PX], 'Left Leg': [2 * PX, 6 * PX, 2 * PX] },
};
const r6: RigMetrics = {
  torso_size: [2, 2, 1], head_size: [2, 1, 1], arm_size: [1, 2, 1], torso_rel: at([0, 3, 0]),
  rest: { Head: at([0, 1.5, 0]), 'Right Arm': at([1.5, 0, 0]), 'Left Arm': at([-1.5, 0, 0]), 'Right Leg': at([0.5, -2, 0]), 'Left Leg': at([-0.5, -2, 0]) },
};
const place = cf(4, 0, -3);

test('a body with its own pivots: a turned limb keeps its pivot point where the body has it', () => {
  for (const s of [1, 2.5]) {
    const rig = scaleRig(player, s);
    const pose = { rshoulder: [80, 30, 10], lshoulder: [-40, 0, 0], rhip: [90, 0, 0], lhip: [-20, 15, 0], neck: [20, 40, 0] } as const;
    const b = applyPose(rig, pose as never, place);
    for (const limb of ['Head', 'Right Arm', 'Left Arm', 'Right Leg', 'Left Leg'] as R6Part[]) {
      // the pivot is a fixed point of the limb: in the torso's frame, and in the limb's own frame (pivot less rest)
      const inTorso = point(b.torso, PIVOT[limb].map((v) => v * s) as unknown as Vec3);
      const inLimb = point(b.parts[limb], PIVOT[limb].map((v, i) => (v - REST[limb][i]) * s) as unknown as Vec3);
      assert.ok(near(inTorso, inLimb, 1e-9), `${limb} at scale ${s}: ${inTorso} against ${inLimb}`);
    }
    // an arm raised to the front by 90 degrees points forward from the shoulder: its middle is four pixels in front of the pivot
    const up = applyPose(rig, { rshoulder: [90, 0, 0] } as never, place);
    const mid = point(inv(up.torso), [up.parts['Right Arm'][0], up.parts['Right Arm'][1], up.parts['Right Arm'][2]]);
    assert.ok(near(mid, [6 * PX * s, 4 * PX * s, -4 * PX * s], 1e-9), `середина руки ${mid}`);
    // the joint transforms rebuild the parts with motors whose C0 is at the pivot and C1 at the pivot less the rest
    const R: Record<string, number[]> = { Neck: [-1, 0, 0, 0, 0, 1, 0, 1, 0], 'Right Shoulder': [0, 0, 1, 0, 1, 0, -1, 0, 0], 'Left Shoulder': [0, 0, -1, 0, 1, 0, 1, 0, 0], 'Right Hip': [0, 0, 1, 0, 1, 0, -1, 0, 0], 'Left Hip': [0, 0, -1, 0, 1, 0, 1, 0, 0] };
    const JOINT: Record<string, string> = { Head: 'Neck', 'Right Arm': 'Right Shoulder', 'Left Arm': 'Left Shoulder', 'Right Leg': 'Right Hip', 'Left Leg': 'Left Hip' };
    for (const limb of Object.keys(JOINT) as R6Part[]) {
      const j = JOINT[limb];
      const c0 = [...PIVOT[limb].map((v) => v * s), ...R[j]] as unknown as CFrame, c1 = [...PIVOT[limb].map((v, i) => (v - REST[limb][i]) * s), ...R[j]] as unknown as CFrame;
      const part = mul(mul(mul(b.torso, c0), b.joints[j as keyof typeof b.joints]!), inv(c1));
      assert.ok(near(part, b.parts[limb], 1e-9), `${limb} по суставу ${j}`);
    }
  }
});

test('the R6 keeps its own pivots: a body without pivots is posed as before', () => {
  const rig = scaleRig(r6, 1);
  assert.equal(rig.pivots, undefined);
  const b = applyPose(rig, { rshoulder: [90, 0, 0] } as never, place);
  // the R6 shoulder: half a stud under the top of the torso, in the middle of the arm
  const mid = point(inv(b.torso), [b.parts['Right Arm'][0], b.parts['Right Arm'][1], b.parts['Right Arm'][2]]);
  assert.ok(near(mid, [1.5, 0.5, -0.5], 1e-9), `середина руки ${mid}`);
  const same = applyPose(scaleRig({ ...r6, pivots: { Head: [0, 1, 0], 'Right Arm': [1.5, 0.5, 0], 'Left Arm': [-1.5, 0.5, 0], 'Right Leg': [0.5, -1, 0], 'Left Leg': [-0.5, -1, 0] } }, 1), { rshoulder: [90, 0, 0], neck: [10, 20, 0], lhip: [30, 0, 0] } as never, place);
  const plain = applyPose(rig, { rshoulder: [90, 0, 0], neck: [10, 20, 0], lhip: [30, 0, 0] } as never, place);
  for (const p of Object.keys(plain.parts) as R6Part[]) assert.ok(near(same.parts[p], plain.parts[p], 1e-9), `${p}: the R6 pivots written out give the R6 pose`);
});

test('pivots and half sizes scale with the body', () => {
  const rig = scaleRig(player, 3);
  assert.ok(near(rig.pivots!['Right Arm']!, [18 * PX, 12 * PX, 0]) && near(rig.half!.Torso!, [12 * PX, 18 * PX, 6 * PX]));
  assert.ok(Math.abs(rig.k - 18 * PX) < 1e-12);
});

test('the drop of a pose that leaves the body over the floor is made up; a jump, a body that lies and a drop that sinks are left (#260)', () => {
  const rig = scaleRig(player, 1), sit = { rhip: [90, 0, 0], lhip: [90, 0, 0] };
  // legs forward: the lowest of the body is the underside of the thighs, 10 px over the soles of the body standing;
  // a drop is in heads of 1.2 studs (8 px here): 1.5 is those 10 px
  assert.ok(Math.abs(poseLack(rig, { ...sit, drop: 1.5 } as never)) < 1e-9);
  assert.ok(Math.abs(poseLack(rig, { ...sit, drop: 1.2 } as never) - 2 * PX) < 1e-6, 'two pixels short');
  assert.equal(poseLack(rig, { ...sit, drop: 1.8 } as never), 0, 'a drop that sinks the body is not raised');
  assert.equal(poseLack(rig, { ...sit } as never), 0, 'no drop: in the air by its own will (a jump)');
  assert.equal(poseLack(rig, { torso: [80, 0, 0], drop: 0.5 } as never), 0, 'a body that lies rests on its back and its head');
  // a rig twice the size: twice the gap
  assert.ok(Math.abs(poseLack(scaleRig(player, 2), { ...sit, drop: 1.2 } as never) - 4 * PX) < 1e-6);
});
