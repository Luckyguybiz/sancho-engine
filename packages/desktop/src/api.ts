// What the main window talks to, without a port: the shell serves the interface (packages/app/ui) and the API over its
// own scheme sancho://app/ (Fetch API in, Fetch API out). /api/desktop/* is the shell's own part (self-test, profile,
// working folder, library, import, keys, the build job); /api/app/* is the studio (@sancho/app: videos, the viewer,
// notes, the publish schedule); every other /api/* goes to @sancho/server's handle(req) once that package exists
// (contract agreed with sancho-engine-app 14 Nov: handle(req: Request): Promise<Response>, the same handle sits behind
// node:http on 127.0.0.1 in development). Keys go in once and never come back to the page.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  KNOWN_SECRETS, appRoot, availableGB, isPackaged, logsDir, machineProfile, profileLine, slotHolder, suggestedWorkspace, updateSettings, loadSettings, type SecretStore,
} from '@sancho/platform';
import { lastBuild, studioApi, type StudioContext } from '@sancho/app';
import { libraryDir } from '@sancho/assets/library-dir';
import { reportText, writeReport, type Report } from './report.ts';
import { buildData, buildSupport, currentJob, jobView, listPlans, pictureLeft, startBuild, stopBuild, waitOf } from './build-job.ts';
import { findEpisodes, importEpisodes, importPreview, initWorkspace, installLibrary, workspaceState } from './workspace.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** free memory one render page needs before a picture starts (the renderer's own figure, read once) */
let pageGB: number | null = null;
async function pageMemory(): Promise<number> {
  pageGB ??= ((await import('@sancho/render/node/resources')) as { ONE_PAGE_GB: number }).ONE_PAGE_GB;
  return pageGB;
}
/** the interface of the whole program lives in the app package */
export const UI_DIR = path.resolve(HERE, '..', '..', 'app', 'ui');
/** the caption typeface of the videos (media's file) is the title typeface of the window */
const CAPTION_FONT = path.resolve(HERE, '..', '..', 'media', 'fonts', 'Montserrat-Black.ttf');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
};
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

