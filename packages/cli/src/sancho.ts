#!/usr/bin/env node
// sancho: the command of Sancho Engine (new core). Commands grow with the milestones; the old tools stay in
// orchestration/sancho-engine/app/sancho until the app moves here.
//   sancho plan ID                       resolved shots of a plan (rules and times by the TypeScript core)
//   sancho state ID T                    SceneState of one frame as JSON
//   sancho bake ID OUT.json              every frame baked for the Studio backend (player.luau)
//   sancho build ID [--no-picture]       plan, bake, picture in Studio, finish; a new release version only when it changed
//   sancho gates ID [--json]             every gate computed from the plan and SceneState, with requirement numbers
import fs from 'node:fs';
import { evaluate } from '@sancho/core';
import { loadEpisode, loadFaces, build, runGates } from '@sancho/pipeline';
import { bake, type BakedHeader } from '@sancho/backend-studio';

const [cmd, ...a] = process.argv.slice(2);
const fmt = (x: number, d = 2) => x.toFixed(d).replace('.', ',');

function main() {
  if (cmd === 'plan') {
    const L = loadEpisode(a[0]);
    const r = L.ctx.resolved;
    r.shots.forEach((s, i) => console.log(`${String(i + 1).padStart(2)} ${fmt(s.t0).padStart(6)} ${fmt(s.t1 - s.t0).padStart(5)}  ${(s.cam.rig ?? 'своя').padEnd(7)} ${Object.keys(s.actors).join(',').padEnd(22)} ${r.notes[i]}`));
    if (r.errors.length) { console.log('\nошибки:\n' + r.errors.join('\n')); process.exitCode = 1; }
  } else if (cmd === 'state') {
    const L = loadEpisode(a[0]);
    console.log(JSON.stringify(evaluate(L.ctx, Number(a[1])), null, 1));
  } else if (cmd === 'bake') {
    const L = loadEpisode(a[0]);
    const t0 = performance.now();
    const b = bake(L.ctx);
    const ep = L.ctx.episode;
    const grade = ep.grade !== undefined ? ep.grade : (ep.light && !ep.warehouse ? { tint: [255, 244, 228], saturation: 0.08, contrast: -0.06, brightness: 0.03, bloom: [0.3, 24, 0.95], fill: [150, 146, 150] } : null);
    const header: BakedHeader = { fps: ep.fps, frames: b.n, duration: b.n / ep.fps, actors: Object.keys(ep.cast), faces: loadFaces(L.root, ep.cast, b.usedFaces),
      warehouse: !!ep.warehouse, whLight: ep.whLight ?? 'warm-gneef', light: ep.light ?? null, hide: ep.hide, grade: grade ?? null,
      tags: Object.fromEntries(Object.entries(ep.cast).filter(([, c]) => c.tag).map(([n, c]) => [n, c.tag as string])) };
    fs.writeFileSync(a[1], JSON.stringify({ header, frames: b.frames }));
    console.log(`${b.n} кадров за ${fmt((performance.now() - t0) / 1000, 2)} с -> ${a[1]} (${fmt(fs.statSync(a[1]).size / 1e6, 1)} МБ)`);
  } else if (cmd === 'build') {
    const r = build(a[0], { skipPicture: a.includes('--no-picture') });
    for (const l of r.log) console.log(`${l.stage.padEnd(8)} ${l.cached ? 'из кэша' : fmt(l.seconds, 1) + ' с'}  ${l.out}`);
    console.log(r.release ? `версия: ${r.release}` : 'финала нет: нет записи');
  } else if (cmd === 'gates') {
    const r = runGates(loadEpisode(a[0]));
    if (a.includes('--json')) { console.log(JSON.stringify(r, null, 1)); return; }
    const byText = new Map<string, { req: string; shots: Set<number>; n: number; sev: string }>();
    for (const f of r.findings) {
      const k = `${f.requirement} ${f.text.replace(/\(?на [0-9,]+ ст\.\)?|[0-9]+%|[0-9]+°/g, '').trim()}`;
      const e = byText.get(k) ?? { req: f.requirement, shots: new Set(), n: 0, sev: f.severity };
      if (f.shot) e.shots.add(f.shot);
      e.n++; byText.set(k, e);
    }
    for (const [k, e] of [...byText].sort((x, y) => x[1].req.localeCompare(y[1].req, 'ru', { numeric: true }))) console.log(`${e.sev === 'error' ? '×' : '·'} ${k}  [планы ${[...e.shots].join(', ')}] ${e.n > 1 ? e.n + ' раз' : ''}`);
    const m = r.motion;
    console.log(`\n${r.samples} проб кадра, ${m.frames} кадров движения: склеек и рывков ${m.jumps.length} (${fmt(m.jumpsPerMin, 1)} в минуту), замерло ${fmt(m.frozenShare * 100, 0)}%`);
    console.log(r.pass ? 'ворота пройдены' : `ворота не пройдены: ${Object.entries(r.counts).map(([k, v]) => `${k}: ${v}`).join(', ')}`);
    process.exitCode = r.pass ? 0 : 1;
  } else {
    console.log('sancho plan ID | state ID T | bake ID OUT.json | build ID [--no-picture] | gates ID [--json]');
    process.exitCode = 2;
  }
}
main();
