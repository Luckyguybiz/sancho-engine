// Stills of a plan with the own renderer: the middle frame of every shot (or the given times), one PNG each, plus a
// contact sheet. A quick look at zones, props, effects and scale before a full video render.
//
//   node packages/backends/own/tools/render-stills.ts PLAN OUT_DIR [--lib .cache/library] [--shots 1,5,9] [--at 2.5,10] [--sheet] [--states] [--preview]
//
// Without --preview a frame that lacks an asset stops the run with 4.2; with it the gaps are yellow and marked.
import fs from 'node:fs';
import path from 'node:path';
import { evaluate } from '@sancho/core';
import { loadEpisode } from '@sancho/pipeline';
import { encodePng, toRgb } from '@sancho/assets/png';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { spawnSync } from 'node:child_process';
import { ffmpegPath } from '@sancho/render/node/platform';

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const [id, outDir] = a;
if (!id || !outDir) { console.log('render-stills.ts PLAN OUT_DIR [--lib DIR] [--shots 1,5] [--at 2.5,10] [--sheet]'); process.exit(2); }
const lib = path.resolve(opt('--lib', '.cache/library')!);
const L = loadEpisode(id);
const shots = L.ctx.resolved.shots;
const want = (opt('--shots') ?? '').split(',').filter(Boolean).map(Number);
const at = (opt('--at') ?? '').split(',').filter(Boolean).map(Number);
const picks = at.length
  ? at.map((t) => ({ name: `t${t.toFixed(2)}`, t }))
  : shots.map((s, i) => ({ i, s })).filter(({ i }) => !want.length || want.includes(i))
    .map(({ i, s }) => ({ name: `shot-${String(i).padStart(3, '0')}`, t: (s.t0 + s.t1) / 2 }));
fs.mkdirSync(outDir, { recursive: true });
const r = await HeadlessRenderer.start({ library: lib, hide: L.ctx.episode.hide, mode: a.includes('--preview') ? 'preview' : 'final', fonts: { SanchoBlack: 'fonts/Montserrat-Black.ttf', SanchoBold: 'fonts/Montserrat-Bold.ttf' } });
const log: { name: string; t: number; zone: string; missing: string[] }[] = [];
try {
  for (const p of picks) {
    const st = evaluate(L.ctx, p.t);
    if (a.includes('--states')) fs.writeFileSync(path.join(outDir, `${p.name}.state.json`), JSON.stringify(st));
    const f = await r.render(st);
    fs.writeFileSync(path.join(outDir, `${p.name}.png`), encodePng(toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba })));
    const missing = [...new Set(f.missing)];
    log.push({ name: p.name, t: +p.t.toFixed(3), zone: st.zone, missing });
    console.log(p.name, p.t.toFixed(2), st.zone, missing.length ? `нет: ${missing.slice(0, 6).join(', ')}` : 'ok');
  }
} finally { await r.close(); }
fs.writeFileSync(path.join(outDir, 'stills.json'), JSON.stringify(log, null, 1));
if (a.includes('--sheet')) {
  // contact sheet: 9 stills a row at a quarter size, in shot order
  const list = path.join(outDir, 'stills.txt');
  fs.writeFileSync(list, log.map((x) => `file '${path.resolve(outDir, x.name + '.png').replace(/'/g, "'\\''")}'`).join('\n'));
  const cols = Math.min(9, log.length), rows = Math.ceil(log.length / cols);
  const out = path.join(outDir, 'stills.jpg');
  const res = spawnSync(ffmpegPath(), ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf', `scale=270:480,tile=${cols}x${rows}:padding=4:color=white`, '-frames:v', '1', '-q:v', '3', out], { stdio: 'inherit' });
  if (res.status !== 0) throw new Error('ffmpeg: лист не собран');
  console.log(out);
}