/** What the API needs from the shell: dialogs, opening folders, the key store, the self-test options. */
export interface ShellBridge {
  pickFolder(o: { title: string; defaultPath?: string; create?: boolean }): Promise<string | null>;
  pickFile(o: { title: string; filters: { name: string; extensions: string[] }[]; defaultPath?: string }): Promise<string | null>;
  openPath(p: string): Promise<void>;
  secrets(): { store: SecretStore | null; problem?: string };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (status: number, message: string) => json(status, { error: message });

/** The project's production folder on the asset-factory Mac, offered for import when it is there. */
export function productionGuess(): string | null {
  const env = process.env.SANCHO_PRODUCTION;
  if (env && fs.existsSync(env)) return env;
  const cfg = path.join(appRoot(), 'config.local.json');
  if (!isPackaged() && fs.existsSync(cfg)) {
    const c = JSON.parse(fs.readFileSync(cfg, 'utf8')) as { projectRoot?: string; productionDir?: string };
    if (c.projectRoot) { const p = path.join(c.projectRoot, c.productionDir ?? 'production'); if (fs.existsSync(p)) return p; }
  }
  return null;
}

/** The reference video of the acceptance: the asset library's (the only one an installed program has), else the
 *  project's by the tree's config (pipeline's referenceVideo keeps the same order). */
export function referenceFile(): string | null {
  const lib = path.join(libraryDir(), 'refs', 'reference.mp4');
  if (fs.existsSync(lib)) return lib;
  if (isPackaged()) return null;
  for (const f of ['config.local.json', 'config.json', 'config.example.json']) {
    const cfg = path.join(appRoot(), f);
    if (!fs.existsSync(cfg)) continue;
    const c = JSON.parse(fs.readFileSync(cfg, 'utf8')) as { projectRoot?: string; referenceVideo?: string };
    if (!c.referenceVideo) return null;
    const p = path.isAbsolute(c.referenceVideo) ? c.referenceVideo : path.join(c.projectRoot ?? '', c.referenceVideo);
    return fs.existsSync(p) ? p : null;
  }
  return null;
}

/** The working folder of this run: the one of the command line (SANCHO_WORKSPACE, as pipeline reads it), else the
 *  one chosen at first start. */
export function currentWorkspace(): string | null {
  return process.env.SANCHO_WORKSPACE ? path.resolve(process.env.SANCHO_WORKSPACE) : loadSettings().workspace ?? null;
}

/** What the studio needs from the shell: the working folder, the dialogs, where the publish files are. */
function studioContext(bridge: ShellBridge): StudioContext {
  return {
    workspace: currentWorkspace,
    now: () => Date.now(),
    reference: referenceFile,
    publishingDir: () => (process.env.SANCHO_PUBLISHING ? path.resolve(process.env.SANCHO_PUBLISHING) : loadSettings().publishing ?? null),
    setPublishingDir: (dir) => { updateSettings((x) => ({ ...x, publishing: dir })); },
    pickFolder: (o) => bridge.pickFolder(o),
    openPath: (p) => bridge.openPath(p),
    // the keys of the screens' services come from the shell's store on both systems (media's «Голос» on Windows)
    secret: async (name) => bridge.secrets().store?.get(name) ?? null,
  };
}

let running: Promise<Report> | null = null;

/** Run the self-test once at a time and keep the report in the logs and settings. */
export async function selftestNow(bridge: ShellBridge, extra: { golden?: boolean } = {}): Promise<Report> {
  if (running) return running;
  running = (async () => {
    const { runSelftest } = await import('./selftest.ts'); // Electron only: the API itself loads in plain Node
    const r = await runSelftest({ workspace: currentWorkspace(), secrets: bridge.secrets(), golden: extra.golden });
    const files = writeReport(r);
    updateSettings((x) => ({ ...x, selftest: { at: r.at, ok: r.ok, build: `${r.build.version} ${r.build.commit ?? ''}`.trim(), report: files.json } }));
    return r;
  })();
  try { return await running; } finally { running = null; }
}

function lastReport(): Report | null {
  const f = path.join(logsDir(), 'selftest-last.json');
  return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as Report) : null;
}

type ServerHandle = (req: Request) => Promise<Response>;
let server: ServerHandle | null | undefined;

/** @sancho/server's handle, when the package is there (empty until sancho-engine-app lands it). */
async function serverHandle(): Promise<ServerHandle | null> {
  if (server !== undefined) return server;
  const entry = path.join(appRoot(), 'packages', 'server', 'src', 'index.ts');
  if (!fs.existsSync(entry)) return (server = null);
  const m = (await import(pathToFileURL(entry).href)) as { handle?: ServerHandle };
  return (server = typeof m.handle === 'function' ? m.handle : null);
}

async function body<T>(req: Request): Promise<T> {
  const t = await req.text();
  return (t ? JSON.parse(t) : {}) as T;
}

