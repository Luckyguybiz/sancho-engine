// ADR 0008 · growth drawn by the own renderer: on the hero's word the figure grows on screen about as much as the plan
// says, from its feet (the feet stay put), with the camera framed on the largest size so the growth reads. Frames of
// the v18 hook plan (core fixture), measured through the ID buffer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { evaluate, importShots, resolveEpisode, type PoseLibrary, type RigMetrics, type Rules, type ShotsJson } from '@sancho/core';
import type { Word } from '@sancho/schema';
import { hasProgram } from '@sancho/platform';
import { libraryDir } from '@sancho/assets/library-dir';
import { HeadlessRenderer } from '@sancho/render/node/headless';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const lib = libraryDir();
const ready = hasProgram('chrome') && fs.existsSync(path.join(lib, 'manifest.json'));
if (!ready && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: Chrome and the library for the growth check', () => assert.fail('нет Chrome или библиотеки'));

test('the hero grows on screen on its word, from its feet', { skip: ready ? false : 'нет Chrome или библиотеки', timeout: 180000 }, async () => {
  const plan = read('packages/core/test/fixtures/price-argon-009--probe-15s-v7.json');
  const poses: PoseLibrary = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
  const rigs: Record<string, RigMetrics> = read('packages/backends/studio/data/rigs-hub-v003.json').actors;
  const words: Word[] = plan.words.map((w: Word, i: number) => ({ i, word: w.word, start: w.start, end: w.end }));
  const ep = importShots(plan.plan as ShotsJson, words, 'growth-render');
  const R = plan.rules as Rules;
  const resolved = resolveEpisode(ep, R);
  // the longest shot: the growth (0.45 s and the pop) ends well inside it
  const s = [...resolved.shots].sort((x, y) => (y.t1 - y.t0) - (x.t1 - x.t0))[0], hero = s.cam.on;
  assert.ok(s.t1 - s.t0 > 1.2, 'нужен план длиннее 1,2 с');
  const a = s.actors[hero] as { act?: unknown[] };
  a.act = [...(a.act ?? []), { t: 0.2, grow: 1.8 }];
  const F = R.frame;
  const ctx = { episode: ep, resolved, poses, rigs, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
  const r = await HeadlessRenderer.start({ library: lib, width: 540, height: 960, mode: 'preview', hide: ep.hide, fonts: { SanchoBlack: 'fonts/Montserrat-Black.ttf', SanchoBold: 'fonts/Montserrat-Bold.ttf' } });
  try {
    const figure = async (u: number) => {
      const b = (await r.renderBoxes(evaluate(ctx, s.t0 + u))).actors[hero];
      assert.ok(b?.head && b.body, `герой ${hero} не виден на ${u} с`);
      return { top: b.head.y0, feet: b.body.y1, h: b.body.y1 - b.head.y0 };
    };
    const before = await figure(0.1), after = await figure(1.0);
    const k = after.h / before.h;
    assert.ok(k > 1.5 && k < 2.1, `на экране вырос в ${k.toFixed(2)} раза при 1,8 по плану`);
    assert.ok(Math.abs(after.feet - before.feet) < 0.06, `ступни на месте: ${before.feet.toFixed(3)} и ${after.feet.toFixed(3)}`);
  } finally { await r.close(); }
});
