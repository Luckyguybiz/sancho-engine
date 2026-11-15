#!/usr/bin/env node
// sancho: the command of Sancho Engine (new core). Commands grow with the milestones; the old tools stay in
// orchestration/sancho-engine/app/sancho until the app moves here.
//   sancho plan ID                       resolved shots of a plan (rules and times by the TypeScript core)
//   sancho state ID T                    SceneState of one frame as JSON
//   sancho bake ID OUT.json              every frame baked for the Studio backend (player.luau)
//   sancho build ID [--shots 1-12] [--draft] [--quality draft|final] [--workers N] [--fps 60]
//                                        the video on own code: solve, own render (a cached segment per shot), finish,
//                                        gates, release; some shots or --draft make a draft (drafts/), never a release
//   sancho finish ID PICTURE NAME        finish a picture that exists (a reference) into drafts/NAME.mp4, never a release
//   sancho script ID [--json]            script.json -> Episode (autoplan), script and voice-text gates, then the plan gates
//   sancho reference ID OUT_DIR          the episode with its solved shots and SceneStates per shot, for another backend
//   sancho doctor [--no-cache]           environment, bundled programs, library, free resources, keys, cache against manifests
//   sancho gates ID [--json]             every gate computed from the plan and SceneState, with requirement numbers
//   sancho publish check --schedule FILE [--rules FILE] [--now ISO] [--json]
//   sancho publish plan --schedule FILE --videos FILE [--rules FILE] [--now ISO] [--out FILE] [--json]
//   sancho publish apply --plan FILE --schedule FRESH_FILE [--rules FILE] [--now ISO] [--json]
//   sancho publish posted --plan FILE --schedule FILE [--rules FILE] [--json]
//                                        the publish schedule: no two videos at one time, none twice; the operator posts
//                                        on Lucky Team by the plan (ADR 0010); exit 0 clean, 1 findings or refusal, 2 input
import { exitWhenDone } from './exit.ts';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, shotLabel } from '@sancho/core';
import { loadEpisode, loadFaces, build, frameRange, assetsPreflight, buildReportText, listOperations, runOperation, runGates, finishPicture, loadScriptEpisode, scriptStageGates, exportReference, loadConfig, doctor, solveEpisode, unitsPerShot, SOLVE_BUDGET, parseScriptId, initVariantPlan, type Loaded } from '@sancho/pipeline';
import type { FrameRules } from '@sancho/gates';
import type { GateFinding } from '@sancho/schema';
import { bake, type BakedHeader } from '@sancho/backend-studio';

const [cmd, ...a] = process.argv.slice(2);
const fmt = (x: number, d = 2) => x.toFixed(d).replace('.', ',');

/** findings grouped by requirement and text, with the shots they occur in */
function printGroups(findings: GateFinding[]) {
  if (!findings.length) { console.log('  нет находок'); return; }
  const byText = new Map<string, { req: string; shots: Set<number | string>; n: number; sev: string }>();
  for (const f of findings) {
    const k = `${f.requirement} ${f.text.replace(/\(?на [0-9,]+ ст\.\)?|[0-9]+%|[0-9]+°/g, '').trim()}`;
    const e = byText.get(k) ?? { req: f.requirement, shots: new Set(), n: 0, sev: f.severity };
    if (f.shot) e.shots.add(f.plan ?? f.shot);
    e.n++; byText.set(k, e);
  }
  for (const [k, e] of [...byText].sort((x, y) => x[1].req.localeCompare(y[1].req, 'ru', { numeric: true })))
    console.log(`${e.sev === 'error' ? '×' : '·'} ${k}${e.shots.size ? `  [планы ${[...e.shots].join(', ')}]` : ''}${e.n > 1 ? ` ${e.n} раз` : ''}`);
}

