// A screen between the lens and the hero on the whole way to it, and a head cut by the edge of the frame (the
// coordinator, 2 Dec 2026, video 10, b08 and b21: half the frame covered and the checks said nothing).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockBefore, edgeCut } from '../src/plan-checks.ts';
import type { CFrame, SceneState, Vec3 } from '@sancho/schema';

const cf = (x: number, y: number, z: number): CFrame => [x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1] as unknown as CFrame;
const state = (headX: number): SceneState => ({
  camera: { cf: cf(0, 0, 0), fovY: 50 },
  actors: [{ id: 'A', character: 'a', outfit: '1', root: cf(headX, -4, -10), visible: true, scale: 1, face: 'calm', parts: { Head: cf(headX, 0, -10), Torso: cf(headX, -2, -10) } }],
  props: [], labels: [], fx: [], light: {},
} as unknown as SceneState);

test('a block near the hero, past the near part the rule fore asks, covering the right half: named, on the right', () => {
  // a trunk 9 studs off the lens (the hero is 10 off): every ray to the right of the middle meets it
  const hit = (from: Vec3, to: Vec3): number | null => (to[0] > 0.01 ? 9 * Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / Math.abs(to[2] - from[2]) : null);
  const b = blockBefore(state(0), 'A', 16 / 9, hit)!;
  assert.ok(b.share > 0.4 && b.share < 0.6, `половина кадра: ${b.share}`);
  assert.ok(b.side > 0.3, 'справа');
  assert.equal(blockBefore(state(0), 'A', 16 / 9, () => null)!.share, 0, 'чисто');
  // a wall behind the hero (past it) is no screen
  assert.equal(blockBefore(state(0), 'A', 16 / 9, (from, to) => 12 * Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / Math.abs(to[2] - from[2]))!.share, 0);
});

test('a head cut by the edge of the frame: the share cut off; a whole head and one wholly out are 0', () => {
  const half = () => ({ Head: [1, 1, 1] as Vec3 });
  assert.equal(edgeCut(state(0), half, 'A', 1920, 1080), 0, 'в середине');
  // the right edge at 10 studs: tan(25 deg) * 16/9 * 10 = 8.29 studs off the middle
  const cut = edgeCut(state(8.29), half, 'A', 1920, 1080);
  assert.ok(cut > 0.3 && cut < 0.7, `пополам: ${cut}`);
  assert.equal(edgeCut(state(30), half, 'A', 1920, 1080), 0, 'целиком за кадром');
});
