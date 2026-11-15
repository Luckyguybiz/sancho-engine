// Operations (docs/APP.md): every action of the product has one name and one function. The button of the window, the
// command `sancho op NAME` and the tool of an agent call the same function through runOperation, which checks the input,
// runs it and writes what changed an episode into the episode's journal (engine/operations.jsonl: who, when, what, how
// it ended). A read is not journaled.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig } from './load.ts';
import { build, releaseSidecars, keepVersion, type BuildResult, type StageEvent } from './build.ts';
import { findingsByPlan } from './report.ts';
import { listEpisodes, episodeDir, buildDirs, readReview, reviewFile, type EpisodeInfo, type ReviewNote, type ReviewDecision } from './episodes.ts';
import type { GateFinding } from '@sancho/schema';

export interface OpContext { actor: string; onProgress?: (e: StageEvent) => void }
export interface Operation<I = unknown, O = unknown> {
  name: string;
  /** Russian, for the button and the help */
  title: string;
  step: 'episodes' | 'script' | 'voice' | 'plan' | 'build' | 'review' | 'release' | 'system';
  /** it changes the episode: written to the journal */
  writes: boolean;
  /** the input fields in words, for the help and the agent's tool */
  input: string;
  /** the input checked and normalised; an error in Russian names the field */
  check(input: unknown): I;
  run(input: I, ctx: OpContext): Promise<O> | O;
  /** the episode whose journal takes the entry */
  episode?(input: I): string;
  /** one line for the journal */
  summary?(output: O): string;
}
export interface JournalEntry { at: string; actor: string; op: string; input: unknown; ok: boolean; seconds: number; summary?: string; error?: string }

const obj = (x: unknown, op: string): Record<string, unknown> => { if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(`${op}: вход должен быть объектом с полями`); return x as Record<string, unknown>; };
const str = (o: Record<string, unknown>, k: string, op: string, need = true): string | undefined => {
  if (o[k] === undefined || o[k] === null) { if (need) throw new Error(`${op}: нет поля ${k}`); return undefined; }
  if (typeof o[k] !== 'string' || !(o[k] as string).trim()) throw new Error(`${op}: поле ${k} должно быть непустой строкой`);
  return (o[k] as string).trim();
};
const shotsOf = (o: Record<string, unknown>, op: string): [number, number] | undefined => {
  const v = o.shots;
  if (v === undefined || v === null || v === '') return undefined;
  const m = typeof v === 'string' ? /^(\d+)(?:-(\d+))?$/.exec(v) : null;
  const r = Array.isArray(v) && v.length === 2 ? [Number(v[0]), Number(v[1])] : m ? [Number(m[1]), Number(m[2] ?? m[1])] : null;
  if (!r || !Number.isInteger(r[0]) || !Number.isInteger(r[1]) || r[0] < 1 || r[1] < r[0]) throw new Error(`${op}: shots это «1-12», «7» или [1, 12]`);
  return r as [number, number];
};
const sha256 = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const readJson = <T>(f: string): T | null => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T; } catch { return null; } };

/** the build folder of an episode id (its variant's) and the journal of its newest build of a range */
function buildOf(id: string, shots?: [number, number]): { dir: string; log: Record<string, unknown> | null; logFile: string } {
  const ed = episodeDir(id);
  const variant = /:([a-z][a-z0-9-]*)$/.exec(id)?.[1] ?? '';
  const dir = buildDirs(ed).find((b) => b.variant === variant)?.dir ?? path.join(ed, 'engine', `build${variant ? `-${variant}` : ''}`);
  const logFile = path.join(dir, `build-log${shots ? `-shots-${shots[0]}-${shots[1]}` : ''}.json`);
  return { dir, log: readJson(logFile), logFile };
}
/** a video of an episode by its file name (in drafts or release of its build folder), or the newest of the build */
function videoOf(id: string, name?: string): { file: string; name: string; dir: string } {
  const b = buildOf(id);
  const root = loadConfig().projectRoot;
  if (name) {
    for (const d of ['drafts', 'release']) { const f = path.join(b.dir, d, path.basename(name)); if (fs.existsSync(f)) return { file: f, name: path.basename(f), dir: b.dir }; }
    throw new Error(`нет видео ${name} в сборке ${id}`);
  }
  const rel = (b.log?.release ?? b.log?.draft) as string | undefined;
  if (!rel) throw new Error(`у ${id} нет собранного ролика: сначала build.run`);
  const f = path.isAbsolute(rel) ? rel : path.join(root, rel);
  if (!fs.existsSync(f)) throw new Error(`нет файла ${f}`);
  return { file: f, name: path.basename(f), dir: b.dir };
}

