// Script -> Episode: a script written for the engine (production/scripts-*/<slug>/script.json) through the autoplan into
// the same Loaded shape a SHOTS plan gives, so bake, gates and build work on it unchanged. Words come from the voice map
// when the voice exists (voice/voice-map.json next to the script), else they are estimated from the script (preview,
// no voice credits spent). The plan and the reports are written to <script folder>/engine/.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GateFinding, Word } from '@sancho/schema';
import { autoplan, estimateWords, importShots, resolveEpisode, wordsFromVoiceMap, evaluate, type Rules, type ScriptJson, type ZoneInfo, type EvalContext, type VoiceMap, type ShotsJson } from '@sancho/core';
import { dataFile, SHOT_RULES_FILE, REF_LIBRARY } from './data.ts';
import { libraryDir } from '@sancho/assets/library-dir';
import { withEngineRules } from './engine-rules.ts';
import { scriptGates, voiceGates, voiceSettingsGates, similarityGates, rigFor, VOICE_RULES, type Catalogs, type RefTranscript, type FrameRules, type VoiceSettings } from '@sancho/gates';
import { loadConfig, loadPoses, loadRigs, loadWhProps, type Loaded } from './load.ts';
import { loadAudioCatalog, loadWorldFor } from './gates.ts';
import { readSolved } from './solve.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;

export interface ScriptLoaded extends Loaded { script: ScriptJson & { voice?: string; rate?: number }; staged: ScriptJson; scriptPath: string; outDir: string; estimated: boolean; variant: string | null; suffix: string }

/**
 * A script's id with its plan variant: "<scripts folder>/<slug>" is the autoplan, "<scripts folder>/<slug>:director"
 * the director's plan (engine/plan-director.json, made by `sancho plan-init ID:director` from the autoplan and edited
 * by hand). Every output of a variant carries its name (solved-director/, gates-director.json, stills-director/,
 * build-director/).
 */
export function parseScriptId(id: string): { base: string; variant: string | null; suffix: string } {
  const m = /^(.*?):([a-z][a-z0-9-]*)$/.exec(id);
  return m ? { base: m[1], variant: m[2], suffix: `-${m[2]}` } : { base: id, variant: null, suffix: '' };
}

/** id: "<scripts folder>/<slug>[:variant]" under production, or a path to script.json */
export function scriptPathOf(id: string, cfg = loadConfig()): string {
  id = parseScriptId(id).base;
  if (id.endsWith('.json') && fs.existsSync(id)) return path.resolve(id);
  const p = path.join(cfg.projectRoot, cfg.productionDir, id, 'script.json');
  if (!fs.existsSync(p)) throw new Error(`сценария ${id} нет: ${p}`);
  return p;
}

export function loadZones(place = 'hub-v003'): Record<string, ZoneInfo> {
  return readJson(path.join(REPO, `packages/backends/studio/data/zones-${place}.json`));
}

export interface StagingOverride { move?: string | null; act?: string; pose?: string; emotion?: string; world?: [number, number]; yaw?: number; standOn?: number; sitOn?: number }
export type StagingOverrides = Record<string, Record<string, StagingOverride>>;

/** the voice of the episode: the paced take of engine/voice-ep (voice-pace), else a voice map next to the script */
function voiceOf(dir: string): { map: string; wav: string | null } | null {
  const paced = path.join(dir, 'engine', 'voice-ep', 'paced');
  if (fs.existsSync(path.join(paced, 'voice-map-paced.json'))) return { map: path.join(paced, 'voice-map-paced.json'), wav: path.join(paced, 'voice-paced.wav') };
  const vm = path.join(dir, 'voice', 'voice-map.json');
  return fs.existsSync(vm) ? { map: vm, wav: null } : null;
}

