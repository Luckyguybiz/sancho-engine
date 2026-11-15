// The still of a shot for the Plan screen: a small frame of one state from the own renderer, kept by the hash of what
// makes its pixels. A table of 80 to 90 shots fills from the cache at once; only the stills whose state, library or
// renderer changed are drawn, in one page that stays open between calls, so an edit of one shot redraws one frame.
//
// The caller gives the states (the app evaluates the plan at the moment it wants: the middle of the shot, its key word).
// Frames are drawn in preview mode: a missing asset is a marked stand-in and comes back in `missing`, never a stop.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SceneState } from '@sancho/schema';
import { encodePng, toRgb } from '@sancho/assets/png';
import { REPO_ROOT, requireLibrary } from '@sancho/assets/library-dir';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import '@sancho/render/node/chrome'; // the default render host when the program registers none
import { renderHost } from '@sancho/render/node/host';
import { heavySlot } from '@sancho/platform';
import { DEFAULT_FONTS, rendererKey } from './video.ts';

export interface StillRequest { id: string; state: SceneState }

export interface ShotStill {
  id: string;
  /** content key of the still: the same state on the same library and renderer has the same key */
  key: string;
  /** PNG of the frame */
  file: string;
  /** true when the file was already there and nothing was drawn */
  cached: boolean;
  /** assets the frame lacks (drawn as stand-ins, the frame carries the preview mark) */
  missing: string[];
  /** time of the draw, 0 for a cached still */
  ms: number;
}

export interface StillOptions {
  library?: string;
  /** default: stillsDir() */
  cacheDir?: string;
  /** default 270 x 480: a table cell; the key holds the size */
  width?: number;
  height?: number;
  /** the episode's hidden models (hide_models) */
  hide?: string[];
  fonts?: Record<string, string>;
  /** how long the page stays open after a call for the next one, ms (default 60 s; 0 closes at once) */
  idleMs?: number;
  /** how long to wait for the machine's heavy slot while another job draws, ms (default 10 min) */
  waitMs?: number;
  onWait?: (why: string) => void;
}

/** The one place of the still cache: .cache/stills of the checkout, or SANCHO_STILLS. */
export function stillsDir(o: { root?: string } = {}): string {
  if (process.env.SANCHO_STILLS && !o.root) return path.resolve(process.env.SANCHO_STILLS);
  return path.join(o.root ?? REPO_ROOT, '.cache', 'stills');
}

/** Key of a still. The time, the frame number and the shot id of a state do not change a pixel (the page never reads
 *  them), so a plan whose shots only moved in time keeps its stills. */
export function stillKey(state: SceneState, base: string, extra: string): string {
  const { t: _t, frame: _frame, shot: _shot, ...pixels } = state;
  return createHash('sha256').update(base).update(extra).update(JSON.stringify(pixels)).digest('hex').slice(0, 24);
}

/** Stills with a page that stays open between calls. One instance serves one library and size; calls run one at a time. */
export class ShotStills {
  private readonly o: Required<Pick<StillOptions, 'width' | 'height' | 'idleMs' | 'waitMs'>> & StillOptions;
  private readonly library: string;
  private readonly dir: string;
  private renderer: HeadlessRenderer | null = null;
  private rendererFor = '';
  private base: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  /** pages opened so far (a check that cached calls open none) */
  opened = 0;

  constructor(o: StillOptions = {}) {
    this.o = { width: 270, height: 480, idleMs: 60_000, waitMs: 600_000, ...o };
    this.library = o.library ? path.resolve(o.library) : requireLibrary();
    this.dir = o.cacheDir ?? stillsDir();
  }

  /** The stills of the requests, in their order. `onStill` is called as each one is ready (cached ones first). `hide`
   *  here overrides the instance's for this call (another episode on the same library). */
  stills(reqs: StillRequest[], onStill?: (s: ShotStill) => void, hide?: string[]): Promise<ShotStill[]> {
    const run = this.chain.then(() => this.batch(reqs, onStill, hide ?? this.o.hide ?? []));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async batch(reqs: StillRequest[], onStill: ((s: ShotStill) => void) | undefined, hide: string[]): Promise<ShotStill[]> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const fonts = this.o.fonts ?? { ...DEFAULT_FONTS };
    // everything of the renderer and the library that makes pixels; the encoder of a video plays no part in a still
    this.base ??= rendererKey(this.library, { browser: await renderHost().version(), ffmpeg: 'still', encoder: 'png' });
    const extra = `${this.o.width}x${this.o.height}|preview|${hide.join(',')}|${JSON.stringify(fonts)}`;
    fs.mkdirSync(this.dir, { recursive: true });
    const out: ShotStill[] = [];
    const todo: { i: number; req: StillRequest }[] = [];
    reqs.forEach((req, i) => {
      const key = stillKey(req.state, this.base!, extra);
      const file = path.join(this.dir, `${key}.png`), meta = path.join(this.dir, `${key}.json`);
      let missing: string[] | null = null;
      if (fs.existsSync(file) && fs.existsSync(meta)) { try { missing = (JSON.parse(fs.readFileSync(meta, 'utf8')) as { missing: string[] }).missing; } catch { missing = null; } }
      out[i] = { id: req.id, key, file, cached: !!missing, missing: missing ?? [], ms: 0 };
      if (missing) onStill?.(out[i]); else todo.push({ i, req });
    });
    if (!todo.length) { await this.rest(); return out; }
    const slot = await heavySlot('кадр плана', { waitMs: this.o.waitMs, onWait: this.o.onWait });
    try {
      const want = JSON.stringify(hide);
      if (this.renderer && this.rendererFor !== want) await this.drop();
      if (!this.renderer) {
        this.renderer = await HeadlessRenderer.start({ library: this.library, width: this.o.width, height: this.o.height, hide, mode: 'preview', fonts });
        this.rendererFor = want;
        this.opened++;
      }
      for (const { i, req } of todo) {
        const t0 = performance.now();
        const f = await this.renderer.render(req.state);
        const s = out[i];
        // the file appears whole or not at all: written beside and renamed, the list of gaps after it
        const tmp = `${s.file}.part-${process.pid}`;
        fs.writeFileSync(tmp, encodePng(toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba })));
        fs.renameSync(tmp, s.file);
        fs.writeFileSync(s.file.replace(/\.png$/, '.json'), JSON.stringify({ id: req.id, missing: f.missing }));
        s.missing = f.missing;
        s.ms = Math.round(performance.now() - t0);
        onStill?.(s);
      }
    } catch (e) {
      await this.drop(); // a page that failed is not kept for the next call
      throw e;
    } finally { slot.release(); }
    await this.rest();
    return out;
  }

  private async rest(): Promise<void> {
    if (!this.renderer) return;
    if (this.o.idleMs <= 0) { await this.drop(); return; }
    this.timer = setTimeout(() => { this.timer = null; void this.drop(); }, this.o.idleMs);
    this.timer.unref?.();
  }

  private async drop(): Promise<void> {
    const r = this.renderer;
    this.renderer = null;
    if (r) await r.close().catch(() => undefined);
  }

  /** Close the page now (the idle timer does it by itself otherwise). */
  async close(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    await this.chain;
    await this.drop();
  }
}

/** One call: the stills of the requests, the page closed at the end. For a command or a one-off; a program that serves
 *  a screen keeps a ShotStills instead. */
export async function shotStills(reqs: StillRequest[], o: StillOptions & { onStill?: (s: ShotStill) => void } = {}): Promise<ShotStill[]> {
  const s = new ShotStills({ ...o, idleMs: 0 });
  try { return await s.stills(reqs, o.onStill); } finally { await s.close(); }
}
