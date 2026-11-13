// A warehouse prop is held the way Warehouse.luau WH.prop holds it: scaled with the actor, its pivot (k + 0.42 of the
// model's height) below the arm's centre and 0.2 k in front of the palm, turned with the arm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importShots, resolveEpisode, evaluate, inv, mul, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type WarehouseProp } from '@sancho/core';
import type { Word, CFrame } from '@sancho/schema';

const read = (p: string) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const fx = read('../../gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('../../backends/studio/data/rigs-hub-v003.json').actors;
const whProps: Record<string, WarehouseProp> = read('../../backends/studio/data/props-hub-v003.json').props;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));

test('soda can in the right hand of the first shot subject', () => {
  const plan = structuredClone(fx.plan) as ShotsJson;
  const s0 = plan.shots[0];
  const who = (s0.cam as { on: string }).on;
  s0.actors[who].props = [{ kind: 'soda_can', hand: 'Right' }];
  const ep = importShots(plan, words, 't/whprop');
  const R = fx.rules as Rules;
  const F = R.frame;
  const ctx = { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, whProps, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
  const st = evaluate(ctx, ctx.resolved.shots[0].t0 + 0.1);
  const p = st.props.find((x) => x.asset === 'wh:soda_can');
  assert.ok(p, 'the can is in the frame state');
  const k = ep.cast[who].scale ?? 1;
  const arm = st.actors.find((a) => a.id === who)!.parts!['Right Arm'] as CFrame;
  const rel = mul(inv(arm), p.cf);
  assert.ok(Math.abs(rel[1] + (k + whProps.soda_can.box_size[1] * k * 0.42)) < 1e-6);
  assert.ok(Math.abs(rel[2] + 0.2 * k) < 1e-6);
  assert.ok(Math.abs(rel[3] - 1) < 1e-9 && Math.abs(rel[7] - 1) < 1e-9, 'turned with the arm');
  assert.equal(p.scale, k);
  // without the warehouse data the prop is not drawn (and the asset gate 4.2 names it)
  assert.equal(evaluate({ ...ctx, whProps: undefined }, ctx.resolved.shots[0].t0 + 0.1).props.length, 0);
});
