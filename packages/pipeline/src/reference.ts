// A reference of an episode for another backend (the own renderer draws the same episode and compares shot by shot):
// the episode with its solved shots, and SceneState at the start, the middle and the end of every shot, with the hashes
// of the core and the data they came from. Written through temp files.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { codeVersion, systemTool } from '@sancho/platform';
import { fileURLToPath } from 'node:url';
import { evaluate } from '@sancho/core';
import type { Loaded } from './load.ts';
import { checkReferenceCorridors, REFERENCE_CORRIDORS_DATA, type ReferenceCorridors } from '@sancho/schema';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export function exportReference(L: Loaded, outDir: string, picture?: string): { states: number; dir: string } {
  fs.mkdirSync(outDir, { recursive: true });
  const ctx = L.ctx;
  // the code version through platform (the build stamp of the installed program, Git in a source tree)
  const commit = codeVersion(REPO).commit ?? 'неизвестен';
  const dirty = (systemTool('git', ['-C', REPO, 'status', '--porcelain', 'packages/core', 'packages/pipeline', 'packages/gates']) ?? '').trim() !== '';
  const data = Object.fromEntries(['rigs-hub-v003.json', 'props-hub-v003.json', 'zones-hub-v003.json', 'world-hub-v003.json.gz']
    .map((f) => [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, 'packages/backends/studio/data', f))).digest('hex')]));
  const states = ctx.resolved.shots.flatMap((s, i) => [s.t0 + 1 / ctx.episode.fps, (s.t0 + s.t1) / 2, s.t1 - 1 / ctx.episode.fps]
    .map((t) => ({ shot: i + 1, t: +t.toFixed(4), frame: Math.floor(t * ctx.episode.fps + 1e-6), state: evaluate(ctx, t) })));
  const write = (name: string, body: Buffer | string) => { const p = path.join(outDir, name); fs.writeFileSync(`${p}.tmp`, body); fs.renameSync(`${p}.tmp`, p); };
  write('episode.json', JSON.stringify({ id: ctx.episode.id, core_commit: commit, core_dirty: dirty, data, frame: ctx.frame, episode: ctx.episode, shots: ctx.resolved.shots, staging: L.staging, cameras: L.cameras }, null, 1));
  write('states-per-shot.json.gz', zlib.gzipSync(JSON.stringify(states)));
  write('README.md', [
    `# ${ctx.episode.id} · reference states`, '',
    `Core ${commit}${dirty ? ' (with uncommitted changes)' : ''}. ${ctx.resolved.shots.length} shots, ${states.length} SceneStates: one frame after the start, the middle and one frame before the end of every shot (frame n is time n / fps).`,
    'episode.json: the episode, its solved shots (staging and camera solvers applied), the frame rules and the hashes of the data the states came from.',
    picture ? `Studio picture of the same frames: ${path.basename(picture)} (frame n of the video is time n / fps).` : '', '',
  ].join('\n'));
  return { states: states.length, dir: outDir };
}

let table: ReferenceCorridors | null = null;
/** the table of the reference and the corridors of 1.2 (packages/schema/data, written by media's measurer; the gates
 *  judge the model of the video against it before the render, media's accept the video after it) */
export function referenceTable(): ReferenceCorridors {
  if (!table) {
    const f = path.join(path.dirname(fileURLToPath(import.meta.resolve('@sancho/schema'))), '..', REFERENCE_CORRIDORS_DATA);
    table = checkReferenceCorridors(JSON.parse(fs.readFileSync(f, 'utf8')), f);
  }
  return table;
}