export interface BuildSummary { video: string | null; release: boolean; pass: boolean | null; counts: Record<string, number>; stages: { stage: string; seconds: number; cached: boolean; note?: string; error?: string }[]; report: string | null }
export interface GateReportView { at: string | null; video: string | null; release: boolean; reason: string | null; pass: boolean | null; counts: Record<string, number>;
  accept: { name: string; ours: number; ref: number; rule: string; pass: boolean; note: boolean }[]; plans: ReturnType<typeof findingsByPlan>; notes: number;
  stages: { stage: string; seconds: number; cached: boolean; note?: string; error?: string }[] }

const OPS: Operation<never, unknown>[] = [];
const op = <I, O>(o: Operation<I, O>) => { OPS.push(o as unknown as Operation<never, unknown>); return o; };

op<Record<string, never>, EpisodeInfo[]>({
  name: 'episodes.list', title: 'Ролики рабочей папки', step: 'episodes', writes: false, input: 'без полей',
  check: () => ({}), run: () => listEpisodes(),
});

op<{ id: string; shots?: [number, number]; draft: boolean; fps?: number }, BuildSummary>({
  name: 'build.run', title: 'Собрать ролик', step: 'build', writes: true,
  input: 'id: эпизод (с :вариантом плана); shots: «1-12» для отрезка (всегда черновик); draft: true для черновика целого; fps: кадров в секунду',
  check: (x) => {
    const o = obj(x, 'build.run');
    const fps = o.fps === undefined ? undefined : Number(o.fps);
    if (fps !== undefined && !(fps > 0 && fps <= 120)) throw new Error('build.run: fps от 1 до 120');
    return { id: str(o, 'id', 'build.run')!, shots: shotsOf(o, 'build.run'), draft: o.draft === true, fps };
  },
  episode: (i) => i.id,
  run: async (i, ctx) => {
    const r: BuildResult = await build(i.id, { shots: i.shots, draft: i.draft, fps: i.fps, onStage: ctx.onProgress });
    const video = r.release ?? r.draft ?? null;
    return { video, release: !!r.release, pass: r.gates?.pass ?? null, counts: r.gates?.counts ?? {}, stages: r.log.map((l) => ({ stage: l.stage, seconds: l.seconds, cached: l.cached, note: l.note, error: l.error })), report: video ? video.replace(/\.mp4$/, '.report.md') : null };
  },
  summary: (o) => `${o.release ? 'выпуск' : 'черновик'} ${o.video ? path.basename(o.video) : 'не собран'}; ворота ${o.pass === null ? 'не дошли' : o.pass ? 'пройдены' : `не пройдены (${Object.entries(o.counts).map(([k, v]) => `${k}: ${v}`).join(', ')})`}`,
});

op<{ id: string; shots?: [number, number] }, GateReportView>({
  name: 'build.report', title: 'Отчёт сборки по планам', step: 'review', writes: false,
  input: 'id: эпизод; shots: отрезок, если нужен отчёт черновика отрезка',
  check: (x) => { const o = obj(x, 'build.report'); return { id: str(o, 'id', 'build.report')!, shots: shotsOf(o, 'build.report') }; },
  run: (i) => {
    const b = buildOf(i.id, i.shots);
    if (!b.log) return { at: null, video: null, release: false, reason: 'сборки ещё не было', pass: null, counts: {}, accept: [], plans: [], notes: 0, stages: [] };
    const root = loadConfig().projectRoot;
    const g = b.log.gates ? readJson<{ pass: boolean; counts: Record<string, number>; findings: GateFinding[]; accept?: { checks: { name: string; ours: number; ref: number; rule: string; pass: boolean; severity?: string }[] } }>(path.join(root, b.log.gates as string)) : null;
    const video = (b.log.release ?? b.log.draft ?? null) as string | null;
    return {
      at: (b.log.at as string) ?? null, video, release: !!b.log.release, reason: (b.log.reason as string) ?? null, pass: g?.pass ?? null, counts: g?.counts ?? {},
      accept: (g?.accept?.checks ?? []).map((c) => ({ name: c.name, ours: c.ours, ref: c.ref, rule: c.rule, pass: c.pass, note: c.severity === 'warning' })),
      plans: g ? findingsByPlan(g.findings) : [], notes: g ? g.findings.filter((f) => f.severity === 'warning').length : 0,
      stages: ((b.log.log as { stage: string; seconds: number; cached: boolean; note?: string; error?: string }[]) ?? []).map((l) => ({ stage: l.stage, seconds: l.seconds, cached: l.cached, note: l.note, error: l.error })),
    };
  },
});

