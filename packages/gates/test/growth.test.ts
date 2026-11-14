// ADR 0008 · a hero that grows inside a shot is measured at the size it has in the frame (5.1, 5.2), not at the cast's:
// after growing twice over it measures as the hero that is twice the size from the start of the shot, before it half.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, importShots, resolveEpisode, type PoseLibrary, type RigMetrics, type Rules, type ShotsJson } from '@sancho/core';
import type { Word } from '@sancho/schema';
import { measure } from '../src/frame.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.join(HERE, '../../core/test/fixtures');
const read = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));

function context(grow: { g0?: number; keys?: { t: number; grow: number }[] }) {
  const plan = read(path.join(CORE, 'price-argon-009--probe-15s-v7.json'));
  const poses: PoseLibrary = read(path.join(CORE, 'lib', 'poses-2026-11-13.json'));
  const rigs: Record<string, RigMetrics> = read(path.join(HERE, '../../backends/studio/data/rigs-hub-v003.json')).actors;
  const words: Word[] = plan.words.map((w: Word, i: number) => ({ i, word: w.word, start: w.start, end: w.end }));
  const ep = importShots(plan.plan as ShotsJson, words, 'growth-gates');
  const R = plan.rules as Rules;
  const resolved = resolveEpisode(ep, R);
  const s = [...resolved.shots].sort((x, y) => (y.t1 - y.t0) - (x.t1 - x.t0))[0];
  const a = s.actors[s.cam.on] as { grow?: number; act?: unknown[] };
  if (grow.g0 !== undefined) a.grow = grow.g0;
  a.act = [...(a.act ?? []), ...(grow.keys ?? [])];
  const F = R.frame;
  return { ctx: { episode: ep, resolved, poses, rigs, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } }, shot: s, rigs, cast: ep.cast };
}

test('the head of a hero that grew twice over is measured at its size in the frame', () => {
  const g = context({ keys: [{ t: 0.2, grow: 2 }] }), big = context({ g0: 2 });
  const at = (c: typeof g, u: number) => measure(evaluate(c.ctx, c.shot.t0 + u), c.shot, c.rigs, c.cast);
  const after = at(g, 1), same = at(big, 1);
  assert.ok(Math.abs(after.headH - same.headH) < 1e-9, `голова после роста ${after.headH} как у большого с начала ${same.headH}`);
  const before = at(g, 0.1), bigBefore = at(big, 0.1);
  assert.ok(Math.abs(before.headH / bigBefore.headH - 0.5) < 0.05, `до роста голова вдвое меньше: ${(before.headH / bigBefore.headH).toFixed(3)}`);
});
