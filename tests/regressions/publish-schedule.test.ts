// DEFECTS F1, F2: two videos at one time and one video twice. The publish scheduler finds both in a live schedule,
// never plans them, and refuses a plan made from a schedule that has changed since.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PublishRules, ScheduledPost } from '@sancho/schema';
import { applyPlan, checkSchedule, planSlots } from '@sancho/publish';

const RULES: PublishRules = {
  version: 1, timezone: 'Europe/Moscow', slots: ['02:00', '21:00'], max_per_day: 2, min_gap_minutes: 180, never_same_time: true, lead_minutes: 120,
  title: { emoji_at_end: true }, description: {},
};
const now = Date.parse('2026-11-15T12:00:00Z');

test('F1: two videos at one time are an error, a plan never makes them and is refused once the schedule moved', () => {
  // argon-012 and argon-013 set by hand for 21:00 Moscow on one day
  const live: ScheduledPost[] = [
    { id: 'argon-012', title: 'Your Greatest Fear Becomes Your Superpower at 18 🤯', at: '2026-11-15T18:00:00Z', status: 'scheduled', source: 'lucky-team #5022' },
    { id: 'argon-013', title: 'Numbers Above Our Heads Reveal a Sad Story 💔', at: '2026-11-15T18:00:00Z', status: 'scheduled', source: 'lucky-team #5023' },
  ];
  assert.deepEqual(checkSchedule(RULES, live, now).map((f) => `${f.kind} ${f.severity} ${f.ids.join(',')}`), ['same_time error argon-012,argon-013']);
  assert.equal(planSlots(RULES, live, [], now).plan, null, 'no plan over a schedule with two at once');
  // fixed by moving argon-013 to 02:00: the plan puts the next video at the next free slot, never at 21:00 again
  const fixed = [live[0], { ...live[1], at: '2026-11-15T23:00:00Z' }];
  const r = planSlots(RULES, fixed, [{ id: 'granny-loud', title: 'Granny Is Louder Than the Bell 😱', ready: true }], now);
  assert.deepEqual(r.plan!.items.map((i) => i.local), ['2026-11-16 21:00']);
  // someone posts by hand at 21:00 on the 16th after the plan was made: the plan is refused, not applied on top
  const moved = applyPlan(RULES, [...fixed, { id: 'by-hand', title: 'By Hand 😱', at: '2026-11-16T18:00:00Z', status: 'scheduled', source: 'lucky-team' }], r.plan!, now);
  assert.equal(moved.ok, false);
});

test('F2: one video twice is an error even under another title (ground-004: the same final as two posts)', () => {
  const finalSha = 'e5'.repeat(32);
  const live: ScheduledPost[] = [
    { id: 'ground-004', title: 'Nobody Has Touched the Ground in 100 Years 😱', at: '2026-11-09T23:00:00Z', status: 'published', source: 'lucky-team 5bdb796f', sha256: finalSha },
  ];
  // the same file with the old title is left out of a plan, and so is a new file with the same title
  const r = planSlots(RULES, live, [
    { id: 'ground-004-again', title: 'Nobody Has Touched the Ground 😨', sha256: finalSha, ready: true },
    { id: 'ground-new', title: 'nobody has touched the ground in 100 years!! 💀', sha256: 'f0'.repeat(32), ready: true },
  ], now);
  assert.deepEqual(r.plan!.items, []);
  assert.deepEqual(r.plan!.skipped.map((s) => s.reason), ['этот файл уже стоит как ground-004', 'такое название уже у ground-004']);
  // and when it is in the schedule anyway, check says so
  const twice = [...live, { id: 'ground-004-again', title: 'Nobody Has Touched the Ground 😨', at: '2026-11-20T18:00:00Z', status: 'scheduled', source: 'lucky-team', sha256: finalSha.toUpperCase() }];
  assert.deepEqual(checkSchedule(RULES, twice, now).map((f) => f.kind), ['duplicate_sha']);
});
