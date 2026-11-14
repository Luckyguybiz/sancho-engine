// The heroes' motion before the render (coordinator and media, 15 Nov): the director's v3 draft never held still (on the
// video a median of 2.09 against a corridor of 0.65-1.25, standing 0%), the probe before it never moved. pictureMotion
// estimates media's measure from the states (calibrated on 24 shots of v1 and v3, each with the rules of its build:
// video = 0.071 x states + 0.34, Spearman 0.88); sceneMotion the heroes alone, for their pauses. Restless or frozen far
// outside the corridor, or heroes that never hold a pose, never reach the renderer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sceneGates, PICTURE_MOTION_RULES, type SceneMotionMeasure } from '@sancho/gates';

const m = (o: Partial<SceneMotionMeasure>): SceneMotionMeasure => ({ fps: 30, seconds: 18.8, median: 8, p90: 50, standShare: 0.15, longestStand: 0.6, perShot: [{ shot: 2, label: '2a', t0: 1.3, median: 70 }, { shot: 1, label: '1a', t0: 0, median: 59 }], ...o });
const sev = (fs: ReturnType<typeof sceneGates>) => fs.map((f) => f.severity);

test('a span inside the corridors passes', () => assert.deepEqual(sceneGates(m({}), m({})), []));

test('restless (the v3 draft: 32.8 against 4.4-12.9) never reaches the renderer, and the finding names the worst shots', () => {
  const f = sceneGates(m({ median: 32.8 }), m({}));
  assert.deepEqual(sev(f), ['error']);
  assert.match(f[0].text, /^мельтешение: движение картинки 32\.8 .* сильнее всего планы 2a 70, 1a 59/);
});

test('heroes that never hold a pose never reach the renderer; few pauses are a note', () => {
  assert.ok(sceneGates(m({}), m({ standShare: 0 })).some((f) => f.severity === 'error' && /без пауз/.test(f.text)));
  assert.deepEqual(sev(sceneGates(m({}), m({ standShare: 0.02 }))), ['warning']);
});

test('a draft of a few shots (desktop 15 Nov: the hook 1-2, 2.9 s at 55.5) is a note: its median is a few shots, not the picture', () => {
  const short = sceneGates(m({ seconds: 2.92, median: 55.5 }), m({ seconds: 2.92 }));
  assert.deepEqual(sev(short), ['warning']);
  assert.match(short[0].text, /^движение картинки 55\.5 .*отрезок 2,9 с короче 10 с/);
  assert.deepEqual(sev(sceneGates(m({ seconds: 2.92, median: 1 }), m({ seconds: 2.92 }))), ['warning']);
  // ten seconds and more: the corridors of the whole picture hold (1-12 is 18.8 s)
  assert.deepEqual(sev(sceneGates(m({ seconds: 10, median: 32.8 }), m({ seconds: 10 }))), ['error']);
});

test('a frozen picture never reaches the renderer; a little out of the corridor is a note', () => {
  assert.deepEqual(sev(sceneGates(m({ median: PICTURE_MOTION_RULES.median[0] * PICTURE_MOTION_RULES.deadLow - 0.1 }), m({}))), ['error']);
  assert.deepEqual(sev(sceneGates(m({ median: 14 }), m({}))), ['warning']);
});
