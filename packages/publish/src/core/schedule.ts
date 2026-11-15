// The schedule of a channel (docs/adr/0010-publish-schedule.md): what is wrong with the live schedule, which slot each
// new video gets, and whether a plan still fits the schedule it is applied to. Pure: the moment "now" is a parameter,
// nothing reads the clock, files or the network, the same input gives the same plan.
import { createHash } from 'node:crypto';
import { ACTIVE_STATUSES, POST_STATUSES } from '@sancho/schema';
import type { PostedMark, PublishFinding, PublishPlan, PublishPlanItem, PublishRules, PublishVideo, ScheduledPost } from '@sancho/schema';
import { checkText, normTitle, plural } from './text.ts';
import { addDays, dayOf, isoUtc, localLabel, momentOf, parseMoment, slotMinutes, validZone, wallOf } from './time.ts';

/** two posts closer than this are at one time (platforms schedule to the minute) */
export const SAME_TIME_MS = 60_000;
/** how far ahead a plan looks for a free slot */
export const HORIZON_DAYS = 60;
const MIN = 60_000;

/** what is wrong with the rules themselves; [] when they can be used */
export function rulesProblems(r: PublishRules): string[] {
  const out: string[] = [];
  if (!r || typeof r !== 'object') return ['правила не объект'];
  if (r.version !== 1) out.push(`version ${String(r.version)}, умею 1`);
  if (!validZone(r.timezone)) out.push(`часовой пояс «${String(r.timezone)}» неизвестен (нужен IANA, например Europe/Moscow)`);
  if (!Array.isArray(r.slots) || !r.slots.length) out.push('slots пуст: нужен хотя бы один слот «ЧЧ:ММ»');
  else {
    const bad = r.slots.filter((s) => slotMinutes(s) === null);
    if (bad.length) out.push(`slots: не время «ЧЧ:ММ»: ${bad.map(String).join(', ')}`);
    if (new Set(r.slots).size !== r.slots.length) out.push('slots: слот повторяется');
  }
  const whole = (k: 'max_per_day' | 'min_gap_minutes' | 'lead_minutes', min: number) => {
    const v = r[k];
    if (!Number.isInteger(v) || v < min) out.push(`${k}: нужно целое не меньше ${min}, а не ${String(v)}`);
  };
  whole('max_per_day', 1); whole('min_gap_minutes', 0); whole('lead_minutes', 0);
  if (typeof r.never_same_time !== 'boolean') out.push('never_same_time: нужно true или false');
  for (const k of ['title', 'description'] as const) {
    const t = r[k];
    if (!t || typeof t !== 'object') { out.push(`${k}: нужен объект правил текста`); continue; }
    if (t.min_chars !== undefined && t.max_chars !== undefined && t.min_chars > t.max_chars) out.push(`${k}: min_chars больше max_chars`);
  }
  return out;
}

interface Post { p: ScheduledPost; ms: number | null; active: boolean; known: boolean }

function prepare(posts: ScheduledPost[]): Post[] {
  return posts.map((p) => {
    const known = (POST_STATUSES as readonly string[]).includes(p.status);
    // a status the scheduler does not know holds its time: better a slot lost than two videos at once
    return { p, ms: parseMoment(p.at), active: !known || ACTIVE_STATUSES.includes(p.status), known };
  });
}

const gapMs = (r: PublishRules) => Math.max(r.min_gap_minutes * MIN, r.never_same_time ? SAME_TIME_MS : 0);
/** two moments that may not both be in the schedule */
function clash(r: PublishRules, a: number, b: number): 'same_time' | 'gap' | null {
  const d = Math.abs(a - b);
  if (r.never_same_time && d < SAME_TIME_MS) return 'same_time';
  if (d < r.min_gap_minutes * MIN) return 'gap';
  return null;
}

const ORDER: PublishFinding['kind'][] = ['time', 'status', 'same_time', 'gap', 'per_day', 'repeat', 'duplicate_sha', 'duplicate_title'];

/**
 * Findings of a live schedule: two posts at one time, a gap shorter than min_gap_minutes, more than max_per_day in a day
 * of the channel's time zone, one video twice (by id, by the file's sha256, by the title), a status or a moment that
 * cannot be read. Only posts that hold their time count. With now, a finding all of whose posts are before now is a note
 * (it cannot be fixed any more); the rest are errors.
 */