/** the solve stage with its progress (a line a shot on stderr): the solved version of the inputs, read back or made */
async function solveStage(L: Loaded, o: { force?: boolean; quiet?: boolean; only?: number[] } = {}) {
  const F = L.rules.frame as unknown as FrameRules;
  const t0 = performance.now();
  const per = unitsPerShot(L.ctx.resolved.shots.length);
  const v = await solveEpisode(L.ctx, F, L.solveDir, { force: o.force, only: o.only, onShot: o.quiet ? undefined : (r) => process.stderr.write(`решение ${String(r.done).padStart(3)}/${r.of} план ${String(r.n).padStart(3)}: ${String(r.units).padStart(3)} из ${per} проб, ${fmt(r.ms / 1000, 2)} с${r.fused ? ', сработал предохранитель' : ''}${r.findings ? `, находок ${r.findings}${r.timedOut ? ', бюджет вышел' : ''}` : ''}\n`) });
  Object.assign(L, { solved: v, staging: v.staging, cameras: v.cameras, heroes: v.heroes, anchors: v.anchors });
  const un = v.unsolved.length ? `, не решено ${v.unsolved.length}: ${v.unsolved.map((u) => `${u.shot}${u.timedOut ? '*' : ''}`).join(', ')} (* бюджет вышел)` : '';
  // the wall clock is a fuse only: the report says when it fired (that solution depends on the machine's load)
  const spent = (v.ms ?? []).reduce((a, m) => a + (m.units ?? 0), 0);
  const fuse = v.fuse ? `, предохранитель сработал в ${v.fuse} планах (решение зависит от загрузки машины)` : '';
  const wall = !v.cached && v.seconds > SOLVE_BUDGET.totalMs / 1000 ? `, дольше ${SOLVE_BUDGET.totalMs / 1000} с` : '';
  console.log(v.cached ? `решение: из версии ${path.basename(v.file)} (${fmt((performance.now() - t0) / 1000, 1)} с)` : `решение: ${o.only?.length ? `${o.only.length} планов из ${L.ctx.resolved.shots.length}` : `${v.shots.length} планов`} за ${fmt(v.seconds, 1)} с${wall}, проб ${spent} (до ${per} на план), потоков ${v.workers}${fuse}${un} -> ${path.basename(v.file)}`);
  return v;
}

/** an episode by id: a script (production/<scripts>/<slug>/script.json) or a plan */
function load(id: string): Loaded {
  return isScriptId(id) ? loadScriptEpisode(id) : loadEpisode(id);
}
/** a script id (with or without a plan variant, scripts-2026-11-13/granny-loud:director) */
function isScriptId(id: string): boolean {
  const cfg = loadConfig();
  return fs.existsSync(`${cfg.projectRoot}/${cfg.productionDir}/${parseScriptId(id).base}/script.json`);
}

