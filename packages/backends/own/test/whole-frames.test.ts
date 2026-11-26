import test from 'node:test';
import assert from 'node:assert/strict';
import { wholeFrames, type TimedPlan } from '../src/whole-frames.ts';
import { shotTime } from '../../../core/src/evaluate.ts';

const plan = (durs: number[], lines: number[] = [], extra: Partial<TimedPlan> = {}): TimedPlan => ({ fps: 30, shots: durs.map((dur) => ({ dur })), lines: lines.map((t) => ({ t })), ...extra });
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-9, `${x} is not ${y}`);

test('every shot gets the whole count of frames nearest to its length and starts on a frame', () => {
  const p = plan([2.333, 2.412, 1.5, 0.01]);
  const g = wholeFrames(p);
  assert.deepEqual(g.first, [0, 70, 142, 187, 188]);
  near(p.shots[0].dur, 70 / 30); near(p.shots[1].dur, 72 / 30); near(p.shots[3].dur, 1 / 30);
  near(g.drift, 188 / 30 - 6.255);
});

test('what the plan times keeps its place inside its shot', () => {
  // a line 0.15 s into shot 2, one at the very cut of shots 2 and 3 (it is of shot 3), a caption over shot 3
  const p = plan([2.333, 2.412, 1.5], [2.483, 4.745], { captions: [{ t0: 4.745, t1: 6.245 }], audio: { cues: [{ t: 0.4 }], music: [{ t: 2.333 }] }, _steps: [{ t: 0 }, { t: 4.745 }] });
  wholeFrames(p);
  near(p.lines![0].t, 70 / 30 + 0.15);
  near(p.lines![1].t, 142 / 30);
  near(p.captions![0].t0, 142 / 30); near(p.captions![0].t1, 142 / 30 + 1.5);
  near(p.audio!.cues![0].t, 0.4); near((p.audio!.music as { t: number }[])[0].t, 70 / 30);
  near(p._steps![1].t, 142 / 30);
});

test('a plan on the grid stays as it is', () => {
  const p = plan([2.333, 2.412, 1.5], [2.483]);
  wholeFrames(p);
  const once = JSON.stringify(p), g = wholeFrames(p);
  assert.equal(JSON.stringify(p), once);
  near(g.drift, 0);
});

test('a shot made longer earlier in the film leaves the later shots as they were, frame for frame', () => {
  // the same film, its first shot 7 frames longer (0.233 s as a plan writes it); the line stands 0.15 s into shot 3
  const a = plan([1.2, 2.333, 2.412, 3.1], [1.2 + 2.333 + 0.15]), b = plan([1.2 + 0.233, 2.333, 2.412, 3.1], [1.2 + 0.233 + 2.333 + 0.15]);
  const ga = wholeFrames(a), gb = wholeFrames(b);
  for (let i = 1; i < 4; i++) {
    assert.equal(gb.first[i + 1] - gb.first[i], ga.first[i + 1] - ga.first[i], `shot ${i + 1} has the same count of frames`);
    assert.equal(gb.first[i] - ga.first[i], 7);
  }
  // the time of frame k of shot 3 in its shot, and against the line of that shot: the same numbers in both films
  for (const k of [0, 1, 2, 17, 71]) {
    const ta = (ga.first[2] + k) / 30 + 1e-7, tb = (gb.first[2] + k) / 30 + 1e-7;
    assert.equal(shotTime(ta, ga.first[2] / 30, 30), shotTime(tb, gb.first[2] / 30, 30));
    assert.equal(shotTime(ta, ga.first[2] / 30, 30), k / 30);
    near(ta - a.lines![0].t, tb - b.lines![0].t);
  }
});

test('a line written to a millisecond keeps the same place in its shot wherever the shot begins', () => {
  // shots of whole frames (43 frames, 62 frames); the stager wrote the line 0.18 s into shot 2 as the scene's seconds
  // rounded to a millisecond: 1.613 after a shot of 43 frames, 2.380 after one of 66 frames (the fit made it longer)
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const a = plan([43 / 30, 62 / 30], [r3(43 / 30 + 0.18)]), b = plan([66 / 30, 62 / 30], [r3(66 / 30 + 0.18)]);
  assert.notEqual(r3((a.lines![0].t - 43 / 30) * 1e6), r3((b.lines![0].t - 66 / 30) * 1e6));   // 0.179667 and 0.18
  const ga = wholeFrames(a), gb = wholeFrames(b);
  near(a.lines![0].t - ga.first[1] / 30, 0.18);
  near(b.lines![0].t - gb.first[1] / 30, 0.18);
  // a line at the very start of a shot, written a third of a millisecond before it, is of that shot
  const c = plan([43 / 30, 62 / 30], [r3(43 / 30)]);
  const gc = wholeFrames(c);
  near(c.lines![0].t, gc.first[1] / 30);
});
