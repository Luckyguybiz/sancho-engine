// «Выкладка»: the videos of the working folder that have a release, their titles and descriptions checked by the
// channel's rules as they are typed, the live schedule with its findings, the plan of free slots for the chosen videos
// and the mark that the operator has posted them. The scheduler is @sancho/publish (ADR 0010): every button calls one
// of its operations. Nothing here goes to the network; the operator posts on Lucky Team by the plan this screen writes.

import fs from 'node:fs';
import path from 'node:path';
import type { PostedMark, PublishFinding, PublishPlan, PublishRules, ScheduledPost } from '@sancho/schema';
import {
  addDays, checkSchedule, checkText, dayOf, effectiveSchedule, loadPlan, loadRules, localLabel, markPostedOp, momentOf, normTitle, parseMoment, planOp,
  releaseVerdict, rulesHash, scheduleHash, wallOf,
} from '@sancho/publish';
import { episodeDirOf, listVideos } from './videos.ts';

export const DAYS = 14;

/** the newest schedule export of the folder (schedule-<date>.json: by name, the date is in it) */
export function latestSchedule(dir: string): string | null {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((n) => /^schedule-.*\.json$/.test(n)).sort();
  return files.length ? path.join(dir, files[files.length - 1]) : null;
}

/** the newest plan of the folder (plan-<local time>.json), when it can be read */
export function latestPlan(dir: string): { file: string; plan: PublishPlan } | null {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((n) => /^plan-.*\.json$/.test(n)).sort();
  for (const n of files.reverse()) { try { return { file: path.join(dir, n), plan: loadPlan(path.join(dir, n)) }; } catch { /* not a plan */ } }
  return null;
}

// --------------------------------------------------------------------------------------------- the texts of a video
// The title and the description a video goes out with are kept with its episode: <episode>/engine/publish.json.

interface Texts { title: string; description: string }

function textsFile(ws: string, id: string): string | null {
  const e = episodeDirOf(ws, id);
  return e ? path.join(e.dir, 'engine', 'publish.json') : null;
}

/** the saved texts of a video, else what the script gives: its title, and the description by the rules' template */
export function textsOf(ws: string, id: string, rules: PublishRules | null): Texts {
  const f = textsFile(ws, id);
  const saved = f && fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, Texts>)[id] : undefined;
  if (saved) return { title: saved.title ?? '', description: saved.description ?? '' };
  const e = episodeDirOf(ws, id);
  // the channel's language is English: the script's one-line rule in English, never its Russian logline
  let script: { title?: string; rule_en?: string } = {};
  try { if (e) script = JSON.parse(fs.readFileSync(path.join(e.dir, e.script ? 'script.json' : 'episode.json'), 'utf8')); } catch { /* no script: empty texts */ }
  const template = (rules?.description as { template?: string } | undefined)?.template;
  return { title: script.title ?? '', description: template ? template.replace('{one_line_story}', script.rule_en ?? '').trim() : script.rule_en ?? '' };
}

export function saveTexts(ws: string, id: string, t: Texts, now: string): void {
  const f = textsFile(ws, id);
  if (!f) throw new Error(`нет такого ролика в рабочей папке: ${id}`);
  const all = fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, unknown>) : {};
  all[id] = { title: String(t.title ?? ''), description: String(t.description ?? ''), updated_at: now };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(all, null, 1) + '\n');
  fs.renameSync(tmp, f);
}

export function textProblems(rules: PublishRules, t: Texts): { title: string[]; description: string[] } {
  return { title: checkText('title', t.title, rules.title), description: checkText('description', t.description, rules.description) };
}

// -------------------------------------------------------------------------------------------------- videos to publish

export interface Candidate {
  /** the video: a pipeline id */
  id: string;
  name: string;
  release: string;
  releaseName: string;
  /** true, or why this release may not go out (publish's verdict: gates, a part of the clip) */
  ready: true | string;
  sha256: string | null;
  title: string;
  description: string;
  problems: { title: string[]; description: string[] };
  /** where the video stands: new, in the plan, posted by the operator, in the platform's schedule, out */
  state: 'new' | 'planned' | 'posted' | 'scheduled' | 'published';
  when: string | null;
}

