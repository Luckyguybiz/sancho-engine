// Render a whole plan with the own renderer, no Studio: states from core evaluate, scene from the library.
// Integration tool (imports the pipeline loader); the product path will be `sancho build --backend own` in the app.
//
//   node packages/backends/own/tools/render-episode.ts PLAN_ID OUT.mp4 [--lib DIR (default: the locked library)] [--workers N] [--final] [--from S --to S]
import fs from 'node:fs';
import path from 'node:path';
import { evaluate, shotIndexAt } from '@sancho/core';
import { loadEpisode, solveEpisode } from '@sancho/pipeline';
import type { FrameRules } from '@sancho/gates';
import { renderVideo, type ShotRange } from '../src/video.ts';
import { requireLibrary } from '@sancho/assets/library-dir';

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const [id, out] = a;
if (!id || !out) { console.log('render-episode.ts PLAN_ID OUT.mp4 [--lib DIR] [--workers N] [--final] [--from S --to S]'); process.exit(2); }
const lib = opt('--lib') ? path.resolve(opt('--lib')!) : requireLibrary();
const L = loadEpisode(id);
// the solved version of the plan (staging and cameras): read back when it exists, solved within the budget otherwise
await solveEpisode(L.ctx, L.rules.frame as unknown as FrameRules, L.solveDir);
const ep = L.ctx.episode;
const fps = ep.fps;
const total = Math.round(Math.round((ep.end - ep.start) * 1e4) / 1e4 * fps);
const from = Math.max(0, Math.round(Number(opt('--from', '0')) * fps));
const to = Math.min(total, Math.round(Number(opt('--to', String(total / fps))) * fps));
const shots: ShotRange[] = [];
for (let i = from; i < to; i++) {
  const s = String(shotIndexAt(L.ctx.resolved.shots, i / fps));
  const last = shots[shots.length - 1];
  if (last && last.id === s) last.end = i + 1 - from; else shots.push({ id: s, start: i - from, end: i + 1 - from });
}
let last = 0;
const res = await renderVideo({
  library: lib, hide: ep.hide, frames: to - from, fps, state: (i) => evaluate(L.ctx, (i + from) / fps), shots, out: path.resolve(out),
  cacheDir: path.resolve(lib, '..', 'segments'), quality: a.includes('--final') ? 'final' : 'draft',
  workers: opt('--workers') ? Number(opt('--workers')) : undefined,
  onProgress: (p) => { if (p.done - last >= 60 || p.done === p.total) { last = p.done; process.stderr.write(`\r${p.done}/${p.total} кадров`); } },
});
process.stderr.write('\n');
fs.writeFileSync(path.resolve(out).replace(/\.mp4$/, '.shots.json'), JSON.stringify(shots));
console.log(JSON.stringify({ ...res, shots: res.shots.map((s) => `${s.id}:${s.frames}${s.cached ? ' кэш' : ` ${s.seconds.toFixed(1)}с`}`) }, null, 1));
