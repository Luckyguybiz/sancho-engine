// Operations (docs/APP.md): every action of the product has one name and one function. The button of the window, the
// command `sancho op NAME` and the tool of an agent call the same function through runOperation, which checks the input,
// runs it and writes what changed an episode into the episode's journal (engine/operations.jsonl: who, when, what, how
// it ended). A read is not journaled.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig, inWorkspace } from './load.ts';
import { build, releaseSidecars, keepVersion, type BuildResult, type StageEvent } from './build.ts';
import { findingsByPlan } from './report.ts';
import { listEpisodes, episodeDir, buildDirs, readDecisions, readNotes, reviewFile, notesFile, writeList, type EpisodeInfo, type ReviewDecision } from './episodes.ts';
import type { GateFinding, Note } from '@sancho/schema';
import { PLAN_OPERATIONS } from './plan-ops.ts';
import { SCRIPT_OPERATIONS } from './script-ops.ts';
import { libraryDir } from '@sancho/assets/library-dir';

export interface OpContext {
  actor: string;
  onProgress?: (e: StageEvent) => void;
  /** stops a long operation (a build: BUILD_STOPS) */
  signal?: AbortSignal;
  /** the working folder the window chose: the operation reads and writes <root>/episodes (load.ts inWorkspace) */
  root?: string;
}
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
    const r: BuildResult = await build(i.id, { shots: i.shots, draft: i.draft, fps: i.fps, onStage: ctx.onProgress, ...(ctx.signal ? { signal: ctx.signal } : {}) });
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

/** the plan's number at the episode's second t, from the solved version kept beside a video */
function shotAt(video: string, t: number): number | null {
  const v = readJson<{ shots: { n?: number; t0: number; t1: number }[] }>(video.replace(/\.mp4$/, '.solved.json'));
  const s = v?.shots?.find((x) => x.t0 - 1e-6 <= t && t < x.t1);
  return s?.n ?? null;
}
/** "draft/<file>.mp4" or "release/<file>.mp4": how the review names a version */
const versionOf = (file: string) => `${path.basename(path.dirname(file)) === 'release' ? 'release' : 'draft'}/${path.basename(file)}`;
/** the gate report that judged these bytes in a build folder */
function reportOf(dir: string, sha: string): { file: string; pass: boolean; whole: boolean } | null {
  for (const n of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!/^gates-.*\.json$/.test(n)) continue;
    const j = readJson<{ sha256?: string; pass?: boolean; range?: { shots?: unknown } }>(path.join(dir, n));
    if (j?.sha256 === sha) return { file: path.join(dir, n), pass: j.pass === true, whole: !j.range?.shots };
  }
  return null;
}

// The review keeps its records where the screen «Просмотр и приёмка» keeps them (packages/app): the remarks as schema
// Notes in engine/notes.json, the decisions as a list in engine/review.json. The operations and the screen write the same
// files by the same rules, so a remark made in the window and one made by an agent are one list.

op<{ id: string; text: string; t: number | null; video?: string; shot: number | null; todo: string | null; frame: number | null }, Note>({
  name: 'review.note', title: 'Замечание к месту ролика', step: 'review', writes: true,
  input: 'id: эпизод; text: замечание; t: секунда эпизода (не файла отрезка); video: имя файла версии (по умолчанию последний ролик сборки); shot: номер плана, если известен; todo: что сделать (до 2000 знаков); frame: номер кадра ролика',
  check: (x) => {
    const o = obj(x, 'review.note');
    const t = o.t === undefined || o.t === null ? null : Number(o.t);
    if (t !== null && (!Number.isFinite(t) || t < 0)) throw new Error('review.note: t это секунда эпизода, от нуля');
    const shot = o.shot === undefined || o.shot === null ? null : Number(o.shot);
    if (shot !== null && !(Number.isInteger(shot) && shot > 0)) throw new Error('review.note: shot это номер плана');
    const text = str(o, 'text', 'review.note')!;
    if (text.length > 2000) throw new Error('review.note: замечание длиннее 2000 символов');
    const todo = o.todo === undefined || o.todo === null || o.todo === '' ? null : String(o.todo);
    if (todo !== null && todo.length > 2000) throw new Error('review.note: «что сделать» длиннее 2000 символов');
    const frame = o.frame === undefined || o.frame === null ? null : Number(o.frame);
    if (frame !== null && !(Number.isInteger(frame) && frame >= 0)) throw new Error('review.note: frame это номер кадра ролика, от нуля');
    return { id: str(o, 'id', 'review.note')!, text, t, video: str(o, 'video', 'review.note', false), shot, todo, frame };
  },
  episode: (i) => i.id,
  run: (i, ctx) => {
    const v = videoOf(i.id, i.video);
    const dir = episodeDir(i.id), all = readNotes(dir);
    const n = all.reduce((m, x) => Math.max(m, Number(/^n(\d+)$/.exec(x.id)?.[1] ?? 0)), 0) + 1;
    const note: Note = { id: `n${n}`, plan: i.id, version: versionOf(v.file), t: i.t, frame: i.frame, shot: i.shot ?? (i.t === null ? null : shotAt(v.file, i.t)), text: i.text, ...(i.todo ? { todo: i.todo } : {}), status: 'open', author: ctx.actor, created_at: new Date().toISOString() };
    writeList(notesFile(dir), [...all, note]);
    return note;
  },
  summary: (o) => `замечание ${o.id}${o.t !== null ? ` на ${o.t.toFixed(2).replace('.', ',')} с` : ''}${o.shot ? `, план ${o.shot}` : ''}: ${o.text.slice(0, 80)}`,
});

