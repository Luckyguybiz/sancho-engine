// A video of a block world (ADR 0012) from a plan file, on the own renderer: the plan's shots in the engine's own shot
// format (actors with poses, faces and actions, the camera, effects), timed by seconds instead of a voice track;
// spoken lines as coloured text at the bottom of the frame; a contact sheet. A probe tool: no voice, no finish, no gates
// (those are laid out for the portrait format).
//
//   node packages/backends/own/tools/render-blocky.ts PLAN.json OUT.mp4 --lib BLOCKY_LIB [--final] [--workers N]
//        [--shots 2-4] [--sheet OUT.jpg] [--stills DIR [--at 1.5,7] [--tune '{"sun":2}']] [--timing]
//
// PLAN.json: { id, fps, width, height, cast, shots: [{ dur, at, actors, cam, fx }], captions: [{ t0, t1, text, color }] }.
// --stills draws single frames (the middle of every shot, or --at seconds) instead of the video; --timing prints the
// time of each still's frame.
import fs from 'node:fs';
import path from 'node:path';
import { evaluate, resolveEpisode, shotIndexAt, type EvalContext, type PoseLibrary, type RigMetrics, type Rules, type WarehouseProp } from '@sancho/core';
import type { CastEntry, Episode, ShotSpec } from '@sancho/schema';
import { encodePng, toRgb } from '@sancho/assets/png';
import { runProgram } from '@sancho/platform';
import '@sancho/render/node/chrome';
import { renderHost } from '@sancho/render/node/host';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { codecArgs, countFrames } from '@sancho/render/node/encode';
import { startServer } from '@sancho/render/node/server';
import { renderVideo, segmentsDir, type ShotRange } from '../src/video.ts';

interface Caption { t0: number; t1: number; text: string; color: string }
interface BlockyPlan {
  id: string; fps: number; width: number; height: number;
  cast: Record<string, CastEntry>;
  shots: (Omit<ShotSpec, 'w'> & { dur: number })[];
  captions?: Caption[];
}

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const [planFile, out] = a;
const lib = opt('--lib');
if (!planFile || !out || !lib) { console.log('render-blocky.ts PLAN.json OUT.mp4 --lib BLOCKY_LIB [--final] [--workers N] [--shots 2-4] [--sheet OUT.jpg] [--stills DIR [--at 1.5,7]] [--timing]'); process.exit(2); }
const library = path.resolve(lib);
const plan = JSON.parse(fs.readFileSync(path.resolve(planFile), 'utf8')) as BlockyPlan;
const readLib = <T>(rel: string): T => JSON.parse(fs.readFileSync(path.join(library, rel), 'utf8')) as T;
const strip = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));

// the episode: one "word" at the start of every shot, so the shots keep their seconds; the rules are off
let t = 0;
const starts = plan.shots.map((s) => { const t0 = t; t += s.dur; return t0; });
const total = Math.round(t * 1e4) / 1e4;
const episode: Episode = {
  schema: 'sancho-episode/1', id: plan.id, fps: plan.fps, start: 0, end: total, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
  words: starts.map((s, i) => ({ i, word: `shot${i + 1}`, start: s, end: s + 0.1 })),
  cast: plan.cast,
  shots: plan.shots.map(({ dur: _dur, ...s }, i) => ({ ...s, w: i }) as ShotSpec),
};
const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;
const resolved = resolveEpisode(episode, RULES);
if (resolved.errors.length) { console.error(`план ${plan.id} не сходится:\n  ${resolved.errors.join('\n  ')}`); process.exit(1); }
const poses = Object.assign({}, ...['poses/poses.json', 'poses/engine-poses.json', 'poses/blocky-poses.json'].filter((f) => fs.existsSync(path.join(library, f))).map((f) => strip(readLib(f)))) as PoseLibrary;
const ctx: EvalContext = {
  episode, resolved, poses,
  rigs: readLib<{ actors: Record<string, RigMetrics> }>('rigs.json').actors,
  whProps: readLib<{ props: Record<string, WarehouseProp> }>('props/metrics.json').props,
  // the plan's cameras are set by hand (cam.auto false or an eye): the portrait safe zone of the engine is not used
  frame: { top: 0, head_target: 0.2, hero_target: 0.3 },
};
const fps = plan.fps, W = plan.width, H = plan.height;
const state = (time: number) => evaluate(ctx, time);

