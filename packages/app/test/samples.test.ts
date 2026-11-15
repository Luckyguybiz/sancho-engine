// «Образцы»: the state the screen shows is the reference table of @sancho/media (numbers by length with the corridor of
// each, what it was measured with, is the measurer still the same), and «пересчитать» is refused in plain words when
// there is no reference video to measure.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadReferenceCorridors } from '@sancho/media';
import { studioApi, type StudioContext } from '../src/api.ts';

const context = (ws: string, reference: string | null): StudioContext => ({ workspace: () => ws, now: () => Date.parse('2026-11-15T12:00:00Z'), reference: () => reference, publishingDir: () => null, setPublishingDir: () => {}, pickFolder: async () => null, openPath: async () => {} });
const call = (ctx: StudioContext, route: string, init?: RequestInit) => studioApi(new Request(`sancho://app/api/app/${route}`, init), route.split('?')[0], ctx);

test('«Образцы»: the table as it is measured, every row with its corridor; no reference video, no measurement', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-app-samples-'));
  try {
    const ctx = context(ws, null), rc = loadReferenceCorridors();
    const s = await (await call(ctx, 'samples/state')).json() as { measured: boolean; fresh: boolean; reference: { id: string; file: string | null }; spans: { title: string; dur: number }[]; rows: { key: string; name: string; corridor: string; values: (number | null)[] }[]; running: unknown };
    assert.equal(s.reference.id, rc.reference.id);
    assert.equal(s.reference.file, null);
    assert.equal(s.measured, /^[0-9a-f]{64}$/.test(rc.measurer.sha256));
    assert.equal(s.spans[0].title, 'Начало'); assert.equal(s.spans[0].dur, 18.8); assert.equal(s.spans[s.spans.length - 1].title, 'Весь ролик');
    const keys = s.rows.map((r) => r.key);
    for (const k of ['camera_smooth', 'jumps_per_min', 'cuts_per_min', 'scene_median', 'still_share', 'hook_cuts_10s']) assert.ok(keys.includes(k), k);
    for (const r of s.rows) { assert.equal(r.values.length, s.spans.length); assert.ok(r.name.length > 3); }
    if (s.measured) {
      const cam = s.rows.find((r) => r.key === 'camera_smooth')!;
      assert.equal(cam.values[0], rc.spans.hook.numbers.camera_smooth);
      assert.match(cam.corridor, /^от [\d,]+ до [\d,]+$/);
    }
    assert.equal(s.running, null);
    const refused = await call(ctx, 'samples/measure', { method: 'POST', body: '{}' });
    assert.equal(refused.status, 409);
    assert.match(((await refused.json()) as { error: string }).error, /ролика-образца нет/);
    assert.equal((await call(ctx, 'samples/nothing')).status, 404);
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});