async function main() {
  if (cmd === 'plan') {
    const L = loadEpisode(a[0]);
    const r = L.ctx.resolved;
    r.shots.forEach((s, i) => console.log(`${shotLabel(s, i).padStart(3)} ${fmt(s.t0).padStart(6)} ${fmt(s.t1 - s.t0).padStart(5)}  ${(s.cam.rig ?? 'своя').padEnd(7)} ${Object.keys(s.actors).join(',').padEnd(22)} ${r.notes[(s.n ?? i + 1) - 1]}${s.part ? ` · часть ${s.part}, герой ${s.cam.on}` : ''}`));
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
  } else if (cmd === 'plan-init') {
    console.log(`план создан из автоплана: ${initVariantPlan(a[0], { force: a.includes('--force') })}`);
  } else if (cmd === 'solve') {
    const L = load(a[0]);
    const v = await solveStage(L, { force: a.includes('--force') });
    for (const u of v.unsolved) console.log(u.findings < 0 ? `  план ${u.shot}: время ролика вышло, план не решался` : `  план ${u.shot}: находок ${u.findings}, проб ${u.units ?? '?'}, ${fmt(u.ms / 1000, 2)} с${u.timedOut ? ', бюджет вышел' : ''}`);
    process.exitCode = 0;
  } else if (cmd === 'build') {
    if (a.includes('--backend') && a[a.indexOf('--backend') + 1] !== 'own') {
      console.log('выпуск ролика только своим рендером; картинка Studio как эталон: node packages/pipeline/tools/studio-picture.ts ID');
      process.exit(2);
    }
    const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
    const range = opt('--shots');
    const m = range ? /^(\d+)(?:-(\d+))?$/.exec(range) : null;
    if (range && !m) { console.log(`--shots ${range}: нужно «1-12» или «7»`); process.exit(2); }
    const q = opt('--quality');
    if (q && q !== 'draft' && q !== 'final') { console.log(`--quality ${q}: draft или final`); process.exit(2); }
    let last = 0;
    const r = await build(a[0], {
      shots: m ? [Number(m[1]), Number(m[2] ?? m[1])] : undefined, draft: a.includes('--draft'), quality: q as 'draft' | 'final' | undefined,
      workers: opt('--workers') ? Number(opt('--workers')) : undefined, fps: opt('--fps') ? Number(opt('--fps')) : undefined,
      onStage: (e) => {
        if (e.status === 'progress' && e.done !== undefined && e.total) { if (e.done - last >= 120 || e.done === e.total) { last = e.done; process.stderr.write(`\rкартинка ${e.done}/${e.total} кадров${e.done === e.total ? '\n' : ''}`); } }
        else if (e.status === 'start') process.stderr.write(`${e.stage}...\n`);
        else if (e.status === 'error') process.stderr.write(`${e.stage}: ${e.error}\n`);
      },
    });
    // the same report as beside the video (<video>.report.md): stages, acceptance, findings by plan
    console.log(buildReportText(r, loadConfig().projectRoot));
    console.log(r.release ? `версия: ${r.release}` : `черновик: ${r.draft}; в выпуск не идёт${r.range.shots ? ` (планы ${r.range.shots[0]}-${r.range.shots[1]})` : ''}`);
  } else if (cmd === 'ops') {
    // the operations of the product: the same functions the window and an agent call (docs/APP.md)
    for (const o of listOperations()) console.log(`${o.name.padEnd(16)} ${o.title}${o.writes ? '' : ' (чтение)'}\n${' '.repeat(17)}${o.input}`);
  } else if (cmd === 'op') {
    // sancho op NAME '{"id": "..."}': one operation by name, its result as JSON; a change goes to the episode's journal
    let input: unknown = {};
    try { input = a[1] ? JSON.parse(a[1]) : {}; } catch { console.log(`вход операции это JSON: ${a[1]}`); process.exit(2); }
    const r = await runOperation(a[0], input, { actor: process.env.SANCHO_ACTOR ?? 'команда', onProgress: (e) => { if (e.status === 'start') process.stderr.write(`${e.stage}...\n`); } });
    console.log(JSON.stringify(r.ok ? r.output : { error: r.error }, null, 1));
    process.exitCode = r.ok ? 0 : 1;
  } else if (cmd === 'assets') {
    // the assets of a whole plan before any render: what the library lacks, by plan (4.2)
    const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
    const m = /^(\d+)(?:-(\d+))?$/.exec(opt('--shots') ?? '');
    const L = load(a[0]);
    await solveStage(L, { quiet: true });
    const r = frameRange(L, m ? [Number(m[1]), Number(m[2] ?? m[1])] : null, 60);
    const c = await assetsPreflight(L, r, { onProgress: (done, total) => process.stderr.write(`\rкадров ${done}/${total}${done === total ? '\n' : ''}`) });
    if (a.includes('--json')) { console.log(JSON.stringify(c, null, 1)); return; }
    console.log(`проверено кадров ${c.frames} в ${c.shots} планах за ${fmt(c.seconds, 1)} с`);
    for (const g of c.gaps) console.log(`  план ${g.plan}: нет ${g.missing.length}: ${g.missing.join(', ')}`);
    console.log(c.gaps.length ? `нет ассетов в ${c.gaps.length} планах: сборка остановится до рендера (4.2)` : 'все ассеты плана есть в библиотеке');
    process.exitCode = c.gaps.length ? 1 : 0;
  } else if (cmd === 'doctor') {
    const rows = doctor({ cache: !a.includes('--no-cache') });
    const mark = { ok: '✓', warn: '·', fail: '×' } as const;
    let area = '';
    for (const r of rows) { if (r.area !== area) { console.log(`\n${r.area}`); area = r.area; } console.log(`  ${mark[r.state]} ${r.name}: ${r.text}`); }
    const bad = rows.filter((r) => r.state === 'fail').length;
    console.log(bad ? `\nне готово: ${bad}` : '\nготово к сборке');
    process.exitCode = bad ? 1 : 0;
  } else if (cmd === 'reference') {
    const L = load(a[0]);
    const r = exportReference(L, a[1], a[2]);
    console.log(`${r.states} состояний -> ${r.dir}`);
  } else if (cmd === 'finish') {
    console.log(await finishPicture(a[0], a[1], a[2]));
  } else if (cmd === 'script') {
    const S = loadScriptEpisode(a[0]);
    await solveStage(S, { quiet: a.includes('--json') });
    const sg = scriptStageGates(S);
    const r = runGates(S);
    fs.writeFileSync(`${S.outDir}/gates${S.suffix}.json`, JSON.stringify({ script: sg, plan: r }, null, 1));
    fs.writeFileSync(`${S.outDir}/solved${S.suffix}.json`, JSON.stringify({ staging: S.staging, cameras: S.cameras, shots: S.ctx.resolved.shots }, null, 1));
    if (sg.locked) fs.writeFileSync(`${S.outDir}/voice-text.txt`, sg.voiceText + '\n');
    else if (fs.existsSync(`${S.outDir}/voice-text.txt`)) fs.rmSync(`${S.outDir}/voice-text.txt`); // no approved text, no voice text
    if (a.includes('--json')) { console.log(JSON.stringify({ script: sg, plan: r }, null, 1)); return; }
    const ep = S.ctx.episode;
    console.log(`${S.script.title} · ${S.script.phrases.length} фраз · ${S.ctx.resolved.shots.length} планов · ${fmt(ep.end - ep.start, 1)} с${S.estimated ? ' (слова оценены, озвучки нет)' : ''}`);
    console.log(`план: ${S.planPath}`);
    console.log(sg.locked ? `текст озвучки: ${sg.locked.file} (sha256 ${sg.locked.sha256.slice(0, 12)}, ${sg.voiceText.split(/\s+/).length} слов)` : 'утверждённого текста нет: текст озвучки не выдаётся');
    console.log(`\nворота сценария и текста озвучки${sg.refs ? '' : ' (расшифровок референсов нет, 2.5 не проверялось)'}:`);
    printGroups(sg.findings);
    console.log('\nворота плана на SceneState:');
    printGroups(r.findings);
    const m = r.motion;
    console.log(`\n${r.samples} проб кадра, ${m.frames} кадров движения: склеек и рывков ${m.jumps.length} (${fmt(m.jumpsPerMin, 1)} в минуту), замерло ${fmt(m.frozenShare * 100, 0)}%`);
    console.log(`решатели: сдвинуто героев ${S.staging?.length ?? 0}, ракурс подобран в ${S.cameras?.length ?? 0} планах (${S.outDir}/solved${S.suffix}.json)`);
    console.log(`отчёт: ${S.outDir}/gates${S.suffix}.json, текст на озвучку: ${S.outDir}/voice-text.txt`);
    process.exitCode = r.pass && !sg.findings.some((f) => f.severity === 'error') ? 0 : 1;
  } else if (cmd === 'gates') {
    const L = load(a[0]);
    await solveStage(L, { quiet: a.includes('--json') });
    const r = runGates(L);
    if (a.includes('--json')) { console.log(JSON.stringify(r, null, 1)); return; }
    printGroups(r.findings);
    const m = r.motion;
    console.log(`\n${r.samples} проб кадра, ${m.frames} кадров движения: склеек и рывков ${m.jumps.length} (${fmt(m.jumpsPerMin, 1)} в минуту), замерло ${fmt(m.frozenShare * 100, 0)}%`);
    console.log(r.pass ? 'ворота пройдены' : `ворота не пройдены: ${Object.entries(r.counts).map(([k, v]) => `${k}: ${v}`).join(', ')}`);
    process.exitCode = r.pass ? 0 : 1;
  } else if (cmd === 'stills') {
    await stills();
  } else if (cmd === 'publish') {
    // the publish schedule (packages/publish, ADR 0010): findings, a plan of free slots, a plan against a fresh export
    const { publishMain } = await import('@sancho/publish');
    process.exitCode = await publishMain(a);
  } else {
    console.log('sancho ops | op NAME JSON | assets ID [--shots 1-12] | plan ID | state ID T | bake ID OUT.json | plan-init ID:director [--force] | solve ID [--force] | build ID [--shots 1-12] [--draft] | gates ID [--json] | stills ID [--out DIR] [--shots 2,18] [--preview] | publish check|plan|apply|posted');
    process.exitCode = 2;
  }
}