// ---------------------------------------------------------------- stills
const stillsDir = opt('--stills');
if (stillsDir) {
  const at = (opt('--at') ?? '').split(',').filter(Boolean).map(Number);
  const moments = at.length ? at : resolved.shots.map((s) => (s.t0 + s.t1) / 2);
  fs.mkdirSync(stillsDir, { recursive: true });
  const r = await HeadlessRenderer.start({ library, width: W, height: H, fonts: {}, tune: opt('--tune') ? JSON.parse(opt('--tune')!) : undefined });
  try {
    for (const m of moments) {
      const f = await r.render(state(m));
      const name = `t${m.toFixed(2).replace('.', '_')}.png`;
      fs.writeFileSync(path.join(stillsDir, name), encodePng(toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba })));
      console.log(name, `план ${shotIndexAt(resolved.shots, m) + 1}`, a.includes('--timing') ? `кадр ${f.timing.totalMs.toFixed(0)} мс (GPU ${f.timing.gpuMs.toFixed(0)}, сцена ${f.timing.setupMs.toFixed(0)}, передача ${f.timing.postMs.toFixed(0)})` : '');
    }
    if (a.includes('--timing')) {
      // a run of frames of one shot, as a video draws them: the first frames carry the loading, the rest is the pace
      const t0 = moments[0], n = 40, times: number[] = [];
      for (let i = 0; i < n; i++) { const f = await r.render(state(t0 + i / fps)); times.push(f.timing.totalMs); }
      const tail = times.slice(8).sort((x, y) => x - y);
      console.log(`подряд ${n} кадров с ${t0.toFixed(2)} с: медиана ${tail[Math.floor(tail.length / 2)].toFixed(1)} мс на кадр (${(1000 / tail[Math.floor(tail.length / 2)]).toFixed(1)} к/с на одной странице), ${W}x${H}`);
    }
  } finally { await r.close(); }
  process.exit(0);
}

// ---------------------------------------------------------------- video
let from = 0, to = Math.round(total * fps);
const range = opt('--shots');
if (range) {
  const [s0, s1] = range.split('-').map(Number);
  const pick = resolved.shots.filter((_, i) => i + 1 >= s0 && i + 1 <= (s1 ?? s0));
  if (!pick.length) throw new Error(`планов ${range} нет: в плане ${resolved.shots.length}`);
  from = Math.round(pick[0].t0 * fps); to = Math.round(pick[pick.length - 1].t1 * fps);
}
const shots: ShotRange[] = [];
for (let i = from; i < to; i++) {
  const id = String(shotIndexAt(resolved.shots, i / fps) + 1);
  const last = shots[shots.length - 1];
  if (last && last.id === id) last.end = i + 1 - from; else shots.push({ id, start: i - from, end: i + 1 - from });
}
const outAbs = path.resolve(out);
const quality = a.includes('--final') ? 'final' : 'draft';
const captions = (plan.captions ?? []).filter((c) => c.t1 > from / fps && c.t0 < to / fps);
const clean = captions.length ? outAbs.replace(/\.mp4$/, '.clean.mp4') : outAbs;
let last = 0;
const res = await renderVideo({
  library, frames: to - from, fps, state: (i) => state((i + from) / fps), shots, out: clean, cacheDir: segmentsDir(), quality, width: W, height: H, fonts: {},
  workers: opt('--workers') ? Number(opt('--workers')) : undefined,
  onProgress: (p) => { if (p.done - last >= 30 || p.done === p.total) { last = p.done; process.stderr.write(`\r${p.done}/${p.total} кадров`); } },
});
process.stderr.write('\n');

