// The operation of the step «План» (pipeline Operation, docs/APP.md): a plan from an intent. The registry of operations
// (pipeline ops.ts, server, cli) belongs to another package; it takes this one through its owner (docs/adr/0012).
import fs from 'node:fs';
import type { Operation } from '@sancho/pipeline';
import { buildPlan, type BuildPlanReport } from './build.ts';
import type { Intent } from './types.ts';

export function readIntent(file: string, over: Partial<Pick<Intent, 'episode' | 'variant' | 'base'>> = {}): Intent {
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Intent>;
  const intent: Intent = { episode: over.episode ?? j.episode ?? '', base: over.base ?? j.base ?? 'director', variant: over.variant ?? j.variant ?? 'recipes', phrases: j.phrases ?? [] };
  if (!intent.episode) throw new Error(`${file}: нет эпизода (episode)`);
  if (!intent.phrases.length) throw new Error(`${file}: нет фраз (phrases)`);
  if (['auto', 'director', intent.base].includes(intent.variant)) throw new Error(`вариант «${intent.variant}» занят: план из замысла пишется своим вариантом`);
  return intent;
}

export const stagingBuildPlan: Operation<{ id: string; intent: string; variant?: string }, BuildPlanReport> = {
  name: 'staging.build_plan', title: 'План из замысла', step: 'plan', writes: true,
  input: 'id: эпизод; intent: файл замысла (по фразам место, рецепт, роли, действие); variant: имя плана (по умолчанию из файла, recipes)',
  check: (x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id) throw new Error('staging.build_plan: нет поля id');
    if (typeof o.intent !== 'string' || !fs.existsSync(o.intent)) throw new Error('staging.build_plan: нет файла замысла intent');
    return { id: o.id, intent: o.intent, variant: typeof o.variant === 'string' ? o.variant : undefined };
  },
  episode: (i) => i.id,
  run: (i) => buildPlan(readIntent(i.intent, { episode: i.id, ...(i.variant ? { variant: i.variant } : {}) })),
  summary: (o) => `план ${o.variant}: ${o.shots.length} планов из замысла за ${o.seconds.search} с; ошибок ворот плана ${o.compare?.recipes.errors ?? '?'}${o.compare?.director ? ` против ${o.compare.director.errors} у ручного` : ''}`,
};
