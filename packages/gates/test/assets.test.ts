// Asset gates (4.2) on the full «Price» plan: with the library as it is nothing is missing; a face without a catalog id,
// an emotion outside the table, a prop or an effect the engine does not draw and a body missing from the warehouse are
// each one finding with the shot, never a silent skip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importShots, resolveEpisode, PROP_KINDS, FX_TYPES, type Rules, type ShotsJson, type RigMetrics } from '@sancho/core';
import type { Word } from '@sancho/schema';
import { assetGates, type AssetLibrary } from '../src/index.ts';

const read = (p: string) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const fx = read('fixtures/full-70s-frame-check.json');
const rigs: Record<string, RigMetrics> = read('../../backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));
const ep = importShots(fx.plan as ShotsJson, words, 'price-argon-009/full-70s');
const resolved = resolveEpisode(ep, fx.rules as Rules);
const EMO = ['calm', 'fear', 'horror', 'anger', 'cry', 'joy', 'smirk', 'confusion', 'pride'];
const lib: AssetLibrary = {
  emotions: Object.fromEntries(EMO.map((e) => [e, `face_${e}`])), characterFaces: { dad: { joy: 'dad_grin' } },
  faceIds: Object.fromEntries([...EMO.map((e) => `face_${e}`), 'dad_grin'].map((k, i) => [k, 1000 + i])),
  rigs: Object.keys(rigs), props: PROP_KINDS, effects: FX_TYPES,
};

test('the plan as it is: every face, body, prop and effect is there', () => {
  assert.deepEqual(assetGates(ep, resolved, lib), []);
});

test('each missing asset is one finding with its shot', () => {
  const noCry = { ...lib, faceIds: Object.fromEntries(Object.entries(lib.faceIds).filter(([k]) => k !== 'face_cry')), props: PROP_KINDS.filter((k) => k !== 'jar'), effects: FX_TYPES.filter((k) => k !== 'dust'), rigs: lib.rigs.filter((k) => !k.startsWith('barista')) };
  const f = assetGates(ep, resolved, noCry);
  assert.ok(f.every((x) => x.requirement === '4.2' && x.severity === 'error'));
  assert.ok(f.some((x) => x.text.includes('face_cry') && x.shot! > 0));
  assert.ok(f.some((x) => x.text.includes('предмет jar')));
  assert.ok(f.some((x) => x.text.includes('эффект dust')));
  assert.ok(f.some((x) => x.text.includes('тела barista')));
  const odd = structuredClone(resolved);
  odd.shots[0].actors[Object.keys(odd.shots[0].actors)[0]].face = 'sleepy';
  assert.ok(assetGates(ep, odd, lib).some((x) => x.text.includes('«sleepy»') && x.shot === 1));
});

test('a face from the warehouse catalog named by the script is not an unknown emotion', () => {
  const odd = structuredClone(resolved);
  odd.shots[0].actors[Object.keys(odd.shots[0].actors)[0]].face = 'roar';
  assert.ok(assetGates(ep, odd, lib).some((x) => x.text.includes('«roar»')));
  assert.deepEqual(assetGates(ep, odd, { ...lib, warehouseFaces: { roar: 405704879 } }), []);
});
