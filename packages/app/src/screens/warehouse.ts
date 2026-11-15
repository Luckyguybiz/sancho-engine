// The requests of the Warehouse screen (docs/APP.md, step 8): what the asset library and the engine offer, found by
// words, each thing with its picture, and what an episode asks of the library that is not there. No logic of its own:
// the list and the search are warehouse(), the pictures are the shot stills of previewState(), the check is assetNeeds()
// over the frames of the episode's plan (the same evaluate a build runs).
import path from 'node:path';
import type { SceneState } from '@sancho/schema';
import { libraryDir } from '@sancho/assets/library-dir';
import { assetNeeds } from '@sancho/backend-own/plan-assets';
import { ShotStills } from '@sancho/backend-own/shot-still';
import { previewState, searchWarehouse, warehouse, type Warehouse, type WarehouseItem, type WarehouseKind } from '@sancho/backend-own/warehouse';
import type { StudioContext } from '../api.ts';
import { fail, json } from '../api.ts';
import { fileResponse, insideFile } from '../files.ts';
import { episodeDirOf } from '../videos.ts';

const KINDS: WarehouseKind[] = ['place', 'hero', 'outfit', 'face', 'pose', 'action', 'effect', 'sound', 'music', 'look'];
const BASE = '/api/app/warehouse/';

// one reading of a library and one page of stills for it, kept while the program runs
let read: { lib: string; data: Warehouse } | null = null;
let stills: { lib: string; s: ShotStills } | null = null;
function library(): string | null { try { return libraryDir(); } catch { return null; } }
function data(lib: string): Warehouse { if (read?.lib !== lib) read = { lib, data: warehouse(lib) }; return read.data; }

/** the address of an item's picture: the file of a face, the still of a place, a hero, an outfit or a pose */
function picture(it: WarehouseItem): string | null {
  if (it.image) return `${BASE}file?p=${encodeURIComponent(it.image)}`;
  if (it.preview) return `${BASE}still?kind=${it.kind}&id=${encodeURIComponent(it.id)}`;
  return null;
}

/** What an episode asks of the library and does not find: every frame's state of its plan through assetNeeds. */
async function checkEpisode(ws: string, id: string, lib: string): Promise<{ id: string; frames: number; shots: number; missing: { what: string; shots: string[] }[] }> {
  type Loaded = { ctx: { episode: { fps?: number }; resolved: { shots: { t0: number; t1: number }[] } } };
  const p = (await import('@sancho/pipeline')) as unknown as { loadScriptEpisode(id: string, cfg: unknown): Loaded; loadEpisode(id: string, cfg: unknown): Loaded };
  const { evaluate } = (await import('@sancho/core')) as unknown as { evaluate(ctx: unknown, t: number): SceneState };
  const cfg = { projectRoot: ws, productionDir: 'episodes', libraryDir: lib, referenceVideo: '', appPort: 0 };
  const L = episodeDirOf(ws, id)?.script ? p.loadScriptEpisode(id, cfg) : p.loadEpisode(id, cfg);
  const fps = L.ctx.episode.fps ?? 30, end = Math.max(0, ...L.ctx.resolved.shots.map((s) => s.t1));
  const missing = new Map<string, Set<string>>();
  const states: SceneState[] = [];
  for (let f = 0; f / fps < end; f++) {
    // a pose the library lacks stops evaluate: named with its shot like every other gap
    try { states.push(evaluate(L.ctx, f / fps)); }
    catch (e) { const i = L.ctx.resolved.shots.findIndex((s) => f / fps >= s.t0 && f / fps < s.t1); const what = `ядро: ${(e as Error).message.slice(0, 200)}`; if (!missing.has(what)) missing.set(what, new Set()); missing.get(what)!.add(String(i + 1)); }
  }
  for (const [what, shots] of Object.entries(assetNeeds(states, lib).missing)) missing.set(what, new Set(shots));
  return { id, frames: states.length, shots: L.ctx.resolved.shots.length, missing: [...missing].sort(([a], [b]) => a.localeCompare(b)).map(([what, shots]) => ({ what, shots: [...shots] })) };
}

export async function handle(req: Request, route: string, ctx: StudioContext): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const lib = library();
  if (!lib) return fail(409, 'библиотека ассетов не поставлена: поставь её на экране «Система»');
  if (req.method !== 'GET') return fail(405, 'склад только показывает и проверяет');

  if (route === 'list') {
    const wh = data(lib), query = (q.get('q') ?? '').trim();
    const hit = query ? new Set(searchWarehouse(wh, query)) : null;
    return json(200, {
      library: wh.library, total: wh.total, query,
      sections: wh.sections.map((s) => {
        const items = hit ? s.items.filter((it) => hit.has(it)) : s.items;
        return { kind: s.kind, title: s.title, count: items.length, items: items.map((it) => ({ kind: it.kind, id: it.id, title: it.title, note: it.note, image: picture(it), data: it.data ?? null })) };
      }),
    });
  }

  if (route === 'file') {
    // pictures of the library only: images/<name>.png
    const p = q.get('p') ?? '';
    const file = /^images\/[A-Za-z0-9_.-]+\.png$/.test(p) ? insideFile(lib, p) : null;
    return file ? fileResponse(req, file) : fail(404, 'нет такой картинки в библиотеке');
  }

  if (route === 'still') {
    const kind = q.get('kind') as WarehouseKind | null, id = q.get('id') ?? '';
    if (!kind || !KINDS.includes(kind)) return fail(400, 'какой вид вещи: нужен kind');
    const state = previewState(lib, { kind, id });
    if (!state) return fail(404, 'у этой вещи нет кадра');
    try {
      if (stills?.lib !== lib) { await stills?.s.close(); stills = { lib, s: new ShotStills({ library: lib, width: 270, height: 480, waitMs: 20_000 }) }; }
      const [still] = await stills.s.stills([{ id: `${kind}:${id}`, state }]);
      return fileResponse(req, still.file);
    } catch (e) { return fail(503, `кадр пока не нарисовать (машина занята тяжёлой задачей или нет памяти): ${(e as Error).message}`); }
  }

  if (route === 'check') {
    const ws = ctx.workspace();
    if (!ws) return fail(409, 'сначала выбери рабочую папку');
    const id = q.get('id');
    if (!id) return fail(400, 'какой ролик: нужен id');
    try { return json(200, { library: path.basename(lib), ...(await checkEpisode(ws, id, lib)) }); }
    catch (e) { return fail(409, `ролик ${id} не проверить: ${(e as Error).message}`); }
  }

  return fail(404, `нет такого запроса: ${route}`);
}
