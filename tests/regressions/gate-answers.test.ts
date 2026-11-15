// The known answers of the gates (coordinator, 15 Nov, rule B4 for the gates): the frames the coordinator decided on, by
// eye and in motion, as states. The gates let every accepted frame through and catch every refused one with its
// requirement; any change of a threshold goes through this set, and the set grows with each decision (tools/
// record-answers.ts). Now: draft v11 of granny-loud (1a-7 and 10-12 accepted, 8 and 9 refused for the children passing
// through Max and the desk) and the sheet v4 of 14 Nov (26 and 38 black frames, A22; 54, 57, 73 and 77 views from above
// on the top of the head, A23). The sheet v1 (A18) has no solved version left to draw its frames from. The frames of v11
// are the probes of the report (every 1/30 s and the punch cuts), with the captions as drawn (ADR 0011); in 2b Schoolgirl
// is the scale reference, not a hero (the coordinator's word, cam.scale_ref in the recorded plan). The solved version
// v11 was drawn from is pruned: these frames are a solve of its code and plan without the wall-clock fuse (the same on
// any machine); a fuse under load moved v11's camera by up to 0.15 studs (K-3). From now a build keeps its solved
// version beside each draft (<draft>.solved.json) for the exact frames.
// Since the experiment director-solved (15 Nov): the five frames the director killed in its sheet (22 the bus not in the
// frame, 18a and 4a the partner behind the hero, 4a and 46 a size wider than wished, 50 an empty bottom), the sheet v2 of
// mom-shrinks (34: the tiny Linda behind Rick, wider than wished; 4, 5, 7 and 8 accepted: the tiny mayor and Duke read by
// a part of the schoolgirl's and the boy's body) and its full draft v1 (56 the lens in the kitchen wall, 61 to 63 the
// heroes at 3% of the frame under «Mom, wanna play?»). The intent the director wrote after a frame was decided (cam.with,
// cam.things, the part of the scale reference, the label of the size) is put on the recorded plan, not on its frames.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { ResolvedShot, SceneState } from '@sancho/schema';
import { captionBlocks, captionAt, type RigMetrics, type CapWord } from '@sancho/core';
import { measure, judge, worldMeasure, judgeWorld, intentFindings, type FrameRules } from '@sancho/gates';
import { loadWorldFor, mergeSpans, SHOT_RULES_FILE, GATE_STEP } from '@sancho/pipeline';

const HERE = path.dirname(fileURLToPath(import.meta.url));
type Case = { id: string; verdict: 'accept' | 'reject'; why: string; requirement?: string; times?: 'report' | 'stills'; shot: ResolvedShot; states: SceneState[]; cast: Record<string, never>; rigs: Record<string, RigMetrics>; words?: CapWord[] };
const set = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(HERE, 'fixtures/gate-answers.json.gz'))).toString()) as { world: string; cases: Case[] };
const F = JSON.parse(fs.readFileSync(SHOT_RULES_FILE, 'utf8')).frame as FrameRules;
const world = loadWorldFor(set.world);
/** the errors of a case as the build's report judges them: the probes of the whole path merged into stretches (a head out
 *  of the zone judged as one, B20); a sheet's frames each on its own */
const errors = (c: Case) => {
  // the captions as drawn from the case's words (ADR 0011); a case without words is judged with the band of the rules
  const blocks = c.words ? captionBlocks(c.words, 60, Math.ceil((c.shot.t1 + 2) * 60)) : null;
  const caption = (t: number) => (blocks ? captionAt(blocks, t, 60)?.box ?? null : undefined);
  const fms = c.states.map((st) => ({ ...measure(st, c.shot, c.rigs, c.cast), caption: caption(st.t) }));
  const wms = c.states.map((st) => worldMeasure(st, c.shot, world, c.rigs, c.cast));
  const probes = c.states.flatMap((st, i) => [...judge(fms[i], c.shot, F), ...judgeWorld(wms[i], c.shot)].map((f) => ({ ...f, t: st.t })));
  // the intent of the plan over the whole shot: the size by wish.size, the things of the phrase (cam.things)
  const fs = [...(c.times === 'stills' ? probes : mergeSpans(probes, GATE_STEP, c.shot.t0 + ((c.shot.cam.whip_dur as number) ?? 0))), ...intentFindings(fms, wms, c.shot)];
  return fs.filter((f) => f.severity === 'error').map((f) => `${f.requirement} ${f.text}`);
};

/** accepted frames the gates refuse by the definitions the coordinator set (15 Nov): what is to be fixed, and where */
const WAITING: Record<string, string> = {
  'v11 принят 6b': 'камера доводит кадр первые 0,17 с плана: доводка слоя должна кончаться до склейки (слой камеры) или постановщик',
  'v11 принят 10': 'прыжок Макса: голова в верхней полосе дольше 0,2 с (постановщик)',
  'mom лист v2 принят 7': 'у объектива City.Part 31% кадра при пределе 25% (5.6, A28): принят глазами, ждёт решения координатора о пределе',
  'director-solved отказ 50': 'низ кадра пустой: правило «герой вверху, внизу земля» отказывает и принятые 7 и 8 mom-shrinks, ждёт определения координатора',
  'v11 принят 2b': 'ориентир Schoolgirl виден на 53% в конце плана и без ступней в кадре (4.5 по земле не встаёт, на экране 1,31): ждёт решения координатора',
};

for (const c of set.cases) {
  test(`${c.id}: ${c.verdict === 'accept' ? 'принят' : `отказ ${c.requirement ?? ''}`} (${c.why})`, { todo: WAITING[c.id] }, () => {
    const e = errors(c);
    if (c.verdict === 'accept') assert.deepEqual(e, [], 'принятый кадр ворота пропускают');
    else assert.ok(e.some((x) => !c.requirement || x.startsWith(c.requirement)), `отказанный ловится по ${c.requirement}: ${e.join('; ') || 'чисто'}`);
  });
}
