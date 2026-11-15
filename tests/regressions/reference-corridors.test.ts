// Audit K-1 and K-2 (15 Nov): the reference's numbers and the corridors of 1.2 live in one data file in schema (media
// writes it with its measurer, gates and media read it). Here: the check names what is wrong in a table, and the numbers
// of the reference for any length come from the measured lengths (the hook, typical lengths, the whole video).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkReferenceCorridors, referenceNumbers, type ReferenceCorridors } from '@sancho/schema';

const span = (dur: number, jumps: number) => ({ start: 0, dur, numbers: { camera_smooth: 30, jumps_per_min: jumps } });
const sample = (): ReferenceCorridors => ({
  version: 1, measurer: { sha256: 'a'.repeat(64), files: ['refkit.ts'] }, reference: { id: 'IbGoMtWk6-0', file_sha256: 'b'.repeat(64), dur: 120 },
  spans: { hook: span(18.8, 76.6), whole: span(120, 22.6), by_length: [span(10, 80), span(20, 70), span(30, 50), span(60, 30)] }, others: [],
  corridors: { camera_smooth: { rel: [0.8, 1.3] }, jumps_per_min: { rel: [0.8, 1.3] }, motion_mean: { rel_min: 0.8, rel_max_note: 1.3 }, frozen_share: { plus: 0.05 }, cuts_per_min: { rel_tol: 0.2 },
    saturation: { rel_tol: 0.15 }, contrast: { rel_tol: 0.15 }, empty_std: 6, lufs: { target: -15, tol: 1 }, scene_median: { abs: [0.65, 1.25] }, scene_p90: { abs: [2, 8] },
    still_share: { abs: [0.05, 0.35] }, longest_still_s: { abs: [0.3, 2.5] }, still_shot_share: { max: 0.2 }, hook_cuts_10s: { abs: [5, 14], ref_note: 12 } },
  basis: {},
});

test('the check takes a table and names what is wrong in another', () => {
  assert.equal(checkReferenceCorridors(sample()).reference.id, 'IbGoMtWk6-0');
  const bad = sample() as unknown as Record<string, unknown>;
  bad.version = 2;
  (bad.corridors as Record<string, unknown>).still_share = { abs: [0.4, 0.1] };
  delete (bad.spans as Record<string, unknown>).hook;
  assert.throws(() => checkReferenceCorridors(bad), /версия 2 вместо 1.*spans: hook.*corridors\.still_share\.abs/);
});

test('the numbers of the reference for a length: a measured length, a line between two, the ends held', () => {
  const rc = sample();
  assert.equal(referenceNumbers(rc, 18.8).jumps_per_min, 76.6);
  assert.equal(referenceNumbers(rc, 25).jumps_per_min, 60);
  assert.equal(referenceNumbers(rc, 5).jumps_per_min, 80);
  assert.equal(referenceNumbers(rc, 300).jumps_per_min, 22.6);
});
