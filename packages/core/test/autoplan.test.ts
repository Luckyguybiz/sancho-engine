// Autoplan from a script written for the engine (grandpa-stories): a plan that resolves without errors on unknown
// actors and evaluates on every frame with the warehouse rigs and poses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoplan, estimateWords, importShots, resolveEpisode, evaluate, type Rules, type ScriptJson, type ZoneInfo, type PoseLibrary, type RigMetrics } from '../src/index.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(HERE, p), 'utf8'));
const script: ScriptJson = read('fixtures/lib/script-grandpa-stories.json');
const zones: Record<string, ZoneInfo> = read('fixtures/lib/zones-hub-v003.json');
const poses: PoseLibrary = read('fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('../../backends/studio/data/rigs-hub-v003.json').actors;
const rules: Rules = read('fixtures/price-argon-009--probe-15s.json').rules;

test('autoplan: one shot per phrase, every frame evaluates', () => {
  const words = estimateWords(script);
  assert.equal(words.length, script.phrases.reduce((n, p) => n + p.text.split(/\s+/).filter(Boolean).length, 0));
  const plan = autoplan(script, words, zones);
  assert.equal(plan.shots.length, script.phrases.length);
  const ep = importShots(plan, words, 'scripts/grandpa-stories');
  const r = resolveEpisode(ep, rules);
  assert.deepEqual(r.errors.filter((e) => /unknown actor|camera subject|word \d+ is/.test(e)), []);
  const F = rules.frame;
  const ctx = { episode: ep, resolved: r, poses, rigs, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
  const n = Math.round((ep.end - ep.start) * ep.fps);
  for (let i = 0; i < n; i += 3) {
    const st = evaluate(ctx, i / ep.fps);
    assert.ok(st.actors.some((a) => a.visible), `frame ${i}: nobody on screen`);
    assert.ok(st.camera.cf.every(Number.isFinite), `frame ${i}: camera`);
  }
  assert.ok(ep.end > 60 && ep.end < 140, `length ${ep.end}`);
});

test('autoplan: a giant subject is shot from below, a plain push is left to the rules, a script face wins', () => {
  const words = estimateWords(script);
  const plan = autoplan(script, words, zones);
  plan.shots.forEach((s, i) => {
    const cam = s.cam as { rig: string; on: string; move?: string };
    if (/Giant$/.test(cam.on)) assert.ok(['low', 'worm'].includes(cam.rig), `shot ${i + 1}: giant ${cam.on} with rig ${cam.rig}`);
    assert.notEqual(cam.move, 'push', `shot ${i + 1}: push belongs to the rules`);
  });
  const withFace = structuredClone(script);
  withFace.phrases[0].actors[0].face = 'roar';
  const p2 = autoplan(withFace, words, zones);
  const a0 = Object.values(p2.shots[0].actors)[0] as { act: { face?: string }[] };
  assert.equal(a0.act[0].face, 'roar');
});
