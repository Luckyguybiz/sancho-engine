// The operations of the product (pipeline's registry, docs/APP.md): a button of the window calls the same function as
// the command `sancho op` and an agent's tool, and what changes an episode is written to its journal
// (engine/operations.jsonl). The operations act on the project root of the process: the working folder in the installed
// program, the production folder in a source tree. The window writes only into its working folder, so it uses them
// only when the two are the same place; elsewhere its own functions keep the same files by the same rules.

import path from 'node:path';

interface OpResult { ok: boolean; output?: unknown; error?: string; seconds: number }
interface Pipeline {
  runOperation?: (name: string, input: unknown, ctx: { actor: string }) => Promise<OpResult>;
  loadConfig?: () => { projectRoot: string; productionDir: string };
}

let pipeline: Pipeline | null = null;
async function load(): Promise<Pipeline> {
  pipeline ??= (await import('@sancho/pipeline')) as unknown as Pipeline;
  return pipeline;
}
/** a pipeline given by a test instead of the real one */
export function setPipeline(p: Pipeline | null): void { pipeline = p; }

/** do pipeline's operations act on this working folder */
export async function operationsFor(ws: string): Promise<boolean> {
  const p = await load();
  if (typeof p.runOperation !== 'function' || typeof p.loadConfig !== 'function') return false;
  try { const c = p.loadConfig(); return path.resolve(c.projectRoot, c.productionDir) === path.join(path.resolve(ws), 'episodes'); } catch { return false; }
}

/** run an operation as the person at the window; its error (in Russian, from the operation) is thrown */
export async function operate<T>(name: string, input: unknown, actor = 'человек'): Promise<T> {
  const r = await (await load()).runOperation!(name, input, { actor });
  if (!r.ok) throw new Error(r.error ?? `операция ${name} не выполнена`);
  return r.output as T;
}
