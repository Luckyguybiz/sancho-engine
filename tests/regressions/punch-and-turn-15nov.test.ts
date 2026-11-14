// Draft v9 of granny-loud 1-12 (15 Nov) next to Gneef: 23% of the picture frozen against 13% at most, 79.8 cuts a minute
// against 51-77 and 15 in the opening against 14 at most. A calm shot turned 5-10% of the width a second and eased to a
// stop, which refkit reads as frozen (under about 7% a second with the heroes still); v10 turned on through the hold and
// media never saw the heroes still: the turn keeps the floor up to the hold, the hold stands; the punch cuts jumped 14-32 px of
// 108 and 7 of them came out as cuts (the brightness distribution changed). Now the layer's turn never slows under
// turn_min, a punch jumps about 10 px for every phrase, the second cut goes back to the middle, and the earlier of the two
// stressed words takes the first cut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, evaluate, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import { measure } from '@sancho/gates';
import type { Word } from '@sancho/schema';
import { withEngineRules } from '@sancho/pipeline';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const fx = read('packages/gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('packages/backends/studio/data/rigs-hub-v003.json').actors;
const N = 4; // shot 5 of the Price plan: Bought alone

/** one shot over the given words, framed by hand as the director frames it, with the engine's rules */
function oneShot(ws: Word[], shot: Record<string, unknown>, R: Rules = withEngineRules(fx.rules as Rules), extra: Record<string, unknown> = {}): EvalContext {
  const s = { w: 0, at: fx.plan.shots[N].at, actors: { Bought: { place: [0.2, -3.4, -63.4], pose: 'idle_relaxed', face: 'calm' } }, cam: { eye: [3, 4.6, 5], look: [0.2, 3.6, -3.4], fov: 55, on: 'Bought' }, key: 1, ...shot };
  const plan = { ...structuredClone(fx.plan), start: 0, end: ws[ws.length - 1].end + 0.3, shots: [s], ...extra } as unknown as ShotsJson;
  const ep = importShots(plan, ws, 'punch-and-turn');
  const F = R.frame;
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
}
/** the hero's head across the frame (frame widths) at clip time t */
const headX = (ctx: EvalContext, t: number) => { const m = measure(evaluate(ctx, t), ctx.resolved.shots[0], rigs, ctx.episode.cast); return (m.head[0] + m.head[2]) / 2; };
const words = (text: string, gap = 0.3): Word[] => text.split(' ').map((w, i) => ({ i, word: w, start: i * gap, end: i * gap + 0.25 }));

test('a calm shot keeps turning up to its hold, then stands: no long stretch frozen, a real pause at the end', () => {
  const ws = words('she sat down and smiled at the little ones', 0.25);
  const calm = oneShot(ws, { pace: 'calm' });
  const s = calm.resolved.shots[0], dur = s.t1 - s.t0, hold = s.cam.hold as number;
  assert.ok((s.cam.turn_min as number) > 0 && hold > 0, JSON.stringify(s.cam));
  // the head's speed across the frame, frame widths a second: just before the hold the turn alone moves it, in the hold
  // nothing (v10 turned on through the hold and media never saw the heroes still)
  const speed = (ctx: EvalContext, a: number, b: number) => Math.abs(headX(ctx, s.t0 + dur * b) - headX(ctx, s.t0 + dur * a)) / (dur * (b - a));
  const before = (ctx: EvalContext) => speed(ctx, 0.85 - hold - 0.08, 0.85 - hold + 0.13);
  assert.ok(before(calm) >= 0.1, `перед удержанием ${before(calm).toFixed(3)} ширины в секунду`);
  assert.ok(speed(calm, 1 - hold + 0.02, 0.98) < 0.01, `в удержании ${speed(calm, 1 - hold + 0.02, 0.98).toFixed(3)}`);
  const R0 = withEngineRules(fx.rules as Rules); (R0.camera as { turn_min?: number }).turn_min = 0;
  assert.ok(before(oneShot(ws, { pace: 'calm' }, R0)) < 0.06, 'without the floor the turn eases to a stop before the hold (v9)');
});

test('a punch cut jumps about 10 px of 108, the second goes back to the middle, the earlier word cuts first', () => {
  // the opening: "bigger" is the key word, "louder" an earlier stressed word: "louder" cuts first, "bigger" second
  const ctx = oneShot(words('the louder you are the bigger you get'), { key: 5 }, undefined, { accent: 'louder|bigger' });
  const s = ctx.resolved.shots[0], c = s.cam;
  assert.ok(c.punch_cut, JSON.stringify(c));
  assert.equal(c.punch2_w, 5, 'the key word "bigger" takes the second cut');
  assert.equal(c.punch_w, 1, '"louder", before it, takes the first');
  const jump = (t: number) => Math.abs(headX(ctx, s.t0 + t + 1e-3) - headX(ctx, s.t0 + t - 1 / 60)) * 108;
  const j1 = jump(c.punch_t as number), j2 = jump(c.punch2_t as number);
  for (const [name, j] of [['первый', j1], ['второй', j2]] as const) assert.ok(j >= 4 && j <= 13, `${name} рывок ${j.toFixed(1)} px`);
});

test('a punch cut right after the shot\'s own cut gives way to the second, else goes (v9: 2b cut at 2.10 s and punched at 2.16 s)', () => {
  // the key word is the first word of the shot: its cut is the accent already
  const first = oneShot(words('bigger and bigger you get louder'), { key: 0 }, undefined, { accent: 'bigger|louder' });
  const c = first.resolved.shots[0].cam;
  assert.ok(c.punch_cut && (c.punch_t as number) >= 0.25, JSON.stringify(c));
  assert.equal(c.punch2_t, undefined, 'one cut left, clear of the start');
  const alone = oneShot(words('bigger now'), { key: 0 }, undefined, { accent: 'bigger' }).resolved.shots[0].cam;
  assert.ok(!alone.punch_cut && alone.punch_t === undefined, JSON.stringify(alone));
});