/** the videos of the working folder that have a release, each with its texts and where it stands in the schedule */
export function candidates(ws: string, rules: PublishRules, posts: ScheduledPost[], posted: PostedMark[], plan: PublishPlan | null): Candidate[] {
  const out: Candidate[] = [];
  const tz = rules.timezone;
  const local = (iso: string) => { const ms = parseMoment(iso); return ms === null ? null : localLabel(ms, tz); };
  const live = posts.filter((p) => !['cancelled', 'failed'].includes(p.status) && p.source !== 'posted');
  for (const ep of listVideos(ws)) for (const v of ep.variants) {
    if (!v.latest || v.latest.kind !== 'release') continue;
    const verdict = releaseVerdict(v.latest.file);
    const t = textsOf(ws, v.id, rules);
    const sha = verdict.sha256 ?? null;
    const inLive = live.find((p) => (sha && p.sha256?.toLowerCase() === sha) || (normTitle(t.title) && normTitle(p.title) === normTitle(t.title)));
    const mark = posted.find((m) => m.id === v.id || (sha && m.sha256 === sha));
    const item = plan?.items.find((i) => i.id === v.id);
    const [state, when]: [Candidate['state'], string | null] = inLive ? [inLive.status === 'published' ? 'published' : 'scheduled', local(inLive.at)]
      : mark ? ['posted', local(mark.at)] : item ? ['planned', item.local] : ['new', null];
    out.push({ id: v.id, name: ep.title, release: v.latest.file, releaseName: v.latest.name, ready: verdict.ready, sha256: sha, title: t.title, description: t.description, problems: textProblems(rules, t), state, when });
  }
  return out;
}

// ----------------------------------------------------------------------------------------------------- the calendar

export interface SlotCell { time: string; post: { id: string; title: string; status: string } | null; planned: boolean; past: boolean; bad: boolean }
export interface DayRow { day: string; label: string; slots: SlotCell[]; other: { id: string; title: string; status: string; time: string; bad: boolean }[] }
export interface PublishState {
  dir: string | null;
  problem: string | null;
  rules: PublishRules | null;
  schedule: string | null;
  posts: number;
  findings: PublishFinding[];
  days: DayRow[];
  candidates: Candidate[];
  plan: { file: string; plan: PublishPlan } | null;
  /** the plan was made from another schedule or other rules (or is carried out already): build it again */
  planStale: boolean;
  /** posts marked as put on the platform that the export does not show yet */
  posted: number;
}

const dayLabel = (ms: number, tz: string) => new Intl.DateTimeFormat('ru-RU', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'long' }).format(ms);

/** two weeks of the channel from today on its clock: each slot of the rules with its post or free, posts off the slots */
export function calendar(rules: PublishRules, posts: ScheduledPost[], findings: PublishFinding[], now: number, plan?: PublishPlan | null): DayRow[] {
  const tz = rules.timezone;
  const bad = new Set(findings.filter((f) => f.severity === 'error').flatMap((f) => f.ids));
  const planned = new Set(plan?.items.map((i) => i.id) ?? []);
  // cancelled and failed posts hold no time and are not shown
  const all = [...posts.filter((p) => !['cancelled', 'failed'].includes(p.status)).map((p) => (p.source === 'posted' ? { ...p, status: 'posted' } : p)), ...(plan?.items.map((i) => ({ id: i.id, title: i.title, at: i.at, status: 'plan', source: 'plan' })) ?? [])]
    .map((p) => ({ p, ms: parseMoment(p.at) }))
    .filter((x): x is { p: ScheduledPost; ms: number } => x.ms !== null);
  const today = wallOf(now, tz);
  const out: DayRow[] = [];
  for (let n = 0; n < DAYS; n++) {
    const d = addDays(today.y, today.m, today.d, n);
    const noon = momentOf({ ...d, hh: 12, mm: 0 }, tz) ?? now;
    const key = dayOf(noon, tz);
    const here = all.filter((x) => dayOf(x.ms, tz) === key).sort((a, b) => a.ms - b.ms);
    const used = new Set<string>();
    const slots: SlotCell[] = [...rules.slots].sort().map((time) => {
      const hit = here.find((x) => localLabel(x.ms, tz).slice(11) === time && !used.has(x.p.id));
      if (hit) used.add(hit.p.id);
      const [hh, mm] = time.split(':').map(Number);
      const ms = momentOf({ ...d, hh, mm }, tz);
      return { time, post: hit ? { id: hit.p.id, title: hit.p.title, status: hit.p.status } : null, planned: !!hit && planned.has(hit.p.id), past: ms !== null && ms < now, bad: !!hit && bad.has(hit.p.id) };
    });
    const other = here.filter((x) => !used.has(x.p.id)).map((x) => ({ id: x.p.id, title: x.p.title, status: x.p.status, time: localLabel(x.ms, tz).slice(11), bad: bad.has(x.p.id) }));
    out.push({ day: key, label: dayLabel(noon, tz), slots, other });
  }
  return out;
}

