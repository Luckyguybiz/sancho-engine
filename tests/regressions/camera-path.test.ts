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
import { cameraPath, pathGates, pathRefFrom, pathRulesFrom, PATH_RULES } from '@sancho/gates';
import type { Word } from '@sancho/schema';
import { withEngineRules, acceptFindings, referenceTable } from '@sancho/pipeline';

const rc = referenceTable();
const refOf = (m: { start: number; seconds: number }) => pathRefFrom(rc, m);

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
  assert.ok(m.smooth < PATH_RULES.dead.smooth * refOf(m).smooth, `smooth ${m.smooth}`);
  const f = pathGates(m, refOf(m), pathRulesFrom(rc));
  assert.ok(f.some((x) => x.severity === 'error' && /мёртвая камера/.test(x.text)), JSON.stringify(f));
  assert.equal(m.jumpsPerMin, 0);
});

test('the Price plan with the motion layer moves: no dead camera, jumps from the punch cuts', () => {
  const m = cameraPath(price(), 0, 20, 30);
  assert.ok(m.smooth > PATH_RULES.dead.smooth * refOf(m).smooth, `smooth ${m.smooth}`);
  assert.ok(m.jumpsPerMin > 20, `jumps ${m.jumpsPerMin}`);
  assert.ok(m.frozen < PATH_RULES.dead.frozen, `frozen ${m.frozen}`);
  assert.ok(m.hookShots !== null && m.hookShots > 0);
  assert.deepEqual(pathGates(m, refOf(m), pathRulesFrom(rc)).filter((x) => x.severity === 'error'), []);
});

test('the opening of a video is judged against the reference of the same length from its start, a part from the middle against the whole reference; the numbers come from the table (audit K-1, K-2)', () => {
  const hook = rc.spans.hook, whole = rc.spans.whole;
  const h = refOf({ start: 0, seconds: hook.dur });
  assert.deepEqual([h.smooth, h.jumpsPerMin, h.cutsPerMin], [hook.numbers.camera_smooth, hook.numbers.jumps_per_min, hook.numbers.cuts_per_min]);
  assert.match(h.name, /^начало /);
  assert.equal(refOf({ start: 20, seconds: 18 }).jumpsPerMin, whole.numbers.jumps_per_min);
  assert.equal(refOf({ start: 0, seconds: 300 }).smooth, whole.numbers.camera_smooth);
  const R = pathRulesFrom(rc);
  assert.deepEqual([R.smooth, R.jumps, R.cuts], [rc.corridors.camera_smooth.rel, rc.corridors.jumps_per_min.rel, rc.corridors.cuts_per_min.rel_tol]);
  // a whole episode with the whole reference's numbers passes; the same numbers miss the far denser opening
  const n = whole.numbers;
  const m = { seconds: whole.dur, fps: 30, start: 0, smooth: n.camera_smooth, jumpsPerMin: n.jumps_per_min, cutsPerMin: n.cuts_per_min, frozen: n.frozen_share, hookShots: n.hook_cuts_10s, shots: 80 };
  assert.deepEqual(pathGates(m, refOf(m), R), []);
  const o = { ...m, seconds: hook.dur };
  assert.ok(pathGates(o, refOf(o), R).some((f) => /рывков .* вне коридора/.test(f.text)), 'the opening is denser than the whole video');
});

test('the gates keep no numbers of the reference: the camera path reads them from the table', () => {
  const src = fs.readFileSync(path.join(REPO, 'packages/gates/src/camera-path.ts'), 'utf8');
  assert.doesNotMatch(src, /PATH_REFS|31\.2|76\.6|25\.2|22\.6|60\.6|43\.2/);
});

test('every corridor the finished file misses next to the reference is a finding of 1.2', () => {
  const f = acceptFindings({ checks: [
    { key: 'camera_smooth', name: 'плавная камера, %/с', ref: 31.2, ours: 3.2, rule: 'от 80% до 130%', pass: false },
    { key: 'contrast', name: 'контраст', ref: 18.3, ours: 20.6, rule: 'в пределах 15%', pass: true },
  ] });
  assert.deepEqual(f.map((x) => [x.requirement, x.severity]), [['1.2', 'error']]);
  assert.match(f[0].text, /плавная камера, %\/с: 3.2 при 31.2 у референса/);
});

test('one shot orbiting fast is a flicker of its own even when the span averages inside the corridor', () => {
  const m = { seconds: 18.8, fps: 30, start: 0, smooth: 34, jumpsPerMin: 70, cutsPerMin: 60, frozen: 0.02, hookShots: 10, shots: 12,
    perShot: [{ shot: 10, label: '10', t0: 15.1, smooth: 61 }, { shot: 11, label: '11', t0: 16.2, smooth: 30 }] };
  const f = pathGates(m, refOf(m), pathRulesFrom(rc)).filter((x) => /мельтешение/.test(x.text));
  assert.equal(f.length, 1);
  assert.match(f[0].text, /^план 10: камера 61 %\/с/);
  assert.equal(f[0].plan, '10');
});
