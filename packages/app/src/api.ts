// The studio's requests of the window, /api/app/* (Fetch API in and out; the shell serves them over sancho://app/, no
// port): the videos of the working folder, one version for the viewer with its file by byte ranges, review notes, the
// publish schedule. Everything the window shows comes through here; the shell gives the working folder and the dialogs.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Note } from '@sancho/schema';
import { fileResponse, insideFile } from './files.ts';
import { buildPublishPlan, markPlanPosted, publishState, saveTexts, textProblems } from './publish-view.ts';
import { loadRules } from '@sancho/publish';
import { operate, operationsFor } from './ops.ts';
import { hookFrame } from './thumbs.ts';
import { buildDirOf, lastBuild, listVideos } from './videos.ts';
import { decide, decisionOf, decisions, type Decision } from './review.ts';
import { addNote, framePlaces, loadNotes, setNoteStatus, watchState, type ShotsLoader } from './watch.ts';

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
  /** a service's key from the key store of the machine (the Keychain on a Mac, the protected store on Windows), or
   *  null when it is not there. For a screen's own requests to its service: the value never goes to the page. */
  secret?(name: string): Promise<string | null>;
  /** tests give the shots of an episode themselves */
  shots?: ShotsLoader;
}

/** the answers of a screen's requests: json(200, value), fail(409, 'что не так по-русски'), body<T>(req) */
export { lastBuild } from './videos.ts';
export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
export const fail = (status: number, message: string) => json(status, { error: message });
export async function body<T>(req: Request): Promise<T> { const t = await req.text(); return (t ? JSON.parse(t) : {}) as T; }

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** the screens other owners added: ui/screens/<step>.js (the page) and src/screens/<step>.ts (its requests) */
export const SCREEN_STEPS = ['script', 'voice', 'plan', 'warehouse', 'samples'] as const;
export function screenScripts(): string[] {
  const dir = path.join(HERE, '..', 'ui', 'screens');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => (SCREEN_STEPS as readonly string[]).includes(n.replace(/\.js$/, '')) && n.endsWith('.js')).sort() : [];
}
type ScreenHandle = (req: Request, route: string, ctx: StudioContext) => Promise<Response>;
const handlers = new Map<string, ScreenHandle | null>();
async function screenHandle(step: string): Promise<ScreenHandle | null> {
  if (!(SCREEN_STEPS as readonly string[]).includes(step)) return null;
  if (!handlers.has(step)) {
    const file = path.join(HERE, 'screens', `${step}.ts`);
    handlers.set(step, fs.existsSync(file) ? ((await import(pathToFileURL(file).href)) as { handle?: ScreenHandle }).handle ?? null : null);
  }
  return handlers.get(step) ?? null;
}

/** route is the path after /api/app/ */
/** why a version cannot become a release, or null: only an accepted draft of the whole clip whose gates passed these
 *  very bytes, and only where the product's operations act on the working folder (release.make checks the same; a
 *  build never makes a release by itself) */
async function releaseBlocked(ws: string, w: Awaited<ReturnType<typeof watchState>>, mine: Decision | null): Promise<string | null> {
  if (!w.video) return 'нет видео';
  if (w.current?.startsWith('release/')) return 'это уже выпуск';
  if (w.range?.shots) return 'это отрезок: выпуск даёт только целый ролик';
  if (!w.report) return 'у этого файла нет отчёта ворот';
  if (!w.report.pass) return 'ворота не пройдены';
  if (mine?.decision !== 'accepted') return 'ролик ещё не принят';
  if (!(await operationsFor(ws))) return 'выпуск делает установленная программа: здесь операции работают с другой папкой';
  return null;
}

