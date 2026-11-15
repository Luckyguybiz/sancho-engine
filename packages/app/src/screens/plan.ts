// The requests of the «План» screen, /api/app/plan/<route>: the plans of a video (plan.read), the gates by plan
// (plan.check, kept here until the next check of the same plan), the frame fitted to the intent (plan.fit, one plan a
// request: the page goes plan by plan and can stop). All are operations of @sancho/pipeline on the working folder of the
// window; a fit goes to the episode's journal with who did it.
import fs from 'node:fs';
import path from 'node:path';
import { runOperation, type PlanCheckOutput } from '@sancho/pipeline';
import type { StudioContext } from '../api.ts';
import { json, fail, body } from '../api.ts';
import { episodeDirOf } from '../videos.ts';

/** the last check of each plan variant (a check of a whole plan takes minutes) */
const checks = new Map<string, PlanCheckOutput & { at: string }>();
// one fit at a time per plan variant: a second window or click gets a plain answer
const fitting = new Set<string>();

/** the plans of an episode: the autoplan and the director's plan-<variant>.json, the director's first */
function variantsOf(dir: string, id: string): { id: string; label: string }[] {
  const eng = path.join(dir, 'engine');
  const names = fs.existsSync(eng) ? fs.readdirSync(eng).map((f) => /^plan-([a-z][a-z0-9-]*)\.json$/.exec(f)?.[1]).filter((x): x is string => !!x) : [];
  const rank = (v: string) => (v === 'director' ? 0 : v === 'auto' ? 2 : 1);
  return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((v) => ({ id: v === 'auto' ? id : `${id}:${v}`, label: v === 'auto' ? 'автоплан' : v === 'director' ? 'план постановщика' : v }));
}

export async function handle(req: Request, route: string, ctx: StudioContext): Promise<Response> {
  const ws = ctx.workspace();
  if (!ws) return fail(409, 'сначала выбери рабочую папку');
  const get = req.method === 'GET', post = req.method === 'POST';
  const q = new URL(req.url).searchParams;
  const b = post ? await body<{ id?: string; shots?: string; by?: string }>(req) : {};
  const id = (get ? q.get('id') : b.id) ?? '';
  const base = id.replace(/:[a-z][a-z0-9-]*$/, '');
  const ep = base ? episodeDirOf(ws, base) : null;
  if (!ep || !ep.script) return fail(404, id ? `нет ролика со сценарием: ${id}` : 'ролик не выбран');
  const op = { actor: (b.by ?? '').trim() || 'окно программы', root: ws };
  if (route === 'state' && get) {
    const variants = variantsOf(ep.dir, base);
    if (!variants.length) return fail(404, 'у ролика ещё нет плана: сначала «Сценарий» и «Голос», затем автоплан или план постановщика');
    const want = q.get('variant');
    const variant = variants.find((v) => v.id === want)?.id ?? variants[0].id;
    const r = await runOperation('plan.read', { id: variant }, op);
    if (!r.ok) return fail(409, r.error ?? 'план не читается');
    return json(200, { variants, variant, plan: r.output, check: checks.get(variant) ?? null });
  }
  if (route === 'check' && post) {
    const r = await runOperation<PlanCheckOutput>('plan.check', { id }, op);
    if (!r.ok) return fail(409, r.error ?? 'проверка не удалась');
    checks.set(id, { ...r.output!, at: new Date().toISOString() });
    return json(200, checks.get(id));
  }
  if (route === 'fit' && post) {
    if (!b.shots) return fail(400, 'не назван план');
    if (fitting.has(id)) return fail(409, 'подгонка этого плана уже идёт: дождись её конца');
    fitting.add(id);
    try {
      const r = await runOperation('plan.fit', { id, shots: b.shots }, op);
      // a fitted plan: the kept check no longer says how it stands
      if (r.ok) checks.delete(id);
      return r.ok ? json(200, r.output) : fail(409, r.error ?? 'подгонка не удалась');
    } finally { fitting.delete(id); }
  }
  return fail(404, `нет такого запроса: ${route}`);
}
