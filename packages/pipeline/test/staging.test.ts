// Acceptance of the engine rules on the full «Price» plan (coordinator, 14 Nov): with the staging solver and the framing
// rules the plan passes 4.6, 5.1, 5.5 and 5.6 on SceneState, with no hand edit of the plan; and no body goes under the
// floor on any frame. The plan is the snapshot in the gates fixtures, the world is hub-v003.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { importShots, resolveEpisode, evaluate, keyActors, isGroupShot, shotLabel, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import type { Word, GateFinding } from '@sancho/schema';
import { loadWorld, measure, judge, worldMeasure, judgeWorld, sampleTimes, actorBoxes, rigFor, type FrameRules } from '@sancho/gates';
import { solveStaging } from '../src/staging.ts';
import os from 'node:os';
import path from 'node:path';
import { solvePlan, solveEpisode } from '../src/solve.ts';
import { captionBoxAt } from '../src/gates.ts';

const read = (p: string) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const fx = read('../../gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('../../core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('../../backends/studio/data/rigs-hub-v003.json').actors;
const world = loadWorld(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../../backends/studio/data/world-hub-v003.json.gz', import.meta.url))).toString()));
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));
const R = fx.rules as Rules;
const F = R.frame;
const fresh = (): EvalContext => {
  const ep = importShots(fx.plan as ShotsJson, words, 'price-argon-009/full-70s');
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min, caption_band: (F as { caption_band?: number[] }).caption_band } };
};
const gates = (ctx: EvalContext) => {
  const out: GateFinding[] = [];
  for (const s of ctx.resolved.shots) for (const t of sampleTimes(s)) {
    const st = evaluate(ctx, t);
    // the caption as drawn at that moment (ADR 0011), as the build's report judges it
    out.push(...judge({ ...measure(st, s, rigs, ctx.episode.cast), caption: captionBoxAt(ctx, t) }, s, F as unknown as FrameRules), ...judgeWorld(worldMeasure(st, s, world, rigs, ctx.episode.cast), s));
  }
  return out.filter((f) => f.severity === 'error');
};

test('the Price plan passes every frame and world gate after the solvers, without a hand edit', () => {
  const before = gates(fresh()).filter((f) => f.requirement === '4.6').length;
  const ctx = fresh();
  const solved = solvePlan(ctx, world, F as unknown as FrameRules); // as loadEpisode does
  const label = (f: GateFinding) => (f.shot ? shotLabel(ctx.resolved.shots[f.shot - 1], f.shot - 1) : '');
  const after = gates(ctx);
  assert.ok(before > 20, `before the solver: ${before} pass-through findings`);
  assert.ok(solved.staging.length > 0);
  // every frame and world gate passes, as the build's report judges them (the caption as drawn, the plan's heroes): shot
  // 17 (the giant Lund, the boy Seven at his feet) needed an exception while the gates took the caption band for the
  // caption and every head for a hero's (second audit, 15 Nov: no exceptions by plan numbers or words); shot 40 of the
  // snapshot is now the live plan's (re-planned as a medium on Lund), with no exception for group shots or hand cameras
  assert.deepEqual(after.map((f) => `${f.requirement} ${label(f)} ${f.text}`), []);
});

