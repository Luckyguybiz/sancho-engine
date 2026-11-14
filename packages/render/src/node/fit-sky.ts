// Measure the sky of a lighting preset from Studio frames: our renderer marks the sky pixels of the same camera
// (debug view), each pixel gets its view elevation, Studio colours are averaged per half degree. The gradient goes
// into the library lighting preset (skyGradient) and is drawn finished, past tone mapping and grade.
//
//   node packages/render/src/node/fit-sky.ts --lib DIR --states states/SET --refs DIR --pairs 2.500=a.png,... --lighting lighting/hub-v003.json

import fs from 'node:fs';
import path from 'node:path';
import type { SceneState } from '@sancho/assets/contract';
import { decodePng, toRgb } from '@sancho/assets/png';
import { HeadlessRenderer } from './headless.ts';

export function elevation(state: SceneState, x: number, y: number, w: number, h: number): number {
  const c = state.camera.cf, t = Math.tan((state.camera.fovY * Math.PI) / 360), a = w / h;
  const dx = ((x + 0.5) / w * 2 - 1) * t * a, dy = (1 - (y + 0.5) / h * 2) * t, dz = -1;
  // world direction = R * (dx, dy, dz); only its y matters
  const wy = c[6] * dx + c[7] * dy + c[8] * dz;
  const n = Math.hypot(dx, dy, dz);
  return (Math.asin(Math.max(-1, Math.min(1, wy / n))) * 180) / Math.PI;
}

/** Angle in degrees between the view ray through pixel (x, y) and a world direction. */
export function angleTo(state: SceneState, x: number, y: number, w: number, h: number, dir: readonly number[]): number {
  const c = state.camera.cf, t = Math.tan((state.camera.fovY * Math.PI) / 360), a = w / h;
  const dx = ((x + 0.5) / w * 2 - 1) * t * a, dy = (1 - (y + 0.5) / h * 2) * t, dz = -1;
  const v = [c[3] * dx + c[4] * dy + c[5] * dz, c[6] * dx + c[7] * dy + c[8] * dz, c[9] * dx + c[10] * dy + c[11] * dz];
  const n = Math.hypot(v[0], v[1], v[2]) * Math.hypot(dir[0], dir[1], dir[2]);
  return (Math.acos(Math.max(-1, Math.min(1, (v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2]) / n))) * 180) / Math.PI;
}

/** pairs: a state (path inside the library, or absolute) and the Studio frame of it. sun: leave the pixels within
 *  sunAvoid degrees of the sun out of the gradient (the disc is drawn on its own). */
export async function fitSky(o: { lib: string; pairs: { state: string; ref: string }[]; step?: number; minPixels?: number; accept?: string[]; hide?: string[]; sun?: number[]; sunAvoid?: number }): Promise<number[][]> {
  const step = o.step ?? 0.5;
  const bins = new Map<number, number[][]>();
  const r = await HeadlessRenderer.start({ library: o.lib, tune: { debug: 'skymask' }, accept: o.accept, hide: o.hide, mode: 'preview' });
  try {
    for (const p of o.pairs) {
      const state = JSON.parse(fs.readFileSync(path.isAbsolute(p.state) ? p.state : path.join(o.lib, p.state), 'utf8')) as SceneState;
      const f = await r.render(state);
      const ref = toRgb(decodePng(fs.readFileSync(p.ref)));
      for (let y = 0; y < f.height; y += 2) for (let x = 0; x < f.width; x += 2) {
        const i = (y * f.width + x) * 4;
        // inside the sky only (not on its antialiased border with geometry)
        if (f.rgba[i] < 250 || (x > 2 && f.rgba[i - 8] < 250) || (y > 2 && f.rgba[i - 8 * f.width] < 250)) continue;
        if (o.sun && angleTo(state, x, y, f.width, f.height, o.sun) < (o.sunAvoid ?? 14)) continue;
        const e = Math.round(elevation(state, x, y, f.width, f.height) / step) * step;
        const j = (y * ref.width + x) * 3;
        const list = bins.get(e) ?? [];
        list.push([ref.data[j], ref.data[j + 1], ref.data[j + 2]]);
        bins.set(e, list);
      }
    }
  } finally {
    await r.close();
  }
  const out: number[][] = [];
  for (const [e, list] of [...bins].sort((a, b) => a[0] - b[0])) {
    if (list.length < (o.minPixels ?? 40) || e < 1) continue; // the horizon row mixes with roofs and ground
    const med = [0, 1, 2].map((c) => { const v = list.map((q) => q[c]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; });
    out.push([e, ...med]);
  }
  // light smoothing over three bins
  return out.map((row, i) => {
    const nb = out.slice(Math.max(0, i - 1), i + 2);
    return [row[0], ...[1, 2, 3].map((c) => Math.round(nb.reduce((s, q) => s + q[c], 0) / nb.length))];
  });
}

if (import.meta.main) {
  const arg = (n: string) => { const i = process.argv.indexOf(n); if (i < 0) throw new Error('нужен ' + n); return process.argv[i + 1]; };
  const lib = arg('--lib'), set = arg('--states'), refs = arg('--refs');
  const pairs = arg('--pairs').split(',').map((x) => { const [t, f] = x.split('='); return { state: `${set}/state-${t}.json`, ref: path.join(refs, f) }; });
  // known gaps accepted by name (a golden file's "accept"), every other missing asset stops the fit (4.2)
  const accept = process.argv.includes('--accept') ? (JSON.parse(fs.readFileSync(arg('--accept'), 'utf8')) as { accept?: string[] }).accept ?? [] : [];
  const g = await fitSky({ lib, pairs, accept });
  const lf = path.join(lib, arg('--lighting'));
  const L = JSON.parse(fs.readFileSync(lf, 'utf8'));
  L.skyGradient = g;
  fs.writeFileSync(lf, JSON.stringify(L, null, 1) + '\n');
  console.log(`${g.length} точек, ${g[0]?.[0]}..${g[g.length - 1]?.[0]} градусов: ${JSON.stringify(g.filter((_, i) => i % 6 === 0))}`);
}
