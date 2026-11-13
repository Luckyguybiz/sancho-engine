// Golden tests: the TypeScript rules and resolve must give exactly what tools/shots/shots.py gives on real plans
// (fixtures made by make-golden.py: 12 plans of price-argon-009, the probe and its snapshots, the full 70 s plan).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, pyRound, cleanWord, type Rules, type ShotsJson } from '../src/index.ts';
import type { Word } from '@sancho/schema';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixtures = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));

function diff(a: unknown, b: unknown, at = ''): string | null {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 ? null : `${at}: ${a} != ${b}`;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return `${at}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`;
    for (let i = 0; i < a.length; i++) { const d = diff(a[i], b[i], `${at}[${i}]`); if (d) return d; }
    return null;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined).sort();
    const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined).sort();
    if (ka.join() !== kb.join()) return `${at}: keys ${ka.join(',')} != ${kb.join(',')}`;
    for (const k of ka) { const d = diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`); if (d) return d; }
    return null;
  }
  return a === b ? null : `${at}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`;
}

test('fixtures are present', () => assert.ok(fixtures.length >= 3, 'run make-golden.py'));

for (const f of fixtures) {
  test(`resolve matches shots.py: ${f}`, () => {
    const fx = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    const words: Word[] = fx.words.map((w: Word, i: number) => ({ i, word: w.word, start: w.start, end: w.end }));
    const ep = importShots(fx.plan as ShotsJson, words, f.replace('.json', ''));
    const before = JSON.stringify(ep);
    const r = resolveEpisode(ep, fx.rules as Rules);
    assert.equal(JSON.stringify(ep), before, 'resolveEpisode must not change its input');
    assert.deepEqual(r.notes, fx.expect.notes);
    assert.deepEqual(r.errors, fx.expect.errors);
    assert.equal(r.shots.length, fx.expect.shots.length);
    for (let i = 0; i < r.shots.length; i++) {
      const d = diff(JSON.parse(JSON.stringify(r.shots[i])), fx.expect.shots[i], `shot ${i + 1}`);
      assert.equal(d, null, d ?? '');
    }
  });
}

test('pyRound rounds halves to even like Python', () => {
  assert.equal(pyRound(0.125, 2), 0.12);
  assert.equal(pyRound(0.375, 2), 0.38);
  assert.equal(pyRound(2.5), 2);
  assert.equal(pyRound(3.5), 4);
  assert.equal(pyRound(1.23456, 4), 1.2346);
  assert.equal(pyRound(-0.0001, 2), 0);
});

test('cleanWord keeps dollars, apostrophes and inner dots', () => {
  assert.equal(cleanWord('$200,000.'), '$200000');
  assert.equal(cleanWord("they're"), "they're");
  assert.equal(cleanWord('Mr.'), 'mr');
});