export function checkSchedule(rules: PublishRules, posts: ScheduledPost[], now?: number): PublishFinding[] {
  const tz = rules.timezone;
  const all = prepare(posts);
  const out: PublishFinding[] = [];
  const sev = (ms: (number | null)[]): 'error' | 'note' => (now !== undefined && ms.every((m) => m !== null && m < now) ? 'note' : 'error');
  const label = (ms: number) => localLabel(ms, tz);
  for (const x of all) {
    if (x.ms === null) out.push({ kind: 'time', severity: 'error', ids: [x.p.id], text: `${x.p.id}: момент «${String(x.p.at)}» не читается (нужен ISO с Z или смещением)` });
    if (!x.known) out.push({ kind: 'status', severity: sev([x.ms]), ids: [x.p.id], text: `${x.p.id}: статус «${String(x.p.status)}» неизвестен, время считается занятым`, at: x.ms === null ? undefined : isoUtc(x.ms) });
  }
  const live = all.filter((x): x is Post & { ms: number } => x.active && x.ms !== null)
    .sort((a, b) => a.ms - b.ms || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0));
  const reach = gapMs(rules);
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length && live[j].ms - live[i].ms < reach; j++) {
      const a = live[i], b = live[j];
      const k = clash(rules, a.ms, b.ms);
      if (!k) continue;
      const mins = Math.round((b.ms - a.ms) / MIN);
      out.push({
        kind: k, severity: sev([a.ms, b.ms]), ids: [a.p.id, b.p.id], at: isoUtc(a.ms),
        text: k === 'same_time' ? `${a.p.id} и ${b.p.id} в одно время: ${label(a.ms)}` : `${a.p.id} (${label(a.ms)}) и ${b.p.id} (${label(b.ms)}): ${mins} мин между ними, нужно не меньше ${rules.min_gap_minutes}`,
      });
    }
  }
  const byDay = new Map<string, (Post & { ms: number })[]>();
  for (const x of live) { const d = dayOf(x.ms, tz); byDay.set(d, [...(byDay.get(d) ?? []), x]); }
  for (const [d, xs] of byDay) if (xs.length > rules.max_per_day)
    out.push({ kind: 'per_day', severity: sev(xs.map((x) => x.ms)), ids: xs.map((x) => x.p.id), at: isoUtc(xs[0].ms), text: `${d}: ${plural(xs.length, 'ролик', 'ролика', 'роликов')} за сутки (${rules.timezone}), можно ${rules.max_per_day}: ${xs.map((x) => x.p.id).join(', ')}` });
  const groups = (kind: 'repeat' | 'duplicate_sha' | 'duplicate_title', key: (x: Post) => string, what: string) => {
    const m = new Map<string, Post[]>();
    for (const x of all) if (x.active) { const k = key(x); if (k) m.set(k, [...(m.get(k) ?? []), x]); }
    for (const xs of m.values()) if (xs.length > 1)
      out.push({ kind, severity: sev(xs.map((x) => x.ms)), ids: xs.map((x) => x.p.id), at: xs[0].ms === null ? undefined : isoUtc(xs[0].ms), text: `${what} дважды: ${xs.map((x) => `${x.p.id}${x.ms === null ? '' : ` (${label(x.ms)})`}`).join(', ')}` });
  };
  groups('repeat', (x) => x.p.id, 'один ролик');
  groups('duplicate_sha', (x) => (x.p.sha256 ?? '').toLowerCase(), 'один файл');
  groups('duplicate_title', (x) => normTitle(x.p.title), 'одно название');
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.at ?? '').localeCompare(b.at ?? '') || a.ids.join().localeCompare(b.ids.join()));
}

/**
 * The schedule that counts: the export of the platform plus the posts the operator has put there since and marked.
 * A mark drops out once the export shows the post itself (by its file, else by its title), so nothing is counted twice.
 */
