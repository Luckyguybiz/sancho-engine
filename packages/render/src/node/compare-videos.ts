// Studio video against the own render, shot by shot: the middle frame of every shot from both files, SSIM per shot,
// and a sheet with Studio on top and the own render below, captioned with the shot number and SSIM.
//
//   node packages/render/src/node/compare-videos.ts --studio A.mp4 --own B.mp4 --shots shots.json --out DIR [--title ...]
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, toRgb } from '@sancho/assets/png';
import { ACCEPT_SSIM, acceptanceSsim, ssim } from '../image/ssim.ts';
import './chrome.ts';
import { renderHost } from './host.ts';
import { runProgram } from '@sancho/platform';
import { dropFrames, startRun } from './runs.ts';
import { startServer } from './server.ts';

export interface ShotRow { id: string; frame: number; ssim: number; small: number; studio: string; own: string; label?: string; stats?: Record<string, unknown> }

/** Several frames of a video in one decoding pass (frames by number, files in the same order). */
export function framesAt(video: string, ns: number[], outs: string[]): void {
  const order = ns.map((n, i) => ({ n, out: outs[i] })).sort((a, b) => a.n - b.n);
  const dir = path.dirname(outs[0]);
  // ffmpeg's select expression has a length limit (94 terms failed with "Cannot allocate memory"): 40 frames a pass
  for (let c = 0; c < order.length; c += 40) {
    const part = order.slice(c, c + 40), tmp = path.join(dir, `.frames-${process.pid}-${c}-%05d.png`);
    const sel = part.map((x) => `eq(n\\,${x.n})`).join('+');
    runProgram('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', `select='${sel}'`, '-fps_mode', 'passthrough', tmp]);
    part.forEach((x, i) => fs.renameSync(path.join(dir, `.frames-${process.pid}-${c}-${String(i + 1).padStart(5, '0')}.png`), x.out));
  }
}

export function frameAt(video: string, n: number, out: string): void {
  runProgram('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', out]);
}

export async function compareVideos(o: { studio: string; own: string; shots: { id: string; start: number; end: number }[]; out: string; title: string }): Promise<ShotRow[]> {
  fs.mkdirSync(o.out, { recursive: true });
  const rows: ShotRow[] = [];
  for (const s of o.shots) {
    const n = Math.floor((s.start + s.end - 1) / 2);
    const a = path.join(o.out, `studio-${s.id}.png`), b = path.join(o.out, `own-${s.id}.png`);
    frameAt(o.studio, n, a); frameAt(o.own, n, b);
    const A = toRgb(decodePng(fs.readFileSync(a))), B = toRgb(decodePng(fs.readFileSync(b)));
    rows.push({ id: s.id, frame: n, ssim: ssim(A, B).ssim, small: acceptanceSsim(A, B), studio: path.basename(a), own: path.basename(b) });
  }
  await comparisonSheet({ rows, out: o.out, title: o.title, note: 'Средний кадр каждого плана.' });
  return rows;
}

/** Studio on top, the own render below, every row captioned with its plan, frame and both SSIMs; sheet.jpg and shots.json in out. */
export async function comparisonSheet(o: { rows: ShotRow[]; out: string; title: string; note: string }): Promise<string> {
  const rows = o.rows;
  const mean = rows.reduce((x, r) => x + r.ssim, 0) / rows.length;
  const pass = rows.filter((r) => r.small >= ACCEPT_SSIM).length;
  const num = (x: number) => x.toFixed(3).replace('.', ',');
  const cell = (r: ShotRow) => `<div class="c"><img src="/f/${r.studio}"><img src="/f/${r.own}"><div class="t">${r.label ?? `план ${Number(r.id) + 1}`} · кадр ${r.frame}<br><b style="color:${r.small >= ACCEPT_SSIM ? '#1a7f37' : '#b42318'}">135×240 ${num(r.small)}</b> · полный ${num(r.ssim)}</div></div>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#fff;font:15px -apple-system,Arial,sans-serif;color:#111}
    .w{padding:20px;width:${Math.min(rows.length, 9) * 188}px}h1{font-size:20px;margin:0 0 4px}p{margin:0 0 14px;color:#555}
    .g{display:flex;flex-wrap:wrap;gap:8px}.c{width:180px}img{width:180px;height:320px;display:block;object-fit:cover}img+img{margin-top:2px}.t{font-size:12px;color:#333;margin-top:4px}</style></head>
    <body><div class="w"><h1>${o.title}</h1><p>Сверху Studio, снизу свой рендер без Studio. ${o.note} Приёмка: SSIM яркости на 135×240 со слабым размытием не ниже ${num(ACCEPT_SSIM)}, прошло ${pass} из ${rows.length}. Полный SSIM для слежения, средний ${num(mean)}.</p><div class="g">${rows.map(cell).join('')}</div></div></body></html>`;
  fs.writeFileSync(path.join(o.out, 'sheet.html'), html);
  const server = await startServer({ library: o.out, extra: { '/f/': o.out, '/s/': o.out } });
  const page = await renderHost().open({ width: 1800, height: 900 });
  try {
    await page.goto(`${server.url}/s/sheet.html`);
    await page.evaluate('Promise.all([...document.images].map((i) => i.decode()))');
    const size = await page.evaluate<{ w: number; h: number }>('({ w: document.querySelector(".w").offsetWidth + 40, h: document.querySelector(".w").offsetHeight + 40 })');
    fs.writeFileSync(path.join(o.out, 'sheet.jpg'), await page.capture({ width: size.w, height: size.h, format: 'jpeg', quality: 86 }));
  } finally { await page.close(); await server.close(); }
  fs.writeFileSync(path.join(o.out, 'shots.json'), JSON.stringify({ mean, pass, rows }, null, 1));
  return path.join(o.out, 'sheet.jpg');
}

if (import.meta.main) {
  const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d ?? (() => { throw new Error('нужен ' + n); })(); };
  const shots = JSON.parse(fs.readFileSync(arg('--shots'), 'utf8')) as { id: string; start: number; end: number }[];
  startRun('compare-videos', arg('--out'));
  const rows = await compareVideos({ studio: arg('--studio'), own: arg('--own'), shots, out: arg('--out'), title: arg('--title', 'Studio и свой рендер по планам') });
  // the sheet and shots.json stay, the frames drawn for it go (E3; --keep-frames keeps them)
  dropFrames(arg('--out'), [...rows.flatMap((r) => [r.studio, r.own]), 'sheet.html']);
  for (const r of rows) console.log(r.id, r.frame, 'полный', r.ssim.toFixed(4), '135x240', r.small.toFixed(4), r.small >= ACCEPT_SSIM ? 'да' : 'нет');
}
