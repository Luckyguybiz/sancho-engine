// Renders given SceneStates with whatever render host is registered and writes the frames as PNG with their hashes.
// The shell runs it with --render-spec FILE (hidden Electron windows); tools/compare-hosts.ts runs the same states
// through the external Chrome and compares both: proof that the program draws what the development renderer draws.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { encodePng } from '@sancho/assets/png';
import type { SceneState } from '@sancho/schema';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { renderHost } from '@sancho/render/node/host';

export interface RenderSpec {
  library: string;
  fonts?: Record<string, string>;
  accept?: string[];
  width?: number;
  height?: number;
  /** state files, absolute or relative to the library */
  states: string[];
  out: string;
}

export interface RenderedFrame { state: string; png: string; sha256: string; width: number; height: number; missing: string[] }
export interface RenderSpecResult { host: string; browser: string; frames: RenderedFrame[] }

export async function renderSpec(spec: RenderSpec): Promise<RenderSpecResult> {
  fs.mkdirSync(spec.out, { recursive: true });
  const r = await HeadlessRenderer.start({ library: spec.library, fonts: spec.fonts, accept: spec.accept, width: spec.width, height: spec.height });
  const frames: RenderedFrame[] = [];
  try {
    for (const s of spec.states) {
      const file = path.isAbsolute(s) ? s : path.join(spec.library, s);
      const f = await r.render(JSON.parse(fs.readFileSync(file, 'utf8')) as SceneState);
      const png = path.join(spec.out, path.basename(file).replace(/\.json$/, '.png'));
      fs.writeFileSync(png, encodePng({ width: f.width, height: f.height, channels: 4, data: Buffer.from(f.rgba) }, 6));
      frames.push({ state: s, png, sha256: createHash('sha256').update(f.rgba).digest('hex'), width: f.width, height: f.height, missing: f.missing });
    }
  } finally {
    await r.close();
  }
  const result = { host: renderHost().name, browser: await renderHost().version(), frames };
  fs.writeFileSync(path.join(spec.out, 'frames.json'), JSON.stringify(result, null, 1) + '\n');
  return result;
}
