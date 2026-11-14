// A shout's jolt and a key-word shake are short blows on a word (0.2 s); the gate 6.2 flags a tremor only when it lasts
// longer (coordinator, 15 Nov: «короткий удар на слове да, дрожь дольше 0,2 с нет»; v9 flagged 0.07 s in 2b and 0.1 s in
// 2a on the shout).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { longJitter, MOTION_RULES } from '@sancho/gates';

test('a tremor of 0.2 s and shorter is a blow on a word, a longer one is jitter', () => {
  const stretches: [number, number][] = [[1.97, 2.07], [2.73, 2.8], [3.1, 3.3], [4, 4.45]];
  assert.deepEqual(longJitter(stretches, MOTION_RULES), [[4, 4.45]]);
  assert.equal(MOTION_RULES.jitter_min_s, 0.2);
});