export function loadScriptEpisode(id: string, cfg = loadConfig()): ScriptLoaded {
  const root = cfg.projectRoot;
  const { variant, suffix } = parseScriptId(id);
  const scriptPath = scriptPathOf(id, cfg);
  const dir = path.dirname(scriptPath);
  const script = readJson<ScriptLoaded['script']>(scriptPath);
  const outDir = path.join(dir, 'engine');
  fs.mkdirSync(outDir, { recursive: true });
  if (variant) return loadVariant(id, variant, suffix, cfg, script, scriptPath, outDir);
  // staging actions approved without changing the text (engine/staging-overrides.json): the script file stays as written
  const ovFile = path.join(outDir, 'staging-overrides.json');
  const overrides: StagingOverrides = fs.existsSync(ovFile) ? readJson(ovFile) : {};
  const staged = structuredClone(script);
  for (const [n, byActor] of Object.entries(overrides)) {
    if (n.startsWith('_')) continue;
    const ph = staged.phrases.find((p) => p.n === Number(n));
    for (const [name, o] of Object.entries(byActor)) {
      const a = ph?.actors.find((x) => (x.name ?? x.role) === name);
      if (!a) throw new Error(`staging-overrides: phrase ${n} has no actor ${name}`);
      if (o.move !== undefined) a.move = o.move;
      if (o.act) a.act = o.act;
      if (o.pose) a.pose = o.pose;
      if (o.emotion) a.emotion = o.emotion;
      if (o.world) delete a.mark; // placed by world position below
    }
  }
  const voice = voiceOf(dir);
  const estimated = !voice;
  const words: Word[] = estimated ? estimateWords(script, script.rate ?? 2.8) : wordsFromVoiceMap(readJson<VoiceMap>(voice!.map));
  const zones = loadZones();
  const plan = autoplan(staged, words, zones, { voiceMap: voice ? path.relative(outDir, voice.map) : '', voice: voice?.wav ? path.relative(outDir, voice.wav) : undefined });
  // world positions of the overrides: place relative to the shot's zone centre (autoplan puts the shot there, yaw 0)
  for (const [n, byActor] of Object.entries(overrides)) {
    if (n.startsWith('_')) continue;
    const shot = plan.shots[Number(n) - 1];
    const ph = staged.phrases[Number(n) - 1];
    const z = zones[ph.zone];
    const c = z.marks.center?.pos ?? (z.origin as number[]);
    const floor = z.floor ?? c[1] ?? 0;
    for (const [name, o] of Object.entries(byActor)) {
      if (!o.world) continue;
      const base = name.replace(/[^A-Za-z0-9]/g, '');
      const key = Object.keys(shot.actors).find((k) => k === base || k === `${base}Giant` || k === `${base}Tiny`);
      if (!key) throw new Error(`staging-overrides: shot ${n} has no actor ${name}`);
      const dy = o.standOn !== undefined ? o.standOn - floor : 0;
      shot.actors[key].place = [+(o.world[0] - c[0]).toFixed(3), +(o.world[1] - c[2]).toFixed(3), o.yaw ?? 0, +dy.toFixed(3)];
    }
  }
  const planPath = path.join(outDir, 'plan-auto.json');
  const rules = withEngineRules(readJson<Rules>(SHOT_RULES_FILE));
  const episode = importShots(plan, words, path.relative(path.join(root, cfg.productionDir), dir), planPath);
  const resolved = resolveEpisode(episode, rules);
  const F = rules.frame;
  const ctx: EvalContext = { episode, resolved, poses: loadPoses(root), rigs: loadRigs(), whProps: loadWhProps(),
    frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min, caption_band: (F as { caption_band?: number[] }).caption_band } };
  // sitOn: the actor's hips rest on the surface (the torso bottom at that height in the middle of the shot)
  for (const [n, byActor] of Object.entries(overrides)) {
    if (n.startsWith('_')) continue;
    const s = resolved.shots[Number(n) - 1];
    for (const [name, o] of Object.entries(byActor)) {
      if (o.sitOn === undefined) continue;
      const base = name.replace(/[^A-Za-z0-9]/g, '');
      const key = Object.keys(s.actors).find((k) => k === base || k === `${base}Giant` || k === `${base}Tiny`)!;
      for (let it = 0; it < 3; it++) {
        const st = evaluate(ctx, (s.t0 + s.t1) / 2);
        const T = st.actors.find((a) => a.id === key)!.parts!.Torso as unknown as number[];
        const k = rigFor(episode.cast, ctx.rigs, key).k;
        const bottom = T[1] - Math.abs(T[7]) * k - Math.abs(T[6]) * k - Math.abs(T[8]) * k / 2;
        const pl = s.actors[key].place ?? [0, 0, 0];
        s.actors[key].place = [pl[0], pl[1], pl[2] ?? 0, +(((pl[3] ?? 0) + o.sitOn - bottom)).toFixed(3)];
      }
    }
  }
  fs.writeFileSync(planPath, JSON.stringify(plan, null, 1));
  // loading solves nothing: the solved version of these inputs is read back if `sancho solve` wrote it
  const solveDir = path.join(outDir, 'solved');
  const solved = readSolved(ctx, rules.frame as unknown as FrameRules, solveDir);
  return { ctx, planPath, plan, words, rules, root, script, staged, scriptPath, outDir, estimated, variant: null, suffix: '', solveDir, solved, staging: solved?.staging, cameras: solved?.cameras, heroes: solved?.heroes, anchors: solved?.anchors };
}