/** the plan's name of the moment t of a video, from the solved version kept beside it */
function planAt(video: string, t: number): string | null {
  const v = readJson<{ shots: { n?: number; part?: string; t0: number; t1: number }[] }>(video.replace(/\.mp4$/, '.solved.json'));
  if (!v?.shots?.length) return null;
  const m = /-shots-(\d+)-(\d+)-v\d+\.mp4$/.exec(video);
  const inRange = m ? v.shots.filter((s) => (s.n ?? 0) >= Number(m[1]) && (s.n ?? 0) <= Number(m[2])) : v.shots;
  if (!inRange.length) return null;
  const t0 = Math.min(...inRange.map((s) => s.t0));
  const s = inRange.find((x) => x.t0 - 1e-6 <= t0 + t && t0 + t < x.t1);
  return s ? `${s.n ?? ''}${s.part ?? ''}` : null;
}

op<{ id: string; t: number; text: string; video?: string; plan?: string }, ReviewNote>({
  name: 'review.note', title: 'Замечание к месту ролика', step: 'review', writes: true,
  input: 'id: эпизод; t: секунда видео; text: замечание; video: имя файла (по умолчанию последний ролик сборки); plan: имя плана, если известно',
  check: (x) => {
    const o = obj(x, 'review.note');
    const t = Number(o.t);
    if (!Number.isFinite(t) || t < 0) throw new Error('review.note: t это секунда видео, от нуля');
    return { id: str(o, 'id', 'review.note')!, t, text: str(o, 'text', 'review.note')!, video: str(o, 'video', 'review.note', false), plan: str(o, 'plan', 'review.note', false) };
  },
  episode: (i) => i.id,
  run: (i, ctx) => {
    const v = videoOf(i.id, i.video);
    const dir = episodeDir(i.id), r = readReview(dir);
    const note: ReviewNote = { n: r.notes.reduce((m, x) => Math.max(m, x.n), 0) + 1, at: new Date().toISOString(), actor: ctx.actor, video: v.name, sha256: sha256(v.file), t: +i.t.toFixed(3), plan: i.plan ?? planAt(v.file, i.t), text: i.text, state: 'open' };
    r.notes.push(note);
    fs.mkdirSync(path.dirname(reviewFile(dir)), { recursive: true });
    fs.writeFileSync(reviewFile(dir), JSON.stringify(r, null, 1));
    return note;
  },
  summary: (o) => `замечание ${o.n} на ${o.t.toFixed(2).replace('.', ',')} с${o.plan ? `, план ${o.plan}` : ''}: ${o.text.slice(0, 80)}`,
});

op<{ id: string; decision: 'accept' | 'return'; video?: string; text?: string }, ReviewDecision>({
  name: 'review.decide', title: 'Принять или вернуть ролик', step: 'review', writes: true,
  input: 'id: эпизод; decision: accept (принять) или return (вернуть); video: имя файла (по умолчанию последний ролик сборки); text: слова к решению',
  check: (x) => {
    const o = obj(x, 'review.decide');
    if (o.decision !== 'accept' && o.decision !== 'return') throw new Error('review.decide: decision это accept или return');
    return { id: str(o, 'id', 'review.decide')!, decision: o.decision, video: str(o, 'video', 'review.decide', false), text: str(o, 'text', 'review.decide', false) };
  },
  episode: (i) => i.id,
  run: (i, ctx) => {
    const v = videoOf(i.id, i.video);
    const dir = episodeDir(i.id), r = readReview(dir);
    const d: ReviewDecision = { at: new Date().toISOString(), actor: ctx.actor, video: v.name, sha256: sha256(v.file), decision: i.decision, ...(i.text ? { text: i.text } : {}) };
    r.decisions.push(d);
    fs.mkdirSync(path.dirname(reviewFile(dir)), { recursive: true });
    fs.writeFileSync(reviewFile(dir), JSON.stringify(r, null, 1));
    return d;
  },
  summary: (o) => `${o.decision === 'accept' ? 'принят' : 'возвращён'} ${o.video}${o.text ? `: ${o.text.slice(0, 80)}` : ''}`,
});