if (captions.length) {
  // each line as a transparent picture of the frame's size, drawn by the page host with the library's font, laid over
  // its seconds by ffmpeg
  const dir = fs.mkdtempSync(path.join(path.dirname(outAbs), '.captions-'));
  const server = await startServer({ library });
  const page = await renderHost().open({ width: 640, height: 360 });
  try {
    await page.goto(`${server.url}/`);
    const draw = (c: Caption) => `(async () => {
      // loaded once a page; FontFaceSet.check is no test here: it says yes for a family it has never heard of
      if (!window.blockyCaptionFont) { const f = new FontFace('BlockyCaption', 'url(/lib/fonts/Montserrat-Black.ttf)'); await f.load(); document.fonts.add(f); window.blockyCaptionFont = true; }
      const cv = document.createElement('canvas'); cv.width = ${W}; cv.height = ${H};
      const g = cv.getContext('2d');
      const text = ${JSON.stringify(c.text)};
      let size = Math.round(${H} * 0.062);
      g.font = size + 'px BlockyCaption';
      while (g.measureText(text).width > ${W} * 0.86 && size > 20) { size -= 2; g.font = size + 'px BlockyCaption'; }
      g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
      const x = ${W} / 2, y = Math.round(${H} * 0.905);
      g.strokeStyle = 'rgba(12,12,16,0.95)'; g.lineWidth = Math.round(size * 0.22); g.strokeText(text, x, y + Math.round(size * 0.05));
      g.fillStyle = ${JSON.stringify(c.color)}; g.fillText(text, x, y);
      return cv.toDataURL('image/png');
    })()`;
    const inputs: string[] = [], chain: string[] = [];
    let prev = '0:v';
    for (const [i, c] of captions.entries()) {
      const url = await page.evaluate<string>(draw(c), 60000);
      const file = path.join(dir, `caption-${i + 1}.png`);
      fs.writeFileSync(file, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
      inputs.push('-i', file);
      const t0 = Math.max(0, c.t0 - from / fps), t1 = c.t1 - from / fps;
      chain.push(`[${prev}][${i + 1}:v]overlay=0:0:enable='between(t,${t0.toFixed(3)},${t1.toFixed(3)})'[v${i + 1}]`);
      prev = `v${i + 1}`;
    }
    runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', clean, ...inputs, '-filter_complex', chain.join(';'), '-map', `[${prev}]`,
      ...codecArgs({ quality, hardware: true }), '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-r', String(fps), '-movflags', '+faststart', outAbs]);
    if (countFrames(outAbs) !== to - from) throw new Error(`после титров в ролике ${countFrames(outAbs)} кадров вместо ${to - from}`);
  } finally {
    await page.close(); await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(clean, { force: true });
  }
}

const sheet = opt('--sheet');
if (sheet) {
  // one frame a second (the middle of each second), eight in a row
  const n = Math.max(1, Math.floor((to - from) / fps)), cols = Math.min(8, n);
  runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', outAbs, '-vf', `select='not(mod(n-${Math.floor(fps / 2)},${fps}))',scale=480:-2,tile=${cols}x${Math.ceil(n / cols)}:padding=4:margin=4:color=white`, '-frames:v', '1', '-q:v', '3', path.resolve(sheet)]);
}
const drawn = res.shots.filter((s) => !s.cached);
console.log(JSON.stringify({
  id: plan.id, out: outAbs, size: `${W}x${H}`, fps, frames: res.frames, seconds: Number(total.toFixed(2)), codec: res.codec, quality, workers: res.workers,
  wallSeconds: Number(res.seconds.toFixed(1)), msPerDrawnFrame: Number(res.msPerFrame.toFixed(1)), framesPerSecond: res.msPerFrame ? Number((1000 / res.msPerFrame).toFixed(1)) : null,
  cached: res.shots.filter((s) => s.cached).map((s) => s.id), drawn: drawn.map((s) => ({ shot: s.id, frames: s.frames, seconds: Number(s.seconds.toFixed(1)) })),
  ...(sheet ? { sheet: path.resolve(sheet) } : {}),
}, null, 1));
