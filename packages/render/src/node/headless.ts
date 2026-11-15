// Headless renderer: one page of the render host (host.ts: Chrome today, a hidden Electron window later) with one World. render(state) returns the frame's RGBA rows; frames arrive over a
// local POST (raw bytes, no base64), so a 1080x1920 frame costs one GPU readback and one memory copy.

import type { CharacterAsset, SceneState, ZoneChunk } from '@sancho/assets/contract';
import type { Tune } from '../browser/world.ts';
import { boxesFromIds, type FrameBoxes } from './boxes.ts';
import './chrome.ts'; // the default render host when the program registers none
import { renderHost, type RenderPage } from './host.ts';
import { startServer, type PageServer } from './server.ts';

export interface HeadlessOptions {
  library: string;          // library root (zones/, characters/, images/, meshes/, fonts/)
  width?: number;
  height?: number;
  tune?: Partial<Tune>;
  fonts?: Record<string, string>; // family -> path inside the library
  hide?: string[];          // models the plan hides (hide_models), names or dotted paths from Workspace
  /** final (default): a frame that lacks an asset stops with a 4.2 error. preview: missing assets are drawn as stand-ins
   *  and the frame carries a mark along the bottom. */
  mode?: 'final' | 'preview';
  /** exact keys of known gaps a check accepts on purpose (golden frames of the hook dump chunk), never a pattern */
  accept?: string[];
}

/** A frame lacks assets of the library (requirement 4.2). */
export class MissingAssetsError extends Error {
  readonly missing: string[];
  constructor(shot: string, missing: string[]) {
    super(`4.2: в кадре ${shot} нет ассетов (${missing.length}): ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ', ...' : ''}`);
    this.missing = missing;
  }
}

/** The render page can no longer be trusted (its browser profile was removed under it): its frames are refused. */
export class RenderHostLostError extends Error {}

export interface FrameTiming { setupMs: number; gpuMs: number; renderMs: number; postMs: number; totalMs: number }
export interface Frame { rgba: Uint8Array; width: number; height: number; timing: FrameTiming; missing: string[] }

export class HeadlessRenderer {
  private page: RenderPage;
  private server: PageServer;
  readonly info: Record<string, string>;
  readonly width: number;
  readonly height: number;
  readonly mode: 'final' | 'preview';
  private readonly accept: Set<string>;
  private constructor(page: RenderPage, server: PageServer, info: Record<string, string>, width: number, height: number, o: HeadlessOptions) {
    this.page = page; this.server = server; this.info = info; this.width = width; this.height = height;
    this.mode = o.mode ?? 'final';
    this.accept = new Set(o.accept ?? []);
  }
  private waiting = new Map<string, (f: { data: Buffer; w: number; h: number }) => void>();
  private seq = 0;

