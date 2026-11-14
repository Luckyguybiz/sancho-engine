// Render SceneStates headless and compare each frame with a Studio reference: SSIM (full frame and by region),
// milliseconds per frame, side-by-side picture (Studio left, own right) and an SSIM heat map.
//
//   node packages/render/src/node/compare.ts --lib DIR --states states/SET --refs DIR --pairs 2.500=f75.png,2.700=f81.png --out DIR [--tune '{...}']

import fs from 'node:fs';
import path from 'node:path';
import type { SceneState } from '@sancho/assets/contract';
import { decodePng, encodePng, toRgb, type Image } from '@sancho/assets/png';
import { downscale, heat, regionMean, sideBySide, ssim } from '../image/ssim.ts';
import { HeadlessRenderer, type Frame } from './headless.ts';
import { startRun } from './runs.ts';

export interface ComparePair { state: string; ref: string }
export interface CompareRow {
  state: string; ref: string; out: string; ssim: number; ssimHalf: number;
  regions: Record<string, number>; timing: Frame['timing']; missing: string[];
}

export const REGIONS: Record<string, [number, number, number, number]> = {
  'верх (небо)': [0, 0, 1, 0.25], 'середина': [0, 0.25, 1, 0.6], 'низ': [0, 0.6, 1, 1],
  'центр (герой)': [0.2, 0.3, 0.8, 0.9],
};

export async function compare(o: { lib: string; pairs: ComparePair[]; out: string; tune?: object; fonts?: Record<string, string>; repeat?: number; accept?: string[] }): Promise<{ rows: CompareRow[]; info: Record<string, string>; warmMs: number[] }> {
  fs.mkdirSync(o.out, { recursive: true });
  const r = await HeadlessRenderer.start({ library: o.lib, tune: o.tune, fonts: o.fonts, accept: o.accept });
  const rows: CompareRow[] = [];
  const warmMs: number[] = [];
  try {
    for (const p of o.pairs) {
      const state = JSON.parse(fs.readFileSync(path.join(o.lib, p.state), 'utf8')) as SceneState;
      const f = await r.render(state);
      for (let i = 0; i < (o.repeat ?? 0); i++) warmMs.push((await r.render(state)).timing.totalMs);
      const own: Image = toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba });
      const ref = toRgb(decodePng(fs.readFileSync(p.ref)));
      const base = path.basename(p.state, '.json');
      const outPng = path.join(o.out, `${base}-own.png`);
      fs.writeFileSync(outPng, encodePng(own));
      const s = ssim(ref, own);
      const sh = ssim(downscale(ref, 2), downscale(own, 2));
      fs.writeFileSync(path.join(o.out, `${base}-side.png`), encodePng(sideBySide(ref, own)));
      fs.writeFileSync(path.join(o.out, `${base}-ssim.png`), encodePng(downscale(heat(s), 2)));
      rows.push({
        state: p.state, ref: p.ref, out: outPng, ssim: s.ssim, ssimHalf: sh.ssim,
        regions: Object.fromEntries(Object.entries(REGIONS).map(([k, v]) => [k, regionMean(s, ...v)])),
        timing: f.timing, missing: f.missing,
      });
    }
  } finally {
    await r.close();
  }
  return { rows, info: r.info, warmMs };
}

function arg(name: string, def?: string): string {
  const i = process.argv.indexOf(name);
  if (i < 0) { if (def !== undefined) return def; throw new Error(`нужен ${name}`); }
  return process.argv[i + 1];
}

if (import.meta.main) {
  const lib = arg('--lib'), set = arg('--states'), refs = arg('--refs'), out = arg('--out');
  const pairs = arg('--pairs').split(',').map((x) => { const [t, f] = x.split('='); return { state: `${set}/state-${t}.json`, ref: path.join(refs, f) }; });
  const tune = JSON.parse(arg('--tune', '{}'));
  // known gaps accepted by name (a golden file's "accept"), every other missing asset stops the run (4.2)
  const accept = process.argv.includes('--accept') ? (JSON.parse(fs.readFileSync(arg('--accept'), 'utf8')) as { accept?: string[] }).accept ?? [] : [];
  const fonts = { SanchoBlack: 'fonts/Montserrat-Black.ttf', SanchoBold: 'fonts/Montserrat-Bold.ttf' };
  startRun('compare', out);
  const res = await compare({ lib, pairs, out, tune, fonts, repeat: Number(arg('--repeat', '0')), accept });
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(res, null, 1));
  console.log(JSON.stringify(res.info));
  for (const x of res.rows) console.log(path.basename(x.state), 'SSIM', x.ssim.toFixed(4), 'half', x.ssimHalf.toFixed(4), Object.entries(x.regions).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(', '), 'ms', JSON.stringify(x.timing), x.missing.length ? 'missing ' + x.missing.join(', ') : '');
  if (res.warmMs.length) console.log('warm ms', res.warmMs.map((x) => x.toFixed(1)).join(' '));
}
