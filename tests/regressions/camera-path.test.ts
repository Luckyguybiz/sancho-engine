// B5 (coordinator, 14 Nov): the camera's corridors are gates of the build. Before the render, from the camera path of
// SceneState (the same quantities media measures on the finished video: smooth camera, jumps, frozen frames, the hook's
// shots); a dead camera stops the build before anything is drawn. Calibrated on the granny-loud 1-12 draft v1 (old rules):
// from its states 2.8 %/s, 3.2 jumps a minute, 40% frozen, 6 shots in the first 10 s; media on its video 3.2 %/s, 0
// jumps, 31% frozen (Gneef 31.2, 76.6, 8%, 10). After the finish, media's accept next to the reference; every corridor
// missed is a finding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import { cameraPath, pathGates, PATH_RULES } from '@sancho/gates';
import type { Word } from '@sancho/schema';
import { withEngineRules, acceptFindings } from '@sancho/pipeline';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const fx = read('packages/gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('packages/backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));

function price(edit?: (p: ShotsJson) => void): EvalContext {
  const plan = structuredClone(fx.plan) as ShotsJson;
  edit?.(plan);
  const R = withEngineRules(fx.rules as Rules);
  const ep = importShots(plan, words, 'price-argon-009/full-70s');
  const F = R.frame;
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
}

test('a plan whose every shot is still never reaches the renderer: a dead camera', () => {
  // every shot framed by hand and still (a rig camera follows its moving subject, which the video sees as motion)
  const ctx = price((p) => p.shots.forEach((s) => { const c = (s as { cam: Record<string, unknown> }).cam; (s as { cam: Record<string, unknown> }).cam = { on: c.on, eye: [3, 4.6, 5], look: [0, 3.6, -3], fov: 55, still: true, shake: 0 }; }));
  const m = cameraPath(ctx, 0, 20, 30);
  assert.ok(m.smooth < PATH_RULES.dead.smooth * PATH_RULES.ref.smooth, `smooth ${m.smooth}`);
  const f = pathGates(m);
  assert.ok(f.some((x) => x.severity === 'error' && /мёртвая камера/.test(x.text)), JSON.stringify(f));
  assert.equal(m.jumpsPerMin, 0);
});

test('the Price plan with the motion layer moves: no dead camera, jumps from the punch cuts', () => {
  const m = cameraPath(price(), 0, 20, 30);
  assert.ok(m.smooth > PATH_RULES.dead.smooth * PATH_RULES.ref.smooth, `smooth ${m.smooth}`);
  assert.ok(m.jumpsPerMin > 20, `jumps ${m.jumpsPerMin}`);
  assert.ok(m.frozen < PATH_RULES.dead.frozen, `frozen ${m.frozen}`);
  assert.ok(m.hookShots !== null && m.hookShots > 0);
  assert.deepEqual(pathGates(m).filter((x) => x.severity === 'error'), []);
});

test('every corridor the finished file misses next to the reference is a finding of 1.2', () => {
  const f = acceptFindings({ checks: [
    { key: 'camera_smooth', name: 'плавная камера, %/с', ref: 31.2, ours: 3.2, rule: 'от 80% до 130%', pass: false },
    { key: 'contrast', name: 'контраст', ref: 18.3, ours: 20.6, rule: 'в пределах 15%', pass: true },
  ] });
  assert.deepEqual(f.map((x) => [x.requirement, x.severity]), [['1.2', 'error']]);
  assert.match(f[0].text, /плавная камера, %\/с: 3.2 при 31.2 у референса/);
});
