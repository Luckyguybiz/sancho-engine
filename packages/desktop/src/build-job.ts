// A video build started from the program: pipeline's build(plan, { backend: 'own' }) in the main process, where the
// render host of hidden windows lives (a child Node could not reach it). One build at a time, its stages kept for the
// screen, the final file and the gate report at the end. The Studio path is never started from here: the button
// works only once pipeline declares the own backend (BACKENDS), contract with sancho-engine-app of 14 Nov.

import fs from 'node:fs';
import path from 'node:path';
import { appRoot, isPackaged } from '@sancho/platform';
import { libraryDir } from '@sancho/assets/library-dir';

export interface BuildEvent { at: string; stage: string; status: 'start' | 'progress' | 'done' | 'cached' | 'error'; seconds?: number; out?: string; error?: string; note?: string; done?: number; total?: number }
export interface BuildJob {
  plan: string; shots?: [number, number]; state: 'running' | 'done' | 'failed'; started: string; finished?: string; events: BuildEvent[];
  result?: { release: string | null; dir: string; draft?: string; gates?: { pass: boolean; counts: Record<string, number> }; range?: { from: number; to: number; total: number; fps: number }; picture?: { drawn: number; cached: number } };
  error?: string;
  /** resolves when the build ends (not sent to the screen) */
  done?: Promise<void>;
}

type Pipeline = { BACKENDS?: readonly string[]; build?: (id: string, o: Record<string, unknown>) => Promise<{ dir: string; release: string | null; draft?: string; gates?: { pass: boolean; counts: Record<string, number> }; range?: { from: number; to: number; total: number; fps: number }; picture?: { drawn: string[]; cached: string[] }; log?: { stage: string; cached: boolean; seconds: number; out: string; error?: string }[] }> };

let pipeline: Pipeline | null = null;
async function loadPipeline(): Promise<Pipeline> {
  if (pipeline) return pipeline;
  const entry = path.join(appRoot(), 'packages', 'pipeline', 'src', 'index.ts');
  pipeline = fs.existsSync(entry) ? (await import('@sancho/pipeline')) as unknown as Pipeline : {};
  return pipeline;
}

/** Can the program build with its own renderer yet? */
export async function buildSupport(load: () => Promise<Pipeline> = loadPipeline): Promise<{ ok: boolean; why: string }> {
  const p = await load();
  if (typeof p.build !== 'function') return { ok: false, why: 'в программе нет конвейера сборки (packages/pipeline)' };
  if (!p.BACKENDS?.includes('own')) return { ok: false, why: 'сборка своим рендером появится, когда sancho build --backend own сядет на main (sancho-engine-app)' };
  return { ok: true, why: 'свой рендер в скрытых окнах программы' };
}

type PipelineData = { DATA_FILES: Record<string, readonly [string, string]>; dataFile(key: string, root: string): string; projectRoot?: string };
async function loadPipelineData(): Promise<PipelineData | null> {
  if (!fs.existsSync(path.join(appRoot(), 'packages', 'pipeline', 'src', 'data.ts'))) return null;
  const d = (await import('@sancho/pipeline/data')) as unknown as PipelineData;
  if (isPackaged()) return d;
  // a source tree reads the old places under the production folder of config.json, not under the working folder
  try { return { ...d, projectRoot: ((await import('@sancho/pipeline/load')) as { loadConfig(): { projectRoot: string } }).loadConfig().projectRoot }; } catch { return d; }
}

/** Where a build takes the data it reads besides the episode (poses, faces, emotions, catalogs: pipeline's dataFile):
 *  the asset library, else the old place under the project root (the working folder in the installed program, the
 *  production folder in a source tree), else nowhere, and a build stops with 4.2 at its first stage. */
export async function buildData(ws: string | null, load: () => Promise<PipelineData | null> = loadPipelineData): Promise<{ ok: boolean; detail: string; from: Record<'lib' | 'old' | 'none', string[]> }> {
  const from: Record<'lib' | 'old' | 'none', string[]> = { lib: [], old: [], none: [] };
  const data = await load();
  if (!data) return { ok: false, detail: 'в программе нет конвейера сборки (packages/pipeline)', from };
  const root = data.projectRoot ?? ws;
  if (!root) return { ok: false, detail: 'нет рабочей папки', from };
  const lib = libraryDir();
  const keys = Object.keys(data.DATA_FILES);
  for (const key of keys) {
    try { from[data.dataFile(key, root).startsWith(lib + path.sep) ? 'lib' : 'old'].push(key); } catch { from.none.push(key); }
  }
  const parts = [`из библиотеки ${from.lib.length} из ${keys.length}${from.lib.length ? ` (${from.lib.join(', ')})` : ''}`];
  if (from.old.length) parts.push(`${isPackaged() ? 'из рабочей папки' : 'из папки проекта'}: ${from.old.join(', ')}`);
  if (from.none.length) parts.push(`нет: ${from.none.join(', ')}; сборка остановится на первом шаге (4.2), нужна библиотека, где они есть`);
  return { ok: from.none.length === 0, detail: parts.join(' · '), from };
}

