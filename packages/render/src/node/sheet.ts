// Comparison sheet: rows of "Studio | own render" with captions, laid out as HTML and captured by headless Chrome
// (fonts and Cyrillic for free, no image library). Output JPEG or PNG.
//
//   node packages/render/src/node/sheet.ts --report DIR/report.json --out FILE.jpg [--title "..."] [--scale 0.5]

import fs from 'node:fs';
import path from 'node:path';
import type { CompareRow } from './compare.ts';
import './chrome.ts';
import { renderHost } from './host.ts';
import { dropFrames } from './runs.ts';
import { startServer } from './server.ts';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const num = (x: number, d = 3) => x.toFixed(d).replace('.', ',');

export async function makeSheet(o: { rows: CompareRow[]; out: string; title: string; subtitle?: string; scale?: number; notes?: string[] }): Promise<string> {
  const k = o.scale ?? 0.5;
  const w = Math.round(1080 * k), h = Math.round(1920 * k);
  const root = path.dirname(path.resolve(o.rows[0].out));
  const mounts: Record<string, string> = { '/img/': root };
  const refDirs = [...new Set(o.rows.map((r) => path.dirname(path.resolve(r.ref))))];
  refDirs.forEach((d, i) => { mounts[`/ref${i}/`] = d; });
  const refUrl = (r: CompareRow) => `/ref${refDirs.indexOf(path.dirname(path.resolve(r.ref)))}/${encodeURIComponent(path.basename(r.ref))}`;
  const rows = o.rows.map((r, i) => {
    const t = /state-([\d.]+)\.json/.exec(r.state)?.[1] ?? r.state;
    const ms = `${Math.round(r.timing.renderMs)} мс рисование${i === 0 ? ' (первый кадр, сборка шейдеров)' : ''}`;
    return `<div class="row"><div class="cap"><b>${esc(num(Number(t), 2))} с</b> · SSIM ${num(r.ssim)} · ${ms}</div>
      <div class="pair"><figure><img src="${refUrl(r)}" width="${w}" height="${h}"><figcaption>Studio</figcaption></figure>
      <figure><img src="/img/${encodeURIComponent(path.basename(r.out))}" width="${w}" height="${h}"><figcaption>свой рендер · WebGPU</figcaption></figure></div></div>`;
  }).join('');
  const notes = (o.notes ?? []).map((n) => `<li>${esc(n)}</li>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;background:#fff;color:#111;font:16px/1.35 -apple-system,"Segoe UI",Roboto,Arial,sans-serif}
    .wrap{padding:24px;width:${2 * w + 16}px}
    h1{font-size:24px;margin:0 0 4px} .sub{color:#555;margin:0 0 18px}
    .row{margin:0 0 22px} .cap{margin:0 0 8px;font-size:17px}
    .pair{display:flex;gap:16px} figure{margin:0} img{display:block;border-radius:6px}
    figcaption{color:#555;font-size:14px;margin-top:6px} ul{margin:6px 0 0;padding-left:20px;color:#333} li{margin:2px 0}
  </style></head><body><div class="wrap"><h1>${esc(o.title)}</h1><p class="sub">${esc(o.subtitle ?? '')}</p>${rows}${notes ? `<ul>${notes}</ul>` : ''}</div></body></html>`;
  const htmlFile = path.join(root, 'sheet.html');
  fs.writeFileSync(htmlFile, html);
  mounts['/sheet/'] = root;
  const server = await startServer({ library: root, extra: mounts });
  const page = await renderHost().open({ width: 2 * w + 64, height: 800 });
  try {
    await page.goto(`${server.url}/sheet/sheet.html`);
    await page.evaluate('Promise.all([...document.images].map((i) => i.decode()))');
    const size = await page.evaluate<{ w: number; h: number }>('({ w: document.querySelector(".wrap").offsetWidth, h: document.querySelector(".wrap").offsetHeight })');
    const jpeg = /\.jpe?g$/i.test(o.out);
    const shot = await page.capture({ width: size.w, height: size.h, format: jpeg ? 'jpeg' : 'png', quality: 88 });
    fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
    fs.writeFileSync(o.out, shot);
    return o.out;
  } finally {
    await page.close();
    await server.close();
  }
}

if (import.meta.main) {
  const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d ?? (() => { throw new Error('нужен ' + n); })(); };
  const rep = JSON.parse(fs.readFileSync(arg('--report'), 'utf8')) as { rows: CompareRow[] };
  const notes = arg('--notes', '') ? fs.readFileSync(arg('--notes'), 'utf8').split('\n').filter(Boolean) : [];
  console.log(await makeSheet({ rows: rep.rows, out: arg('--out'), title: arg('--title', 'Studio и свой рендер'), subtitle: arg('--subtitle', ''), scale: Number(arg('--scale', '0.5')), notes }));
  // the own frames of compare.ts and their side and SSIM pictures go once the sheet is built; the Studio references and
  // report.json stay (E3; --keep-frames keeps them)
  const dir = path.dirname(path.resolve(arg('--report')));
  dropFrames(dir, [...rep.rows.flatMap((r) => { const b = path.resolve(r.out).replace(/-own\.png$/, ''); return [path.resolve(r.out), `${b}-side.png`, `${b}-ssim.png`]; }), path.join(dir, 'sheet.html')]);
}
