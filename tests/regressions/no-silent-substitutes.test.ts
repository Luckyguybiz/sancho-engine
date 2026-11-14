// DEFECTS A4, D4 · audit K4: a missing asset stops the build with requirement 4.2 instead of being drawn as something
// else. Small cases: a cast member whose outfit has no body metrics (it used to get outfit 1), a part shape the Studio
// player does not draw (it used to become a block), a scale variant that used to fall back to outfit 1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importShots, resolveEpisode, evaluate, rigMetricsOf, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary } from '@sancho/core';
import { packFrame } from '@sancho/backend-studio';
import type { Word, SceneState, CFrame } from '@sancho/schema';

const read = (p: string) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const fx = read('../../packages/gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('../../packages/core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('../../packages/backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));

test('an outfit without body metrics is a 4.2 error, not outfit 1', () => {
  const plan = structuredClone(fx.plan) as ShotsJson;
  const who = (plan.shots[0].cam as { on: string }).on;
  plan.actors[who].outfit = 97; // no such model in the warehouse
  const ep = importShots(plan, words, 't/missing-outfit');
  const R = fx.rules as Rules;
  const F = R.frame;
  const ctx = { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target } };
  assert.throws(() => evaluate(ctx, ctx.resolved.shots[0].t0 + 0.1), /4\.2: no body metrics for .*__97/);
  assert.throws(() => rigMetricsOf(rigs, { x: { role: 'nobody', outfit: 1 } }, 'x'), /4\.2/);
});

test('a scale variant wears the outfit of the actor it stands for', () => {
  const plan = structuredClone(fx.plan) as ShotsJson;
  plan.actors.Base = { role: 'dad', outfit: 2 };
  plan.actors.BaseGiant = { variant_of: 'Base', scale: 4 };
  const ep = importShots(plan, words, 't/variant');
  assert.equal(ep.cast.BaseGiant.outfit, 2);
  assert.equal(ep.cast.BaseGiant.role, 'dad');
});

test('a part shape the Studio player does not draw stops the bake', () => {
  const C = (x: number): CFrame => [x, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
  const st = { version: 1, t: 0, frame: 0, fps: 30, shot: '1', zone: 'z', camera: { cf: C(0), fovY: 40 }, actors: [], labels: [], fx: [],
    props: [{ id: 'p', asset: 'part', cf: C(1), visible: true, part: { shape: 'torus', cf: C(1), size: [1, 1, 1], color: [1, 2, 3], material: 'Plastic', transparency: 0, reflectance: 0, castShadow: false } }],
    light: {} } as unknown as SceneState;
  assert.throws(() => packFrame(st, []), /4\.2: part prop:p has a shape/);
});
