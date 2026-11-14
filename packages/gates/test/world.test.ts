// World gates (4.5, 4.6, 5.4, 5.6, 5.7) on the full 70 s «Price» plan in the hub-v003 city: Studio's check found no lens
// in a wall and no hidden face there, the empty shot is the tiny hero on plaza tiles (shot 15), and the crowds in shots 2,
// 22 and 41 stand inside each other (seen on the recording, 13 Nov). Plus the geometry on boxes made by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { importShots, resolveEpisode, evaluate, cf, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary } from '@sancho/core';
import type { Word, CFrame, Vec3, ResolvedShot } from '@sancho/schema';
import { sampleTimes, loadWorld, worldMeasure, judgeWorld, phraseCastFindings, boxPenetration, pointBoxDistance, rayBox, raycast, queryBox, type WorldMeasure } from '../src/index.ts';

const read = (p: string) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const fx = read('fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('../../core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('../../backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));
const ep = importShots(fx.plan as ShotsJson, words, 'price-argon-009/full-70s');
const R = fx.rules as Rules;
const resolved = resolveEpisode(ep, R);
const F = R.frame;
const ctx = { episode: ep, resolved, poses, rigs, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min }, compat: true };
const world = loadWorld(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../../backends/studio/data/world-hub-v003.json.gz', import.meta.url))).toString()));

test('boxes: distance, overlap depth, rays and the tree', () => {
  const rot45: CFrame = [0, 0, 0, Math.SQRT1_2, 0, Math.SQRT1_2, 0, 1, 0, -Math.SQRT1_2, 0, Math.SQRT1_2];
  assert.equal(pointBoxDistance(cf(0, 0, 0), [2, 2, 2], [0, 0, 0]), 0);
  assert.ok(Math.abs(pointBoxDistance(cf(0, 0, 0), [2, 2, 2], [3, 0, 0]) - 2) < 1e-9);
  assert.ok(Math.abs(pointBoxDistance(rot45, [2, 2, 2], [3, 0, 0]) - (3 - Math.SQRT2)) < 1e-9); // a corner points at +X
  assert.ok(Math.abs(boxPenetration(cf(0, 0, 0), [2, 2, 2], cf(1.5, 0, 0), [2, 2, 2]) - 0.5) < 1e-9);
  assert.ok(boxPenetration(cf(0, 0, 0), [2, 2, 2], cf(3, 0, 0), [2, 2, 2]) < 0);
  assert.ok(Math.abs((rayBox(cf(5, 0, 0), [2, 2, 2], [0, 0, 0], [1, 0, 0], 100) as number) - 4) < 1e-9);
  assert.equal(rayBox(cf(5, 0, 0), [2, 2, 2], [0, 0, 0], [0, 1, 0], 100), null);
  const w = loadWorld({ place: 't', parts: [['A', [5, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], [2, 2, 2], 0, true, 'block'], ['B', [9, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], [2, 2, 2], 0, true, 'block']] });
  assert.equal(w.parts[raycast(w, [0, 0, 0], [1, 0, 0], 100)!.i].name, 'A');
  assert.equal(raycast(w, [0, 0, 0], [1, 0, 0], 3), null);
  assert.deepEqual(queryBox(w, [8, -1, -1], [8.5, 1, 1]), [1]);
});

test('the whole plan in the city: no lens in a wall, no hidden face, one empty shot, the crowds inside each other', () => {
  const by: Record<string, Set<number>> = {};
  let n = 0;
  for (const s of resolved.shots) for (const t of sampleTimes(s)) {
    if (s === resolved.shots[39]) continue; // shot 40 was re-planned after the Studio check
    const m = worldMeasure(evaluate(ctx, t), s, world, rigs, ep.cast);
    n++;
    for (const f of judgeWorld(m, s)) (by[`${f.requirement}:${f.text.split(' ')[0]}`] ??= new Set()).add(f.shot as number);
    if (m.overlap.length) (by.overlap ??= new Set()).add(m.shot);
  }
  assert.ok(n > 300);
  assert.equal(Object.keys(by).filter((k) => k.startsWith('5.7')).length, 0, 'Studio found no lens in a wall');
  assert.equal(Object.keys(by).filter((k) => k.startsWith('5.4:лицо')).length, 0, 'Studio found no hidden face');
  assert.deepEqual([...(by['5.6:пустой'] ?? [])], [15]);
  for (const s of [2, 22, 41]) assert.ok(by.overlap.has(s), `shot ${s}: actors inside each other`);
});

test('judgeWorld words each finding with its requirement', () => {
  const s = { ...resolved.shots[0], establish: false } as ResolvedShot;
  const m: WorldMeasure = { t: 1, shot: 1, who: 'Max', wall: 'Hub.Wall', blocked: 'Hub.Shelf', pass: [{ who: 'Max', part: 'Torso', into: 'Hub.Wall', depth: 0.8 }],
    overlap: [{ a: 'Max', b: 'Rick', depth: 0.6 }], look: [{ who: 'Rick', angle: 120 }], view: { others: [], upright: 0.02, floor: 0.6, sky: 0, parts: 1, top: 'Hub.Tiles', topShare: 0.95 },
    giant: [{ who: 'MaxGiant', low: false, highest: false }], tiny: [{ who: 'MaxTiny', bigShare: 0 }],
    scale: [{ who: 'MaxGiant', kind: 'giant', ref: null, ratio: 0 }, { who: 'MaxTiny', kind: 'tiny', ref: 'Rick', ratio: 1.2 }, { who: 'LilyTiny', kind: 'tiny', ref: 'Rick', ratio: 5 }] };
  const req = judgeWorld(m, s).map((f) => f.requirement).sort();
  assert.deepEqual(req, ['4.5', '4.5', '4.5', '4.5', '4.5', '4.6', '4.6', '4.6', '5.4', '5.6', '5.6', '5.7']);
  const scaleText = judgeWorld(m, s).filter((f) => f.text.startsWith('масштаб')).map((f) => f.text);
  assert.deepEqual(scaleText, ['масштаб не читается: великан MaxGiant без ориентира обычного размера в кадре (человека или предмета известного размера)',
    'масштаб не читается: крошка MaxTiny на экране меньше ориентира Rick всего в 1,2 раза, нужно от 1,8']);
  assert.equal(judgeWorld(m, s).find((f) => f.text.includes('смотрит мимо'))?.severity, 'warning');
});

test('an effect that covers more than 40% of the frame is a finding (a puff filled a tiny one\'s close-up)', () => {
  const s = { ...resolved.shots[0], establish: false } as ResolvedShot;
  const m = (share: number): WorldMeasure => ({ t: 1, shot: 1, who: 'Max', wall: null, blocked: null, pass: [], overlap: [], look: [],
    view: { others: ['Rick'], upright: 0.3, floor: 0.3, sky: 0.2, parts: 9, top: null, topShare: 0.2 }, giant: [], tiny: [], scale: [], fx: { share, kind: 'smoke' } });
  assert.deepEqual(judgeWorld(m(0.62), s).map((f) => `${f.requirement} ${f.text}`), ['5.6 эффект smoke закрывает 62% кадра, предел 40%']);
  assert.deepEqual(judgeWorld(m(0.3), s), []);
});

test('the actors and the things the phrase names are in the picture (granny-loud: Lily and the backpack were lost)', () => {
  const shot = { ...resolved.shots[0], t0: 0, actors: { Max: { props: [{ kind: 'backpack', hand: 'Right' }] }, Lily: {} }, in_frame: ['Max', 'Lily'] } as unknown as ResolvedShot;
  const m = (t: number, seen: string[], props: string[]) => ({ t, shot: 1, who: 'Max', seen, propsSeen: props }) as unknown as WorldMeasure;
  const f = phraseCastFindings([m(0.1, ['Max'], []), m(0.4, ['Max'], ['Max1backpack']), m(0.8, ['Max', 'Lily'], [])], shot, {});
  assert.deepEqual(f.map((x) => x.text), ['предмет фразы backpack у Max не в кадре (виден в 1 из 3 проб)', 'актёр фразы Lily не в кадре (виден в 1 из 3 проб)']);
  assert.deepEqual(phraseCastFindings([m(0.1, ['Max', 'Lily'], ['Max1backpack']), m(0.5, ['Max', 'Lily'], ['Max1backpack'])], shot, {}), []);
  // the medium part of a split shot frames its hero alone
  assert.deepEqual(phraseCastFindings([m(0.1, ['Max'], [])], { ...shot, part: 'b' } as ResolvedShot, {}), []);
});
