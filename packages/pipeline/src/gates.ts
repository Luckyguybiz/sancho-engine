// The gates stage: every gate that can be computed from the plan and SceneState, in one report next to the build
// (requirements 2.7, 3.3, 3.4, 4.2, 4.5, 4.6, 5.1 to 5.7, 6.2). Library data is read here; the gates stay pure.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { GateFinding } from '@sancho/schema';
import { evaluate, shotLabel, PROP_KINDS, FX_TYPES } from '@sancho/core';
import { measure, judge, sampleTimes, loadWorld, worldMeasure, judgeWorld, phraseCastFindings, classOf, varietyFindings, motionGates, assetGates, planAudioGates, type FrameRules, type World, type AssetLibrary, type MotionStats } from '@sancho/gates';
import { loadWarehouseFaces, type Loaded } from './load.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;

const worlds = new Map<string, World>();
/** the place's parts as boxes (backends/studio/tools/world_boxes.py), cached per process */
export function loadWorldFor(place = 'hub-v003'): World {
  if (!worlds.has(place)) worlds.set(place, loadWorld(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(REPO, `packages/backends/studio/data/world-${place}.json.gz`))).toString())));
  return worlds.get(place)!;
}

export function loadAssetLibrary(L: Loaded): AssetLibrary {
  const root = L.root;
  const emo = readJson<{ calm: { face: string }; emotions: Record<string, { face: string }> }>(path.join(root, 'library/cast/emotions.json'));
  const emotions: Record<string, string> = { calm: emo.calm.face, ...Object.fromEntries(Object.entries(emo.emotions).map(([k, v]) => [k, v.face])) };
  const chars = readJson<{ characters: Record<string, { faces?: Record<string, string> }> }>(path.join(root, 'library/cast/characters.json')).characters;
  const extra = readJson<Record<string, { id: number }>>(path.join(root, 'orchestration/sancho-engine/tools/warehouse/faces-extra.json'));
  return {
    emotions, characterFaces: Object.fromEntries(Object.entries(chars).map(([k, v]) => [k, v.faces ?? {}])),
    faceIds: Object.fromEntries(Object.entries(extra).filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, v.id])),
    rigs: Object.keys(L.ctx.rigs), effects: FX_TYPES,
    props: [...PROP_KINDS, ...Object.entries(L.ctx.whProps ?? {}).filter(([, p]) => p.hold).map(([k]) => k)],
    unheld: Object.entries(L.ctx.whProps ?? {}).filter(([, p]) => !p.hold).map(([k]) => k),
    warehouseFaces: loadWarehouseFaces(root),
  };
}

/** sounds with a licence (library/audio/sources-catalog.json) and the music allowed by Nikita's decisions (CLAUDE.md) */
export function loadAudioCatalog(root: string): { sounds: string[]; music: string[] } {
  const src = readJson<{ assets: { id: string }[] }>(path.join(root, 'library/audio/sources-catalog.json'));
  return { sounds: src.assets.map((a) => a.id), music: ['numbers-temporex-loop18', 'distant-tension'] };
}

export interface GateReport {
  at: string; plan: string; pass: boolean;
  counts: Record<string, number>;   // findings per requirement
  findings: GateFinding[];
  motion: MotionStats;
  samples: number;
}

export function runGates(L: Loaded, o: { place?: string } = {}): GateReport {
  const { ctx } = L;
  const ep = ctx.episode, shots = ctx.resolved.shots;
  const F = L.rules.frame as unknown as FrameRules;
  const world = loadWorldFor(o.place);
  const findings: GateFinding[] = [];
  for (const e of ctx.resolved.errors) findings.push({ gate: 'plan', requirement: '2.7', severity: 'error', text: e });
  findings.push(...assetGates(ep, ctx.resolved, loadAssetLibrary(L)));
  const cat = loadAudioCatalog(L.root);
  const sfx = (L.plan as { sfx?: { id: string; t: number }[] }).sfx;
  findings.push(...planAudioGates({ music: ep.audio.music, sfx }, cat));
  let samples = 0;
  const assetErr = findings.some((f) => f.requirement === '4.2' && f.text.includes('тела'));
  if (!assetErr) {
    for (const s of shots) {
      const ms = [];
      for (const t of sampleTimes(s)) {
        const st = evaluate(ctx, t);
        samples++;
        findings.push(...judge(measure(st, s, ctx.rigs, ep.cast), s, F));
        const wm = worldMeasure(st, s, world, ctx.rigs, ep.cast);
        ms.push(wm);
        findings.push(...judgeWorld(wm, s));
      }
      findings.push(...phraseCastFindings(ms, s, ep.cast));
    }
  }
  // 5.3 variety: the class of every shot on its middle frame (size, people in the picture, angle)
  if (world && !assetErr) {
    const classes = ctx.resolved.shots.map((s) => {
      const st = evaluate(ctx, (s.t0 + s.t1) / 2);
      return classOf(st, measure(st, s, ctx.rigs, ep.cast), worldMeasure(st, s, world, ctx.rigs, ep.cast).seen ?? []);
    });
    findings.push(...varietyFindings(classes));
  }
  const motion = motionGates(ctx);
  findings.push(...motion.findings);
  const counts: Record<string, number> = {};
  for (const f of findings) {
    counts[f.requirement] = (counts[f.requirement] ?? 0) + 1;
    if (f.shot && ctx.resolved.shots[f.shot - 1]) f.plan = shotLabel(ctx.resolved.shots[f.shot - 1], f.shot - 1);
  }
  return { at: new Date().toISOString(), plan: ep.id, pass: !findings.some((f) => f.severity === 'error'), counts, findings, motion: motion.stats, samples };
}
