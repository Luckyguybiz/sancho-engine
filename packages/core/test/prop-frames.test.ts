// A creature that moves by the frames of its model, as one prop of its place (the owner, 26 Nov 2026: «краб пропадает»,
// «краб без анимации»): the kinds in turn, each for `every` seconds, from the prop's first moment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { propFrame } from '@sancho/core';

test('a prop of frames shows its kinds in turn; a prop without frames is its kind', () => {
  const crab = { kind: 'crab', frames: ['crab', 'crab_step1', 'crab_step2'], every: 0.1 };
  assert.deepEqual([0, 0.05, 0.1, 0.19, 0.2, 0.3, 0.65].map((u) => propFrame(crab, u)), ['crab', 'crab', 'crab_step1', 'crab_step1', 'crab_step2', 'crab', 'crab']);
  // from the moment the prop comes, not from the start of the shot
  assert.equal(propFrame({ ...crab, t0: 1 }, 1.1), 'crab_step1');
  assert.equal(propFrame({ ...crab, t0: 1 }, 0.5), 'crab');
  // every 0.12 s when the plan does not say
  assert.equal(propFrame({ kind: 'a', frames: ['a', 'b'] }, 0.13), 'b');
  assert.equal(propFrame({ kind: 'bucket' }, 3), 'bucket');
  assert.equal(propFrame({ kind: 'bucket', frames: [] }, 3), 'bucket');
});
