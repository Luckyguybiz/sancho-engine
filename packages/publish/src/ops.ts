// The operations of the publish step (docs/APP.md: one name, one function; the command `sancho publish`, the button
// of the window and an agent's tool call the same one). Files in, a result out; nothing goes to the network.
// The schedule every operation works on is the export of the platform plus the posts the operator has put there since
// and marked (posted.json beside the export): a slot given once is not given again while the next export is awaited.
import path from 'node:path';
import type { PostedMark, PublishFinding, PublishPlan, PublishRules, PublishVideo, ScheduledPost } from '@sancho/schema';
import { applyPlan, checkSchedule, planSlots, withPosted, type ApplyResult } from './core/schedule.ts';
import { isoUtc, localLabel, parseMoment } from './core/time.ts';
import { InputError, loadPlan, loadPosted, loadRules, loadSchedule, loadVideos, postedPathFor, rulesPathFor, videosFromList, writeJson, type VideoInput } from './io.ts';

export interface OpInput { schedule: string; rules?: string; now: number }

/** the export of a schedule with the marked posts it does not show yet */
export function effectiveSchedule(scheduleFile: string): { posts: ScheduledPost[]; posted: PostedMark[] } {
  const posted = loadPosted(postedPathFor(scheduleFile));
  return { posts: withPosted(loadSchedule(scheduleFile), posted), posted };
}

/** «проверить расписание»: the findings of a schedule export by the rules beside it (or the rules given) */
export function checkOp(o: OpInput): { rules: PublishRules; rulesFile: string; posts: ScheduledPost[]; findings: PublishFinding[]; errors: number } {
  const rulesFile = o.rules ?? rulesPathFor(o.schedule);
  const rules = loadRules(rulesFile);
  const { posts } = effectiveSchedule(o.schedule);
  const findings = checkSchedule(rules, posts, o.now);
  return { rules, rulesFile, posts, findings, errors: findings.filter((f) => f.severity === 'error').length };
}

/** «построить план»: slots for the videos of a list (a file, or the list itself); the plan is written beside the
 *  schedule (or to out) for the operator */
export function planOp(o: OpInput & { videos: string | VideoInput[]; out?: string }): { rules: PublishRules; videos: PublishVideo[]; plan: PublishPlan | null; findings: PublishFinding[]; refused?: string; file: string | null } {
  const rules = loadRules(o.rules ?? rulesPathFor(o.schedule));
  const videos = typeof o.videos === 'string' ? loadVideos(o.videos) : videosFromList(o.videos, path.dirname(path.resolve(o.schedule)));
  const r = planSlots(rules, effectiveSchedule(o.schedule).posts, videos, o.now);
  if (!r.plan) return { rules, videos, plan: null, findings: r.findings, refused: r.refused, file: null };
  const file = path.resolve(o.out ?? path.join(path.dirname(path.resolve(o.schedule)), `plan-${localLabel(o.now, rules.timezone).replace(/[ :]/g, '-')}.json`));
  writeJson(file, r.plan);
  return { rules, videos, plan: r.plan, findings: r.findings, file };
}

/** «сверить план»: may a plan be carried out on the schedule exported just now */
export function applyOp(o: OpInput & { plan: string }): { rules: PublishRules; plan: PublishPlan; result: ApplyResult } {
  const rules = loadRules(o.rules ?? rulesPathFor(o.schedule));
  const plan = loadPlan(o.plan);
  return { rules, plan, result: applyPlan(rules, effectiveSchedule(o.schedule).posts, plan, o.now) };
}

/**
 * «отметить поставленным»: the operator has put the posts of a plan on the platform (all of them, or the ids given).
 * The plan must still fit the schedule it is marked on; the marks then hold the slots until the next export shows the
 * posts themselves, and the plan counts as carried out (a second mark of it is refused).
 */
export function markPostedOp(o: OpInput & { plan: string; ids?: string[] }): { marks: PostedMark[]; file: string } {
  const { plan, result } = applyOp({ ...o, now: Number.NEGATIVE_INFINITY });
  if (!result.ok) throw new InputError(`план ${path.basename(o.plan)} отметить нельзя: ${result.reasons.join('; ')}`);
  const items = plan.items.filter((i) => !o.ids || o.ids.includes(i.id));
  if (!items.length) throw new InputError('в плане нет таких роликов');
  const file = postedPathFor(o.schedule);
  const marks: PostedMark[] = items.map((i) => ({ id: i.id, title: i.title, at: isoUtc(parseMoment(i.at)!), ...(i.sha256 ? { sha256: i.sha256 } : {}), plan: path.basename(o.plan), marked_at: isoUtc(o.now) }));
  writeJson(file, [...loadPosted(file), ...marks]);
  return { marks, file };
}
