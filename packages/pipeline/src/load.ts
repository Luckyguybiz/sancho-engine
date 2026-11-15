// Reads what the pure core needs from the production folder: a plan (SHOTS.json today), its voice map, the shot rules,
// the pose library, the body metrics of the warehouse cast. Paths come from the config, no system-specific commands.
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fileURLToPath } from 'node:url';
import type { Word } from '@sancho/schema';
import { isPackaged, workspaceDir } from '@sancho/platform';
import { importShots, resolveEpisode, wordsFromVoiceMap, type Rules, type ShotsJson, type PoseLibrary, type RigMetrics, type EvalContext, type VoiceMap, type WarehouseProp } from '@sancho/core';
import { dataFile, SHOT_RULES_FILE } from './data.ts';
import { withEngineRules } from './engine-rules.ts';

import type { StagingMove } from './staging.ts';
import type { CameraChoice } from './camera.ts';
import { readSolved, type HeroChange, type SolvedVersion } from './solve.ts';
import type { FrameRules } from '@sancho/gates';
import { loadWorldFor } from './gates.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export interface Config { projectRoot: string; productionDir: string; libraryDir: string; referenceVideo: string; appPort: number; studio?: { url: string; tokenFile: string } }

/** the working folder of the operation running now (runOperation with ctx.root): the window chose it */
const workspaceRoot = new AsyncLocalStorage<string>();
/**
 * Run fn on a working folder: its episodes in <root>/episodes, as the installed program keeps them (desktop, 15 Nov: the
 * window writes only into the folder it chose, in the source tree too). Per call chain, so two operations of the window
 * on two folders do not see each other's.
 */
export function inWorkspace<T>(root: string, fn: () => T): T {
  return workspaceRoot.run(path.resolve(root), fn);
}

export function loadConfig(): Config {
  const ws = workspaceRoot.getStore();
  if (ws) {
    const base = isPackaged() ? null : configFile();
    return { projectRoot: ws, productionDir: 'episodes', libraryDir: process.env.SANCHO_LIBRARY ?? base?.libraryDir ?? '', referenceVideo: base?.referenceVideo ?? '', appPort: 0 };
  }
  // the installed program has no config file: its episodes live in the working folder the user chose (<workspace>/episodes,
  // the same layout as production/), the library comes through SANCHO_LIBRARY
  if (isPackaged()) return { projectRoot: workspaceDir(), productionDir: 'episodes', libraryDir: process.env.SANCHO_LIBRARY ?? '', referenceVideo: '', appPort: 0 };
  const c = configFile();
  if (!c) throw new Error('нет config.json');
  return c;
}
function configFile(): Config | null {
  for (const f of ['config.local.json', 'config.json', 'config.example.json']) {
    const p = path.join(REPO, f);
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  return null;
}

const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;

export interface Loaded { ctx: EvalContext; planPath: string; plan: ShotsJson; words: Word[]; rules: Rules; root: string; solveDir: string; solved: SolvedVersion | null; staging?: StagingMove[]; cameras?: CameraChoice[]; heroes?: HeroChange[]; anchors?: { shot: number; anchor: string }[] }

/** id: "<episode>/<plan stem>" (production/<episode>/shots/<stem>.json) or a path to a SHOTS file */
export function planPathOf(id: string, cfg = loadConfig()): string {
  if (id.endsWith('.json') && fs.existsSync(id)) return path.resolve(id);
  const [ep, stem] = id.split('/');
  const p = path.join(cfg.projectRoot, cfg.productionDir, ep, 'shots', `${stem}.json`);
  if (!fs.existsSync(p)) throw new Error(`плана ${id} нет: ${p}`);
  return p;
}

export function loadPoses(root: string): PoseLibrary {
  // warehouse poses (staging-lib/poses/poses.json) plus the engine's own (staging-lib/poses.json win on a clash), as shots.py
  const strip = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));
  return { ...strip(readJson(dataFile('poses', root))), ...strip(readJson(dataFile('enginePoses', root))) } as PoseLibrary;
}

export function loadRigs(): Record<string, RigMetrics> {
  return readJson<{ actors: Record<string, RigMetrics> }>(path.join(REPO, 'packages/backends/studio/data/rigs-hub-v003.json')).actors;
}

/** warehouse props of the hub (ServerStorage.WH.Props), measured by backends/studio/tools/prop_metrics.py */
export function loadWhProps(): Record<string, WarehouseProp> {
  return readJson<{ props: Record<string, WarehouseProp> }>(path.join(REPO, 'packages/backends/studio/data/props-hub-v003.json')).props;
}