/**
 * sancho stills ID: a look at the whole plan in a minute before any recording (coordinator, 14 Nov). The episode is loaded
 * by the build's own loader (solvers, staging overrides, the hero rule, split shots), and the own renderer draws the
 * middle of every shot and its key word, one captioned contact sheet. Recording and the full render wait for the sheet.
 */
async function stills() {
  const t0 = performance.now();
  const cfg = loadConfig();
  const id = a[0];
  const isScript = isScriptId(id);
  const L = isScript ? loadScriptEpisode(id) : loadEpisode(id);
  // a look at a few shots solves only those (the version of the whole episode is read back when it exists)
  const wanted = (opt('--shots') ?? '').split(',').filter(Boolean).map((x) => parseInt(x, 10)).filter((x) => Number.isFinite(x));
  await solveStage(L, { only: L.solved || !wanted.length ? undefined : wanted });
  const [ep, plan] = id.split('/');
  const sid = parseScriptId(id);
  const out = path.resolve(opt('--out') ?? (isScript ? path.join(cfg.projectRoot, cfg.productionDir, sid.base, 'engine', `stills${sid.suffix}`) : path.join(cfg.projectRoot, cfg.productionDir, ep, 'engine', plan, 'stills')));
  const only = (opt('--shots') ?? '').split(',').filter(Boolean);
  const shots = L.ctx.resolved.shots;
  const picks: { name: string; label: string; t: number }[] = [];
  shots.forEach((s, i) => {
    const lab = shotLabel(s, i);
    if (only.length && !only.includes(lab) && !only.includes(String(s.n ?? i + 1))) return;
    const mid = (s.t0 + s.t1) / 2;
    picks.push({ name: `p${lab.padStart(3, '0')}-mid`, label: `${lab} · середина`, t: mid });
    // the key word, a tenth of a second in (the punch and the action land on it), when it is not the middle anyway
    const kt = s.cam.punch_t as number | undefined;
    if (kt !== undefined && s.t0 + kt + 0.1 < s.t1 && Math.abs(s.t0 + kt + 0.1 - mid) > 0.2) picks.push({ name: `p${lab.padStart(3, '0')}-key`, label: `${lab} · ключ`, t: s.t0 + kt + 0.1 });
  });
  const tLoad = performance.now();
  const { renderStills } = await import('@sancho/backend-own');
  // the library by the lock, as a build takes it (15 Nov: the command drew from the import's working folder .cache/library,
  // a library of the day before, and the street came out dark blue); its name is printed with the result
  const { requireLibrary } = await import('@sancho/assets/library-dir');
  const library = requireLibrary();
  const res = await renderStills(picks.map((p) => ({ name: p.name, label: p.label, state: evaluate(L.ctx, p.t) })), out, {
    library, hide: L.ctx.episode.hide, preview: a.includes('--preview'),
    sheet: { cols: 9, title: `${id} · ${shots.length} планов · свой рендер` },
  });
  const gaps = Object.entries(res.missing).filter(([, m]) => m.length);
  console.log(`${picks.length} кадров: загрузка и решатели ${fmt((tLoad - t0) / 1000, 1)} с, рендер ${fmt((performance.now() - tLoad) / 1000, 1)} с`);
  if (gaps.length) console.log(`нет ассетов в ${gaps.length} кадрах: ${gaps.slice(0, 4).map(([n, m]) => `${n} (${m.slice(0, 3).join(', ')})`).join('; ')}`);
  console.log(`лист: ${res.sheet ?? 'нет'} · библиотека ${path.basename(library)}`);
}

const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await main();
// a finished command leaves by itself: a pipe a child's survivor keeps open (Chrome's crash reporter) must not hold the
// run-heavy queue (coordinator 15 Nov); the loop gets five seconds to empty, then the holders are named and it exits
exitWhenDone();
