// Frame gates against Studio: shots.py check measured head, price tag and turn of the subject on 319 samples of the full
// 70 s «Price» plan in Studio; measure() on core evaluate must give the same boxes (shot 40 was re-planned after the check).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, evaluate, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary } from '@sancho/core';
import type { Word } from '@sancho/schema';
import { measure, judge, sampleTimes } from '../src/index.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(HERE, p), 'utf8'));
const fx = read('fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('../../core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('../../backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));
const ep = importShots(fx.plan as ShotsJson, words, 'price-argon-009/full-70s');
const R = fx.rules as Rules;
const resolved = resolveEpisode(ep, R);
const F = R.frame;
const ctx = { episode: ep, resolved, poses, rigs, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min }, compat: true };
const d = (a: readonly (number | boolean)[], b: readonly (number | boolean)[]) => Math.max(...a.slice(0, 4).map((x, i) => Math.abs((x as number) - (b[i] as number))));

test('head, tag and turn match the Studio check on the full plan', () => {
  let n = 0, ok = 0;
  for (const r of fx.rows) {
    if (r.shot === 40) continue;
    const st = evaluate(ctx, r.t);
    const m = measure(st, resolved.shots[Number(st.shot) - 1], rigs, ep.cast);
    n++;
    // ShotRig measured the tag part; the gates' tag also carries Studio's outline (tagPart is the part alone)
    const tg = m.tagPart ?? m.tag;
    if (d(m.head, r.head) < 0.01 && (!r.tag ? !tg : tg && d(tg, r.tag) < 0.01) && Math.abs(m.turn - r.turn) < 1) ok++;
  }
  assert.equal(ok, n, `${ok} of ${n} samples match`);
});

test('judge words the findings like shots.py check, with requirement numbers', () => {
  const s = resolved.shots[0];
  const st = evaluate(ctx, 0.04);
  const m = measure(st, s, rigs, ep.cast);
  const f = judge({ ...m, head: [0.4, 0.05, 0.6, 0.2, true], zone: undefined, headH: 0.15 }, s, F as never);
  assert.ok(f.some((x) => x.requirement === '5.1' && x.text.includes('сверху')));
  // the head's place takes in its hat: a bare head inside the zone with a hat over the top line is a finding
  const hat = judge({ ...m, head: [0.4, 0.2, 0.6, 0.35, true], zone: [0.4, 0.1, 0.6, 0.35, true], headH: 0.15 }, s, F as never);
  assert.ok(hat.some((x) => x.requirement === '5.1' && x.text.includes('сверху')));
  assert.ok(sampleTimes(s).length >= 3);
});

test('5.3: an establishing shot up to 1 s may hold the head down to 12%, other shots 15%', () => {
  const s = { ...resolved.shots[0], establish: true, scale_shot: false, t0: 0, t1: 0.9 };
  const st = evaluate(ctx, 0.04);
  const m = { ...measure(st, resolved.shots[0], rigs, ep.cast), headH: 0.13 };
  assert.ok(!judge(m, s, F as never).some((f) => f.requirement === '5.3'));
  assert.ok(judge({ ...m, headH: 0.11 }, s, F as never).some((f) => f.requirement === '5.3' && f.text.includes('12%')));
  assert.ok(judge(m, { ...s, t1: 1.6 }, F as never).some((f) => f.requirement === '5.3' && f.text.includes('15%')));
});

test('5.4: the face of someone lying is seen from at most 65 degrees (a lying giant from the ground showed no face)', () => {
  const s = resolved.shots[0];
  const m = measure(evaluate(ctx, 0.04), s, rigs, ep.cast);
  assert.ok(judge({ ...m, faceAway: 88 }, s, F as never).some((f) => f.requirement === '5.4' && f.text.includes('лежащего')));
  assert.ok(!judge({ ...m, faceAway: 30 }, s, F as never).some((f) => f.text.includes('лежащего')));
});
