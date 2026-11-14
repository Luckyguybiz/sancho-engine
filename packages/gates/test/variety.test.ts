// Variety of the plan (coordinator, 14 Nov): the granny-loud plan had 27 shots in a row of one person full length in the
// middle of the street. No more than two in a row of one class; the shares of the sizes near the references.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { varietyFindings, sizeOf, REF_SIZES, type ShotClass } from '../src/index.ts';

const c = (shot: number, size: ShotClass['size'], people: 1 | 2 | 3 = 1, angle: ShotClass['angle'] = 'low'): ShotClass => ({ shot, size, people, angle });

test('a third shot in a row of one class is an error on that shot', () => {
  const f = varietyFindings([c(1, 'MS'), c(2, 'MS'), c(3, 'MS'), c(4, 'CU'), c(5, 'MS'), c(6, 'MS', 2)]);
  assert.deepEqual(f.filter((x) => x.severity === 'error').map((x) => `${x.shot} ${x.text}`), ['3 3 плана подряд одного класса (средний, один, снизу)']);
});

test('the sizes of the video stay near the shares of the references', () => {
  // the granny-loud of 14 Nov: nearly everything one person seen whole, small in the frame
  const one = Array.from({ length: 30 }, (_, i) => c(i + 1, i % 3 ? 'WS' : 'MS', 1, i % 2 ? 'low' : 'eye'));
  const w = varietyFindings(one).filter((x) => x.severity === 'warning').map((x) => x.text);
  assert.ok(w.some((t) => t.includes('«общий» 67%')), w.join(' | '));
  assert.ok(w.some((t) => t.includes('«средний крупный» 0%')), w.join(' | '));
  // a mix like the references passes
  const mix: ShotClass[] = [];
  const sizes = Object.entries(REF_SIZES).flatMap(([s, share]) => Array.from({ length: Math.round(share * 40) }, () => s as ShotClass['size']));
  sizes.forEach((s, i) => mix.push(c(i + 1, s, ((i % 3) + 1) as 1 | 2 | 3, (['low', 'eye', 'high'] as const)[(i * 2) % 3])));
  assert.deepEqual(varietyFindings(mix.sort((a, b) => (a.shot * 7) % 11 - (b.shot * 7) % 11)).filter((x) => x.severity === 'warning'), []);
});

test('sizes by the head height in the frame', () => {
  assert.deepEqual([0.3, 0.2, 0.15, 0.09, 0.04].map(sizeOf), ['ECU', 'CU', 'MCU', 'MS', 'WS']);
});