export function withPosted(posts: ScheduledPost[], posted: PostedMark[]): ScheduledPost[] {
  const ids = new Set(posts.map((p) => p.id));
  const shas = new Set(posts.map((p) => (p.sha256 ?? '').toLowerCase()).filter(Boolean));
  const titles = new Set(posts.filter((p) => !['cancelled', 'failed'].includes(p.status)).map((p) => normTitle(p.title)).filter(Boolean));
  const extra = posted.filter((m) => !ids.has(m.id) && !(m.sha256 && shas.has(m.sha256.toLowerCase())) && !titles.has(normTitle(m.title)));
  return [...posts, ...extra.map((m) => ({ id: m.id, title: m.title, at: m.at, status: 'scheduled', source: 'posted', ...(m.sha256 ? { sha256: m.sha256 } : {}) }))];
}

function sha256(s: string): string { return createHash('sha256').update(s).digest('hex'); }

/** JSON with object keys in order: the same value, the same text */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** hash of what a plan stands on: the posts that hold time (id, moment, title as compared, file). A post going from
 *  scheduled to published does not change it; a new, moved, cancelled or renamed post does. */
export function scheduleHash(posts: ScheduledPost[]): string {
  const rows = prepare(posts).filter((x) => x.active).map((x) => [x.p.id, x.ms === null ? `?${x.p.at}` : isoUtc(x.ms), normTitle(x.p.title), (x.p.sha256 ?? '').toLowerCase()]);
  rows.sort((a, b) => canon(a).localeCompare(canon(b)));
  return sha256(canon(rows));
}

export function rulesHash(rules: PublishRules): string { return sha256(canon(rules)); }

export interface PlanResult {
  /** null when the live schedule must be fixed first */
  plan: PublishPlan | null;
  /** findings of the live schedule (errors stop the plan) */
  findings: PublishFinding[];
  refused?: string;
}

/**
 * Slots for new videos, in their order: each gets the nearest slot of rules.slots not earlier than now + lead_minutes
 * and later than the video before it, where it clashes with nothing (existing posts and the plan so far) and its day
 * keeps max_per_day. A video not ready (no release with passed gates), already in the schedule (id, file or title),
 * given twice, or whose title or description breaks the rules stays out with why. A schedule with errors gets no plan.
 */
