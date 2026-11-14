// evaluate is a pure function of (context, t): the frames of a plan come out the same in any order of calls and in a
// fresh context (audit K5: a module cache of the punch side made a frame depend on which frames were asked before).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importShots, resolveEpisode, evaluate, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '../src/index.ts';
import type { Word } from '@sancho/schema';

const read = (p: string) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const fx = read('../../gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('../../backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));
const fresh = (): EvalContext => {
  const ep = importShots(fx.plan as ShotsJson, words, 'price-argon-009/full-70s');
  const R = fx.rules as Rules;
  const F = R.frame;
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
};
// frames around the punches of the first 12 shots (the punch side is where hidden state lived)
const ctx0 = fresh();
const times = ctx0.resolved.shots.slice(0, 12).flatMap((s) => [s.t0 + 0.02, s.t0 + (s.cam.punch_t ?? 0) + 0.05, (s.t0 + s.t1) / 2, s.t1 - 0.02]);
const snap = (ctx: EvalContext, order: number[]) => { const out = new Map<number, string>(); for (const t of order) out.set(t, JSON.stringify(evaluate(ctx, t))); return out; };

test('the same frames in any order of calls and in a fresh context', () => {
  const forward = snap(fresh(), times);
  const backward = snap(fresh(), [...times].reverse());
  let seed = 7;
  const shuffled = [...times].sort(() => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5);
  const random = snap(fresh(), shuffled);
  const reused = fresh();
  snap(reused, times); // the context has answered every frame once already
  const again = snap(reused, [...times].reverse());
  for (const t of times) {
    assert.equal(backward.get(t), forward.get(t), `t ${t}: backward`);
    assert.equal(random.get(t), forward.get(t), `t ${t}: shuffled`);
    assert.equal(again.get(t), forward.get(t), `t ${t}: asked twice`);
  }
});

test('a plan edited in place after frames were asked gives the frames of the edited plan', () => {
  // the solvers edit the resolved shots in place (the same camera object): the old cache kept the punch side of the
  // camera before the edit
  const edit = (ctx: EvalContext) => ctx.resolved.shots.slice(0, 12).forEach((s) => {
    s.cam.sweep = -((s.cam.sweep as number) ?? 0.3);
    s.cam.az = ((s.cam.az as number) ?? 0) + 40;
    s.actors[s.cam.on].place = [((s.actors[s.cam.on].place ?? [0, 0])[0] ?? 0) + 2, ...(s.actors[s.cam.on].place ?? [0, 0]).slice(1)];
  });
  const a = fresh();
  snap(a, times);
  edit(a);
  const b = fresh();
  edit(b);
  let same = 0;
  for (const t of times) { assert.equal(JSON.stringify(evaluate(a, t)), JSON.stringify(evaluate(b, t)), `t ${t}`); same++; }
  assert.equal(same, times.length);
});
