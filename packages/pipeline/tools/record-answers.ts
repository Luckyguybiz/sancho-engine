// The known answers of the gates (coordinator, 15 Nov, rule B4 for the gates): the states of the frames the coordinator
// decided on, accepted or refused, with the shot, its cast and rigs; tests/regressions/gate-answers.test.ts judges them
// with the gates of the code and every change of a threshold goes through it. The set grows with every decision.
//
//   node packages/pipeline/tools/record-answers.ts ID SPEC.json [--solved solved-version.json] [--no-words] [--out fixture.json.gz]
//
// ID is an episode (a script id or a path to script.json, with :variant), SPEC a list of decisions:
//   [{ "id": "v11 принят", "verdict": "accept" | "reject", "why": "...", "requirement": "4.6", "shots": ["1a", "8"],
//      "times": "report" | "stills", "patch": { "cam": { "with": "Jogger" } } }]
// patch: the intent the director wrote after the frame was decided (cam.with, cam.things, a part of the scale reference,
// the label of wish.size that matches the accepted frame),
// put on the recorded plan only: the frames are drawn from the plan as it was, the gates judge them against the intent
// "report" records the probes of the build's gate report (every 1/30 s over the whole path and the frames of both punch
// cuts), "stills" the middle and the key word as `sancho stills` draws them.
// --solved takes the shots (with their cameras) of a solved version a sheet was drawn from, in the episode's context.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { evaluate, shotLabel } from '@sancho/core';
import type { FrameRules } from '@sancho/gates';
import { loadScriptEpisode } from '../src/script.ts';
import { solveEpisode } from '../src/solve.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const [id, specFile] = a;
if (!id || !specFile) { console.log('нужно: ID SPEC.json [--solved версия.json] [--out набор.json.gz]'); process.exit(2); }
const out = path.resolve(opt('--out') ?? path.join(REPO, 'tests/regressions/fixtures/gate-answers.json.gz'));
const L = loadScriptEpisode(id);
const solved = opt('--solved');
if (solved) L.ctx.resolved.shots = JSON.parse(fs.readFileSync(solved, 'utf8')).shots;
// solved without the wall-clock fuse (the same frames on any machine and load: audit K-3), unless the solved version a
// draft or a sheet was made from is given (a build keeps it beside its draft: <draft>.solved.json)
else await solveEpisode(L.ctx, L.rules.frame as unknown as FrameRules, L.solveDir, { force: true, fuse: false });
const shots = L.ctx.resolved.shots;
type Spec = { id: string; verdict: 'accept' | 'reject'; why: string; requirement?: string; shots: string[]; times?: 'report' | 'stills'; patch?: { cam?: Record<string, unknown>; wish?: Record<string, unknown> } };
/** the probes of the gate report (gates sampleTimes(s, GATE_STEP, true)), written out so that the tool runs on the code of
 *  an older draft as well */
const reportTimes = (s: (typeof shots)[number]): number[] => {
  const ts = [s.t0 + ((s.cam.whip_dur as number) ?? 0) + 0.04, s.t1 - 0.04];
  for (const p of [s.cam.punch_t, s.cam.punch2_t as number | undefined]) if (p !== undefined) { ts.push(s.t0 + p + 0.15); if (p > 0.1) ts.push(s.t0 + p - 0.03); }
  for (let k = 1; s.t0 + k / 30 < s.t1 - 0.1; k++) ts.push(s.t0 + k / 30);
  return [...new Set(ts.filter((t) => s.t0 < t && t < s.t1).map((t) => Math.round(t * 1e6) / 1e6))].sort((x, y) => x - y);
};
const cases: Record<string, unknown>[] = [];
for (const c of JSON.parse(fs.readFileSync(specFile, 'utf8')) as Spec[]) {
  shots.forEach((s, i) => {
    const lab = shotLabel(s, i);
    if (!c.shots.includes(lab) && !c.shots.includes(String(parseInt(lab, 10)))) return;
    const times: number[] = [];
    if ((c.times ?? 'report') === 'stills') {
      times.push((s.t0 + s.t1) / 2);
      const kt = s.cam.punch_t; if (kt !== undefined && s.t0 + kt + 0.1 < s.t1) times.push(s.t0 + kt + 0.1);
    } else times.push(...reportTimes(s));
    const states = times.map((t) => { const st = evaluate(L.ctx, t); return { ...st, actors: st.actors.filter((x) => x.visible) }; });
    const names = Object.keys(s.actors);
    const cast = Object.fromEntries(names.map((n) => [n, L.ctx.episode.cast[n]]));
    const rigs = Object.fromEntries(names.map((n) => { const cc = L.ctx.episode.cast[n] as { role?: string; outfit?: number | string }; const k = `${cc.role}__${cc.outfit ?? 1}`; return [k, L.ctx.rigs[k]]; }).filter(([, x]) => x));
    // the words around the shot (clip seconds) for the captions as drawn (ADR 0011); --no-words (a sheet whose words may
    // differ from the episode's now) keeps none, and the case is judged with the band of the rules
    const ep = L.ctx.episode, e0 = ep.start ?? 0;
    const words = a.includes('--no-words') ? undefined : (ep.words ?? []).map((w) => ({ word: w.word, start: +(w.start - e0).toFixed(4), end: +(w.end - e0).toFixed(4) })).filter((w) => w.end > s.t0 - 2 && w.start < s.t1 + 1);
    const shot = c.patch ? { ...s, ...(c.patch.wish ? { wish: c.patch.wish } : {}), cam: { ...s.cam, ...(c.patch.cam ?? {}) } } : s;
    cases.push({ id: `${c.id} ${lab}`, verdict: c.verdict, why: c.why, requirement: c.requirement, times: c.times ?? 'report', shot, states, cast, rigs, ...(words ? { words } : {}) });
  });
}
const prev = fs.existsSync(out) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(out)).toString()) as { cases: { id: string }[] } : { cases: [] };
const ids = new Set(cases.map((c) => c.id as string));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, zlib.gzipSync(JSON.stringify({ world: 'hub-v003', cases: [...prev.cases.filter((c) => !ids.has(c.id)), ...cases] })));
console.log(`записано планов ${cases.length}, кадров ${cases.reduce((n, c) => n + (c.states as unknown[]).length, 0)} -> ${path.relative(REPO, out)}`);
