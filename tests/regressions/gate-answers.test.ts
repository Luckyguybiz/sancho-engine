// The known answers of the gates (coordinator, 15 Nov, rule B4 for the gates): the frames the coordinator decided on, by
// eye and in motion, as states. The gates let every accepted frame through and catch every refused one with its
// requirement; any change of a threshold goes through this set, and the set grows with each decision (tools/
// record-answers.ts). Now: draft v11 of granny-loud (1a-7 and 10-12 accepted, 8 and 9 refused for the children passing
// through Max and the desk) and the sheet v4 of 14 Nov (26 and 38 black frames, A22; 54, 57, 73 and 77 views from above
// on the top of the head, A23). The sheet v1 (A18) has no solved version left to draw its frames from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { ResolvedShot, SceneState } from '@sancho/schema';
import type { RigMetrics } from '@sancho/core';
import { measure, judge, worldMeasure, judgeWorld, type FrameRules } from '@sancho/gates';
import { loadWorldFor, SHOT_RULES_FILE } from '@sancho/pipeline';

const HERE = path.dirname(fileURLToPath(import.meta.url));
type Case = { id: string; verdict: 'accept' | 'reject'; why: string; requirement?: string; shot: ResolvedShot; states: SceneState[]; cast: Record<string, never>; rigs: Record<string, RigMetrics> };
const set = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(HERE, 'fixtures/gate-answers.json.gz'))).toString()) as { world: string; cases: Case[] };
const F = JSON.parse(fs.readFileSync(SHOT_RULES_FILE, 'utf8')).frame as FrameRules;
const world = loadWorldFor(set.world);
const errors = (c: Case) => c.states.flatMap((st) => [...judge(measure(st, c.shot, c.rigs, c.cast), c.shot, F), ...judgeWorld(worldMeasure(st, c.shot, world, c.rigs, c.cast), c.shot)])
  .filter((f) => f.severity === 'error').map((f) => `${f.requirement} ${f.text}`);

/** accepted frames the gates still refuse, waiting for the coordinator's word on the definitions (15 Nov: the caption by
 *  the word on the screen, a head at the edge as a stretch, the hero of 2b, the lines of 4.6 and 5.2) */
const WAITING: Record<string, string> = {
  'v11 принят 1a': 'голова на одном кадре у края перед рывком', 'v11 принят 7': 'голова на первом кадре после склейки',
  'v11 принят 6b': 'голова у края первые 0,17 с; 4.6 на 0,36 при 0,35', 'v11 принят 10': 'прыжок: голова в верхней полосе 0,27 с; 19% при 20%',
  'v11 принят 1b': 'лицо Jogger «под титром» по полосе, а не по слову', 'v11 принят 2b': 'Schoolgirl: героиня по плану или ориентир',
};

for (const c of set.cases) {
  test(`${c.id}: ${c.verdict === 'accept' ? 'принят' : `отказ ${c.requirement ?? ''}`} (${c.why})`, { todo: WAITING[c.id] }, () => {
    const e = errors(c);
    if (c.verdict === 'accept') assert.deepEqual(e, [], 'принятый кадр ворота пропускают');
    else assert.ok(e.some((x) => !c.requirement || x.startsWith(c.requirement)), `отказанный ловится по ${c.requirement}: ${e.join('; ') || 'чисто'}`);
  });
}
