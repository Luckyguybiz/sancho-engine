// Coordinator, 15 Nov: the layer of the camera is chosen on a model of media's measures of the finished video (camera,
// jumps, cuts, frozen, heroes standing), checked against each draft; a measure off by more than 15% is a defect of the
// model. Fitted first on granny-loud 1-12 v10 and v11 (the old measurer), again on the full drafts v1 of mom-shrinks and
// granny-loud against media's measurer of 15 Nov (pan and zoom over a third of a second, sub-pixel shifts).
// These checks keep what the fit found about the measures themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import { videoModel, type VideoModelTrace } from '@sancho/gates';
import type { Word } from '@sancho/schema';
import { withEngineRules } from '@sancho/pipeline';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const fx = read('packages/gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('packages/backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));

/** the Price plan, every shot framed by hand: still, or turning sideways at `sweep` frame widths over the shot */
function price(cam: Record<string, unknown>): EvalContext {
  const plan = structuredClone(fx.plan) as ShotsJson;
  plan.shots.forEach((s) => { const c = (s as { cam: Record<string, unknown> }).cam; (s as { cam: Record<string, unknown> }).cam = { on: c.on, eye: [3, 4.6, 5], look: [0, 3.6, -3], fov: 55, shake: 0, punch: 0, ...cam }; });
  const R = withEngineRules(fx.rules as Rules);
  const ep = importShots(plan, words, 'price-argon-009/full-70s');
  const F = R.frame;
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
}

test('a still plan: hardly any camera or jumps, a frozen picture where nobody moves', () => {
  const m = videoModel(price({ still: true }), 0, 20);
  assert.ok(m.smooth < 5, `камера ${m.smooth}`); // walking actors pull phase correlation now and then
  assert.ok(m.jumpsPerMin <= 6, `рывков ${m.jumpsPerMin}`); // a fast actor reads as a jump now and then
  assert.ok(m.frozen > 0.05, `замерло ${m.frozen}`);
});

test('the measurer of 15 Nov finds a slow turn to a fraction of a pixel: about 0.6 px a frame reads as itself, the camera about 17% of the width a second', () => {
  // a plain sideways turn, about 0.6 px of 108 a frame at 30 fps (the old measurer rounded it to a whole pixel, 28%/s)
  const tr = {} as VideoModelTrace;
  const s0 = price({ still: true }).resolved.shots[2];
  const ctx = price({ still: true, sweep: +(0.17 * (s0.t1 - s0.t0)).toFixed(3), hold: 0 });
  const s = ctx.resolved.shots[2];
  const m = videoModel(ctx, s.t0, s.t1, undefined, tr);
  const inner = tr.px.slice(2, -2);
  assert.ok(inner.length > 10 && inner.every((p) => p > 0.5 && p < 0.75), JSON.stringify(inner.slice(0, 5)));
  // a turn has no zoom; the pan over a third of a second is the shift a frame
  assert.ok(m.zoom < 0.5, `наезд ${m.zoom}`);
  assert.ok(m.pan > 12 && m.pan < 20, `панорама ${m.pan}`);
});
