// Fit the look constants (Tune) to Studio reference frames of the same states: coordinate descent on mean SSIM at
// half resolution. Repeatable calibration step for a new zone or lighting preset; the result goes into the preset.
//
//   node packages/render/src/node/calibrate.ts --lib DIR --states states/SET --refs DIR --pairs 2.500=a.png,... [--rounds 2]

import fs from 'node:fs';
import path from 'node:path';
import type { SceneState } from '@sancho/assets/contract';
import { decodePng, toRgb, type Image } from '@sancho/assets/png';
import { DEFAULT_TUNE, type Tune } from '../browser/world.ts';
import { downscale, ssim } from '../image/ssim.ts';
import { HeadlessRenderer } from './headless.ts';

type NumKey = 'sun' | 'hemi' | 'ambient' | 'env' | 'bg' | 'exposure' | 'bloomScale' | 'fog';
const STEPS: Record<NumKey, number> = { sun: 0.25, hemi: 0.15, ambient: 0.15, env: 0.15, bg: 0.08, exposure: 0.15, bloomScale: 0.3, fog: 0.0006 };

export async function calibrate(o: { lib: string; pairs: { state: string; ref: string }[]; start?: Partial<Tune>; rounds?: number; fonts?: Record<string, string>; log?: (s: string) => void; accept?: string[] }): Promise<{ tune: Tune; score: number; history: { tune: Partial<Tune>; score: number }[] }> {
  const log = o.log ?? (() => {});
  const states = o.pairs.map((p) => JSON.parse(fs.readFileSync(path.join(o.lib, p.state), 'utf8')) as SceneState);
  const refs = o.pairs.map((p) => downscale(toRgb(decodePng(fs.readFileSync(p.ref))), 2));
  const r = await HeadlessRenderer.start({ library: o.lib, tune: o.start, fonts: o.fonts, accept: o.accept });
  const history: { tune: Partial<Tune>; score: number }[] = [];
  let tune: Tune = { ...DEFAULT_TUNE, ...(o.start ?? {}) };
  const score = async (t: Tune): Promise<number> => {
    await r.tune(t);
    let s = 0;
    for (let i = 0; i < states.length; i++) {
      const f = await r.render(states[i]);
      const own: Image = downscale(toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba }), 2);
      s += ssim(refs[i], own).ssim;
    }
    s /= states.length;
    history.push({ tune: { ...t }, score: s });
    return s;
  };
  try {
    let best = await score(tune);
    log(`start ${best.toFixed(4)}`);
    for (const tm of ['roblox', 'neutral', 'aces', 'agx'] as const) {
      if (tm === tune.toneMapping) continue;
      const s = await score({ ...tune, toneMapping: tm });
      if (s > best) { best = s; tune = { ...tune, toneMapping: tm }; log(`toneMapping ${tm} ${s.toFixed(4)}`); }
    }
    for (let round = 0; round < (o.rounds ?? 2); round++) {
      const scale = round === 0 ? 1 : 0.5;
      for (const k of Object.keys(STEPS) as NumKey[]) {
        let improved = true;
        while (improved) {
          improved = false;
          for (const dir of [1, -1]) {
            const v = Math.max(0, tune[k] + dir * STEPS[k] * scale);
            const s = await score({ ...tune, [k]: v });
            if (s > best + 1e-4) { best = s; tune = { ...tune, [k]: +v.toFixed(5) }; improved = true; log(`${k} ${v.toFixed(4)} ${s.toFixed(4)}`); break; }
          }
        }
      }
    }
    return { tune, score: best, history };
  } finally {
    await r.close();
  }
}

if (import.meta.main) {
  const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d ?? (() => { throw new Error('нужен ' + n); })(); };
  const lib = arg('--lib'), set = arg('--states'), refs = arg('--refs');
  const pairs = arg('--pairs').split(',').map((x) => { const [t, f] = x.split('='); return { state: `${set}/state-${t}.json`, ref: path.join(refs, f) }; });
  const fonts = { SanchoBlack: 'fonts/Montserrat-Black.ttf', SanchoBold: 'fonts/Montserrat-Bold.ttf' };
  // known gaps accepted by name (a golden file's "accept"), every other missing asset stops the run (4.2)
  const accept = process.argv.includes('--accept') ? (JSON.parse(fs.readFileSync(arg('--accept'), 'utf8')) as { accept?: string[] }).accept ?? [] : [];
  const res = await calibrate({ lib, pairs, rounds: Number(arg('--rounds', '2')), start: JSON.parse(arg('--start', '{}')), fonts, log: (s) => console.log(s), accept });
  console.log(JSON.stringify({ tune: res.tune, score: res.score, evals: res.history.length }));
}
