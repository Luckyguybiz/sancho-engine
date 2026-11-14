// Cross-check of the frame gates against the picture (coordinator, 14 Nov, item D; DEFECTS B4): on the own-render sheet
// of granny-loud heads were cut by the top of the frame while 5.1 passed. The gates measure boxes from SceneState; the own
// renderer's ID buffer says what is really drawn. On the Price plan (solved as the build solves it) the gates' head box
// holds the drawn bare head, their head zone (the head's place in the frame, 5.1 and 5.5) holds the drawn head with its
// hair and hat, and their tag box holds the drawn price tag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, evaluate, shotLabel, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import type { Word } from '@sancho/schema';
import { loadWorld, measure, type FrameRules, type Box } from '@sancho/gates';
import { solvePlan } from '@sancho/pipeline';
import { HeadlessRenderer } from '@sancho/render/node/headless';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const fx = read('packages/gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('packages/backends/studio/data/rigs-hub-v003.json').actors;
const world = loadWorld(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(REPO, 'packages/backends/studio/data/world-hub-v003.json.gz'))).toString()));
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));
const R = fx.rules as Rules;
const F = R.frame;
const TOL = 0.015; // 1.5% of the frame: the ID buffer is pixels, the gates are boxes of the parts

type Miss = Record<'bare' | 'zone' | 'tag', string[]>;
let measured: Promise<Miss> | null = null;
/** one pass over the plan, shared by the three checks below */
function measureAll(): Promise<Miss> {
  return (measured ??= (async () => {
    const ep = importShots(fx.plan as ShotsJson, words, 'price-argon-009/full-70s');
    const ctx: EvalContext = { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min, caption_band: (F as { caption_band?: number[] }).caption_band } };
    solvePlan(ctx, world, F as unknown as FrameRules);
    const r = await HeadlessRenderer.start({ library: path.join(REPO, '.cache/library'), hide: ep.hide, mode: 'preview', fonts: { SanchoBlack: 'fonts/Montserrat-Black.ttf', SanchoBold: 'fonts/Montserrat-Bold.ttf' } });
    const miss: Miss = { bare: [], zone: [], tag: [] };
    const holds = (g: Box, b: { x0: number; y0: number; x1: number; y1: number }, sides = [true, true, true, true]) =>
      (!sides[0] || g[0] <= b.x0 + TOL) && (!sides[1] || g[1] <= b.y0 + TOL) && (!sides[2] || g[2] >= b.x1 - TOL) && (!sides[3] || g[3] >= b.y1 - TOL);
    const f3 = (x: number | boolean) => Number(x).toFixed(3);
    try {
      const shots = ctx.resolved.shots;
      for (let i = 0; i < shots.length; i += 3) {
        const s = shots[i];
        const st = evaluate(ctx, (s.t0 + s.t1) / 2);
        const m = measure(st, s, rigs, ep.cast);
        const drawn = await r.renderBoxes(st);
        const a = drawn.actors[s.cam.on];
        const name = `${shotLabel(s, i)} ${s.cam.on}`;
        // a head mostly hidden by a neighbour or the frame edge is not compared (the buffer shows only what is seen)
        if (a?.headBare && a.headBare.pixels > 600 && !holds(m.head, a.headBare))
          miss.bare.push(`${name}: gate ${m.head.slice(0, 4).map(f3).join(',')} drawn ${[a.headBare.x0, a.headBare.y0, a.headBare.x1, a.headBare.y1].map(f3).join(',')}`);
        // the zone: the top and the sides (hair hanging below the chin is not the head's place)
        const zone = m.zone ?? m.head;
        if (a?.head && a.head.pixels > 600 && !holds(zone, a.head, [true, true, true, false]))
          miss.zone.push(`${name}: gate ${zone.slice(0, 3).map(f3).join(',')} drawn ${[a.head.x0, a.head.y0, a.head.x1].map(f3).join(',')}`);
        const tag = drawn.labels[`Tag_${s.cam.on}`];
        if (tag && tag.pixels > 400 && m.tag && !holds(m.tag, tag)) miss.tag.push(`${name}: gate ${m.tag.slice(0, 4).map(f3).join(',')} drawn ${[tag.x0, tag.y0, tag.x1, tag.y1].map(f3).join(',')}`);
      }
    } finally { await r.close(); }
    if (process.env.SANCHO_PRINT) console.log(JSON.stringify(miss, null, 1));
    return miss;
  })());
}

test('the gates\' bare head box holds the drawn head (Price, every third shot)', async () => {
  assert.deepEqual((await measureAll()).bare, []);
});

// Known, 14 Nov (SANCHO_PRINT=1 prints the frames): the rig data sizes hair and hats by their handle part, the drawn mesh
// is bigger (Ex's hair 9% of the width wider, Lund's 4% higher); waiting for the visual bounds of every accessory from
// the asset library
test('the gates\' head zone holds the drawn head with its hair and hat', { todo: 'accessory sizes in the rig data are their handles, not their meshes' }, async () => {
  assert.deepEqual((await measureAll()).zone, []);
});

// Known, 14 Nov: the own renderer draws the price tag about 1.7% of the frame wider on each side and 1% taller than the
// gates' box (ShotRig's formula, matched to Studio on 319 samples); the render session checks its tag against Studio
test('the gates\' tag box holds the drawn price tag', { todo: 'the own renderer\'s tag is bigger than the gates\' (and Studio\'s) box' }, async () => {
  assert.deepEqual((await measureAll()).tag, []);
});
