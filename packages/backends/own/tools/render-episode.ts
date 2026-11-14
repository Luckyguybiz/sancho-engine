// Render a whole plan (or some of its shots) with the own renderer, no Studio: states from core evaluate, scene from the
// library. Integration tool (imports the pipeline loader); the product path will be `sancho build --backend own` in the app.
//
//   node packages/backends/own/tools/render-episode.ts ID OUT.mp4 [--lib DIR (default: the locked library)] [--workers N]
//        [--final] [--fps 60] [--shots 1-12 | --from S --to S] [--report]
//
// ID is a plan id or a script id with its variant (scripts-2026-11-13/granny-loud:director). The motion is a function
// of time, so --fps samples it at any rate (the plan's own by default). Segments are cached per shot in .cache/segments
// by the hash of everything that makes their pixels: a changed shot is drawn again, the others come from the cache.
// --report writes OUT.report.json and OUT.report.md beside the video: frames, ms a frame, pages, memory, cache.
import fs from 'node:fs';
import path from 'node:path';
import { evaluate, shotIndexAt, shotLabel } from '@sancho/core';
import { loadConfig, loadEpisode, loadScriptEpisode, parseScriptId, solveEpisode } from '@sancho/pipeline';
import { availableGB } from '@sancho/platform';
import { requireLibrary } from '@sancho/assets/library-dir';
import { renderVideo, segmentsDir, type ShotRange } from '../src/video.ts';

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const [id, out] = a;
if (!id || !out) { console.log('render-episode.ts ID OUT.mp4 [--lib DIR] [--workers N] [--final] [--fps 60] [--shots 1-12 | --from S --to S] [--report]'); process.exit(2); }
const lib = opt('--lib') ? path.resolve(opt('--lib')!) : requireLibrary();
const cfg = loadConfig();
const isScript = fs.existsSync(path.join(cfg.projectRoot, cfg.productionDir, parseScriptId(id).base, 'script.json'));
const L = isScript ? loadScriptEpisode(id, cfg) : loadEpisode(id);
// the solved version of the plan (staging and cameras): read back when it exists, solved within the budget otherwise
await solveEpisode(L.ctx, L.rules.frame as unknown as Parameters<typeof solveEpisode>[1], L.solveDir);
const ep = L.ctx.episode;
const fps = Number(opt('--fps', String(ep.fps)));
const all = L.ctx.resolved.shots;
let t0 = Number(opt('--from', '0')), t1 = Number(opt('--to', String(ep.end - ep.start)));
const range = opt('--shots');
if (range) {
  // by the plan's shot number n, as on the sheets and in `sancho build`: the parts of a split shot (18a, 18b) come whole
  const [s0, s1] = range.split('-').map(Number);
  const pick = all.filter((s, i) => { const n = s.n ?? i + 1; return n >= s0 && n <= (s1 ?? s0); });
  if (!pick.length) throw new Error(`планов ${range} нет: в плане ${all.length}`);
  t0 = Math.min(...pick.map((s) => s.t0)); t1 = Math.max(...pick.map((s) => s.t1));
}
const from = Math.max(0, Math.round(t0 * fps));
const to = Math.min(Math.round(Math.round((ep.end - ep.start) * 1e4) / 1e4 * fps), Math.round(t1 * fps));
const shots: ShotRange[] = [];
for (let i = from; i < to; i++) {
  const k = shotIndexAt(all, i / fps), s = shotLabel(all[k], k);
  const last = shots[shots.length - 1];
  if (last && last.id === s) last.end = i + 1 - from; else shots.push({ id: s, start: i - from, end: i + 1 - from });
}
// memory over the run: the least free memory of the machine and the most the tool itself held
const free0 = availableGB();
let freeMin = free0, rssMax = process.memoryUsage().rss;
const probe = setInterval(() => { freeMin = Math.min(freeMin, availableGB()); rssMax = Math.max(rssMax, process.memoryUsage().rss); }, 500);
let last = 0;
let res: Awaited<ReturnType<typeof renderVideo>>;
try {
  res = await renderVideo({
    library: lib, hide: ep.hide, frames: to - from, fps, state: (i) => evaluate(L.ctx, (i + from) / fps), shots, out: path.resolve(out),
    cacheDir: segmentsDir(), quality: a.includes('--final') ? 'final' : 'draft',
    workers: opt('--workers') ? Number(opt('--workers')) : undefined,
    onProgress: (p) => { if (p.done - last >= 60 || p.done === p.total) { last = p.done; process.stderr.write(`\r${p.done}/${p.total} кадров`); } },
  });
} finally { clearInterval(probe); }
process.stderr.write('\n');
const outAbs = path.resolve(out);
fs.writeFileSync(outAbs.replace(/\.mp4$/, '.shots.json'), JSON.stringify(shots));
const cachedShots = res.shots.filter((s) => s.cached).map((s) => s.id);
const report = {
  id, out: outAbs, fps, from: from / fps, to: to / fps, frames: res.frames, seconds: Number(res.seconds.toFixed(1)),
  msPerFrame: Number(res.msPerFrame.toFixed(1)), workers: res.workers, budget: res.reason, codec: res.codec,
  memory: { freeAtStartGB: Number(free0.toFixed(2)), freeMinGB: Number(freeMin.toFixed(2)), takenGB: Number((free0 - freeMin).toFixed(2)), toolRssMaxGB: Number((rssMax / 2 ** 30).toFixed(2)) },
  cached: cachedShots, drawn: res.shots.filter((s) => !s.cached).map((s) => ({ shot: s.id, frames: s.frames, seconds: Number(s.seconds.toFixed(1)) })),
};
if (a.includes('--report')) {
  fs.writeFileSync(outAbs.replace(/\.mp4$/, '.report.json'), JSON.stringify(report, null, 1) + '\n');
  const md = [
    `# Проба своего рендера · ${id}`, '',
    `- Отрезок: ${report.from.toFixed(2)}-${report.to.toFixed(2)} с, ${fps} к/с, ${res.frames} кадров, 1080x1920, режим final (кадр без ассета останавливает работу).`,
    `- Время: ${report.seconds} с, ${report.msPerFrame} мс на нарисованный кадр с кодированием (${res.codec}).`,
    `- Рабочих страниц: ${res.workers} (${res.reason}).`,
    `- Память: свободно в начале ${report.memory.freeAtStartGB} ГБ, меньше всего ${report.memory.freeMinGB} ГБ (занято прогоном и всем остальным на машине до ${report.memory.takenGB} ГБ); сам инструмент до ${report.memory.toolRssMaxGB} ГБ.`,
    `- Из кэша: ${cachedShots.length ? `планы ${cachedShots.join(', ')}` : 'ничего'}; нарисованы: ${report.drawn.map((d) => `${d.shot} (${d.frames} к, ${d.seconds} с)`).join(', ') || 'ничего'}.`,
    '',
  ].join('\n');
  fs.writeFileSync(outAbs.replace(/\.mp4$/, '.report.md'), md);
}
console.log(JSON.stringify(report, null, 1));
