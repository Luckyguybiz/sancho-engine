// Preview of every zone of the library from the warehouse cameras (WH.Data zones[].cams), place lighting, no actors.
// The own-renderer half of the M2 sheet "zone next to Studio"; the Studio half comes from the warehouse previews.
//
//   node packages/render/src/node/preview-zones.ts --lib DIR --out DIR [--cams main,low] [--size 540x960]
import fs from 'node:fs';
import path from 'node:path';
import type { CFrame, SceneState } from '@sancho/assets/contract';
import { encodePng, toRgb } from '@sancho/assets/png';
import { HeadlessRenderer } from './headless.ts';
import { startRun } from './runs.ts';

interface Cam { pos: number[]; look: number[]; fov: number }
interface Entry { id: string; chunk: string; ru?: string; cams?: Record<string, Cam> }

/** Camera CFrame looking from pos to look with world up (Roblox CFrame.lookAt). */
export function lookAt(pos: number[], look: number[]): CFrame {
  const f = [look[0] - pos[0], look[1] - pos[1], look[2] - pos[2]];
  const fl = Math.hypot(f[0], f[1], f[2]) || 1;
  const z = [-f[0] / fl, -f[1] / fl, -f[2] / fl];            // back
  // right = up x back with up = (0, 1, 0)
  let x = [z[2], 0, -z[0]];
  const xl = Math.hypot(x[0], x[1], x[2]) || 1; x = x.map((v) => v / xl);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return [pos[0], pos[1], pos[2], x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
}

if (import.meta.main) {
  const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d ?? (() => { throw new Error('нужен ' + n); })(); };
  const lib = arg('--lib'), out = arg('--out'), want = arg('--cams', 'main').split(','), [w, h] = arg('--size', '540x960').split('x').map(Number);
  const idx = JSON.parse(fs.readFileSync(path.join(lib, JSON.parse(fs.readFileSync(path.join(lib, 'library.json'), 'utf8')).zoneIndex), 'utf8')) as Entry[];
  const light = JSON.parse(fs.readFileSync(path.join(lib, 'lighting', 'hub-v003.json'), 'utf8'));
  startRun('preview-zones', out);
  // a zone overview is a preview: what is missing is drawn yellow, counted on the frame and printed below
  const r = await HeadlessRenderer.start({ library: lib, width: w, height: h, fonts: { SanchoBlack: 'fonts/Montserrat-Black.ttf' }, mode: 'preview' });
  try {
    for (const z of idx) for (const c of want) {
      const cam = z.cams?.[c];
      if (!cam) continue;
      // warehouse cams are for the landscape Studio view; the portrait frame keeps the horizontal angle
      const fovY = 2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * (16 / 9)) * (180 / Math.PI);
      const state: SceneState = { version: 1, t: 0, frame: 0, fps: 30, shot: `${z.id}-${c}`, zone: z.id, camera: { cf: lookAt(cam.pos, cam.look), fovY: Math.min(fovY, 90) }, actors: [], props: [], labels: [], fx: [], light };
      const f = await r.render(state);
      fs.writeFileSync(path.join(out, `${z.id}-${c}.png`), encodePng(toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba })));
      console.log(z.id, c, `${f.timing.totalMs.toFixed(0)} мс`, f.missing.length ? `нет: ${f.missing.length}` : '');
    }
  } finally { await r.close(); }
}
