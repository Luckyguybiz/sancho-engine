// Coordinator, 15 Nov: the definitions the known answers asked for.
// 1. The noise band of a geometric threshold: within 5% of the line past it a note, beyond the band an error (4.6 at 0.36
//    against 0.35 and 5.2 at 19% against 20% were findings on the line). One constant, both sides tested.
// 2. A head of a hero out of the zone is a stretch: inside a shot an error past 0.2 s or 3% of the frame, on the entry into
//    a shot past 0.05 s (three frames at 60 fps: a cut comes onto a finished frame).
// 3. A scale reference (cam.scale_ref) is not a hero: no face in the zone, no "small"; seen at least 60%, its feet on
//    the ground, the captions over a third of it at most.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pastLine, GEOM_BAND, judge, planHeroes, type FrameMeasure, type FrameRules } from '@sancho/gates';
import { mergeSpans, GATE_STEP, HEAD_STRETCH } from '@sancho/pipeline';
import type { GateFinding, ResolvedShot } from '@sancho/schema';

test('the noise band: a note within 5% past the line, an error beyond, nothing on the right side', () => {
  assert.equal(GEOM_BAND, 0.05);
  assert.equal(pastLine(0.35, 0.35, 'max'), null);
  assert.equal(pastLine(0.36, 0.35, 'max')!.severity, 'warning');
  assert.equal(pastLine(0.35 * 1.05, 0.35, 'max')!.severity, 'warning');
  assert.equal(pastLine(0.37, 0.35, 'max')!.severity, 'error');
  assert.equal(pastLine(0.2, 0.2, 'min'), null);
  assert.equal(pastLine(0.19, 0.2, 'min')!.severity, 'warning');
  assert.equal(pastLine(0.189, 0.2, 'min')!.severity, 'error');
});

const head = (t: number, over: number): GateFinding & { t: number } => ({ gate: 'frame', requirement: '5.1', severity: 'error', shot: 7, t, text: 'голова вне зоны (справа)', over });
const sev = (fs: GateFinding[]) => fs.map((f) => f.severity);
const run = (t0: number, n: number, over: number) => Array.from({ length: n }, (_, i) => head(t0 + i * GATE_STEP, over));

test('a head out of the zone inside a shot: an error past 0.2 s or past 3% of the frame, else a note', () => {
  const start = 10;
  assert.deepEqual(sev(mergeSpans(run(10.5, 1, 0.006), GATE_STEP, start)), ['warning'], 'one frame by 0.6% (1a of v11)');
  assert.deepEqual(sev(mergeSpans(run(10.5, Math.round(HEAD_STRETCH.mid / GATE_STEP), 0.01), GATE_STEP, start)), ['warning'], '0.2 s');
  assert.deepEqual(sev(mergeSpans(run(10.5, Math.round(HEAD_STRETCH.mid / GATE_STEP) + 1, 0.01), GATE_STEP, start)), ['error'], 'longer than 0.2 s');
  assert.deepEqual(sev(mergeSpans(run(10.5, 1, 0.04), GATE_STEP, start)), ['error'], 'one frame, 4% past the line');
});

test('on the entry into a shot the frame must be finished: past 0.05 s an error (6b of v11), one frame a note (7)', () => {
  const start = 10;
  assert.deepEqual(sev(mergeSpans(run(start + 0.033, 1, 0.07), GATE_STEP, start)), ['warning'], 'the first frame (7)');
  assert.deepEqual(sev(mergeSpans(run(start + 0.033, 2, 0.02), GATE_STEP, start)), ['error'], 'two frames, 0.067 s');
  assert.deepEqual(sev(mergeSpans(run(start + 0.033, 5, 0.1), GATE_STEP, start)), ['error'], 'the camera finishing the frame for 0.17 s (6b)');
});

const F = { safe: { top: 0.15, bottom: 0.25, right: 0.12, left: 0.03 }, head_max: 0.3, hero_head_max: 0.3, head_min: 0.1, turn_max: 35, cover_max: 0.6, caption_band: [0.62, 0.78] } as unknown as FrameRules;
const box = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y1, true] as unknown as FrameMeasure['head'];
const shot2b = { t0: 0, t1: 1, cam: { on: 'Kid', scale_ref: 'Schoolgirl' }, actors: { Kid: { act: [{ t: 0.3, do: 'grow' }] }, Schoolgirl: { act: [{ t: 0.3, do: 'shout' }] } } } as unknown as ResolvedShot;
const m = (ref: Partial<FrameMeasure['others'][number]>): FrameMeasure => ({ t: 0.5, shot: 1, who: 'Kid', head: box(0.4, 0.2, 0.55, 0.35), body: box(0.35, 0.2, 0.6, 0.6), tag: null, headH: 0.15, bodyH: 0.4, turn: 0, cover: 0, coverBy: null, texts: {},
  others: [{ who: 'Schoolgirl', head: box(-0.05, 0.4, 0.05, 0.5), tag: null, body: box(-0.05, 0.4, 0.2, 0.95), ref: true, hero: false, ...ref }] });
const errs = (fs: GateFinding[]) => fs.filter((f) => f.severity === 'error').map((f) => `${f.requirement} ${f.text}`);

test('a scale reference: no face in the zone, its own 4.5 on how much of it is seen and under the captions', () => {
  assert.ok(!planHeroes(shot2b).has('Schoolgirl'), 'a reference on the key word is no hero');
  // her head at the left edge and her figure 80% in the frame, a quarter of it under the captions: no finding
  const fine = judge(m({ body: box(-0.05, 0.3, 0.2, 0.9) }), shot2b, F);
  assert.deepEqual(errs(fine), []);
  assert.deepEqual(errs(judge(m({ body: box(-0.2, 0.3, 0.1, 0.9) }), shot2b, F)), ['4.5 ориентир масштаба Schoolgirl виден на 33%, нужно от 60%']);
  assert.deepEqual(errs(judge(m({ body: box(0.05, 0.5, 0.2, 0.8) }), shot2b, F)), ['4.5 ориентир масштаба Schoolgirl под титром на 53%, можно до трети']);
});