const contextOf = (root: string, episode: ReturnType<typeof importShots>, rules: Rules): EvalContext => {
  const F = rules.frame;
  return { episode, resolved: resolveEpisode(episode, rules), poses: loadPoses(root), rigs: loadRigs(), whProps: loadWhProps(),
    frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min, caption_band: (F as { caption_band?: number[] }).caption_band } };
};

/** a plan variant of a script (engine/plan-<variant>.json): read as written, no autoplan and no staging overrides */
function loadVariant(id: string, variant: string, suffix: string, cfg: ReturnType<typeof loadConfig>, script: ScriptLoaded['script'], scriptPath: string, outDir: string): ScriptLoaded {
  const root = cfg.projectRoot;
  const planPath = path.join(outDir, `plan-${variant}.json`);
  if (!fs.existsSync(planPath)) throw new Error(`плана ${variant} нет: ${planPath} (создать из автоплана: sancho plan-init ${id})`);
  const plan = readJson<ShotsJson>(planPath);
  const estimated = !plan.voice_map;
  const words: Word[] = estimated ? estimateWords(script, script.rate ?? 2.8) : wordsFromVoiceMap(readJson<VoiceMap>(path.resolve(outDir, plan.voice_map)));
  const rules = withEngineRules(readJson<Rules>(SHOT_RULES_FILE));
  const episode = importShots(plan, words, `${path.relative(path.join(root, cfg.productionDir), path.dirname(scriptPath))}:${variant}`, planPath);
  const ctx = contextOf(root, episode, rules);
  const solveDir = path.join(outDir, `solved${suffix}`);
  const solved = readSolved(ctx, rules.frame as unknown as FrameRules, solveDir);
  return { ctx, planPath, plan, words, rules, root, script, staged: script, scriptPath, outDir, estimated, variant, suffix, solveDir, solved, staging: solved?.staging, cameras: solved?.cameras, heroes: solved?.heroes, anchors: solved?.anchors };
}

/**
 * Start a plan variant from the autoplan (with the staging overrides applied): engine/plan-<variant>.json, the shots as the
 * autoplan wrote them, to be edited by hand. An existing variant is never overwritten unless asked.
 */
export function initVariantPlan(id: string, o: { force?: boolean } = {}, cfg = loadConfig()): string {
  const { base, variant } = parseScriptId(id);
  if (!variant) throw new Error(`нужно имя варианта: ${id}:director`);
  const auto = loadScriptEpisode(base, cfg);
  const out = path.join(auto.outDir, `plan-${variant}.json`);
  if (fs.existsSync(out) && !o.force) throw new Error(`${out} уже есть (перезаписать: --force)`);
  const plan = { ...auto.plan, _doc: `plan "${variant}" of ${base}, started from the autoplan on ${new Date().toISOString().slice(0, 10)}; edited by hand (docs/PLAN_FIELDS.md)` };
  fs.writeFileSync(`${out}.tmp-${process.pid}`, JSON.stringify(plan, null, 1));
  fs.renameSync(`${out}.tmp-${process.pid}`, out);
  return out;
}

/** what the warehouse has, for the script gate 2.7 (library/warehouse/catalog.json, the engine's poses, the audio catalog) */
export function loadCatalogs(root: string): Catalogs {
  const c = readJson<Record<string, { id: string }[]>>(dataFile('warehouseCatalog', root));
  const ids = (k: string) => (c[k] ?? []).map((x) => x.id);
  const marks = Object.fromEntries(Object.entries(loadZones()).map(([z, v]) => [z, Object.keys(v.marks)]));
  return { zones: ids('zones'), roles: ids('roles'), poses: Object.keys(loadPoses(root)), props: ids('props'), effects: [...ids('effects'), 'sparkles'], marks, ...loadAudioCatalog(root) };
}

/** the transcripts of the reference videos (gates/tools/ref_transcripts.py): the asset library's first (refs/transcripts),
 *  else .cache/refs of a source tree (audit K-4: the installed program had none and 2.5 went silent) */
export function loadRefTranscripts(): RefTranscript[] {
  for (const d of [path.join(libraryDir(), REF_LIBRARY.transcripts), path.join(REPO, '.cache/refs')]) {
    if (!fs.existsSync(d)) continue;
    const files = fs.readdirSync(d).filter((f) => f.endsWith('.json')).sort();
    if (files.length) return files.map((f) => readJson<RefTranscript>(path.join(d, f)));
  }
  return [];
}