op<{ id: string; video?: string }, { release: string; sha256: string }>({
  name: 'release.make', title: 'Выпуск', step: 'release', writes: true,
  input: 'id: эпизод; video: имя принятого ролика целого эпизода (по умолчанию последний ролик сборки)',
  check: (x) => { const o = obj(x, 'release.make'); return { id: str(o, 'id', 'release.make')!, video: str(o, 'video', 'release.make', false) }; },
  episode: (i) => i.id,
  run: (i) => {
    const v = videoOf(i.id, i.video);
    const sha = sha256(v.file);
    // the gate report that passed these very bytes for the whole episode
    const reports = fs.readdirSync(v.dir).filter((n) => /^gates-.*\.json$/.test(n)).map((n) => path.join(v.dir, n));
    const report = reports.find((f) => { const j = readJson<{ sha256?: string; pass?: boolean; range?: { shots?: unknown } }>(f); return j?.sha256 === sha && j.pass === true && !j.range?.shots; });
    if (!report) throw new Error(`выпуск: у ${v.name} нет отчёта ворот, который пропускает этот файл целиком (ворота не пройдены или это черновик отрезка)`);
    const last = [...readReview(episodeDir(i.id)).decisions].reverse().find((d) => d.sha256 === sha);
    if (last?.decision !== 'accept') throw new Error(`выпуск: ролик ${v.name} не принят (нужно решение «принять»: review.decide)`);
    const stem = path.basename(v.name).replace(/-full-v\d+\.mp4$|-v\d+\.mp4$/, '');
    const release = keepVersion(path.join(v.dir, 'release'), stem, v.file, sha);
    releaseSidecars(release, report, sha);
    return { release, sha256: sha };
  },
  summary: (o) => `выпуск ${path.basename(o.release)} (sha256 ${o.sha256.slice(0, 12)})`,
});

op<{ id: string; limit: number }, JournalEntry[]>({
  name: 'journal.read', title: 'Журнал операций эпизода', step: 'episodes', writes: false, input: 'id: эпизод; limit: сколько последних записей (по умолчанию 100)',
  check: (x) => { const o = obj(x, 'journal.read'); const n = o.limit === undefined ? 100 : Number(o.limit); if (!(n > 0)) throw new Error('journal.read: limit больше нуля'); return { id: str(o, 'id', 'journal.read')!, limit: Math.floor(n) }; },
  run: (i) => readJournal(i.id).slice(-i.limit),
});

/** the operations of the product by name */
export const OPERATIONS: Record<string, Operation<never, unknown>> = Object.fromEntries(OPS.map((o) => [o.name, o]));
export const listOperations = () => OPS.map((o) => ({ name: o.name, title: o.title, step: o.step, writes: o.writes, input: o.input }));

export const journalFile = (id: string) => path.join(episodeDir(id), 'engine', 'operations.jsonl');
export function readJournal(id: string): JournalEntry[] {
  const f = journalFile(id);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) as JournalEntry; } catch { return null; } }).filter((x): x is JournalEntry => !!x);
}

export interface OpResult<O = unknown> { ok: boolean; output?: O; error?: string; seconds: number }
/** Run an operation by name: the input checked, the function run, a change written to the episode's journal. An error is
 *  a result, not a throw (the window and an agent show it); an unknown operation or a bad input is an error too. */
export async function runOperation<O = unknown>(name: string, input: unknown, ctx: OpContext): Promise<OpResult<O>> {
  const t0 = Date.now();
  const o = OPERATIONS[name];
  if (!o) return { ok: false, error: `нет операции ${name}; есть: ${Object.keys(OPERATIONS).join(', ')}`, seconds: 0 };
  let checked: never;
  try { checked = o.check(input); } catch (e) { return { ok: false, error: String((e as Error).message), seconds: 0 }; }
  const entry = (ok: boolean, extra: Partial<JournalEntry>) => {
    if (!o.writes || !o.episode) return;
    const f = journalFile(o.episode(checked));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, JSON.stringify({ at: new Date().toISOString(), actor: ctx.actor, op: name, input: checked, ok, seconds: +((Date.now() - t0) / 1000).toFixed(1), ...extra } satisfies JournalEntry) + '\n');
  };
  try {
    const output = (await o.run(checked, ctx)) as O;
    entry(true, o.summary ? { summary: o.summary(output as never) } : {});
    return { ok: true, output, seconds: (Date.now() - t0) / 1000 };
  } catch (e) {
    const error = String((e as Error).message ?? e).slice(0, 2000);
    entry(false, { error });
    return { ok: false, error, seconds: (Date.now() - t0) / 1000 };
  }
}
