// The gates stage: every gate that can be computed from the plan and SceneState, in one report next to the build
// (requirements 2.7, 3.3, 3.4, 4.2, 4.5, 4.6, 5.1 to 5.7, 6.2). Library data is read here; the gates stay pure.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { GateFinding } from '@sancho/schema';
import { evaluate, shotLabel, captionBlocks, captionAt, PROP_KINDS, FX_TYPES, type CaptionBlock, type EvalContext } from '@sancho/core';
import { dataFile } from './data.ts';
import { measure, judge, sampleTimes, loadWorld, worldMeasure, judgeWorld, phraseCastFindings, intentFindings, classOf, varietyFindings, motionGates, assetGates, planAudioGates, type FrameRules, type World, type AssetLibrary, type MotionStats } from '@sancho/gates';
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
  const emo = readJson<{ calm: { face: string }; emotions: Record<string, { face: string }> }>(dataFile('emotions', root));
  const emotions: Record<string, string> = { calm: emo.calm.face, ...Object.fromEntries(Object.entries(emo.emotions).map(([k, v]) => [k, v.face])) };
  const chars = readJson<{ characters: Record<string, { faces?: Record<string, string> }> }>(dataFile('characters', root)).characters;
  const extra = readJson<Record<string, { id: number }>>(dataFile('facesExtra', root));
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
  const src = readJson<{ assets: { id: string }[] }>(dataFile('audioCatalog', root));
  return { sounds: src.assets.map((a) => a.id), music: ['numbers-temporex-loop18', 'distant-tension'] };
}

export interface GateReport {
  at: string; plan: string; pass: boolean;
  counts: Record<string, number>;   // findings per requirement
  findings: GateFinding[];
  motion: MotionStats;
  samples: number;
}

/** the build's report judges the frame every 1/30 s along the camera's whole path, plus the cut frames (coordinator
 *  15 Nov; the solver keeps its probes 0.35 s apart for speed) */
export const GATE_STEP = 1 / 30;

/** a head of a hero out of the zone is a stretch (coordinator, 15 Nov, B20): inside a shot it is an error when it lasts
 *  longer than `mid` seconds or goes further than `far` of the frame past the line; on the entry into a shot the cut must
 *  come onto a finished frame, so there it is an error past `entry` seconds; shorter or nearer it is a note */
export const HEAD_STRETCH = { mid: 0.2, far: 0.03, entry: 0.05 };

/** the same finding (requirement, severity and words without numbers) on consecutive probes of a shot is one finding of
 *  the stretch: its first text, «от a до b с, проб k»; with the shot's start, a head of a hero out of the zone is judged
 *  as a stretch (HEAD_STRETCH) */
export function mergeSpans<T extends GateFinding>(probes: (T & { t?: number })[], step = GATE_STEP, shotStart?: number): T[] {
  const key = (f: GateFinding) => `${f.shot}|${f.requirement}|${f.severity}|${f.text.replace(/[\d.,]+/g, '#')}`;
  const open = new Map<string, { f: T; a: number; b: number; k: number; over: number }>();
  const out: { f: T; a: number; b: number; k: number; over: number }[] = [];
  for (const p of [...probes].sort((x, y) => (x.t ?? 0) - (y.t ?? 0))) {
    const k = key(p), t = p.t ?? 0, cur = open.get(k);
    if (cur && t - cur.b <= step * 2.5 + 1e-9) { cur.b = t; cur.k++; cur.over = Math.max(cur.over, p.over ?? 0); continue; }
    const e = { f: p, a: t, b: t, k: 1, over: p.over ?? 0 };
    open.set(k, e); out.push(e);
  }
  const s2 = (x: number) => x.toFixed(2).replace('.', ',');
  return out.sort((x, y) => x.a - y.a).map((e) => {
    let f: T = e.k > 1 ? { ...e.f, text: `${e.f.text} (от ${s2(e.a)} до ${s2(e.b)} с, проб ${e.k})` } : e.f;
    if (shotStart !== undefined && f.requirement === '5.1' && f.severity === 'error' && e.f.over !== undefined) {
      const dur = e.b - e.a + step, entry = e.a - shotStart <= step + 0.06;
      const err = entry ? dur > HEAD_STRETCH.entry + 1e-9 : dur > HEAD_STRETCH.mid + 1e-9 || e.over > HEAD_STRETCH.far + 1e-9;
      if (!err) f = { ...f, severity: 'warning', text: `${f.text}: ${entry ? 'на входе в план' : 'внутри плана'} ${Math.round(dur * 1000)} мс, за линией ${Math.round(e.over * 1000) / 10}% кадра` };
    }
    return f;
  });
}

/** the captions of an episode as the finish lays them out (core, ADR 0011), kept per episode */
const captionsOf = new WeakMap<object, CaptionBlock[]>();
const CAPTION_FPS = 60;
/** the caption on the screen at clip time t as drawn, in frame shares, or null between the captions */
export function captionBoxAt(ctx: EvalContext, t: number): [number, number, number, number] | null {
  const ep = ctx.episode;
  let blocks = captionsOf.get(ep);
  if (!blocks) {
    const words = (ep.words ?? []).map((w) => ({ word: w.word, start: w.start - (ep.start ?? 0), end: w.end - (ep.start ?? 0) })).filter((w) => w.end > 0);
    blocks = captionBlocks(words, CAPTION_FPS, Math.ceil(((ep.end ?? 0) - (ep.start ?? 0)) * CAPTION_FPS) + 1);
    captionsOf.set(ep, blocks);
  }
  return captionAt(blocks, t, CAPTION_FPS)?.box ?? null;
}

export function runGates(L: Loaded, o: { place?: string; step?: number } = {}): GateReport {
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
      const fms = [];
      const probes: (GateFinding & { t?: number })[] = [];
      for (const t of sampleTimes(s, o.step ?? GATE_STEP, true)) {
        const st = evaluate(ctx, t);
        samples++;
        const fm = { ...measure(st, s, ctx.rigs, ep.cast), caption: captionBoxAt(ctx, t) };
        fms.push(fm);
        for (const f of judge(fm, s, F)) probes.push({ ...f, t });
        const wm = worldMeasure(st, s, world, ctx.rigs, ep.cast);
        ms.push(wm);
        for (const f of judgeWorld(wm, s)) probes.push({ ...f, t });
      }
      findings.push(...mergeSpans(probes, o.step ?? GATE_STEP, s.t0 + ((s.cam.whip_dur as number) ?? 0)));
      findings.push(...phraseCastFindings(ms, s, ep.cast), ...intentFindings(fms, ms, s));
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
