// The layer of the camera chosen over every corridor at once, before any render (coordinator, 15 Nov: each fix of v8-v10
// moved one number and broke the next, and each check cost a render). Every set of the grid resolves and solves the
// spans' shots, the model of media's measures (gates videoModel) reads them, media's own corridors judge them against the
// reference cut to the same length. The best sets are then checked by a render.
//
//   node packages/pipeline/tools/layer-sweep.ts ID [--spans 1-12,13-27,28-42] [--grid '{"hold":[0.1,0.15]}'] [--top 8] [--json out.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolveEpisode, type Rules } from '@sancho/core';
import { videoModel, type FrameRules, type VideoModel } from '@sancho/gates';
import { acceptChecks, analyzeVideo, camJumps, mediaTools, SCENE_RULES, type AcceptNumbers } from '@sancho/media';
import { loadConfig, loadEpisode } from '../src/load.ts';
import { loadScriptEpisode, parseScriptId } from '../src/script.ts';
import { solveEpisode } from '../src/solve.ts';
import { frameRange, referenceVideo } from '../src/build.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const id = a[0];
if (!id) { console.log('нужно: ID [--spans 1-12,13-27] [--grid JSON] [--top N] [--json файл]'); process.exit(2); }
const spans = (opt('--spans') ?? '1-12,13-27,28-42').split(',').map((s) => s.split('-').map(Number) as [number, number]);
const grid: Record<string, unknown[]> = JSON.parse(opt('--grid') ?? '{"hold":[0.1,0.15],"hold_calm":[0.2,0.25,0.3],"turn_min":[0.12,0.15]}');
const top = Number(opt('--top') ?? 8);
const cfg = loadConfig();
const L = fs.existsSync(`${cfg.projectRoot}/${cfg.productionDir}/${parseScriptId(id).base}/script.json`) ? loadScriptEpisode(id) : loadEpisode(id);
const F = L.rules.frame as unknown as FrameRules;