/** no transcripts of the reference videos: the originality check 2.5 cannot run; a release is refused, a draft noted */
export function transcriptsFinding(release: boolean): GateFinding {
  return { gate: 'script', requirement: '2.5', severity: release ? 'error' : 'warning', text: `нет транскриптов образцов (ни ${REF_LIBRARY.transcripts} в библиотеке ассетов, ни .cache/refs): оригинальность 2.5 не проверена${release ? ', выпуск без неё не делается' : ''}` };
}

export interface LockedScript { file: string; sha256: string; phrases: { n: number; text: string }[]; text: string }

/** the approved text: the newest script-locked-v*.md next to the script, checked against its .sha256 (the only source of
 *  the voice text, coordinator 14 Nov); null when there is none or the file does not match its sum */
export function loadLocked(dir: string): LockedScript | { error: string } | null {
  const files = fs.readdirSync(dir).filter((f) => /^script-locked-v\d+\.md$/.test(f)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  const file = files[files.length - 1];
  if (!file) return null;
  const body = fs.readFileSync(path.join(dir, file));
  const sha256 = crypto.createHash('sha256').update(body).digest('hex');
  const sumFile = path.join(dir, file.replace(/\.md$/, '.sha256'));
  const want = fs.existsSync(sumFile) ? fs.readFileSync(sumFile, 'utf8').trim().split(/\s+/)[0] : null;
  if (want !== sha256) return { error: `${file}: сумма ${sha256.slice(0, 12)} не совпадает с ${want ? want.slice(0, 12) : 'отсутствующим .sha256'}` };
  const phrases = body.toString('utf8').split('\n').map((l) => /^(\d+)\.\s+(.+)$/.exec(l.trim())).filter(Boolean).map((m) => ({ n: Number(m![1]), text: m![2].trim() }));
  return { file, sha256, phrases, text: phrases.map((p) => p.text).join(' ') };
}

/** gates of the script stage (2.1 to 2.8) and of the voice request (3.1: the locked text as it would be sent, against the
 *  phrases of script.json the plan is built from) */
export function scriptStageGates(S: ScriptLoaded, o: { release?: boolean } = {}): { findings: GateFinding[]; voiceText: string; refs: number; locked: LockedScript | null } {
  const findings = scriptGates(S.staged, loadCatalogs(S.root)); // with the approved staging actions
  const lk = loadLocked(path.dirname(S.scriptPath));
  const locked = lk && 'text' in lk ? lk : null;
  if (!lk) findings.push({ gate: 'voice', requirement: '3.1', severity: 'error', text: 'нет утверждённого текста (script-locked-v*.md с .sha256): озвучку не запускать' });
  else if ('error' in lk) findings.push({ gate: 'voice', requirement: '3.1', severity: 'error', text: lk.error });
  const voiceText = locked ? locked.text : '';
  if (locked) {
    if (locked.phrases.length !== S.script.phrases.length) findings.push({ gate: 'voice', requirement: '3.1', severity: 'error', text: `фраз в утверждённом тексте ${locked.phrases.length}, в script.json ${S.script.phrases.length}` });
    findings.push(...voiceGates({ text: voiceText, voiceId: VOICE_RULES.voiceId, settings: { stability: VOICE_RULES.stability, similarity_boost: VOICE_RULES.similarity, speed: VOICE_RULES.speed } }, S.script));
  }
  // the settings the take was made with (the voice report of engine/voice-ep), against the episode's own (script.json
  // voice_settings) and the channel rule; Nikita's word on a departure is script.json voice_word
  const report = path.join(path.dirname(S.scriptPath), 'engine', 'voice-ep', 'VOICE-REPORT.json');
  const take = fs.existsSync(report) ? ((JSON.parse(fs.readFileSync(report, 'utf8')) as { voice?: { settings?: VoiceSettings } }).voice?.settings ?? null) : null;
  const doc = S.script as { voice_settings?: VoiceSettings; voice_word?: { by?: string; at?: string } };
  findings.push(...voiceSettingsGates(take, doc.voice_settings ?? null, { word: !!doc.voice_word?.by }));
  const refs = loadRefTranscripts();
  if (refs.length) findings.push(...similarityGates(S.script, refs).findings);
  else findings.push(transcriptsFinding(!!o.release));
  return { findings, voiceText, refs: refs.length, locked };
}