op<{ id: string; note: string; status: Note['status'] }, Note>({
  name: 'review.note_status', title: 'Замечание: открыто, в работе, закрыто', step: 'review', writes: true,
  input: 'id: эпизод; note: номер замечания (n3); status: open, in_progress или closed (закрывается в версии последнего ролика сборки)',
  check: (x) => {
    const o = obj(x, 'review.note_status');
    if (!['open', 'in_progress', 'closed'].includes(String(o.status))) throw new Error('review.note_status: status это open, in_progress или closed');
    return { id: str(o, 'id', 'review.note_status')!, note: str(o, 'note', 'review.note_status')!, status: o.status as Note['status'] };
  },
  episode: (i) => i.id,
  run: (i) => {
    const dir = episodeDir(i.id), all = readNotes(dir);
    const k = all.findIndex((n) => n.plan === i.id && n.id === i.note);
    if (k < 0) throw new Error(`нет замечания ${i.note}`);
    let version: string | null = null;
    if (i.status === 'closed') { try { version = versionOf(videoOf(i.id).file); } catch { version = null; } }
    all[k] = { ...all[k], status: i.status, closed_version: i.status === 'closed' ? version : null };
    writeList(notesFile(dir), all);
    return all[k];
  },
  summary: (o) => `замечание ${o.id}: ${o.status === 'closed' ? 'закрыто' : o.status === 'open' ? 'открыто' : 'в работе'}`,
});

op<{ id: string; decision: 'accepted' | 'returned'; video?: string }, ReviewDecision>({
  name: 'review.decide', title: 'Принять или вернуть ролик', step: 'review', writes: true,
  input: 'id: эпизод; decision: accept (принять) или return (вернуть на доработку, нужно хотя бы одно открытое замечание); video: имя файла версии (по умолчанию последний ролик сборки)',
  check: (x) => {
    const o = obj(x, 'review.decide');
    const d = o.decision === 'accept' || o.decision === 'accepted' ? 'accepted' : o.decision === 'return' || o.decision === 'returned' ? 'returned' : null;
    if (!d) throw new Error('review.decide: decision это accept или return');
    return { id: str(o, 'id', 'review.decide')!, decision: d, video: str(o, 'video', 'review.decide', false) };
  },
  episode: (i) => i.id,
  run: (i, ctx) => {
    const v = videoOf(i.id, i.video);
    const dir = episodeDir(i.id);
    const open = readNotes(dir).filter((n) => n.plan === i.id && n.status !== 'closed').length;
    if (i.decision === 'returned' && open === 0) throw new Error('чтобы вернуть версию, запиши хотя бы одно замечание: что именно переделать');
    const sha = sha256(v.file), report = reportOf(v.dir, sha);
    const d: ReviewDecision = { plan: i.id, version: versionOf(v.file), sha256: sha, decision: i.decision, at: new Date().toISOString(), by: ctx.actor,
      gates_pass: report ? report.pass : null, open_notes: open, whole: report ? report.whole : !/-shots-\d+-\d+-v\d+\.mp4$/.test(v.name) };
    writeList(reviewFile(dir), [...readDecisions(dir), d]);
    return d;
  },
  summary: (o) => `${o.decision === 'accepted' ? 'принят' : 'возвращён'} ${o.version}`,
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
    const report = reportOf(v.dir, sha);
    if (!report || !report.pass || !report.whole) throw new Error(`выпуск: у ${v.name} нет отчёта ворот, который пропускает этот файл целиком (ворота не пройдены или это черновик отрезка)`);
    const last = [...readDecisions(episodeDir(i.id))].reverse().find((d) => d.sha256 === sha);
    if (last?.decision !== 'accepted') throw new Error(`выпуск: ролик ${v.name} не принят (нужно решение «принять»: review.decide)`);
    const stem = path.basename(v.name).replace(/-full-v\d+\.mp4$|-v\d+\.mp4$/, '');
    const release = keepVersion(path.join(v.dir, 'release'), stem, v.file, sha);
    releaseSidecars(release, report.file, sha);
    return { release, sha256: sha };
  },
  summary: (o) => `выпуск ${path.basename(o.release)} (sha256 ${o.sha256.slice(0, 12)})`,
});

