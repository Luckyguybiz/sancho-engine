import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadReferenceCorridors, measurerSha256, referenceNumbers, type ReferenceCorridors } from '../src/corridors.ts';
import { ACCEPT, SCENE_RULES } from '../src/accept.ts';

test('the reference table was measured by this measurer: a changed measurer needs reference-corridors.ts run again', () => {
  const rc = loadReferenceCorridors();
  assert.equal(rc.measurer.sha256, measurerSha256(), 'измеритель изменился, таблица образца нет: node packages/media/tools/reference-corridors.ts --ref <IbGoMtWk6-0.mp4> через очередь тяжёлых задач');
  assert.equal(rc.reference.id, 'IbGoMtWk6-0');
  assert.match(rc.reference.file_sha256, /^[0-9a-f]{64}$/);
  for (const s of [rc.spans.hook, rc.spans.whole, ...rc.spans.by_length]) {
    for (const k of ['camera_smooth', 'jumps_per_min', 'cuts_per_min', 'motion_mean', 'frozen_share', 'saturation', 'contrast', 'scene_median', 'scene_p90', 'still_share']) assert.ok(Number.isFinite(s.numbers[k]), `${s.dur} с: ${k}`);
  }
});

test('accept and the scene checks judge by the corridors of the table', () => {
  const c = loadReferenceCorridors().corridors;
  assert.deepEqual([ACCEPT.cameraMin, ACCEPT.cameraMax, ACCEPT.jumpsMin, ACCEPT.jumpsMax], [...c.camera_smooth.rel, ...c.jumps_per_min.rel]);
  assert.deepEqual([SCENE_RULES.median, SCENE_RULES.p90, SCENE_RULES.stillShare, SCENE_RULES.hookCuts], [c.scene_median.abs, c.scene_p90.abs, c.still_share.abs, c.hook_cuts_10s.abs]);
});

test('the reference at a length: a measured span as is, a straight line between two lengths, the ends held', () => {
  const sp = (dur: number, v: number) => ({ start: 0, dur, numbers: { jumps_per_min: v } });
  const rc = { spans: { hook: sp(18.8, 60), whole: sp(131, 20), by_length: [sp(10, 70), sp(20, 58), sp(30, 50), sp(60, 30)] } } as unknown as ReferenceCorridors;
  assert.equal(referenceNumbers(rc, 18.8).jumps_per_min, 60);
  assert.equal(referenceNumbers(rc, 18.83).jumps_per_min, 60);
  assert.equal(referenceNumbers(rc, 25).jumps_per_min, 54);
  assert.equal(referenceNumbers(rc, 5).jumps_per_min, 70);
  assert.equal(referenceNumbers(rc, 300).jumps_per_min, 20);
});
