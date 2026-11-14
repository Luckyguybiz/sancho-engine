// Script -> Episode: a script written for the engine (production/scripts-*/<slug>/script.json) through the autoplan into
// the same Loaded shape a SHOTS plan gives, so bake, gates and build work on it unchanged. Words come from the voice map
// when the voice exists (voice/voice-map.json next to the script), else they are estimated from the script (preview,
// no voice credits spent). The plan and the reports are written to <script folder>/engine/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GateFinding, Word } from '@sancho/schema';
import { autoplan, estimateWords, importShots, resolveEpisode, wordsFromVoiceMap, type Rules, type ScriptJson, type ZoneInfo, type EvalContext, type VoiceMap } from '@sancho/core';
import { scriptGates, voiceGates, similarityGates, VOICE_RULES, type Catalogs, type RefTranscript } from '@sancho/gates';
import { loadConfig, loadPoses, loadRigs, loadWhProps, type Loaded } from './load.ts';
import { loadAudioCatalog, loadWorldFor } from './gates.ts';
import { solveStaging } from './staging.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;

export interface ScriptLoaded extends Loaded { script: ScriptJson & { voice?: string; rate?: number }; scriptPath: string; outDir: string; estimated: boolean }

/** id: "<scripts folder>/<slug>" under production, or a path to script.json */
export function scriptPathOf(id: string, cfg = loadConfig()): string {
  if (id.endsWith('.json') && fs.existsSync(id)) return path.resolve(id);
  const p = path.join(cfg.projectRoot, cfg.productionDir, id, 'script.json');
  if (!fs.existsSync(p)) throw new Error(`сценария ${id} нет: ${p}`);
  return p;
}

export function loadZones(place = 'hub-v003'): Record<string, ZoneInfo> {
  return readJson(path.join(REPO, `packages/backends/studio/data/zones-${place}.json`));
}

export function loadScriptEpisode(id: string, cfg = loadConfig()): ScriptLoaded {
  const root = cfg.projectRoot;
  const scriptPath = scriptPathOf(id, cfg);
  const dir = path.dirname(scriptPath);
  const script = readJson<ScriptLoaded['script']>(scriptPath);
  const vm = path.join(dir, 'voice', 'voice-map.json');
  const estimated = !fs.existsSync(vm);
  const words: Word[] = estimated ? estimateWords(script, script.rate ?? 2.8) : wordsFromVoiceMap(readJson<VoiceMap>(vm));
  const plan = autoplan(script, words, loadZones(), { voiceMap: estimated ? '' : path.relative(path.join(dir, 'engine'), vm) });
  const outDir = path.join(dir, 'engine');
  fs.mkdirSync(outDir, { recursive: true });
  const planPath = path.join(outDir, 'plan-auto.json');
  fs.writeFileSync(planPath, JSON.stringify(plan, null, 1));
  const rules = readJson<Rules>(path.join(root, 'orchestration/sancho-engine/tools/shots/rules.json'));
  const episode = importShots(plan, words, path.relative(path.join(root, cfg.productionDir), dir), planPath);
  const resolved = resolveEpisode(episode, rules);
  const F = rules.frame;
  const ctx: EvalContext = { episode, resolved, poses: loadPoses(root), rigs: loadRigs(), whProps: loadWhProps(),
    frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
  const staging = solveStaging(ctx, loadWorldFor());
  return { ctx, planPath, plan, words, rules, root, script, scriptPath, outDir, estimated, staging };
}

/** what the warehouse has, for the script gate 2.7 (library/warehouse/catalog.json, the engine's poses, the audio catalog) */
export function loadCatalogs(root: string): Catalogs {
  const c = readJson<Record<string, { id: string }[]>>(path.join(root, 'library/warehouse/catalog.json'));
  const ids = (k: string) => (c[k] ?? []).map((x) => x.id);
  return { zones: ids('zones'), roles: ids('roles'), poses: Object.keys(loadPoses(root)), props: ids('props'), effects: [...ids('effects'), 'sparkles'], ...loadAudioCatalog(root) };
}

/** reference transcripts made by gates/tools/ref_transcripts.py, if any */
export function loadRefTranscripts(): RefTranscript[] {
  const d = path.join(REPO, '.cache/refs');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => readJson<RefTranscript>(path.join(d, f)));
}

/** gates of the script stage (2.1 to 2.8) and of the voice request (3.1: the script's voice text as it would be sent) */
export function scriptStageGates(S: ScriptLoaded): { findings: GateFinding[]; voiceText: string; refs: number } {
  const findings = scriptGates(S.script, loadCatalogs(S.root));
  const voiceText = S.script.voice ?? S.script.phrases.map((p) => p.text).join(' ');
  findings.push(...voiceGates({ text: voiceText, voiceId: VOICE_RULES.voiceId, settings: { stability: VOICE_RULES.stability, similarity_boost: VOICE_RULES.similarity, speed: VOICE_RULES.speed } }, S.script));
  const refs = loadRefTranscripts();
  if (refs.length) findings.push(...similarityGates(S.script, refs).findings);
  return { findings, voiceText, refs: refs.length };
}
