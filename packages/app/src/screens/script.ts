// The requests of the «Сценарий» screen, /api/app/script/<route>: each calls an operation of the step (script.read,
// script.check, script.approve in @sancho/pipeline) on the working folder of the window; nothing is decided here. The
// approval goes to the episode's journal with who did it.
import { runOperation } from '@sancho/pipeline';
import type { StudioContext } from '../api.ts';
import { json, fail, body } from '../api.ts';
import { episodeDirOf } from '../videos.ts';

export async function handle(req: Request, route: string, ctx: StudioContext): Promise<Response> {
  const ws = ctx.workspace();
  if (!ws) return fail(409, 'сначала выбери рабочую папку');
  const get = req.method === 'GET', post = req.method === 'POST';
  const b = post ? await body<{ id?: string; by?: string }>(req) : {};
  const id = (get ? new URL(req.url).searchParams.get('id') : b.id) ?? '';
  const ep = id ? episodeDirOf(ws, id) : null;
  if (!ep || !ep.script) return fail(404, id ? `нет ролика со сценарием: ${id}` : 'ролик не выбран');
  const op = { actor: (b.by ?? '').trim() || 'окно программы', root: ws };
  const answer = (r: { ok: boolean; output?: unknown; error?: string }) => (r.ok ? json(200, r.output) : fail(409, r.error ?? 'операция не удалась'));
  if (route === 'state' && get) return answer(await runOperation('script.read', { id }, op));
  if (route === 'check' && post) return answer(await runOperation('script.check', { id }, op));
  if (route === 'approve' && post) return answer(await runOperation('script.approve', { id }, op));
  return fail(404, `нет такого запроса: ${route}`);
}