export function planSlots(rules: PublishRules, existing: ScheduledPost[], videos: PublishVideo[], now: number, o: { horizonDays?: number } = {}): PlanResult {
  const bad = rulesProblems(rules);
  if (bad.length) throw new Error(`правила: ${bad.join('; ')}`);
  if (!Number.isFinite(now)) throw new Error('now: нужен момент');
  const findings = checkSchedule(rules, existing, now);
  const errors = findings.filter((f) => f.severity === 'error');
  if (errors.length) return { plan: null, findings, refused: `в живом расписании ${plural(errors.length, 'ошибка', 'ошибки', 'ошибок')}: сначала исправить` };
  const tz = rules.timezone;
  const live = prepare(existing).filter((x) => x.active && x.ms !== null);
  const taken: number[] = live.map((x) => x.ms as number);
  const perDay = new Map<string, number>();
  for (const t of taken) perDay.set(dayOf(t, tz), (perDay.get(dayOf(t, tz)) ?? 0) + 1);
  const ids = new Set(live.map((x) => x.p.id));
  const shas = new Map(live.filter((x) => x.p.sha256).map((x) => [x.p.sha256!.toLowerCase(), x.p.id]));
  const titles = new Map(live.filter((x) => normTitle(x.p.title)).map((x) => [normTitle(x.p.title), x.p.id]));
  const slots = [...new Set(rules.slots.map((s) => slotMinutes(s)!))].sort((a, b) => a - b);
  const start = now + rules.lead_minutes * MIN;
  const horizon = o.horizonDays ?? HORIZON_DAYS;
  const items: PublishPlanItem[] = [];
  const skipped: { id: string; reason: string }[] = [];
  let after = -Infinity; // the previous video's moment: the order of the videos is kept

  const freeSlot = (): number | null => {
    const from = Math.max(start, after + 1);
    const w = wallOf(from, tz);
    for (let n = 0; n <= horizon; n++) {
      const day = addDays(w.y, w.m, w.d, n);
      for (const s of slots) {
        const ms = momentOf({ ...day, hh: Math.floor(s / 60), mm: s % 60 }, tz);
        if (ms === null || ms < from) continue;
        if ((perDay.get(dayOf(ms, tz)) ?? 0) >= rules.max_per_day) continue;
        if (taken.some((t) => clash(rules, t, ms))) continue;
        return ms;
      }
    }
    return null;
  };

  for (const v of videos) {
    const why: string[] = [];
    if (v.ready !== true) why.push(typeof v.ready === 'string' && v.ready ? v.ready : 'нет выпуска сборки с пройденными воротами');
    const sha = (v.sha256 ?? '').toLowerCase();
    const nt = normTitle(v.title);
    if (ids.has(v.id)) why.push(items.some((i) => i.id === v.id) ? 'уже в плане' : 'уже в расписании');
    else if (sha && shas.has(sha)) why.push(`этот файл уже стоит как ${shas.get(sha)}`);
    else if (nt && titles.has(nt)) why.push(`такое название уже у ${titles.get(nt)}`);
    why.push(...checkText('title', v.title, rules.title), ...checkText('description', v.description, rules.description));
    if (why.length) { skipped.push({ id: v.id, reason: why.join('; ') }); continue; }
    const ms = freeSlot();
    if (ms === null) { skipped.push({ id: v.id, reason: `нет свободного слота за ${plural(horizon, 'день', 'дня', 'дней')}` }); continue; }
    items.push({ id: v.id, title: v.title, ...(v.description !== undefined ? { description: v.description } : {}), at: isoUtc(ms), local: localLabel(ms, tz), ...(v.release ? { release: v.release } : {}), ...(sha ? { sha256: sha } : {}) });
    taken.push(ms);
    perDay.set(dayOf(ms, tz), (perDay.get(dayOf(ms, tz)) ?? 0) + 1);
    ids.add(v.id);
    if (sha) shas.set(sha, v.id);
    if (nt) titles.set(nt, v.id);
    after = ms;
  }
  return {
    plan: { version: 1, timezone: tz, now: isoUtc(now), schedule_hash: scheduleHash(existing), rules_hash: rulesHash(rules), items, skipped },
    findings,
  };
}

/** the posts a plan adds to a schedule (status scheduled, source plan) */
export function planPosts(plan: PublishPlan): ScheduledPost[] {
  return plan.items.map((i) => ({ id: i.id, title: i.title, at: i.at, status: 'scheduled', source: 'plan', ...(i.sha256 ? { sha256: i.sha256 } : {}) }));
}

export type ApplyResult = { ok: true; schedule: ScheduledPost[]; findings: PublishFinding[] } | { ok: false; reasons: string[]; findings: PublishFinding[] };

/**
 * Whether a plan may be carried out on the schedule exported just now: made from this very schedule and these rules
 * (a plan of an older schedule is refused, and a plan already carried out is refused the second time), every slot still
 * lead_minutes ahead, and the schedule with the plan has no errors. Returns the schedule as it will be.
 */
export function applyPlan(rules: PublishRules, fresh: ScheduledPost[], plan: PublishPlan, now?: number): ApplyResult {
  const reasons: string[] = [];
  if (plan?.version !== 1 || !Array.isArray(plan.items)) return { ok: false, reasons: ['это не план выкладки (version 1)'], findings: [] };
  if (plan.rules_hash !== rulesHash(rules)) reasons.push('правила изменились после того, как план построен: построить план заново');
  if (plan.schedule_hash !== scheduleHash(fresh)) reasons.push('расписание изменилось после того, как план построен (или план уже выполнен): выгрузить расписание и построить план заново');
  if (now !== undefined) for (const i of plan.items) {
    const ms = parseMoment(i.at);
    if (ms === null || ms < now + rules.lead_minutes * MIN) reasons.push(`${i.id}: слот ${i.local} ближе ${rules.lead_minutes} мин или прошёл`);
  }
  const schedule = [...fresh, ...planPosts(plan)];
  const findings = checkSchedule(rules, schedule, now);
  const errors = findings.filter((f) => f.severity === 'error');
  if (errors.length) reasons.push(...errors.map((f) => f.text));
  return reasons.length ? { ok: false, reasons, findings } : { ok: true, schedule, findings };
}
