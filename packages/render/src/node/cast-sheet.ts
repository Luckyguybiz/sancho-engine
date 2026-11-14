// Cast sheet from preview-cast.ts output: one row per character, its outfits and the nine emotion close-ups, laid out
// like the warehouse acceptance sheet (library/warehouse/previews/accept-characters-*.jpg) for a side by side check.
//
//   node packages/render/src/node/cast-sheet.ts --dir DIR --out FILE.jpg --ids max,lily,... [--title ...]
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './chrome.ts';
import { startServer } from './server.ts';

const EMOTIONS = ['calm', 'fear', 'horror', 'anger', 'cry', 'joy', 'smirk', 'confusion', 'pride'];

export async function castSheet(o: { dir: string; out: string; ids: string[]; title: string }): Promise<string> {
  const row = (id: string) => `<div class="r"><div class="n">${id}</div><img class="o" src="/f/${id}-outfits.png">${EMOTIONS.map((e) => `<figure><img src="/f/${id}-face-${e}.png"><figcaption>${e}</figcaption></figure>`).join('')}</div>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#fff;font:14px -apple-system,Arial,sans-serif;color:#111}
    .w{padding:16px;width:1700px}h1{font-size:20px;margin:0 0 10px}.r{display:flex;align-items:flex-end;gap:4px;margin-bottom:8px}.n{width:90px;font-weight:600}
    img.o{width:360px;height:220px;object-fit:cover;object-position:50% 34%}figure{margin:0}figure img{width:130px;height:130px;object-fit:cover;display:block}figcaption{font-size:11px;color:#555}</style></head>
    <body><div class="w"><h1>${o.title}</h1>${o.ids.filter((id) => fs.existsSync(path.join(o.dir, `${id}-outfits.png`))).map(row).join('')}</div></body></html>`;
  fs.writeFileSync(path.join(o.dir, 'cast.html'), html);
  const server = await startServer({ library: o.dir, extra: { '/f/': o.dir } });
  const page = await launch({ width: 1760, height: 900 });
  try {
    const loaded = new Promise<void>((r) => page.on('Page.loadEventFired', () => r()));
    await page.send('Page.navigate', { url: `${server.url}/f/cast.html` });
    await loaded;
    await page.evaluate('Promise.all([...document.images].map((i) => i.decode()))');
    const h = await page.evaluate<number>('document.querySelector(".w").offsetHeight + 32');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1732, height: h, deviceScaleFactor: 1, mobile: false });
    const shot = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 86, captureBeyondViewport: true });
    fs.writeFileSync(o.out, Buffer.from(shot.data, 'base64'));
    return o.out;
  } finally { await page.close(); await server.close(); }
}

if (import.meta.main) {
  const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d ?? (() => { throw new Error('нужен ' + n); })(); };
  console.log(await castSheet({ dir: arg('--dir'), out: arg('--out'), ids: arg('--ids').split(','), title: arg('--title', 'Каст · свой рендер') }));
}