async function desktopApi(req: Request, route: string, bridge: ShellBridge): Promise<Response> {
  const m = req.method;
  if (route === 'status' && m === 'GET') {
    const s = loadSettings();
    const w = currentWorkspace();
    return json(200, {
      workspace: w ? workspaceState(w) : null, suggested: suggestedWorkspace(), production: productionGuess(),
      selftest: s.selftest ?? null, packaged: isPackaged(),
      // the screens name paths from the working folder's root and the home as «~», never in full
      home: os.homedir(),
    });
  }
  if (route === 'selftest' && m === 'GET') return json(200, lastReport());
  if (route === 'selftest' && m === 'POST') {
    const r = await selftestNow(bridge);
    return json(200, { ...r, text: reportText(r) });
  }
  if (route === 'profile' && m === 'GET') {
    const p = machineProfile({ dir: currentWorkspace() ?? undefined });
    return json(200, { ...p, line: profileLine(p) });
  }
  if (route === 'workspace' && m === 'POST') {
    const b = await body<{ path?: string; pick?: boolean }>(req);
    const dir = b.pick ? await bridge.pickFolder({ title: 'Рабочая папка Sancho Engine', defaultPath: b.path ?? suggestedWorkspace(), create: true }) : b.path;
    if (!dir) return json(200, { cancelled: true });
    const state = initWorkspace(dir);
    updateSettings((x) => ({ ...x, workspace: state.dir }));
    return json(200, state);
  }
  const ws = currentWorkspace();
  if (route === 'library' && m === 'POST') {
    if (!ws) return fail(409, 'сначала выбери рабочую папку');
    const b = await body<{ file?: string }>(req);
    const file = b.file ?? await bridge.pickFile({ title: 'Архив библиотеки ассетов', filters: [{ name: 'Библиотека Sancho', extensions: ['zip'] }] });
    if (!file) return json(200, { cancelled: true });
    return json(200, installLibrary(ws, file));
  }
  if (route === 'episodes' && m === 'GET') {
    const src = new URL(req.url).searchParams.get('from') ?? productionGuess();
    return json(200, { from: src, episodes: src && fs.existsSync(src) ? findEpisodes(src) : [] });
  }
  if (route === 'import' && m === 'POST') {
    if (!ws) return fail(409, 'сначала выбери рабочую папку');
    const b = await body<{ from?: string; pick?: boolean; only?: string[]; list?: boolean }>(req);
    const from = b.pick ? await bridge.pickFolder({ title: 'Папка с эпизодами (production или одна её часть)', defaultPath: b.from ?? productionGuess() ?? undefined }) : b.from ?? productionGuess();
    if (!from) return json(200, { cancelled: true });
    // first what the folder holds, episode by episode (a whole production folder is gigabytes of sound); then the chosen ones
    if (b.list) return json(200, { from, choices: importPreview(from, ws) });
    return json(200, { from, ...importEpisodes(from, ws, b.only) });
  }
  if (route === 'secrets' && m === 'GET') {
    const { store, problem } = bridge.secrets();
    return json(200, { where: store?.where ?? null, problem: problem ?? null, keys: Object.entries(KNOWN_SECRETS).map(([name, title]) => ({ name, title, set: store ? store.has(name) : false })) });
  }
  if (route === 'secrets' && m === 'POST') {
    const { store, problem } = bridge.secrets();
    if (!store) return fail(503, problem ?? 'хранилище ключей недоступно');
    const b = await body<{ name?: string; value?: string }>(req);
    if (!b.name || !(b.name in KNOWN_SECRETS)) return fail(400, 'неизвестный ключ');
    store.set(b.name, (b.value ?? '').trim());
    return json(200, { name: b.name, set: true });
  }
  if (route.startsWith('secrets/') && m === 'DELETE') {
    const { store } = bridge.secrets();
    if (!store) return fail(503, 'хранилище ключей недоступно');
    return json(200, { deleted: store.delete(decodeURIComponent(route.slice(8))) });
  }
  if (route === 'build' && m === 'GET') {
    const job = currentJob();
    const support = await buildSupport();
    // data the build reads besides the episode: missing ones would stop it at its first stage (4.2), say so before the button
    const data = support.ok && ws ? await buildData(ws) : null;
    // one heavy job at a time on the machine: who holds the slot now (another program's build, a render of another tool)
    const holder = slotHolder();
    const free = Math.round(availableGB() * 10) / 10;
    const pageGB = await pageMemory();
    const machine = { availableGB: free, pageGB, busy: holder && holder.pid !== process.pid ? { name: holder.name, since: holder.at } : null, own: holder && holder.pid === process.pid ? { name: holder.name, since: holder.at } : null };
    // why the last build of this window is a draft and not a release: the build's own word, from its log
    const why = job?.state === 'done' && job.result && !job.result.release && ws ? (lastBuild(ws, job.plan)?.reason ?? null) : null;
    return json(200, {
      support, data: data && { ok: data.ok, missing: data.from.none, detail: data.detail }, plans: ws ? listPlans(ws) : [],
      job: job ? { ...jobView(job), wait: waitOf(job, { availableGB: free, pageGB, holder }), left: pictureLeft(job), why } : null, machine,
    });
  }
  if (route === 'build/stop' && m === 'POST') {
    if (!(await buildSupport()).stop) return fail(409, 'эта сборка программы ещё не умеет останавливать сборку ролика: она дойдёт до конца или до выхода из программы');
    if (!stopBuild()) return fail(409, 'сборка сейчас не идёт');
    return json(200, { stopping: true });
  }
  if (route === 'build' && m === 'POST') {
    if (!ws) return fail(409, 'сначала выбери рабочую папку');
    const b = await body<{ plan?: string; draft?: boolean; shots?: [number, number] }>(req);
    if (!b.plan || !listPlans(ws).includes(b.plan)) return fail(400, `нет такого плана в рабочей папке: ${b.plan ?? ''}`);
    const shots = Array.isArray(b.shots) && b.shots.length === 2 && b.shots.every((n) => Number.isInteger(n) && n > 0) && b.shots[0] <= b.shots[1] ? b.shots : undefined;
    if (b.shots && !shots) return fail(400, 'планы «с» и «по»: целые числа от 1, «с» не больше «по»');
    try { const job = await startBuild(b.plan, { draft: !!b.draft, shots }); return json(200, jobView(job)); }
    catch (e) { return fail(409, (e as Error).message); }
  }
  if (route === 'open' && m === 'POST') {
    const b = await body<{ what?: string }>(req);
    const job = currentJob();
    const p = b.what === 'logs' ? logsDir() : b.what === 'workspace' ? ws : b.what === 'report' ? lastReport()?.files?.text
      : b.what === 'release' ? (job?.result?.release ?? job?.result?.draft ?? null) : b.what === 'build-dir' ? (job?.result?.dir ?? null) : null;
    if (!p) return fail(404, 'нечего открыть');
    await bridge.openPath(p);
    return json(200, { opened: p });
  }
  return fail(404, `нет такого запроса: ${m} /api/desktop/${route}`);
}

