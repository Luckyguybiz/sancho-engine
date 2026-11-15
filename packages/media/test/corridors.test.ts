import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadReferenceCorridors, measurerSha256, referenceNumbers, type ReferenceCorridors } from '../src/corridors.ts';
import { acceptChecks, hookChecks, sceneRanges, SCENE_RULES } from '../src/accept.ts';

// until the table is measured for the first time (the measurement waits for the machine's heavy queue) there is nothing to compare
const unmeasured = !loadReferenceCorridors().measurer.sha256 && 'таблица образца ещё не измерена: node packages/media/tools/reference-corridors.ts';

test('the reference table was measured by this measurer: a changed measurer needs reference-corridors.ts run again', { skip: unmeasured }, () => {
  const rc = loadReferenceCorridors();
  assert.equal(rc.measurer.sha256, measurerSha256(), 'измеритель изменился, таблица образца нет: node packages/media/tools/reference-corridors.ts --ref <IbGoMtWk6-0.mp4> через очередь тяжёлых задач');
  assert.equal(rc.reference.id, 'IbGoMtWk6-0');
  assert.match(rc.reference.file_sha256, /^[0-9a-f]{64}$/);
  for (const s of [rc.spans.hook, rc.spans.whole, ...rc.spans.by_length]) {
    for (const k of ['camera_smooth', 'jumps_per_min', 'cuts_per_min', 'motion_mean', 'frozen_share', 'saturation', 'contrast', 'scene_median', 'scene_p90', 'still_share']) assert.ok(Number.isFinite(s.numbers[k]), `${s.dur} с: ${k}`);
  }
});

test('the corridors are the table\'s: a jump count is judged against the reference of the same span, the scene ranges follow the reference', { skip: unmeasured }, () => {
  const rc = loadReferenceCorridors(), c = rc.corridors, hook = rc.spans.hook.numbers, whole = rc.spans.whole.numbers;
  // the whole reference has far fewer jumps a minute than its hook: ours at the whole's rate passes against the whole and fails against the hook
  const ours = { camera_smooth: whole.camera_smooth, jumps_per_min: whole.jumps_per_min, cuts_per_min: whole.cuts_per_min };
  assert.equal(acceptChecks(whole, ours).pass, true);
  assert.equal(acceptChecks(hook, ours).checks.find((x) => x.key === 'jumps_per_min')!.pass, hook.jumps_per_min * c.jumps_per_min.rel[0] <= whole.jumps_per_min);
  const r = sceneRanges(18.8);
  assert.deepEqual(r.median, [Number((c.scene_median.rel[0] * hook.scene_median).toFixed(2)), Number((c.scene_median.rel[1] * hook.scene_median).toFixed(2))]);
  assert.deepEqual(SCENE_RULES.hookCuts, [c.hook_cuts_10s.min, Math.floor(c.hook_cuts_10s.rel_max * hook.hook_cuts_10s)]);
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

test('the hook judged on its own: the same corridors on the first seconds, every check marked as the hook\'s', () => {
  const ref = { camera_smooth: 26, jumps_per_min: 70, cuts_per_min: 64, motion_mean: 1, frozen_share: 0.08, saturation: 53, contrast: 18, scene_median: 0.63, scene_p90: 5.2, still_share: 0.41, longest_still_s: 2.7, still_shot_share: 0.21, hook_cuts_10s: 12 };
  const same = hookChecks(ref, { ...ref });
  assert.ok(same.length >= 12 && same.every((c) => c.pass && c.key.startsWith('hook:') && c.name.startsWith('начало: ')));
  // a camera at 54% of the reference's and heroes who never hold still: the hook's own findings
  const ours = { ...ref, camera_smooth: 14, still_share: 0.05, longest_still_s: 0.3 };
  assert.deepEqual(hookChecks(ref, ours).filter((c) => !c.pass).map((c) => c.key), ['hook:camera_smooth', 'hook:still_share', 'hook:longest_still_s']);
});
