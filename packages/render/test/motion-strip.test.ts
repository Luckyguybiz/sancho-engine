// The motion strip picks every Nth frame of the chosen shots, the first frame of each shot included, in shot order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripFrames } from '../src/node/motion-strip.ts';

test('every tenth frame of the chosen shots, from the first frame of each', () => {
  const shots = [{ id: '1', start: 0, end: 25 }, { id: '2', start: 25, end: 31 }, { id: '3', start: 31, end: 90 }];
  assert.deepEqual(stripFrames(shots, ['1', '2'], 10).map((p) => `${p.shot}:${p.n}`), ['1:0', '1:10', '1:20', '2:25']);
  assert.deepEqual(stripFrames(shots, ['3'], 30).map((p) => p.n), [31, 61]);
  assert.throws(() => stripFrames(shots, ['9'], 10), /плана 9 нет/);
});
