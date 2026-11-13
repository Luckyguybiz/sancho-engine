// Motion gates (6.2 and the pops of 4.6) over every frame of the full «Price» plan. With ShotRig's behaviour (compat) the
// punch side flips mid-shot in six shots (the recording jumps sideways, e.g. frame 253) and Dad sinks 1.25 studs in one
// frame when he sits (frame 1975); the engine chooses the side once and blends the drop, and the gates find nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importShots, resolveEpisode, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary } from '@sancho/core';
import type { Word } from '@sancho/schema';
import { motionGates } from '../src/index.ts';

const read = (p: string) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const fx = read('fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('../../core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('../../backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));
const ctxOf = (compat: boolean) => {
  const ep = importShots(fx.plan as ShotsJson, words, 'price-argon-009/full-70s');
  const R = fx.rules as Rules;
  const F = R.frame;
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min }, compat };
};

test('ShotRig behaviour: camera jumps off the word and a sitting pop', () => {
  const r = motionGates(ctxOf(true));
  const jumps = r.findings.filter((f) => f.requirement === '6.2' && f.text.startsWith('рывок')).map((f) => f.shot);
  assert.deepEqual(jumps, [11, 24, 26, 28, 32, 47]);
  const pops = r.findings.filter((f) => f.requirement === '4.6').map((f) => `${f.shot} ${f.text.split(' ')[0]}`);
  assert.deepEqual(pops, ['58 Dad', '60 Dad']);
  assert.ok(Math.abs((r.findings.find((f) => f.shot === 11)?.t ?? 0) - 8.43) < 0.02);
});

test('the engine: every cut and jump on a word, no jitter, nothing frozen, no pops', () => {
  const r = motionGates(ctxOf(false));
  assert.deepEqual(r.findings, []);
  assert.equal(r.stats.frames, 2100);
  assert.equal(r.stats.frozenShare, 0);
  assert.ok(r.stats.jumps.every((j) => j.dt <= 0.15));
  assert.ok(r.stats.jumps.filter((j) => j.kind === 'cut').length >= 55);
});
