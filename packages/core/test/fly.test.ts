// Flight without steps (the owner, 2 Dec 2026, video 10 at 8:27: «идёт по воздуху»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flailJoints, flyAt, flyJoints, flyLean } from '../src/fly.ts';
import { stepsAt, type StepLook } from '../src/steps.ts';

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

test('the body leans into its way by its speed, more diving, less climbing; slow it hovers upright, the arms down', () => {
  assert.equal(flyLean(0, 0), 0);
  assert.ok(flyLean(12, 0) > 50, 'быстро: почти лёжа');
  assert.ok(flyLean(10, -6) > flyLean(8, 0) && flyLean(10, 6) < flyLean(8, 0), 'пикирует сильнее, взлетает меньше');
  assert.ok(flyLean(100, -99) <= 75);
  assert.equal(flyLean(6, -6), 0, 'только вниз: стоймя');
  assert.ok(flyLean(Math.hypot(2, 3), -3) >= 45, 'медленное пике: головой вперёд, не стоя');
  assert.ok(flyLean(2, 0) >= 30, 'медленный полёт вдоль: наклон');
  const hover = flyJoints(0), fast = flyJoints(60);
  assert.ok(hover.rshoulder[1] < 30 && hover.rshoulder[0] < 30, 'парит: руки вниз, не в стороны');
  assert.ok(fast.rshoulder[0] > 140 && fast.rshoulder[1] < 20, 'летит: руки вперёд по ходу');
  assert.ok(fast.neck[0] < -30, 'голова поднята смотреть вперёд');
});

test('a fall flails: the arms up and swinging against each other, the legs kicking', () => {
  const a = flailJoints(0.05), b = flailJoints(0.2);
  assert.ok(a.rshoulder[0] > 110 && b.rshoulder[0] > 110, 'руки вверху');
  assert.notDeepEqual(a.rshoulder, b.rshoulder, 'машут');
  assert.ok(Math.sign(a.rhip[0]) === -Math.sign(a.lhip[0]) || a.rhip[0] === 0, 'ноги вразнобой');
});

test('a lively run leans back as it stops and looks back now and then; a look without them is as before', () => {
  const legs = { len: 3, half: 0.5 } as never;
  const lively: StepLook = { walk: { arms: 34, lean: 0, elbow: 0 }, run: { arms: 70, lean: 24, elbow: 45, dip: 0, brake: 18, lookBack: 70 } };
  const plain: StepLook = { walk: { arms: 34, lean: 0, elbow: 0 }, run: { arms: 70, lean: 24, elbow: 45, dip: 0 } };
  const key = { t: 0, path: [[0, 0], [0, -40]] as [number, number][], gait: 'run' as const, dur: 3 };
  const leans = (look: StepLook) => Array.from({ length: 30 }, (_, i) => stepsAt((i / 30) * 3, [0, 0, 0], key, 1, legs, look)).filter((s): s is NonNullable<typeof s> => !!s && s.active);
  const lv = leans(lively), pl = leans(plain);
  assert.ok(Math.min(...lv.slice(-6).map((s) => s.lean)) < Math.min(...pl.slice(-6).map((s) => s.lean)) - 5, 'тормозит с наклоном назад');
  assert.ok(lv.some((s) => (s.look ?? 0) > 30), 'оглядывается');
  assert.ok(pl.every((s) => !s.look), 'без полей как было');
});
