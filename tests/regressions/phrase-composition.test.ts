// Regression (coordinator, 14 Nov, the own-render sheet of granny-loud): the autoplan stood every actor on the zone mark
// the script named (18 studs apart) and framed one hero alone, so partners vanished, giants and tiny ones had nothing to
// be measured against and 27 shots in a row were the same. On the real script: every pair stands together, every giant
// and tiny one has a person of ordinary size next to it, every shot names its phrase's actors for gate 2.1, and no three
// shots in a row share a class. Each of these failed on the old autoplan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { autoplan, estimateWords, type ScriptJson, type ZoneInfo } from '@sancho/core';

const script: ScriptJson = JSON.parse(fs.readFileSync(new URL('./fixtures/granny-loud-script.json', import.meta.url), 'utf8'));
const zones: Record<string, ZoneInfo> = JSON.parse(fs.readFileSync(new URL('../../packages/backends/studio/data/zones-hub-v003.json', import.meta.url), 'utf8'));
const plan = autoplan(script, estimateWords(script), zones);
const scaleOf = (k: string) => (plan.actors[k] as { scale?: number }).scale ?? 1;
const placeOf = (s: (typeof plan.shots)[number], k: string) => s.actors[k].place as number[];
const gap = (s: (typeof plan.shots)[number], a: string, b: string) => Math.hypot(placeOf(s, a)[0] - placeOf(s, b)[0], placeOf(s, a)[1] - placeOf(s, b)[1]);

test('granny-loud: the actors of a phrase stand together', () => {
  const far: string[] = [];
  plan.shots.forEach((s, i) => {
    const ks = Object.keys(s.actors);
    const big = Math.max(1, ...ks.map(scaleOf)); // distances grow with the biggest one in the shot
    for (const a of ks) for (const b of ks) if (a < b) {
      const lim = 3.5 * big + 2;
      if (gap(s, a, b) > lim) far.push(`${i + 1}: ${a}-${b} ${gap(s, a, b).toFixed(1)}`);
    }
  });
  assert.deepEqual(far, []);
});

test('granny-loud: every giant and tiny one has a person of ordinary size beside it', () => {
  const lone: number[] = [];
  plan.shots.forEach((s, i) => {
    const ks = Object.keys(s.actors);
    const odd = ks.filter((k) => scaleOf(k) >= 1.5 || scaleOf(k) <= 0.6);
    if (odd.length && !ks.some((k) => scaleOf(k) > 0.6 && scaleOf(k) < 1.5)) lone.push(i + 1);
  });
  assert.deepEqual(lone, []);
});

test('granny-loud: every shot names the actors of its phrase for the frame gate', () => {
  plan.shots.forEach((s, i) => {
    const want = script.phrases[i].actors.filter((a) => !a.offscreen).length;
    assert.equal((s.in_frame as string[]).length, want, `shot ${i + 1}`);
  });
});

test('granny-loud: no three shots in a row of one camera set-up', () => {
  const cls = plan.shots.map((s) => `${s.cam.rig}/${s.cam.group ? 'g' : s.cam.with ? 'w' : '1'}/${Object.keys(s.actors).length >= 3 ? 3 : Object.keys(s.actors).length}`);
  const runs: string[] = [];
  for (let i = 2; i < cls.length; i++) if (cls[i] === cls[i - 1] && cls[i] === cls[i - 2]) runs.push(`${i + 1} ${cls[i]}`);
  assert.deepEqual(runs, []);
});
