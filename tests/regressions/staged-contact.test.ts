// Coordinator, 15 Nov (draft v9, shots 11 and 12 of granny-loud): Granny on Max's shoulder and in his backpack touches
// him by 0.12-0.2 studs, a contact the director staged, and gate 4.6 called it «проходят друг сквозь друга». No list of
// exceptions: the plan says who carries or holds whom (`holds` on the actor), and 4.6 lets that pair touch, up to a
// contact depth; deeper is still a pass-through, and every other pair is judged as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, evaluate, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import { worldMeasure, judgeWorld } from '@sancho/gates';
import type { Word } from '@sancho/schema';
import { withEngineRules, loadWorldFor } from '@sancho/pipeline';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const fx = read('tests/regressions/fixtures/granny-1a-runner.json');
const R = withEngineRules(read('packages/gates/test/fixtures/full-70s-frame-check.json').rules as Rules);
const poses: PoseLibrary = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('packages/backends/studio/data/rigs-hub-v003.json').actors;
const world = loadWorldFor('hub-v003');

/** the cop and the jogger standing still, `gap` studs apart side by side; `holds` on the cop when given */
function pair(gap: number, holds?: string[]): EvalContext {
  const plan = structuredClone(fx.plan) as ShotsJson;
  const s = plan.shots[0] as { actors: Record<string, Record<string, unknown>>; cam: Record<string, unknown> };
  s.actors = {
    OfficerDuke: { place: [-12, 5, -90], pose: 'stand_neutral', face: 'calm', ...(holds ? { holds } : {}) },
    Jogger: { place: [-12, 5 - gap, -90], pose: 'stand_neutral', face: 'calm' },
  };
  s.cam = { eye: [-2, 4.6, 5], look: [-12, 4, 5], fov: 55, on: 'OfficerDuke', still: true };
  const ep = importShots(plan, fx.words.map((w: Word, i: number) => ({ ...w, i })), 'staged-contact');
  const F = R.frame;
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
}
const through = (ctx: EvalContext) => {
  const s = ctx.resolved.shots[0];
  return judgeWorld(worldMeasure(evaluate(ctx, 0.3), s, world, rigs, ctx.episode.cast), s).filter((f) => f.requirement === '4.6' && /Jogger/.test(f.text) && /OfficerDuke/.test(f.text)).map((f) => f.text);
};

test('a pair the plan marks as carrying or holding may touch; deeper is still a pass-through; others as before', () => {
  // side by side, arm into arm by about 0.45 studs (over the 0.35 of a pass-through, under the 0.6 of a touch)
  const touch = 3.85;
  assert.ok(through(pair(touch)).length > 0, 'without the mark it is a pass-through');
  assert.deepEqual(through(pair(touch, ['Jogger'])), [], 'the cop holds the jogger: the staged contact is silent');
  // one inside the other: a pass-through even for a held actor
  const inside = through(pair(0.2, ['Jogger']));
  assert.ok(inside.length > 0 && /глубже касания/.test(inside[0]), JSON.stringify(inside));
});
