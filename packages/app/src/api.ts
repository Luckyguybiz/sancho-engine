// The studio's requests of the window, /api/app/* (Fetch API in and out; the shell serves them over sancho://app/, no
// port): the videos of the working folder, one version for the viewer with its file by byte ranges, review notes, the
// publish schedule. Everything the window shows comes through here; the shell gives the working folder and the dialogs.

import fs from 'node:fs';
import path from 'node:path';
import type { Note } from '@sancho/schema';
import { fileResponse, insideFile } from './files.ts';
import { buildPublishPlan, publishState } from './publish-view.ts';
import { buildDirOf, listVideos } from './videos.ts';
import { addNote, setNoteStatus, watchState, type ShotsLoader } from './watch.ts';

export interface StudioContext {
  /** the working folder, or null before it is chosen */
  workspace(): string | null;
  now(): number;
  /** the reference video of the acceptance (the asset library's), or null */
  reference(): string | null;
  /** the folder of the operator's publish files; null: <working folder>/publishing */
  publishingDir(): string | null;
  setPublishingDir(dir: string): void;
  pickFolder(o: { title: string; defaultPath?: string }): Promise<string | null>;
  openPath(p: string): Promise<void>;
  /** tests give the shots of an episode themselves */
  shots?: ShotsLoader;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (status: number, message: string) => json(status, { error: message });
async function body<T>(req: Request): Promise<T> { const t = await req.text(); return (t ? JSON.parse(t) : {}) as T; }

/** route is the path after /api/app/ */
export async function studioApi(req: Request, route: string, ctx: StudioContext): Promise<Response> {
  const m = req.method;
  const q = new URL(req.url).searchParams;
  const ws = ctx.workspace();
  const pubDir = () => ctx.publishingDir() ?? (ws ? path.join(ws, 'publishing') : null);

  if (route === 'publish' && m === 'GET') return json(200, publishState(pubDir(), ctx.now()));
  if (route === 'publish/folder' && m === 'POST') {
    const dir = await ctx.pickFolder({ title: 'Папка выкладки: rules.json и выгрузки расписания', defaultPath: pubDir() ?? undefined });
    if (!dir) return json(200, { cancelled: true });
    ctx.setPublishingDir(dir);
    return json(200, publishState(dir, ctx.now()));
  }
  if (route === 'publish/plan' && m === 'POST') {
    const dir = pubDir();
    if (!dir) return fail(409, 'сначала выбери рабочую папку');
    try { const r = buildPublishPlan(dir, ctx.now()); return json(200, { file: r.file, refused: r.refused ?? null, skipped: r.plan?.skipped ?? [] }); }
    catch (e) { return fail(409, (e as Error).message); }
  }

  if (!ws) return fail(409, 'сначала выбери рабочую папку');
  if (route === 'videos' && m === 'GET') return json(200, { episodes: listVideos(ws) });
  if (route === 'watch' && m === 'GET') {
    const id = q.get('id');
    if (!id) return fail(400, 'какой ролик: нужен id');
    try { return json(200, await watchState(ws, id, q.get('v'), { shots: ctx.shots, reference: () => !!ctx.reference() })); }
    catch (e) { return fail(404, (e as Error).message); }
  }
  if (route === 'media' && (m === 'GET' || m === 'HEAD')) {
    if (q.get('ref')) { const f = ctx.reference(); return f && fs.existsSync(f) ? fileResponse(req, f) : fail(404, 'образца нет в библиотеке ассетов'); }
    // only videos of the episodes: nothing else of the disk is served to the page
    const rel = q.get('f') ?? '';
    const f = /\.mp4$/i.test(rel) && rel.split('/')[0] === 'episodes' ? insideFile(ws, rel) : null;
    return f ? fileResponse(req, f) : fail(404, 'нет такого файла в рабочей папке');
  }
  if (route === 'notes' && m === 'POST') {
    const b = await body<{ id?: string; text?: string; version?: string | null; t?: number | null; frame?: number | null; shot?: number | null }>(req);
    if (!b.id || !buildDirOf(ws, b.id)) return fail(404, `нет такого ролика в рабочей папке: ${b.id ?? ''}`);
    try { return json(200, { notes: addNote(ws, b.id, { text: b.text ?? '', version: b.version ?? null, t: b.t ?? null, frame: b.frame ?? null, shot: b.shot ?? null, now: new Date(ctx.now()).toISOString() }) }); }
    catch (e) { return fail(400, (e as Error).message); }
  }
  if (route === 'notes/status' && m === 'POST') {
    const b = await body<{ id?: string; note?: string; status?: Note['status']; version?: string | null }>(req);
    if (!b.id || !buildDirOf(ws, b.id)) return fail(404, `нет такого ролика в рабочей папке: ${b.id ?? ''}`);
    try { return json(200, { notes: setNoteStatus(ws, b.id, b.note ?? '', b.status as Note['status'], b.version ?? null) }); }
    catch (e) { return fail(400, (e as Error).message); }
  }
  if (route === 'open' && m === 'POST') {
    const b = await body<{ what?: string; id?: string }>(req);
    const p = b.what === 'publishing' ? pubDir() : b.what === 'build-dir' && b.id ? buildDirOf(ws, b.id) : null;
    if (!p || !fs.existsSync(p)) return fail(404, 'нечего открыть');
    await ctx.openPath(p);
    return json(200, { opened: p });
  }
  return fail(404, `нет такого запроса: ${m} /api/app/${route}`);
}
