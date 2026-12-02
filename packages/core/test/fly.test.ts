// Flight without steps (the owner, 2 Dec 2026, video 10 at 8:27: «идёт по воздуху»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flyAt, flyJoints, flyLean } from '../src/fly.ts';

test('a flight goes along its way at its height, faces its way, and lands where it ends', () => {
  const path: [number, number, number][] = [[0, 0, 12], [0, -20, 2]];
  const mid = flyAt(path, 1, 2, 2);
  assert.ok(mid.h < 12 && mid.h > 2 && mid.z < 0 && mid.z > -20, `в пути: ${JSON.stringify(mid)}`);
  assert.ok(Math.abs((mid.yaw ?? 999) - 0) < 1e-6, 'смотрит по ходу (на -z: 0)');
  assert.ok(mid.climb < 0, 'снижается');
  const end = flyAt(path, 1, 2, 3.5);
  assert.deepEqual([end.x, end.z, end.h], [0, -20, 2]);
  assert.ok(end.on < 1 && flyAt(path, 1, 2, 3.5 + 1).on === 0, 'после конца поза полёта уходит');
  assert.equal(flyAt(path, 1, 2, 0.5).on, 0, 'до начала не летит');
  // `out`: fast from the start (a dive), smooth: at rest at the start
  assert.ok(flyAt(path, 1, 2, 1.02, 'out').speed > 5 && flyAt(path, 1, 2, 1.02).speed < 2);
});

test('the body leans into its way by its speed, more diving, less climbing; slow it hovers with the arms out', () => {
  assert.equal(flyLean(0, 0), 0);
  assert.ok(flyLean(12, 0) > 50, 'быстро: почти лёжа');
  assert.ok(flyLean(8, -8) > flyLean(8, 0) && flyLean(8, 8) < flyLean(8, 0), 'пикирует сильнее, взлетает меньше');
  assert.ok(flyLean(100, -100) <= 75);
  const hover = flyJoints(0), fast = flyJoints(60);
  assert.ok(hover.rshoulder[1] > 60, 'парит: руки в стороны');
  assert.ok(fast.rshoulder[0] > 140 && fast.rshoulder[1] < 20, 'летит: руки вперёд по ходу');
  assert.ok(fast.neck[0] < -30, 'голова поднята смотреть вперёд');
});