  static async start(o: HeadlessOptions): Promise<HeadlessRenderer> {
    const width = o.width ?? 1080, height = o.height ?? 1920;
    const server = await startServer({ library: o.library });
    let page: RenderPage | null = null;
    try {
      page = await renderHost().open({ width, height });
      await page.goto(server.url + '/');
      for (let i = 0; i < 200; i++) {
        if (await page.evaluate<boolean>('!!window.sancho')) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      if (!(await page.evaluate<boolean>('!!window.sancho'))) throw new Error('страница рендера не загрузилась: ' + page.console.slice(-5).join(' | '));
      const fonts = Object.fromEntries(Object.entries(o.fonts ?? {}).map(([k, v]) => [k, '/lib/' + v]));
      const info = await page.evaluate<Record<string, string>>(`window.sancho.init(${JSON.stringify({ width, height, library: '/lib', tune: o.tune ?? {}, fonts, hide: o.hide ?? [], preview: o.mode === 'preview' })})`);
      const r = new HeadlessRenderer(page, server, { ...info, browser: page.browser }, width, height, o);
      server.onFrame((id, data, w, h) => { const f = r.waiting.get(id); if (f) { r.waiting.delete(id); f({ data, w, h }); } });
      return r;
    } catch (e) {
      await page?.close();
      await server.close();
      throw e;
    }
  }

  async zone(z: ZoneChunk): Promise<{ ms: number; missing: string[] }> {
    return this.page.evaluate(`window.sancho.zone(${JSON.stringify(z)})`, 300000);
  }

  async character(c: CharacterAsset): Promise<void> {
    await this.page.evaluate(`window.sancho.character(${JSON.stringify(c)})`);
  }

  /** ID buffer of a state: per pixel the index into legend (0 the world), from 24-bit colours. Missing assets do not stop it. */
  async renderIds(state: SceneState): Promise<{ ids: Uint32Array; width: number; height: number; legend: string[] }> {
    const id = `i${++this.seq}`;
    const arrived = new Promise<{ data: Buffer; w: number; h: number }>((r) => this.waiting.set(id, r));
    const t = await this.page.evaluate<{ legend: string[] }>(`window.sancho.ids(${JSON.stringify(state)}, ${JSON.stringify(id)}, '/frame', ${JSON.stringify(this.server.token)})`);
    const f = await this.received(id, arrived);
    this.trusted();
    if (f.data.length !== f.w * f.h * 4) throw new Error(`ID-кадр ${id}: ${f.data.length} байт вместо ${f.w * f.h * 4}`);
    const ids = new Uint32Array(f.w * f.h);
    for (let i = 0, j = 0; i < ids.length; i++, j += 4) {
      const v = f.data[j] | (f.data[j + 1] << 8) | (f.data[j + 2] << 16);
      if (v >= t.legend.length) throw new Error(`ID-кадр ${id}: номер ${v} вне легенды из ${t.legend.length}`);
      ids[i] = v;
    }
    return { ids, width: f.w, height: f.h, legend: t.legend };
  }

  /** Screen boxes of what the state really shows (actors' heads and bodies, labels, props, effects), from the ID buffer. */
  async renderBoxes(state: SceneState): Promise<FrameBoxes> {
    const r = await this.renderIds(state);
    return boxesFromIds(r.ids, r.width, r.height, r.legend);
  }

  async tune(t: Partial<Tune>): Promise<void> {
    await this.page.evaluate(`window.sancho.tune(${JSON.stringify(t)})`);
  }

  async render(state: SceneState): Promise<Frame> {
    this.trusted();
    const id = `f${++this.seq}`;
    const t0 = performance.now();
    const arrived = new Promise<{ data: Buffer; w: number; h: number }>((r) => this.waiting.set(id, r));
    const t = await this.page.evaluate<Omit<FrameTiming, 'totalMs'> & { missing: string[] }>(`window.sancho.frame(${JSON.stringify(state)}, ${JSON.stringify(id)}, '/frame', ${JSON.stringify(this.server.token)})`);
    const f = await this.received(id, arrived);
    this.trusted();
    if (f.data.length !== f.w * f.h * 4) throw new Error(`кадр ${id}: ${f.data.length} байт вместо ${f.w * f.h * 4}`);
    const { missing, ...timing } = t;
    if (this.mode === 'final') {
      const bad = missing.filter((m) => !this.accept.has(m));
      if (bad.length) throw new MissingAssetsError(state.shot, bad);
    }
    return { rgba: new Uint8Array(f.data.buffer, f.data.byteOffset, f.data.byteLength), width: f.w, height: f.h, missing, timing: { ...timing, totalMs: performance.now() - t0 } };
  }

  /** The page sends the pixels before its call returns; a frame that has not come 30 s later is an error, not a wait
   *  forever. */
  /** A frame of a page whose browser lost its profile is refused (RenderHostLostError): the caller drops what it was
   *  writing, nothing of that page reaches a cache. */
  private trusted(): void {
    const why = this.page.lost?.();
    if (why) throw new RenderHostLostError(why);
  }

  private async received<T>(id: string, arrived: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, rej) => { timer = setTimeout(() => { this.waiting.delete(id); rej(new Error(`кадр ${id} не пришёл от страницы рендера за 30 с: ${this.page.console.slice(-3).join(' | ')}`)); }, 30000); });
    try { return await Promise.race([arrived, late]); } finally { clearTimeout(timer); }
  }

  consoleTail(n = 20): string[] { return this.page.console.slice(-n); }

  async close(): Promise<void> {
    await this.page.close();
    await this.server.close();
  }
}
