// 3.6 captions against what the recogniser hears: numbers and prices read as words still match; a missing word is found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionGates } from '../src/index.ts';

const W = (s: string, t0 = 0) => s.split(' ').map((word, i) => ({ i, word, start: t0 + i * 0.3, end: t0 + i * 0.3 + 0.25 }));

test('the same words pass, prices and numbers too', () => {
  const r = captionGates(W('Twelve bucks. Pay it, $200,000 they are yours.'), W('12 bucks pay it 200000 they are yours'));
  assert.equal(r.wer, 0);
  assert.deepEqual(r.findings, []);
});

test('a caption the voice does not say is a finding at its time', () => {
  const r = captionGates(W('He takes out her trash every night'), W('He takes out trash every night'));
  assert.equal(r.findings.length, 2); // the word itself and the share above 10%
  assert.ok(r.findings.some((f) => f.requirement === '3.6' && f.text.includes('her') && Math.abs((f.t ?? 0) - 0.9) < 1e-9));
});
