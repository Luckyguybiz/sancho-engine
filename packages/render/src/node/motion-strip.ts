// Motion strip: every Nth frame of some shots of a finished video on one sheet, in order, captioned with the shot, the
// frame and the time, so one look tells whether the heroes and the camera move or stand. The frames are taken from the
// video in one pass and deleted once the sheet is built (DEFECTS E3).
//
//   node packages/render/src/node/motion-strip.ts --video V.mp4 --shots V.shots.json --ids 1,2,3,4 --out STRIP.jpg
//        [--every 10] [--fps 60] [--cols 10] [--title ...] [--keep-frames]
//
// V.shots.json is what render-episode.ts writes beside the video: [{ id, start, end }] in frames of the video.

import fs from 'node:fs';
import path from 'node:path';
import './chrome.ts';
import { framesAt } from './compare-videos.ts';
import { renderHost } from './host.ts';
import { dropFrames } from './runs.ts';
import { startServer } from './server.ts';

export interface StripShot { id: string; start: number; end: number }

/** Frame numbers of the strip: every `every`-th frame of each chosen shot, its first frame included. */
export function stripFrames(shots: StripShot[], ids: string[], every: number): { shot: string; n: number }[] {
  const out: { shot: string; n: number }[] = [];
  for (const id of ids) {
    const s = shots.find((x) => x.id === id);
    if (!s) throw new Error(`плана ${id} нет в списке планов ролика`);
    for (let n = s.start; n < s.end; n += every) out.push({ shot: id, n });
  }
  return out;
}

export async function motionStrip(o: { video: string; shots: StripShot[]; ids: string[]; out: string; every?: number; fps?: number; cols?: number; title?: string; keepFrames?: boolean }): Promise<string> {
  const every = o.every ?? 10, fps = o.fps ?? 60, cols = o.cols ?? 10;
  const picks = stripFrames(o.shots, o.ids, every);
  const dir = path.join(path.dirname(path.resolve(o.out)), `.strip-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  const files = picks.map((p) => `f${String(p.n).padStart(6, '0')}.png`);
  try {
    framesAt(o.video, picks.map((p) => p.n), files.map((f) => path.join(dir, f)));
    const cell = 120, h = Math.round(cell * 16 / 9);
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#fff;font:12px -apple-system,"Segoe UI",Arial,sans-serif;color:#111}
      .w{padding:12px;width:${cols * (cell + 4)}px}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 8px;color:#555}.g{display:grid;grid-template-columns:repeat(${cols},${cell}px);gap:4px}
      figure{margin:0}img{width:${cell}px;height:${h}px;object-fit:cover;display:block}figcaption{font-size:10px;line-height:1.2;padding-top:1px}.new{outline:2px solid #d92d20}</style></head>
      <body><div class="w"><h1>${esc(o.title ?? 'Лента движения')}</h1><p>Каждый ${every}-й кадр (${(every / fps).toFixed(2).replace('.', ',')} с), планы ${o.ids.join(', ')}; красная рамка у первого кадра плана.</p><div class="g">${picks.map((p, i) =>
        `<figure><img src="/f/${files[i]}"${i === 0 || picks[i - 1].shot !== p.shot ? ' class="new"' : ''}><figcaption>план ${esc(p.shot)} · ${(p.n / fps).toFixed(2).replace('.', ',')} с</figcaption></figure>`).join('')}</div></div></body></html>`;
    fs.writeFileSync(path.join(dir, 'strip.html'), html);
    const server = await startServer({ library: dir, extra: { '/f/': dir } });
    const page = await renderHost().open({ width: cols * (cell + 4) + 24, height: 900 });
    try {
      await page.goto(`${server.url}/f/strip.html`);
      await page.evaluate('Promise.all([...document.images].map((i) => i.decode()))');
      const size = await page.evaluate<{ w: number; h: number }>('({ w: document.querySelector(".w").offsetWidth, h: document.querySelector(".w").offsetHeight })');
      fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
      fs.writeFileSync(o.out, await page.capture({ width: size.w, height: size.h, format: 'jpeg', quality: 84 }));
    } finally { await page.close(); await server.close(); }
  } finally {
    if (!o.keepFrames) { dropFrames(dir, [...files, 'strip.html'], false); fs.rmSync(dir, { recursive: true, force: true }); }
  }
  return o.out;
}

if (import.meta.main) {
  const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d ?? (() => { throw new Error('нужен ' + n); })(); };
  const shots = JSON.parse(fs.readFileSync(arg('--shots'), 'utf8')) as StripShot[];
  console.log(await motionStrip({
    video: arg('--video'), shots, ids: arg('--ids').split(','), out: arg('--out'), every: Number(arg('--every', '10')), fps: Number(arg('--fps', '60')),
    cols: Number(arg('--cols', '10')), title: arg('--title', 'Лента движения'), keepFrames: process.argv.includes('--keep-frames'),
  }));
}
