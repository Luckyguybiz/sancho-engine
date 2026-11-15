// «Выкладка»: the operator's publishing folder (rules.json, schedule-<date>.json, videos.json, plans), two weeks of
// the channel by day and slot, the findings of the live schedule and the plan. The scheduler is @sancho/publish
// (ADR 0010); nothing here goes to the network, the operator posts on Lucky Team by the plan.

import fs from 'node:fs';
import path from 'node:path';
import type { PublishFinding, PublishPlan, PublishRules, ScheduledPost } from '@sancho/schema';
import { addDays, checkSchedule, dayOf, loadPlan, loadRules, loadSchedule, loadVideos, localLabel, momentOf, parseMoment, planSlots, rulesHash, scheduleHash, wallOf, writeJson } from '@sancho/publish';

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
  videos: string | null;
  plan: { file: string; plan: PublishPlan } | null;
  /** the plan was made from another schedule or other rules: build it again */
  planStale: boolean;
}

const dayLabel = (ms: number, tz: string) => new Intl.DateTimeFormat('ru-RU', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'long' }).format(ms);

/** two weeks of the channel from today on its clock: each slot of the rules with its post or free, posts off the slots */
export function calendar(rules: PublishRules, posts: ScheduledPost[], findings: PublishFinding[], now: number, plan?: PublishPlan | null): DayRow[] {
  const tz = rules.timezone;
  const bad = new Set(findings.filter((f) => f.severity === 'error').flatMap((f) => f.ids));
  const planned = new Set(plan?.items.map((i) => i.id) ?? []);
  // cancelled and failed posts hold no time and are not shown
  const all = [...posts.filter((p) => !['cancelled', 'failed'].includes(p.status)), ...(plan?.items.map((i) => ({ id: i.id, title: i.title, at: i.at, status: 'plan', source: 'plan' })) ?? [])]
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
export function publishState(dir: string | null, now: number): PublishState {
  const empty: PublishState = { dir, problem: null, rules: null, schedule: null, posts: 0, findings: [], days: [], videos: null, plan: null, planStale: false };
  if (!dir) return { ...empty, problem: 'Нет рабочей папки: выбери её в разделе «Система».' };
  if (!fs.existsSync(path.join(dir, 'rules.json'))) return { ...empty, problem: `В папке ${dir} нет rules.json. Правила выкладки пишет оператор; выбери папку, где они лежат.` };
  let rules: PublishRules;
  try { rules = loadRules(path.join(dir, 'rules.json')); } catch (e) { return { ...empty, problem: (e as Error).message }; }
  const file = latestSchedule(dir);
  const videos = fs.existsSync(path.join(dir, 'videos.json')) ? path.join(dir, 'videos.json') : null;
  const plan = latestPlan(dir);
  if (!file) return { ...empty, rules, videos, plan, planStale: !!plan, problem: `В папке ${dir} нет выгрузки расписания schedule-<дата>.json.`, days: calendar(rules, [], [], now) };
  let posts: ScheduledPost[];
  try { posts = loadSchedule(file); } catch (e) { return { ...empty, rules, videos, schedule: file, problem: (e as Error).message }; }
  const findings = checkSchedule(rules, posts, now);
  const planStale = !!plan && (plan.plan.schedule_hash !== scheduleHash(posts) || plan.plan.rules_hash !== rulesHash(rules));
  return { dir, problem: null, rules, schedule: file, posts: posts.length, findings, days: calendar(rules, posts, findings, now, planStale ? null : plan?.plan), videos, plan, planStale };
}

/** the plan of videos.json against the newest schedule, written as plan-<local time>.json beside them */
export function buildPublishPlan(dir: string, now: number): { file: string | null; plan: PublishPlan | null; findings: PublishFinding[]; refused?: string } {
  const rules = loadRules(path.join(dir, 'rules.json'));
  const file = latestSchedule(dir);
  if (!file) throw new Error(`в папке ${dir} нет выгрузки расписания schedule-<дата>.json`);
  const videosFile = path.join(dir, 'videos.json');
  if (!fs.existsSync(videosFile)) throw new Error(`в папке ${dir} нет videos.json: список новых роликов (id, title, description, release)`);
  const r = planSlots(rules, loadSchedule(file), loadVideos(videosFile), now);
  if (!r.plan) return { file: null, plan: null, findings: r.findings, refused: r.refused };
  const out = path.join(dir, `plan-${localLabel(now, rules.timezone).replace(/[ :]/g, '-')}.json`);
  writeJson(out, r.plan);
  return { file: out, plan: r.plan, findings: r.findings };
}