/** where the solved versions of an episode live: next to its engine output */
export function solveDirOf(id: string, cfg: ReturnType<typeof loadConfig>, planPath: string): string {
  if (id.endsWith('.json')) return path.join(path.dirname(planPath), 'solved');
  const [ep, plan] = id.split('/');
  return path.join(cfg.projectRoot, cfg.productionDir, ep, 'engine', plan ?? '', 'solved');
}

export function loadEpisode(id: string, cfg = loadConfig(), o: { solve?: boolean } = {}): Loaded {
  const root = cfg.projectRoot;
  const planPath = planPathOf(id, cfg);
  const plan = readJson<ShotsJson>(planPath);
  const base = path.basename(path.dirname(planPath)) === 'build' ? path.dirname(path.dirname(planPath)) : path.dirname(planPath);
  const words = wordsFromVoiceMap(readJson<VoiceMap>(path.resolve(base, plan.voice_map)));
  const rules = withEngineRules(readJson<Rules>(SHOT_RULES_FILE));
  const pid = id.endsWith('.json') ? path.relative(path.join(root, cfg.productionDir), planPath).replace('/shots/', '/').replace(/\.json$/, '') : id;
  const episode = importShots(plan, words, pid, planPath);
  const resolved = resolveEpisode(episode, rules);
  const F = rules.frame;
  const ctx: EvalContext = { episode, resolved, poses: loadPoses(root), rigs: loadRigs(), whProps: loadWhProps(),
    frame: { top: F.safe.top, right: F.safe.right, left: F.safe.left, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min, caption_band: (F as { caption_band?: number[] }).caption_band } };
  // loading solves nothing (coordinator, 14 Nov): the solved version of these inputs is read back when `sancho solve` (or a
  // build) wrote it; otherwise the shots stay as the rules resolved them and L.solved is null
  const solveDir = solveDirOf(id, cfg, planPath);
  const solved = o.solve === false ? null : readSolved(ctx, rules.frame as unknown as FrameRules, solveDir);
  return { ctx, planPath, plan, words, rules, root, solveDir, solved, staging: solved?.staging, cameras: solved?.cameras, heroes: solved?.heroes, anchors: solved?.anchors };
}

export interface FaceRef { key: string; id: number; kind: string }

/** faces of the warehouse catalog (library/warehouse/catalog.json): face id -> catalog asset id */
export function loadWarehouseFaces(root: string): Record<string, number> {
  const c = readJson<{ faces: { id: string; source_id: number }[] }>(dataFile('warehouseCatalog', root));
  return Object.fromEntries(c.faces.map((f) => [f.id, f.source_id]));
}

/** Face per actor and emotion as shots.py timeline() resolves it: the character's own face for the emotion, else the
 * emotion table; key and catalog id from warehouse/faces-extra.json (Studio resolves the texture from WH.Data). */
export function loadFaces(root: string, cast: Record<string, { role?: string }>, used: Record<string, Set<string>>): Record<string, Record<string, FaceRef>> {
  const emo = readJson<{ calm: { face: string }; emotions: Record<string, { face: string }> }>(dataFile('emotions', root));
  const table: Record<string, string> = Object.fromEntries(Object.entries(emo.emotions).map(([k, v]) => [k, v.face]));
  table.calm = emo.calm.face;
  const chars = readJson<{ characters: Record<string, { faces?: Record<string, string> }> }>(dataFile('characters', root)).characters;
  const extra = readJson<Record<string, { id: number; kind?: string }>>(dataFile('facesExtra', root));
  const whFaces = loadWarehouseFaces(root);
  const out: Record<string, Record<string, FaceRef>> = {};
  for (const [name, a] of Object.entries(cast)) {
    for (const f of used[name] ?? []) {
      // a warehouse face named by the script (roar, tired): its key in WH.Data and its catalog id
      if (!(f in table) && whFaces[f]) { (out[name] ??= {})[f] = { key: f, id: whFaces[f], kind: 'face' }; continue; }
      if (!(f in table)) throw new Error(`actor ${name}: unknown emotion "${f}"`);
      const key = chars[a.role ?? '']?.faces?.[f] ?? table[f];
      if (!extra[key]) throw new Error(`face ${key} missing in faces-extra.json`);
      (out[name] ??= {})[f] = { key, id: extra[key].id, kind: extra[key].kind ?? 'face' };
    }
  }
  return out;
}
