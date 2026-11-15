// The operations of the publish step (docs/APP.md: one name, one function; the command `sancho publish`, the button
// of the window and an agent's tool call the same one). Files in, a result out; nothing goes to the network.
import path from 'node:path';
import type { PublishFinding, PublishPlan, PublishRules, PublishVideo, ScheduledPost } from '@sancho/schema';
import { applyPlan, checkSchedule, planSlots, type ApplyResult } from './core/schedule.ts';
import { localLabel } from './core/time.ts';
import { loadPlan, loadRules, loadSchedule, loadVideos, rulesPathFor, writeJson } from './io.ts';

export interface OpInput { schedule: string; rules?: string; now: number }

/** «проверить расписание»: the findings of a schedule export by the rules beside it (or the rules given) */
export function checkOp(o: OpInput): { rules: PublishRules; rulesFile: string; posts: ScheduledPost[]; findings: PublishFinding[]; errors: number } {
  const rulesFile = o.rules ?? rulesPathFor(o.schedule);
  const rules = loadRules(rulesFile);
  const posts = loadSchedule(o.schedule);
  const findings = checkSchedule(rules, posts, o.now);
  return { rules, rulesFile, posts, findings, errors: findings.filter((f) => f.severity === 'error').length };
}

/** «построить план»: slots for the videos of a list; the plan is written beside the schedule (or to out) */
export function planOp(o: OpInput & { videos: string; out?: string }): { rules: PublishRules; videos: PublishVideo[]; plan: PublishPlan | null; findings: PublishFinding[]; refused?: string; file: string | null } {
  const rules = loadRules(o.rules ?? rulesPathFor(o.schedule));
  const videos = loadVideos(o.videos);
  const r = planSlots(rules, loadSchedule(o.schedule), videos, o.now);
  if (!r.plan) return { rules, videos, plan: null, findings: r.findings, refused: r.refused, file: null };
  const file = path.resolve(o.out ?? path.join(path.dirname(path.resolve(o.schedule)), `plan-${localLabel(o.now, rules.timezone).replace(/[ :]/g, '-')}.json`));
  writeJson(file, r.plan);
  return { rules, videos, plan: r.plan, findings: r.findings, file };
}

/** «сверить план»: may a plan be carried out on the schedule exported just now */
export function applyOp(o: OpInput & { plan: string }): { rules: PublishRules; plan: PublishPlan; result: ApplyResult } {
  const rules = loadRules(o.rules ?? rulesPathFor(o.schedule));
  const plan = loadPlan(o.plan);
  return { rules, plan, result: applyPlan(rules, loadSchedule(o.schedule), plan, o.now) };
}