/** the reference's numbers on the length of a span, as accept measures them (cached by the reference and the length) */
async function refNumbers(dur: number): Promise<Partial<AcceptNumbers>> {
  const ref = referenceVideo(cfg.projectRoot);
  if (!ref) throw new Error('нет эталонного ролика');
  const key = crypto.createHash('sha256').update(`${fs.statSync(ref).size}:${fs.statSync(ref).mtimeMs}:${dur.toFixed(3)}`).digest('hex').slice(0, 16);
  const file = path.join(REPO, '.cache', 'ref-measures', `${key}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const tools = mediaTools();
  const A = await analyzeVideo(tools, ref, { start: 0, dur, look: false });
  const Am = await analyzeVideo(tools, ref, { start: 0, dur, mask: true, look: false });
  const Aj = await analyzeVideo(tools, ref, { start: 0, dur, mask: true, look: false, fps: 30 });
  const j = camJumps(Aj.motion, 30, dur);
  const n: Partial<AcceptNumbers> = { camera_smooth: j.smooth, jumps_per_min: j.jumps_per_min, frozen_share: Am.summary.frozen_share, cuts_per_min: A.summary.cuts_per_min };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(n));
  return n;
}

/** the corridors a span's model misses, and how far inside the nearest edge it is (a share of the corridor) */
function judge(m: VideoModel, ref: Partial<AcceptNumbers>, hook: boolean): { misses: string[]; margin: number } {
  const ours: Partial<AcceptNumbers> = { camera_smooth: m.smooth, jumps_per_min: m.jumpsPerMin, frozen_share: m.frozen, cuts_per_min: m.cutsPerMin };
  const misses = acceptChecks(ref, ours).checks.filter((c) => !c.pass && c.severity !== 'warning').map((c) => c.key);
  const inR = (v: number, [lo, hi]: [number, number]) => v >= lo && v <= hi;
  if (!inR(m.stillShare, SCENE_RULES.stillShare)) misses.push('still_share');
  if (!inR(m.longestStill, SCENE_RULES.longestStillS)) misses.push('longest_still_s');
  if (hook && m.hookCuts !== null && !inR(m.hookCuts, SCENE_RULES.hookCuts)) misses.push('hook_cuts_10s');
  // the margin: the smallest distance to an edge over the corridors, as a share of each corridor's width
  const edge = (v: number, lo: number, hi: number) => Math.min(v - lo, hi - v) / Math.max(hi - lo, 1e-9);
  const cs = ref.camera_smooth!, cu = ref.cuts_per_min!;
  const margin = Math.min(edge(m.smooth, 0.8 * cs, 1.3 * cs), edge(m.jumpsPerMin, 60, 90), edge(m.cutsPerMin, 0.8 * cu, 1.2 * cu), edge(m.frozen, 0, ref.frozen_share! + 0.05), edge(m.stillShare, ...SCENE_RULES.stillShare), edge(m.longestStill, ...SCENE_RULES.longestStillS));
  return { misses, margin };
}

const keys = Object.keys(grid);
const sets: Record<string, unknown>[] = keys.reduce<Record<string, unknown>[]>((acc, k) => acc.flatMap((s) => grid[k].map((v) => ({ ...s, [k]: v }))), [{}]);
const ranges = spans.map(([s0, s1]) => ({ s0, s1, r: frameRange(L, [s0, s1], 60) }));
const refs = await Promise.all(ranges.map((x) => refNumbers((x.r.to - x.r.from) / x.r.fps)));
const only = L.ctx.resolved.shots.filter((s) => ranges.some((x) => (s.n as number) >= x.s0 && (s.n as number) <= x.s1)).map((s) => s.n as number);
console.log(`${id}: наборов ${sets.length}, отрезки ${spans.map((s) => s.join('-')).join(', ')}; эталон по длине отрезков: ${refs.map((r) => `камера ${r.camera_smooth}, рывков ${r.jumps_per_min}, склеек ${r.cuts_per_min}, замерло ${r.frozen_share}`).join(' | ')}`);
const rows: { set: Record<string, unknown>; misses: number; margin: number; per: { span: string; m: VideoModel; misses: string[] }[] }[] = [];
for (const [i, set] of sets.entries()) {
  const R = { ...L.rules, camera: { ...L.rules.camera, ...set } } as Rules;
  const ctx = { ...L.ctx, resolved: resolveEpisode(L.ctx.episode, R) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-'));
  try { await solveEpisode(ctx, F, dir, { force: true, fuse: false, only }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const per = ranges.map((x, k) => { const m = videoModel(ctx, x.r.from / x.r.fps, x.r.to / x.r.fps); const j = judge(m, refs[k], x.r.from === 0); return { span: `${x.s0}-${x.s1}`, m, misses: j.misses, margin: j.margin }; });
  rows.push({ set, misses: per.reduce((n, p) => n + p.misses.length, 0), margin: Math.min(...per.map((p) => p.margin)), per: per.map(({ span, m, misses }) => ({ span, m, misses })) });
  process.stderr.write(`набор ${i + 1}/${sets.length} ${JSON.stringify(set)}: мимо коридоров ${rows[rows.length - 1].misses}\n`);
}
rows.sort((x, y) => x.misses - y.misses || y.margin - x.margin);
for (const r of rows.slice(0, top)) {
  console.log(`\n${JSON.stringify(r.set)} · мимо коридоров ${r.misses}, запас ${Math.round(r.margin * 100)}%`);
  for (const p of r.per) console.log(`  ${p.span}: камера ${p.m.smooth}, рывков ${p.m.jumpsPerMin}, склеек ${p.m.cutsPerMin}, замерло ${p.m.frozen}, стоит ${p.m.stillShare} (до ${p.m.longestStill} с)${p.m.hookCuts !== null ? `, хук ${p.m.hookCuts}` : ''}${p.misses.length ? ` · мимо: ${p.misses.join(', ')}` : ''}`);
}
const j = opt('--json');
if (j) fs.writeFileSync(j, JSON.stringify({ id, spans, grid, refs, rows }, null, 1));
