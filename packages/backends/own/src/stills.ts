// Stills of an episode on the own renderer: one PNG per pick (a shot's middle, its key word, any moment the caller
// chose) and a captioned contact sheet. The caller (sancho stills in cli) loads the episode and picks the states; this
// module only draws them. A final run stops on a missing asset (4.2); a preview draws it and marks the frame.

import fs from 'node:fs';
import path from 'node:path';
import type { SceneState } from '@sancho/schema';
import { encodePng, toRgb } from '@sancho/assets/png';
import { safeId } from '@sancho/assets/safe-path';
import { requireLibrary } from '@sancho/assets/library-dir';
import '@sancho/render/node/chrome';
import { renderHost } from '@sancho/render/node/host';
import type { FrameBoxes } from '@sancho/render/node/boxes';
import { HeadlessRenderer, MissingAssetsError } from '@sancho/render/node/headless';
import type { Tune } from '@sancho/render/browser/world';
import { startServer } from '@sancho/render/node/server';

export interface StillPick { name: string; label: string; state: SceneState }

export interface StillsOptions {
  library?: string;
  /** draw missing assets as stand-ins and mark the frame instead of stopping with 4.2 */
  preview?: boolean;
  /** the episode's hidden models (Episode.hide, from hide_models) */
  hide?: string[];
  /** exact keys of known gaps a check accepts on purpose */
  accept?: string[];
  width?: number;
  height?: number;
  /** font family -> path inside the library (default: the two Montserrat faces of price tags) */
  fonts?: Record<string, string>;
  /** screen boxes from the ID buffer of every pick (heads with and without hair and hats, bodies, labels, props) */
  boxes?: boolean;
  /** contact sheet with the label under every still */
  sheet?: { cols: number; title?: string };
  /** look constants over DEFAULT_TUNE, for calibration probes */
  tune?: Partial<Tune>;
}

export interface StillsResult { files: string[]; sheet?: string; missing: Record<string, string[]>; boxes?: Record<string, FrameBoxes> }

const FONTS = { SanchoBlack: 'fonts/Montserrat-Black.ttf', SanchoBold: 'fonts/Montserrat-Bold.ttf' };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export async function renderStills(picks: StillPick[], outDir: string, o: StillsOptions = {}): Promise<StillsResult> {
  for (const p of picks) safeId(p.name, 'кадра');
  if (new Set(picks.map((p) => p.name)).size !== picks.length) throw new Error('имена кадров повторяются');
  const library = o.library ? path.resolve(o.library) : requireLibrary();
  fs.mkdirSync(outDir, { recursive: true });
  const r = await HeadlessRenderer.start({ library, width: o.width, height: o.height, hide: o.hide, accept: o.accept, mode: o.preview ? 'preview' : 'final', fonts: o.fonts ?? FONTS, tune: o.tune });
  const files: string[] = [];
  const missing: Record<string, string[]> = {};
  let boxes: Record<string, FrameBoxes> | undefined;
  try {
    for (const p of picks) {
      let f;
      try { f = await r.render(p.state); }
      catch (e) { if (e instanceof MissingAssetsError) e.message = `${p.name} (${p.label}): ${e.message}`; throw e; }
      const file = path.join(outDir, `${p.name}.png`);
      fs.writeFileSync(file, encodePng(toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba })));
      files.push(file);
      if (f.missing.length) missing[p.name] = f.missing;
      if (o.boxes) (boxes ??= {})[p.name] = await r.renderBoxes(p.state);
    }
  } finally { await r.close(); }
  if (!o.sheet) return { files, missing, ...(boxes ? { boxes } : {}) };
  return { files, missing, ...(boxes ? { boxes } : {}), sheet: await stillsSheet(picks, outDir, o.sheet) };
}

/** Grid of the stills with their labels (and the count of missing assets in a preview), one JPEG. */
async function stillsSheet(picks: StillPick[], dir: string, s: { cols: number; title?: string }): Promise<string> {
  const cols = Math.max(1, Math.min(s.cols, picks.length));
  const cell = 200;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#fff;font:13px -apple-system,"Segoe UI",Arial,sans-serif;color:#111}
    .w{padding:12px;width:${cols * (cell + 6)}px}h1{font-size:16px;margin:0 0 8px}.g{display:grid;grid-template-columns:repeat(${cols},${cell}px);gap:6px}
    figure{margin:0}img{width:${cell}px;height:${Math.round(cell * 16 / 9)}px;object-fit:cover;display:block}figcaption{font-size:12px;line-height:1.3;padding-top:2px}</style></head>
    <body><div class="w">${s.title ? `<h1>${esc(s.title)}</h1>` : ''}<div class="g">${picks.map((p) => `<figure><img src="/f/${encodeURIComponent(p.name)}.png"><figcaption>${esc(p.label)}</figcaption></figure>`).join('')}</div></div></body></html>`;
  fs.writeFileSync(path.join(dir, 'stills.html'), html);
  const server = await startServer({ library: dir, extra: { '/f/': dir } });
  const page = await renderHost().open({ width: cols * (cell + 6) + 24, height: 900 });
  try {
    await page.goto(`${server.url}/f/stills.html`);
    await page.evaluate('Promise.all([...document.images].map((i) => i.decode()))');
    const h = await page.evaluate<number>('document.querySelector(".w").offsetHeight + 24');
    const shot = await page.capture({ width: cols * (cell + 6) + 24, height: h, format: 'jpeg', quality: 85 });
    const out = path.join(dir, 'stills.jpg');
    fs.writeFileSync(out, shot);
    return out;
  } finally { await page.close(); await server.close(); }
}
