// Coordinator, 15 Nov: the frame gates judge the whole path of the camera, not probes 0.35 s apart (a head that leaves
// the zone between two probes, the frame of a second punch cut, were never seen). The build's report takes a probe every
// 1/30 s plus the cut frames (about 13 s for granny-loud, 3.7 ms a probe), and one finding per stretch: the same finding
// on consecutive probes is one line «от a до b с».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSpans, GATE_STEP } from '@sancho/pipeline';
import { sampleTimes } from '@sancho/gates';
import type { GateFinding, ResolvedShot } from '@sancho/schema';

const f = (t: number, text: string, requirement = '5.1'): GateFinding & { t: number } => ({ gate: 'frame', requirement, severity: 'error', shot: 3, t, text });

test('the same finding on consecutive probes is one stretch; a gap or another finding starts a new one', () => {
  const step = GATE_STEP;
  const probes = [f(1.0, 'голова вне зоны (справа) на 0,12'), f(1.0 + step, 'голова вне зоны (справа) на 0,15'), f(1.0 + 2 * step, 'голова вне зоны (справа) на 0,2'),
    f(1.0 + 2 * step, 'лицо под титром', '5.5'), f(2.0, 'голова вне зоны (справа) на 0,1')];
  const m = mergeSpans(probes, step);
  assert.equal(m.length, 3, JSON.stringify(m));
  assert.match(m[0].text, /^голова вне зоны \(справа\) на 0,12 \(от 1,00 до 1,07 с, проб 3\)$/);
  assert.equal(m.find((x) => x.requirement === '5.5')!.text, 'лицо под титром');
  assert.equal(m.filter((x) => x.requirement === '5.1').length, 2, 'a second stretch after a gap');
});

test('the probes of a shot cover its whole path every 1/30 s and the frames of both punch cuts', () => {
  const s = { t0: 2, t1: 3.2, cam: { punch_t: 0.4, punch2_t: 0.8 } } as unknown as ResolvedShot;
  const ts = sampleTimes(s, GATE_STEP, true);
  assert.ok(ts.length >= 34, `проб ${ts.length}`);
  for (const p of [0.4, 0.8]) assert.ok(ts.some((t) => Math.abs(t - (s.t0 + p + 0.15)) < 1e-6) && ts.some((t) => Math.abs(t - (s.t0 + p - 0.03)) < 1e-6), `рывок ${p}`);
});
