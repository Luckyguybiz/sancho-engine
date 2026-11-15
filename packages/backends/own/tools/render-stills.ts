// Stills of a plan with the own renderer: the middle frame of every shot (or the given times), one PNG each, plus a
// captioned contact sheet. A thin integration wrapper over renderStills (src/stills.ts); the product command is
// `sancho stills` in cli, which picks the moments with the build's own loader.
//
//   node packages/backends/own/tools/render-stills.ts PLAN OUT_DIR [--lib DIR (default: the locked library)] [--shots 1,5,9] [--at 2.5,10] [--sheet] [--states] [--preview] [--tune '{"env":0}']
//
// Without --preview a frame that lacks an asset stops the run with 4.2; with it the gaps are yellow and marked.
import fs from 'node:fs';
import path from 'node:path';
import { evaluate } from '@sancho/core';
import { loadEpisode, solveEpisode } from '@sancho/pipeline';
import { startRun } from '@sancho/render/node/runs';
import { renderStills, type StillPick } from '../src/stills.ts';

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const [id, outDir] = a;
if (!id || !outDir) { console.log('render-stills.ts PLAN OUT_DIR [--lib DIR] [--shots 1,5] [--at 2.5,10] [--sheet] [--states] [--preview]'); process.exit(2); }
const L = loadEpisode(id);
// the solved version of the plan (staging and cameras): read back when it exists, solved within the budget otherwise
await solveEpisode(L.ctx, L.rules.frame as unknown as Parameters<typeof solveEpisode>[1], L.solveDir);
const shots = L.ctx.resolved.shots;
const want = (opt('--shots') ?? '').split(',').filter(Boolean).map(Number);
const at = (opt('--at') ?? '').split(',').filter(Boolean).map(Number);
const moments = at.length
  ? at.map((t) => ({ name: `t${t.toFixed(2).replace('.', '_')}`, label: `${t.toFixed(2)} с`, t }))
  : shots.map((s, i) => ({ i, s })).filter(({ i }) => !want.length || want.includes(i))
    .map(({ i, s }) => ({ name: `shot-${String(i).padStart(3, '0')}`, label: `план ${i} · ${((s.t0 + s.t1) / 2).toFixed(2)} с`, t: (s.t0 + s.t1) / 2 }));
startRun('render-stills', outDir);
const picks: StillPick[] = moments.map((m) => ({ name: m.name, label: m.label, state: evaluate(L.ctx, m.t) }));
if (a.includes('--states')) { fs.mkdirSync(outDir, { recursive: true }); for (const p of picks) fs.writeFileSync(path.join(outDir, `${p.name}.state.json`), JSON.stringify(p.state)); }
const res = await renderStills(picks, outDir, {
  library: opt('--lib'), hide: L.ctx.episode.hide, preview: a.includes('--preview'), tune: opt('--tune') ? JSON.parse(opt('--tune')!) : undefined,
  sheet: a.includes('--sheet') ? { cols: 9, title: `${id} · свой рендер` } : undefined,
});
fs.writeFileSync(path.join(outDir, 'stills.json'), JSON.stringify(picks.map((p) => ({ name: p.name, label: p.label, zone: p.state.zone, missing: res.missing[p.name] ?? [] })), null, 1));
for (const p of picks) console.log(p.name, p.label, res.missing[p.name]?.length ? `нет: ${res.missing[p.name].slice(0, 6).join(', ')}` : 'ok');
if (res.sheet) console.log(res.sheet);