/** what the screen shows; a missing or broken file is a problem in words, not a failure */
export function publishState(dir: string | null, now: number, ws: string | null = null): PublishState {
  const empty: PublishState = { dir, problem: null, rules: null, schedule: null, posts: 0, findings: [], days: [], candidates: [], plan: null, planStale: false, posted: 0 };
  if (!dir) return { ...empty, problem: 'Нет рабочей папки: выбери её в разделе «Система».' };
  if (!fs.existsSync(path.join(dir, 'rules.json'))) return { ...empty, problem: `В папке ${dir} нет rules.json. Правила выкладки пишет оператор; выбери папку, где они лежат.` };
  let rules: PublishRules;
  try { rules = loadRules(path.join(dir, 'rules.json')); } catch (e) { return { ...empty, problem: (e as Error).message }; }
  const file = latestSchedule(dir);
  const plan = latestPlan(dir);
  if (!file) return { ...empty, rules, plan, planStale: !!plan, candidates: ws ? candidates(ws, rules, [], [], null) : [], problem: `В папке ${dir} нет выгрузки расписания schedule-<дата>.json.`, days: calendar(rules, [], [], now) };
  let posts: ScheduledPost[], posted: PostedMark[];
  try { ({ posts, posted } = effectiveSchedule(file)); } catch (e) { return { ...empty, rules, schedule: file, problem: (e as Error).message }; }
  const findings = checkSchedule(rules, posts, now);
  const planStale = !!plan && (plan.plan.schedule_hash !== scheduleHash(posts) || plan.plan.rules_hash !== rulesHash(rules));
  const standing = planStale ? null : plan?.plan ?? null;
  return {
    dir, problem: null, rules, schedule: file, posts: posts.length, findings, days: calendar(rules, posts, findings, now, standing),
    candidates: ws ? candidates(ws, rules, posts, posted, standing) : [], plan, planStale, posted: posts.filter((p) => p.source === 'posted').length,
  };
}

/** «построить план» of the window: publish's planOp for the chosen videos with their texts; the plan file is for the operator */
export function buildPublishPlan(dir: string, ws: string, ids: string[], now: number): { file: string | null; plan: PublishPlan | null; findings: PublishFinding[]; refused?: string } {
  const schedule = latestSchedule(dir);
  if (!schedule) throw new Error(`в папке ${dir} нет выгрузки расписания schedule-<дата>.json`);
  const rulesFile = path.join(dir, 'rules.json');
  const rules = loadRules(rulesFile);
  const all = candidates(ws, rules, [], [], null);
  const videos = ids.map((id) => {
    const c = all.find((x) => x.id === id);
    if (!c) throw new Error(`у ролика ${id} нет выпуска: в план идёт только выпуск сборки`);
    return { id: c.id, title: c.title, description: c.description, release: c.release };
  });
  if (!videos.length) throw new Error('не выбран ни один ролик');
  const r = planOp({ schedule, rules: rulesFile, videos, now });
  return { file: r.file, plan: r.plan, findings: r.findings, refused: r.refused };
}

/** «отметить поставленным»: the operator has posted the newest plan; its slots are held until the next export */
export function markPlanPosted(dir: string, now: number): { marked: string[] } {
  const schedule = latestSchedule(dir);
  const plan = latestPlan(dir);
  if (!schedule || !plan) throw new Error('нет плана, который можно отметить');
  return { marked: markPostedOp({ schedule, rules: path.join(dir, 'rules.json'), plan: plan.file, now }).marks.map((m) => m.id) };
}