op<{ id: string; limit: number }, JournalEntry[]>({
  name: 'journal.read', title: 'Журнал операций эпизода', step: 'episodes', writes: false, input: 'id: эпизод; limit: сколько последних записей (по умолчанию 100)',
  check: (x) => { const o = obj(x, 'journal.read'); const n = o.limit === undefined ? 100 : Number(o.limit); if (!(n > 0)) throw new Error('journal.read: limit больше нуля'); return { id: str(o, 'id', 'journal.read')!, limit: Math.floor(n) }; },
  run: (i) => readJournal(i.id).slice(-i.limit),
});

op<{ id: string; lut: string; sha256: string | null; note: string | null }, { lut: string; sha256: string; was: string | null }>({
  name: 'episode.look', title: 'Вид эпизода (LUT финиша)', step: 'episodes', writes: true,
  input: 'id: эпизод; lut: имя файла вида из библиотеки ассетов (own-look-v4.cube) или путь от папки сценария; sha256: сумма для сверки (по умолчанию пишется сумма найденного файла); note: почему',
  check: (x) => {
    const o = obj(x, 'episode.look');
    const lut = str(o, 'lut', 'episode.look')!;
    if (!/\.cube$/i.test(lut) || lut.split(/[\\/]/).some((p) => p === '..')) throw new Error('episode.look: lut это файл .cube без «..» в пути');
    const sha = o.sha256 === undefined || o.sha256 === null ? null : String(o.sha256);
    if (sha !== null && !/^[0-9a-f]{64}$/.test(sha)) throw new Error('episode.look: sha256 из 64 шестнадцатеричных знаков');
    return { id: str(o, 'id', 'episode.look')!, lut, sha256: sha, note: str(o, 'note', 'episode.look', false) ?? null };
  },
  episode: (i) => i.id,
  run: (i, ctx) => {
    const dir = episodeDir(i.id), file = path.join(dir, 'script.json');
    if (!fs.existsSync(file)) throw new Error(`у эпизода ${i.id} нет script.json`);
    // the file as the finish will find it (build.ts episodeLook): the episode folder first, then the library's luts/
    const rel = i.lut.includes('/') ? i.lut : `luts/${i.lut}`;
    const f = [path.resolve(dir, rel), path.join(libraryDir(), 'luts', path.basename(rel))].find((p) => fs.existsSync(p));
    if (!f) throw new Error(`вида ${path.basename(rel)} нет ни в папке эпизода, ни в библиотеке ассетов (luts/)`);
    const sum = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    if (i.sha256 && i.sha256 !== sum) throw new Error(`сумма ${path.basename(f)} ${sum.slice(0, 12)} не совпадает с названной ${i.sha256.slice(0, 12)}`);
    const S = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    const was = (S.look as { lut?: string } | undefined)?.lut ?? null;
    S.look = { lut: rel, sha256: sum, for: 'own render', by: ctx.actor, date: new Date().toISOString().slice(0, 10), ...(i.note ? { note: i.note } : {}) };
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(S, null, 1) + '\n');
    fs.renameSync(tmp, file);
    return { lut: rel, sha256: sum, was };
  },
  summary: (o) => `вид эпизода ${path.basename(o.lut)} (sha256 ${o.sha256.slice(0, 12)})${o.was ? `, был ${path.basename(o.was)}` : ''}`,
});

// the steps «Сценарий» and «План» keep their operations in files of their own
for (const o of [...SCRIPT_OPERATIONS, ...PLAN_OPERATIONS]) op(o as Operation<unknown, unknown>);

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
  return ctx.root ? inWorkspace(ctx.root, () => runHere<O>(name, input, ctx)) : runHere<O>(name, input, ctx);
}
async function runHere<O>(name: string, input: unknown, ctx: OpContext): Promise<OpResult<O>> {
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