export async function studioApi(req: Request, route: string, ctx: StudioContext): Promise<Response> {
  const m = req.method;
  const q = new URL(req.url).searchParams;
  const ws = ctx.workspace();
  const pubDir = () => ctx.publishingDir() ?? (ws ? path.join(ws, 'publishing') : null);

  if (route === 'screens' && m === 'GET') return json(200, { scripts: screenScripts() });
  // a screen of another owner: /api/app/<step>/<its route> goes to src/screens/<step>.ts
  const [step, ...rest] = route.split('/');
  const screen = await screenHandle(step);
  if (screen) return screen(req, rest.join('/'), ctx);

  if (route === 'publish' && m === 'GET') return json(200, publishState(pubDir(), ctx.now(), ws));
  if (route === 'publish/folder' && m === 'POST') {
    const dir = await ctx.pickFolder({ title: 'Папка выкладки: rules.json и выгрузки расписания', defaultPath: pubDir() ?? undefined });
    if (!dir) return json(200, { cancelled: true });
    ctx.setPublishingDir(dir);
    return json(200, publishState(dir, ctx.now(), ws));
  }
  if (route.startsWith('publish/') && m === 'POST') {
    const dir = pubDir();
    if (!dir || !ws) return fail(409, 'сначала выбери рабочую папку');
    try {
      if (route === 'publish/text') {
        // the title and the description of a video, saved as they are typed, with what the rules say about them
        const b = await body<{ id?: string; title?: string; description?: string }>(req);
        if (!b.id || !buildDirOf(ws, b.id)) return fail(404, `нет такого ролика в рабочей папке: ${b.id ?? ''}`);
        const t = { title: b.title ?? '', description: b.description ?? '' };
        saveTexts(ws, b.id, t, new Date(ctx.now()).toISOString());
        return json(200, { problems: textProblems(loadRules(path.join(dir, 'rules.json')), t) });
      }
      if (route === 'publish/plan') {
        const b = await body<{ ids?: string[] }>(req);
        const r = buildPublishPlan(dir, ws, Array.isArray(b.ids) ? b.ids : [], ctx.now());
        return json(200, { file: r.file, refused: r.refused ?? null, skipped: r.plan?.skipped ?? [] });
      }
      if (route === 'publish/posted') return json(200, markPlanPosted(dir, ctx.now()));
    } catch (e) { return fail(409, (e as Error).message); }
  }

  if (!ws) return fail(409, 'сначала выбери рабочую папку');
  if (route === 'videos' && m === 'GET') return json(200, { episodes: listVideos(ws) });
  if (route === 'thumb' && m === 'GET') {
    // the hook frame of a video for the list: a small picture, cut on the first ask
    const id = q.get('id');
    if (!id || !buildDirOf(ws, id)) return fail(404, `нет такого ролика в рабочей папке: ${id ?? ''}`);
    try {
      const file = await hookFrame(ws, id);
      if (!file) return fail(404, 'у ролика ещё нет видео с первым планом');
      return new Response(fs.readFileSync(file), { status: 200, headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' } });
    } catch (e) { return fail(409, (e as Error).message); }
  }
  if (route === 'build-log' && m === 'GET') return json(200, { last: q.get('id') ? lastBuild(ws, q.get('id')!) : null });
  if (route === 'watch' && m === 'GET') {
    const id = q.get('id');
    if (!id) return fail(400, 'какой ролик: нужен id');
    try {
      const w = await watchState(ws, id, q.get('v'), { shots: ctx.shots, reference: () => !!ctx.reference() });
      // the review decision of this very file, and the last word on each version by its name
      const all = decisions(ws, id);
      const last = (key: string) => all.filter((d) => d.version === key).pop()?.decision ?? null;
      const mine = w.sha256 ? decisionOf(ws, id, w.sha256) : null;
      const blocked = await releaseBlocked(ws, w, mine);
      return json(200, { ...w, release: { can: blocked === null, why: blocked }, decision: mine, versions: w.versions.map((v) => ({ ...v, decision: v.key === w.current ? (w.sha256 ? decisionOf(ws, id, w.sha256)?.decision ?? null : null) : last(v.key) })) });
    } catch (e) { return fail(404, (e as Error).message); }
  }
  if (route === 'watch/frame' && m === 'GET') {
    // where the actors are in the frame at a moment of the episode: what a finding is about, drawn over the picture
    // no time is not the time zero: Number(null) is 0
    const id = q.get('id'), t = q.get('t') ? Number(q.get('t')) : NaN;
    if (!id || !buildDirOf(ws, id) || !Number.isFinite(t) || t < 0) return fail(400, 'какой кадр: нужны id и время эпизода');
    try { return json(200, await framePlaces(ws, id, t)); }
    catch (e) { return fail(409, `места героев в кадре не посчитать: ${(e as Error).message}`); }
  }
  if (route === 'review' && m === 'POST') {
    const b = await body<{ id?: string; version?: string; decision?: Decision['decision'] }>(req);
    if (!b.id || !buildDirOf(ws, b.id)) return fail(404, `нет такого ролика в рабочей папке: ${b.id ?? ''}`);
    try {
      // the operation of the product when it acts on this folder (the same function as the command and an agent, with
      // the journal); the same record by the same rules otherwise
      if (await operationsFor(ws)) {
        if (b.decision !== 'accepted' && b.decision !== 'returned') return fail(400, `решение приёмки: ${String(b.decision)}`);
        return json(200, { decision: await operate<Decision>('review.decide', { id: b.id, decision: b.decision === 'accepted' ? 'accept' : 'return', video: path.basename(b.version ?? '') }) });
      }
      return json(200, { decision: decide(ws, b.id, b.version ?? '', b.decision as Decision['decision'], { now: new Date(ctx.now()).toISOString() }) });
    } catch (e) { return fail(400, (e as Error).message); }
  }
  if (route === 'release' && m === 'POST') {
    // «Сделать выпуск»: the accepted draft of the whole clip becomes a release with its sha256 and gate report beside it
    const b = await body<{ id?: string; version?: string }>(req);
    if (!b.id || !buildDirOf(ws, b.id)) return fail(404, `нет такого ролика в рабочей папке: ${b.id ?? ''}`);
    try {
      // the reason a release cannot be made comes before anything is asked of the operation (the same check it makes)
      if (!b.version) return fail(400, 'какую версию: нужен version');
      const w = await watchState(ws, b.id, b.version, { shots: ctx.shots, reference: () => false }).catch(() => null);
      if (!w) return fail(404, `нет такой версии: ${b.version}`);
      const why = await releaseBlocked(ws, w, w.sha256 ? decisionOf(ws, b.id, w.sha256) : null);
      if (why) return fail(409, `выпуска не будет: ${why}`);
      const r = await operate<{ release: string; sha256: string }>('release.make', { id: b.id, video: path.basename(b.version ?? '') });
      return json(200, { release: `release/${path.basename(r.release)}`, sha256: r.sha256 });
    } catch (e) { return fail(409, (e as Error).message); }
  }
  if (route === 'media' && (m === 'GET' || m === 'HEAD')) {
    if (q.get('ref')) { const f = ctx.reference(); return f && fs.existsSync(f) ? fileResponse(req, f) : fail(404, 'образца нет в библиотеке ассетов'); }
    // only videos of the episodes: nothing else of the disk is served to the page
    const rel = q.get('f') ?? '';
    const f = /\.mp4$/i.test(rel) && rel.split('/')[0] === 'episodes' ? insideFile(ws, rel) : null;
    return f ? fileResponse(req, f) : fail(404, 'нет такого файла в рабочей папке');
  }
  if (route === 'notes' && m === 'POST') {
    const b = await body<{ id?: string; text?: string; todo?: string; version?: string | null; t?: number | null; frame?: number | null; shot?: number | null }>(req);
    if (!b.id || !buildDirOf(ws, b.id)) return fail(404, `нет такого ролика в рабочей папке: ${b.id ?? ''}`);
    try { return json(200, { notes: addNote(ws, b.id, { text: b.text ?? '', todo: b.todo, version: b.version ?? null, t: b.t ?? null, frame: b.frame ?? null, shot: b.shot ?? null, now: new Date(ctx.now()).toISOString() }) }); }
    catch (e) { return fail(400, (e as Error).message); }
  }
  if (route === 'notes/status' && m === 'POST') {
    const b = await body<{ id?: string; note?: string; status?: Note['status']; version?: string | null }>(req);
    if (!b.id || !buildDirOf(ws, b.id)) return fail(404, `нет такого ролика в рабочей папке: ${b.id ?? ''}`);
    try {
      if (await operationsFor(ws)) { await operate('review.note_status', { id: b.id, note: b.note ?? '', status: b.status }); return json(200, { notes: loadNotes(ws, b.id) }); }
      return json(200, { notes: setNoteStatus(ws, b.id, b.note ?? '', b.status as Note['status'], b.version ?? null) });
    } catch (e) { return fail(400, (e as Error).message); }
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
