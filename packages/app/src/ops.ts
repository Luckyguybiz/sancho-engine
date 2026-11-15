// The operations of the product (pipeline's registry, docs/APP.md): a button of the window calls the same function as
// the command `sancho op` and an agent's tool, and what changes an episode is written to its journal
// (engine/operations.jsonl). The window gives its working folder as the root of the operation, so the operation reads
// and writes <working folder>/episodes in the installed program and in a source tree alike.

interface OpResult { ok: boolean; output?: unknown; error?: string; seconds: number }
interface Pipeline {
  runOperation?: (name: string, input: unknown, ctx: { actor: string; root?: string }) => Promise<OpResult>;
  inWorkspace?: unknown;
}

let pipeline: Pipeline | null = null;
async function load(): Promise<Pipeline> {
  pipeline ??= (await import('@sancho/pipeline')) as unknown as Pipeline;
  return pipeline;
}
/** a pipeline given by a test instead of the real one */
export function setPipeline(p: Pipeline | null): void { pipeline = p; }

/** who acts from the window: the operations write it into the episode's journal */
export const ACTOR = 'человек';

/** run an operation on the working folder as the person at the window; its error (in Russian, from the operation) is
 *  thrown. A pipeline without the root of an operation would act on another folder: refused, never run. */
export async function operate<T>(ws: string, name: string, input: unknown): Promise<T> {
  const p = await load();
  if (typeof p.runOperation !== 'function' || typeof p.inWorkspace !== 'function') throw new Error('в этой сборке программы нет операций приёмки на рабочей папке');
  const r = await p.runOperation(name, input, { actor: ACTOR, root: ws });
  if (!r.ok) throw new Error(r.error ?? `операция ${name} не выполнена`);
  return r.output as T;
}
