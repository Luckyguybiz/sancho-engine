import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDENTITY, angles, fromQuat, inv, maxDiff, mul, point, toMatrix, toQuat, type CFrame } from '../src/cframe.ts';
import { R6_JOINTS, R6_PARTS, type R6Joint } from '../src/contract.ts';
import { partCFrames, solveJoints } from '../src/r6.ts';

const rnd = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

test('CFrame: a * a^-1 = identity, point mapping', () => {
  const a: CFrame = mul([3, -2, 7, 1, 0, 0, 0, 1, 0, 0, 0, 1], angles(0.3, -1.1, 2.2));
  assert.ok(maxDiff(mul(a, inv(a)), IDENTITY) < 1e-12);
  const p = point(a, [1, 2, 3]);
  const back = point(inv(a), p);
  assert.ok(Math.abs(back[0] - 1) + Math.abs(back[1] - 2) + Math.abs(back[2] - 3) < 1e-12);
});

test('CFrame: quaternion round trip and column-major matrix', () => {
  const r = rnd(7);
  for (let i = 0; i < 50; i++) {
    const a = mul([r() * 10, r() * 10, r() * 10, 1, 0, 0, 0, 1, 0, 0, 0, 1], angles(r() * 6, r() * 6, r() * 6));
    assert.ok(maxDiff(fromQuat(a[0], a[1], a[2], toQuat(a)), a) < 1e-9);
  }
  const m = toMatrix([1, 2, 3, 0, -1, 0, 1, 0, 0, 0, 0, 1], 2, 3, 4);
  // first column is the right vector times sx, translation in elements 12..14
  assert.deepEqual([...m.slice(0, 3), ...m.slice(12, 15)], [0, 2, 0, 1, 2, 3]);
});

test('R6: rest pose puts parts where the default rig has them', () => {
  const root: CFrame = [10, 3, -4, 1, 0, 0, 0, 1, 0, 0, 0, 1];
  const p = partCFrames(root, {});
  assert.deepEqual(p.Torso.slice(0, 3), [10, 3, -4]);
  assert.ok(Math.abs(p.Head[1] - 4.5) < 1e-12);
  assert.ok(Math.abs(p['Right Arm'][0] - 11.5) < 1e-12 && Math.abs(p['Left Arm'][0] - 8.5) < 1e-12);
  assert.ok(Math.abs(p['Right Leg'][0] - 10.5) < 1e-12 && Math.abs(p['Right Leg'][1] - 1) < 1e-12);
  const giant = partCFrames(root, {}, 6);
  assert.ok(Math.abs(giant.Head[1] - (3 + 1.5 * 6)) < 1e-9);
});

test('R6: solveJoints inverts partCFrames for any pose and scale', () => {
  const r = rnd(42);
  for (const scale of [1, 0.15, 6]) {
    for (let i = 0; i < 20; i++) {
      const joints: Partial<Record<R6Joint, CFrame>> = {};
      for (const j of R6_JOINTS) if (j !== 'Root') joints[j] = angles((r() - 0.5) * 3, (r() - 0.5) * 3, (r() - 0.5) * 3);
      const root = mul([r() * 50, r() * 5, r() * 50, 1, 0, 0, 0, 1, 0, 0, 0, 1], angles(0, r() * 6, 0));
      const parts = partCFrames(root, joints, scale);
      const solved = solveJoints(parts, scale);
      const again = partCFrames(solved.root, solved.joints, scale);
      for (const k of R6_PARTS) assert.ok(maxDiff(parts[k], again[k]) < 1e-9, `${k} at scale ${scale}`);
    }
  }
});