test('one rule for group shots and hand cameras: the hero on the key word, a dolly, else establishing and medium', () => {
  const ctx = fresh();
  const plan = fresh().resolved.shots;
  const solved = solvePlan(ctx, world, F as unknown as FrameRules);
  const shots = ctx.resolved.shots;
  // every group shot is framed and judged by an actor on its key word (or the nearest participant with nobody on it)
  for (const p of plan) {
    if (!isGroupShot(p)) continue;
    const key = keyActors(p);
    for (const s of shots.filter((x) => x.n === plan.indexOf(p) + 1)) {
      const k = s.part ? keyActors(s) : key;
      if (k.length) assert.ok(k.includes(s.cam.on), `shot ${shotLabel(s, shots.indexOf(s))}: hero ${s.cam.on} is not on the key word (${k.join(', ')})`);
    }
  }
  // the Price shots of the open question: 2 is a dolly of its group rig on the baker (on the key word); 18 and 22 either
  // split into an establishing part of at most a second with the whole group and a medium part on the hero, or, when no
  // establishing part keeps the whole group, the hand camera gives way to a rig on the hero for the whole shot
  const parts = (n: number) => shots.filter((s) => s.n === n);
  assert.equal(parts(2).length, 1);
  assert.equal(parts(2)[0].cam.on, 'Baker');
  assert.ok(((parts(2)[0].cam.dist as number) ?? 1) < 0.95, 'shot 2 dollies in');
  let splits = 0;
  for (const n of [18, 22]) {
    const p = parts(n);
    if (p.length === 1) { assert.ok(!p[0].cam.eye, `${n}: the hand camera gave way to a rig on its hero`); continue; }
    splits++;
    const [a, b] = p;
    assert.equal(a.part, 'a'); assert.equal(b.part, 'b');
    assert.ok(a.establish && a.t1 - a.t0 <= 1 + 1e-9, `${n}a is establishing, at most 1 s`);
    assert.ok(!b.establish && ['medium', 'close'].includes(b.cam.rig as string) && !b.cam.eye, `${n}b is a medium`);
    assert.equal(a.t1, b.t0);
    // the cut lands on a word (6.2)
    const at = a.t1 + ctx.episode.start;
    assert.ok(ctx.episode.words.some((w) => Math.abs(w.start - at) <= 0.15), `the cut of ${n} at ${at.toFixed(2)} s is on a word`);
  }
  assert.ok(splits >= 1, 'the split path is taken on the Price plan');
  assert.deepEqual(solved.cameras.filter((c) => c.split !== undefined).map((c) => c.part).sort(), Array.from({ length: splits }, () => ['a', 'b']).flat().sort());
});

test('no body part goes under the floor on any frame', () => {
  const ctx = fresh();
  solveStaging(ctx, world);
  const ep = ctx.episode;
  let worst = 0;
  for (let i = 0; i < Math.round((ep.end - ep.start) * ep.fps); i += 2) {
    const t = i / ep.fps;
    const st = evaluate(ctx, t);
    const s = ctx.resolved.shots[Number(st.shot) - 1];
    for (const a of st.actors) {
      if (!a.visible || !a.parts) continue;
      const rig = rigFor(ep.cast, rigs, a.id);
      const ground = (s.at[1] ?? 0) + ((s.actors[a.id].place ?? [])[3] ?? 0);
      for (const b of actorBoxes(a, rig)) {
        const low = b.cf[1] - Math.abs(b.cf[6]) * b.size[0] / 2 - Math.abs(b.cf[7]) * b.size[1] / 2 - Math.abs(b.cf[8]) * b.size[2] / 2;
        worst = Math.max(worst, (ground - low) / rig.k);
      }
    }
  }
  assert.ok(worst < 0.03, `a body part ${worst.toFixed(2)} rig units under the floor`);
});

test('the parts of a plan shot the director cut himself: neither split again nor doubled by the solver', async () => {
  // the director cuts a plan shot into parts himself (4a, 4b, both numbered 4). With the solver on (director-solved, 15
  // Nov) the solver split 4a again, and every part came back with all the shots of its number: 94 shots became 182 and
  // two were named «4b». Shots 21 and 22 of the Price plan (22 is the one the solver splits) stand for 22a and 22b
  const plan = structuredClone(fx.plan) as ShotsJson;
  const shots = plan.shots as unknown as Record<string, unknown>[];
  shots.forEach((s, i) => { s.n = i + 1; });
  shots[20].n = 22; shots[20].part = 'a'; shots[21].part = 'b';
  const ep = importShots(plan, words, 'price-argon-009/full-70s');
  const ctx: EvalContext = { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
  const before = ctx.resolved.shots.length;
  // the solve stage (worker threads): every shot's solution comes back with its own shots
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-parts-'));
  try { await solveEpisode(ctx, F as unknown as FrameRules, dir, { force: true, fuse: false }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const labels = ctx.resolved.shots.map((s, i) => shotLabel(s, i));
  assert.equal(new Set(labels).size, labels.length, `повторы: ${labels.filter((l, i) => labels.indexOf(l) !== i).join(', ')}`);
  assert.deepEqual(ctx.resolved.shots.filter((s) => s.n === 22).map((s) => s.part), ['a', 'b']);
  assert.equal(ctx.resolved.shots.length, before);
});
