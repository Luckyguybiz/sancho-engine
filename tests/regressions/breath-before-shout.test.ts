// Regression (director of granny-loud, 14 Nov): on shots 57-58 Granny wore dark glasses and a smirk the instant before
// she yelled STOP. The script gave "she took a deep breath." the emotion pride, the autoplan took it as the key word's face,
// and Granny's pride face is Chill McCool (sunglasses, smirk). A confident face of the script's emotion right before the
// same actor shouts is the breath held in; a face the script names, and a beat with no shout after it, stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoplan, estimateWords, BREATH_FACE, shoutsIn, type ScriptJson, type ZoneInfo } from '@sancho/core';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const script: ScriptJson = read('tests/regressions/fixtures/granny-loud-script.json');
const zones: Record<string, ZoneInfo> = read('packages/backends/studio/data/zones-hub-v003.json');
type Act = { face?: string };
const keyFace = (plan: ReturnType<typeof autoplan>, i: number, who: RegExp) =>
  Object.entries(plan.shots[i].actors).filter(([k]) => who.test(k)).map(([, a]) => ((a as { act?: Act[] }).act ?? [])[0]?.face);

test('granny-loud: the deep breath before STOP is held in, the shout is a roar', () => {
  const i = script.phrases.findIndex((p) => /deep breath/.test(p.text));
  assert.ok(i > 0 && /STOP!/.test(script.phrases[i + 1].text), 'the fixture has the breath and the shout');
  assert.equal(script.phrases[i].actors[0].emotion, 'pride', 'the script asks pride');
  assert.ok(shoutsIn(script.phrases[i + 1], 'grandma'));
  const plan = autoplan(script, estimateWords(script), zones);
  assert.deepEqual(keyFace(plan, i, /^GrannyRose/), [BREATH_FACE], 'no sunglasses before the shout');
  assert.deepEqual(keyFace(plan, i + 1, /^GrannyRose/), ['roar']);
});

test('pride stays where no shout follows, and a face the script names wins', () => {
  const base = script.phrases.find((p) => /deep breath/.test(p.text))!;
  const calmAfter = { ...script.phrases.find((p) => /deep breath/.test(p.text))!, n: 2, text: 'She smiled at everyone.', actors: [{ ...base.actors[0], emotion: 'joy', face: undefined }] };
  const one: ScriptJson = { ...script, phrases: [base, calmAfter] };
  const plan = autoplan(one, estimateWords(one), zones);
  assert.deepEqual(keyFace(plan, 0, /^GrannyRose/), ['pride']);
  const named: ScriptJson = { ...script, phrases: [{ ...base, actors: [{ ...base.actors[0], face: 'smirk' }] }, script.phrases[script.phrases.findIndex((p) => /deep breath/.test(p.text)) + 1]] };
  const p2 = autoplan(named, estimateWords(named), zones);
  assert.deepEqual(keyFace(p2, 0, /^GrannyRose/), ['smirk'], 'the scripted face wins');
});