/** What the working folder can build, as pipeline ids: a script episode (a folder with script.json) by its path and
 *  each of its plan variants as "<path>:<variant>" (engine/plan-<variant>.json, the autoplan's plan-auto excluded),
 *  a SHOTS plan (episodes/<episode>/shots/<plan>.json) as "<episode>/<plan>". */
export function listPlans(workspace: string): string[] {
  const root = path.join(workspace, 'episodes');
  const out: string[] = [];
  const walk = (rel: string, depth: number) => {
    const dir = path.join(root, rel);
    if (!fs.existsSync(dir) || depth > 3) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name.startsWith('_')) continue;
      if (fs.existsSync(path.join(dir, e.name, 'script.json'))) {
        const id = path.join(rel, e.name).split(path.sep).join('/');
        out.push(id);
        // plan variants of a script episode (pipeline parseScriptId): engine/plan-director.json is "<id>:director"
        const engine = path.join(dir, e.name, 'engine');
        for (const f of fs.existsSync(engine) ? fs.readdirSync(engine) : []) {
          const v = /^plan-([a-z][a-z0-9-]*)\.json$/.exec(f)?.[1];
          if (v && v !== 'auto') out.push(`${id}:${v}`);
        }
      }
      if (e.name === 'shots') {
        for (const f of fs.readdirSync(path.join(dir, 'shots'))) if (f.endsWith('.json') && !f.startsWith('.')) out.push(`${rel.split(path.sep).join('/')}/${f.slice(0, -5)}`);
      } else walk(path.join(rel, e.name), depth + 1);
    }
  };
  walk('', 0);
  return out.sort();
}

let current: BuildJob | null = null;
let onEvent: ((e: BuildEvent) => void) | undefined;

/** Someone who wants every event as it comes (the --build mode prints them). */
export function watchBuild(f: ((e: BuildEvent) => void) | undefined): void { onEvent = f; }

export function currentJob(): BuildJob | null { return current; }

/** Start a build; refuses while another runs (one heavy task at a time on a 16 GB Mac; the queue is pipeline's). */
export async function startBuild(plan: string, o: { draft?: boolean; shots?: [number, number] } = {}, load: () => Promise<Pipeline> = loadPipeline): Promise<BuildJob> {
  if (current?.state === 'running') throw new Error(`идёт сборка ${current.plan}: дождись её конца`);
  const support = await buildSupport(load);
  if (!support.ok) throw new Error(support.why);
  const job: BuildJob = { plan, shots: o.shots, state: 'running', started: new Date().toISOString(), events: [] };
  current = job;
  const p = await load();
  job.done = (async () => {
    try {
      const r = await p.build!(plan, {
        draft: !!o.draft || !!o.shots, ...(o.shots ? { shots: o.shots } : {}),
        onStage: (e: Omit<BuildEvent, 'at'>) => {
          // the picture reports every frame: keep one progress line per stage instead of thousands
          const last = job.events[job.events.length - 1];
          if (e.status === 'progress' && last?.stage === e.stage && last.status === 'progress') job.events[job.events.length - 1] = { ...e, at: new Date().toISOString() };
          else job.events.push({ ...e, at: new Date().toISOString() });
          onEvent?.(job.events[job.events.length - 1]);
        },
      });
      if (!job.events.length) for (const l of r.log ?? []) job.events.push({ at: new Date().toISOString(), stage: l.stage, status: l.error ? 'error' : l.cached ? 'cached' : 'done', seconds: l.seconds, out: l.out, error: l.error });
      job.result = { release: r.release, dir: r.dir, draft: r.draft, gates: r.gates ? { pass: r.gates.pass, counts: r.gates.counts } : undefined, range: r.range, picture: r.picture ? { drawn: r.picture.drawn.length, cached: r.picture.cached.length } : undefined };
      job.state = 'done';
    } catch (e) {
      job.error = String((e as Error).message ?? e).slice(0, 2000);
      job.state = 'failed';
    } finally {
      job.finished = new Date().toISOString();
    }
  })();
  return job;
}