/** The handler of sancho://app/: interface files and the API. */
export function appHandler(bridge: ShellBridge): (req: Request) => Promise<Response> {
  return async (req) => {
    const u = new URL(req.url);
    if (u.host !== 'app') return new Response('нет', { status: 404 });
    try {
      if (u.pathname.startsWith('/api/desktop/')) return await desktopApi(req, u.pathname.slice('/api/desktop/'.length), bridge);
      if (u.pathname.startsWith('/api/app/')) return await studioApi(req, u.pathname.slice('/api/app/'.length), studioContext(bridge));
      if (u.pathname.startsWith('/api/')) {
        const h = await serverHandle();
        return h ? await h(req) : fail(404, 'API приложения ещё не подключён (packages/server)');
      }
      if (u.pathname === '/font/caption.ttf') return fs.existsSync(CAPTION_FONT) ? new Response(fs.readFileSync(CAPTION_FONT), { headers: { 'content-type': 'font/ttf', 'cache-control': 'max-age=86400' } }) : new Response('нет файла', { status: 404 });
      const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname);
      const file = path.resolve(UI_DIR, '.' + path.posix.normalize(rel));
      if (!file.startsWith(UI_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return new Response('нет файла', { status: 404 });
      return new Response(fs.readFileSync(file), { headers: { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP, 'cache-control': 'no-store' } });
    } catch (e) {
      return fail(500, String((e as Error).message ?? e));
    }
  };
}
