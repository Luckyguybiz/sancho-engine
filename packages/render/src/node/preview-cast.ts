// Cast preview from the library: every character in each outfit, standing in a row, and a row of emotion faces.
// The own-renderer half of the M2 sheet "character next to Studio".
//
//   node packages/render/src/node/preview-cast.ts --lib DIR --out DIR [--only max,lily] [--size 1080x1920]
import fs from 'node:fs';
import path from 'node:path';
import type { ActorState, CFrame, CharacterAsset, SceneState } from '@sancho/assets/contract';
import { encodePng, toRgb } from '@sancho/assets/png';
import { HeadlessRenderer } from './headless.ts';
import { lookAt } from './preview-zones.ts';
import { startRun } from './runs.ts';

const EMOTIONS = ['calm', 'joy', 'smirk', 'anger', 'fear', 'horror', 'cry', 'confusion', 'pride'];

export function castState(c: CharacterAsset, light: SceneState['light'], mode: 'outfits' | 'faces'): SceneState {
  const outfits = Object.keys(c.outfits).slice(0, 4);
  const items = mode === 'outfits' ? outfits.map((o) => ({ outfit: o, face: 'calm' })) : EMOTIONS.slice(0, 4).map((f) => ({ outfit: outfits[0], face: f }));
  const gap = 3.2, x0 = -((items.length - 1) * gap) / 2;
  // far from every zone: a clean sky behind the row; actors face the camera (look along +Z)
  const base = [0, 5000, 0];
  const actors: ActorState[] = items.map((it, i) => ({
    id: `${c.id}-${i}`, character: c.id, outfit: it.outfit, face: it.face, scale: 1, visible: true, joints: {},
    root: [base[0] + x0 + i * gap, base[1] + 3, base[2], -1, 0, 0, 0, 1, 0, 0, 0, -1] as unknown as CFrame,
  }));
  const span = items.length * gap;
  const dist = mode === 'outfits' ? Math.max(9, span * 1.9) : Math.max(6, span * 1.1);
  const lookY = mode === 'outfits' ? base[1] + 3 : base[1] + 4.4;
  return {
    version: 1, t: 0, frame: 0, fps: 30, shot: `${c.id}-${mode}`, zone: 'none',
    camera: { cf: lookAt([base[0], lookY + 0.3, base[2] + dist], [base[0], lookY, base[2]]), fovY: 40 },
    actors, props: [], labels: [], fx: [], light,
  };
}

/** One head close-up with an emotion face, like the warehouse acceptance sheet. */
export function faceState(c: CharacterAsset, light: SceneState['light'], face: string): SceneState {
  const outfit = Object.keys(c.outfits)[0];
  const sizes = (c as CharacterAsset & { bodySizes?: Record<string, number[]> }).bodySizes;
  const k = sizes?.Torso ? sizes.Torso[1] / 2 : 1;
  const base = [0, 5000, 0];
  const headY = base[1] + 3 * k + 1.5 * k;
  return {
    version: 1, t: 0, frame: 0, fps: 30, shot: `${c.id}-${face}`, zone: 'none',
    camera: { cf: lookAt([0, headY + 0.15 * k, base[2] + 4.2 * k], [0, headY - 0.1 * k, base[2]]), fovY: 30 },
    actors: [{ id: c.id, character: c.id, outfit, face, scale: 1, visible: true, joints: {}, root: [0, base[1] + 3 * k, 0, -1, 0, 0, 0, 1, 0, 0, 0, -1] as unknown as CFrame }],
    props: [], labels: [], fx: [], light,
  };
}

if (import.meta.main) {
  const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d ?? (() => { throw new Error('нужен ' + n); })(); };
  const lib = arg('--lib'), out = arg('--out'), [w, h] = arg('--size', '1080x1080').split('x').map(Number);
  const only = arg('--only', '').split(',').filter(Boolean);
  const light = JSON.parse(fs.readFileSync(path.join(lib, 'lighting', 'hub-v003.json'), 'utf8'));
  const chars = fs.readdirSync(path.join(lib, 'characters')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(lib, 'characters', f), 'utf8')) as CharacterAsset)
    .filter((c) => !only.length || only.includes(c.id));
  startRun('preview-cast', out);
  const r = await HeadlessRenderer.start({ library: lib, width: w, height: h });
  try {
    for (const c of chars) {
      const f = await r.render(castState(c, light, 'outfits'));
      fs.writeFileSync(path.join(out, `${c.id}-outfits.png`), encodePng(toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba })));
      for (const e of EMOTIONS) {
        const g = await r.render(faceState(c, light, e));
        fs.writeFileSync(path.join(out, `${c.id}-face-${e}.png`), encodePng(toRgb({ width: g.width, height: g.height, channels: 4, data: g.rgba })));
      }
      const miss = [...new Set(f.missing.filter((m) => !m.startsWith('zone')))];
      console.log(c.id, miss.length ? `нет: ${miss.slice(-4).join(', ')}` : 'ok');
    }
  } finally { await r.close(); }
}
