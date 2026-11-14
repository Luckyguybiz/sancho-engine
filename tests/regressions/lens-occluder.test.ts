// Regression A28 (coordinator, 14 Nov, probe-own-v2 of granny-loud, shot 1a): at 0.6-0.9 s a green block passed right in
// front of the lens and covered the cop. It was the runner of the shot (the director's plan at 513816a: the cop with a
// jogger running past), a couple of studs from the lens; the gates looked at one ray to the middle of the face (5.4) and
// at an actor over 85% of the frame (5.6), so they said nothing. Now: rays from the lens to points over the hero's face
// and upper body against the whole map (any solid part, mesh bounds too) and every other actor, the face hidden by
// anything, the figure by what stands in the half of the way nearer the lens, and anything closer than 2.5 studs over a
// quarter of the frame; each finding names what hides the hero. This is that shot, with the camera the runner passes two
// studs in front of (the probe's own solved camera is no longer kept).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, evaluate, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import { worldMeasure, judgeWorld, WORLD_RULES } from '@sancho/gates';
import type { Word } from '@sancho/schema';
import { withEngineRules, loadWorldFor } from '@sancho/pipeline';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const fx = read('tests/regressions/fixtures/granny-1a-runner.json');
const R = withEngineRules(read('packages/gates/test/fixtures/full-70s-frame-check.json').rules as Rules);
const poses: PoseLibrary = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('packages/backends/studio/data/rigs-hub-v003.json').actors;
const world = loadWorldFor('hub-v003');

function shot1a(cam: Record<string, unknown>): EvalContext {
  const plan = structuredClone(fx.plan) as ShotsJson;
  (plan.shots[0] as { cam: Record<string, unknown> }).cam = cam;
  const ep = importShots(plan, fx.words.map((w: Word, i: number) => ({ ...w, i })), 'granny-1a');
  const F = R.frame;
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
}
const at = (ctx: EvalContext, t: number) => { const s = ctx.resolved.shots[0]; const m = worldMeasure(evaluate(ctx, t), s, world, rigs, ctx.episode.cast); return { m, f: judgeWorld(m, s).map((x) => x.text) }; };

test('A28: the runner passing two studs in front of the lens hides the cop: a finding that names it', () => {
  const ctx = shot1a({ eye: [-7.0, 4.6, 7.0], look: [-12, 4.4, 5], fov: 55, on: 'OfficerDuke', still: true });
  // 0.85-0.9 s: the old gates said nothing here (the middle of the face clear, the runner under 85% of the frame)
  for (const t of [0.85, 0.9]) {
    const { m, f } = at(ctx, t);
    assert.ok(!m.blocked && (m.filled?.share ?? 0) < WORLD_RULES.one_actor_max, `${t}: the old gates were silent`);
    assert.ok(f.some((x) => /^фигуру OfficerDuke закрывает Jogger \(\d+%\)$/.test(x)), `${t}: ${f.join(' | ')}`);
  }
  // 0.4 s: right at the lens
  assert.ok(at(ctx, 0.4).f.some((x) => /^у объектива Jogger закрывает \d+% кадра$/.test(x)));
});

test('A28: the director’s own camera of the shot, the runner farther off: nothing hides the cop', () => {
  const ctx = shot1a({ eye: [-6.478, 5.976, 1.757], look: [-12.256, 4.405, 4.451], fov: 55, on: 'OfficerDuke', still: true });
  for (const t of [0.2, 0.5, 0.85]) assert.deepEqual(at(ctx, t).f.filter((x) => /закрыва|закрыто|объектива/.test(x)), [], `${t}`);
});
