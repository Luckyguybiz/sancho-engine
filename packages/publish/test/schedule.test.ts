// The publish scheduler (docs/adr/0010-publish-schedule.md): known answers for each finding, the slots a plan picks,
// the plan refused on a stale schedule, and invariants over random schedules made from a seed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PublishRules, PublishVideo, ScheduledPost } from '@sancho/schema';
import { applyPlan, checkSchedule, checkText, dayOf, isoUtc, localLabel, momentOf, normTitle, parseMoment, planSlots, plural, rulesHash, scheduleHash } from '../src/core/index.ts';

const RULES: PublishRules = {
  version: 1, timezone: 'Europe/Moscow', slots: ['02:00', '17:00', '21:00'], max_per_day: 3, min_gap_minutes: 180, never_same_time: true, lead_minutes: 120,
  title: { min_chars: 10, max_chars: 100, emoji_at_end: true }, description: { max_chars: 500, required_hashtags: ['#roblox'] },
};
const at = (s: string) => parseMoment(s)!;
const post = (id: string, iso: string, o: Partial<ScheduledPost> = {}): ScheduledPost => ({ id, title: `Story ${id} 😱`, at: iso, status: 'scheduled', source: 'test', ...o });
const video = (id: string, o: Partial<PublishVideo> = {}): PublishVideo => ({ id, title: `New story ${id} 😨`, description: 'One line. #roblox', ready: true, sha256: id.padEnd(64, '0').replace(/[^0-9a-f]/g, 'a'), ...o });
const kinds = (f: { kind: string; severity: string }[]) => f.map((x) => `${x.kind}:${x.severity}`);

test('the channel clock: Moscow slots, a day by the channel, a time that does not exist on a clock jump', () => {
  assert.equal(isoUtc(momentOf({ y: 2026, m: 11, d: 16, hh: 2, mm: 0 }, 'Europe/Moscow')!), '2026-11-15T23:00:00Z');
  assert.equal(dayOf(at('2026-11-15T23:00:00Z'), 'Europe/Moscow'), '2026-11-16');
  assert.equal(dayOf(at('2026-11-15T23:00:00Z'), 'UTC'), '2026-11-15');
  assert.equal(localLabel(at('2026-11-15T18:00:00Z'), 'Europe/Moscow'), '2026-11-15 21:00');
  assert.equal(momentOf({ y: 2026, m: 3, d: 29, hh: 2, mm: 30 }, 'Europe/Berlin'), null, 'Berlin skips 02:00-03:00 on 29 March 2026');
  assert.equal(isoUtc(momentOf({ y: 2026, m: 7, d: 1, hh: 21, mm: 0 }, 'Europe/Berlin')!), '2026-07-01T19:00:00Z');
  assert.equal(parseMoment('2026-11-16T02:00'), null, 'a time without its zone is not a moment');
  assert.equal(isoUtc(at('2026-11-16T02:00:00+03:00')), '2026-11-15T23:00:00Z');
});

test('findings of a live schedule: one time, a short gap, too many a day, one video twice; the past is a note', () => {
  assert.deepEqual(checkSchedule(RULES, [post('a', '2026-11-16T14:00:00Z'), post('b', '2026-11-16T18:00:00Z')]), [], '17:00 and 21:00 Moscow');
  assert.deepEqual(kinds(checkSchedule(RULES, [post('a', '2026-11-16T18:00:00Z'), post('b', '2026-11-16T18:00:30Z')])), ['same_time:error']);
  const gap = checkSchedule(RULES, [post('a', '2026-11-16T14:00:00Z'), post('b', '2026-11-16T16:00:00Z')]);
  assert.deepEqual(kinds(gap), ['gap:error']);
  assert.match(gap[0].text, /120 мин между ними, нужно не меньше 180/);
  const four = ['2026-11-15T21:00:00Z', '2026-11-16T03:00:00Z', '2026-11-16T09:00:00Z', '2026-11-16T15:00:00Z'].map((t, i) => post(`d${i}`, t));
  assert.deepEqual(kinds(checkSchedule({ ...RULES, max_per_day: 3 }, four)), ['per_day:error'], 'four on 16 Nov Moscow (00:00 to 18:00)');
  assert.deepEqual(kinds(checkSchedule({ ...RULES, timezone: 'UTC' }, four)), [], 'by UTC the first one is on the 15th');
  const sha = 'ab'.repeat(32);
  assert.deepEqual(kinds(checkSchedule(RULES, [post('a', '2026-11-16T14:00:00Z', { sha256: sha }), post('b', '2026-11-18T14:00:00Z', { sha256: sha.toUpperCase() })])), ['duplicate_sha:error']);
  assert.deepEqual(kinds(checkSchedule(RULES, [post('a', '2026-11-16T14:00:00Z', { title: 'Two Jumps Left 😱' }), post('b', '2026-11-18T14:00:00Z', { title: 'two jumps, left! #shorts 💀' })])), ['duplicate_title:error']);
  assert.deepEqual(kinds(checkSchedule(RULES, [post('a', '2026-11-16T14:00:00Z'), post('a', '2026-11-18T14:00:00Z')])), ['repeat:error', 'duplicate_title:error']);
  // cancelled and failed posts hold no time; an unknown status does, with a finding; a moment without a zone is an error
  assert.deepEqual(checkSchedule(RULES, [post('a', '2026-11-16T18:00:00Z'), post('b', '2026-11-16T18:00:00Z', { status: 'cancelled', title: 'x' })]), []);
  assert.deepEqual(kinds(checkSchedule(RULES, [post('a', '2026-11-16T18:00:00Z'), post('b', '2026-11-16T18:00:00Z', { status: 'pending', title: 'y' })])), ['status:error', 'same_time:error']);
  assert.deepEqual(kinds(checkSchedule(RULES, [post('a', '2026-11-16 21:00')])), ['time:error']);
  // twice in the past (ground-004 went out twice in October): a note once now is later
  const past = [post('a', '2026-10-28T13:50:00Z', { status: 'published', title: 'Ground' }), post('b', '2026-10-28T13:50:00Z', { status: 'published', title: 'Ground' })];
  assert.deepEqual(kinds(checkSchedule(RULES, past, at('2026-11-15T12:00:00Z'))), ['same_time:note', 'duplicate_title:note']);
  assert.deepEqual(kinds(checkSchedule(RULES, past)), ['same_time:error', 'duplicate_title:error'], 'without now nothing is past');
  // never_same_time catches one minute even with no gap asked; without it two at once are allowed by a zero gap
  assert.deepEqual(kinds(checkSchedule({ ...RULES, min_gap_minutes: 0 }, [post('a', '2026-11-16T18:00:00Z'), post('b', '2026-11-16T18:00:00Z')])), ['same_time:error']);
  assert.deepEqual(checkSchedule({ ...RULES, min_gap_minutes: 0, never_same_time: false }, [post('a', '2026-11-16T18:00:00Z'), post('b', '2026-11-16T18:00:00Z')]), []);
});

test('titles and descriptions by the rules: length, emoji at the end, hashtags, forbidden words, no long dashes', () => {
  assert.deepEqual(checkText('title', 'Two Jumps Left 😱', RULES.title), []);
  assert.deepEqual(checkText('title', 'Two Jumps Left', RULES.title), ['название не кончается эмодзи']);
  assert.deepEqual(checkText('title', 'Short 😱', RULES.title), ['название короче 10 символов (7)']);
  assert.deepEqual(checkText('title', '   ', RULES.title), ['название пустое']);
  assert.deepEqual(checkText('title', `Two Jumps ${String.fromCharCode(0x2014)} Left 😱`, RULES.title), ['название содержит длинное или среднее тире']);
  assert.deepEqual(checkText('title', `Two Jumps ${String.fromCharCode(0x2013)} Left 👍🏽`, RULES.title), ['название содержит длинное или среднее тире'], 'an emoji with a skin tone ends it');
  assert.deepEqual(checkText('description', 'One line.', RULES.description), ['в описании нет хэштега #roblox']);
  assert.deepEqual(checkText('description', 'One line. #Roblox', RULES.description), []);
  assert.deepEqual(checkText('description', 'One line. #robloxstory', RULES.description), ['в описании нет хэштега #roblox'], 'a hashtag is a whole word');
  assert.deepEqual(checkText('description', 'Free robux! #roblox', { forbidden: ['free robux'] }), ['описание содержит запрещённое «free robux»']);
  assert.deepEqual(checkText('description', 'One line. #shorts #roblox #robloxstories #story', { max_hashtags: 3 }), ['в описании 4 хэштега, можно не больше 3']);
  assert.deepEqual(checkText('description', 'One line. #shorts #roblox #robloxstories', { max_hashtags: 3 }), []);
  assert.equal(normTitle('Two Jumps Left 😱 #shorts'), normTitle('two jumps, LEFT!!'));
  assert.deepEqual([1, 2, 5, 11, 21, 104, 112].map((n) => plural(n, 'запись', 'записи', 'записей')), ['1 запись', '2 записи', '5 записей', '11 записей', '21 запись', '104 записи', '112 записей']);
});

test('a plan takes the nearest free slots after now and the lead time, in the order of the videos, and keeps the rules', () => {
  const now = at('2026-11-15T12:00:00Z'); // 15:00 Moscow: 17:00 is the first slot 2 h ahead
  const existing = [post('e1', '2026-11-15T18:00:00Z')]; // 21:00 today
  const r = planSlots(RULES, existing, [video('v1'), video('v2'), video('v3')], now);
  assert.ok(r.plan);
  assert.deepEqual(r.plan.items.map((i) => `${i.id} ${i.local}`), ['v1 2026-11-15 17:00', 'v2 2026-11-16 02:00', 'v3 2026-11-16 17:00']);
  assert.equal(r.plan.items[0].at, '2026-11-15T14:00:00Z');
  assert.deepEqual(r.plan.skipped, []);
  assert.deepEqual(checkSchedule(RULES, [...existing, ...r.plan.items.map((i) => post(i.id, i.at, { title: i.title }))], now), []);
  // 16:00 Moscow: 17:00 is closer than the lead, the next free one is 02:00 (21:00 is taken)
  assert.deepEqual(planSlots(RULES, existing, [video('v1')], at('2026-11-15T13:00:00Z')).plan!.items.map((i) => i.local), ['2026-11-16 02:00']);
  // a gap of 6 h: 02:00 and 17:00 only (21:00 is 4 h after 17:00)
  const wide = planSlots({ ...RULES, min_gap_minutes: 360 }, [], [video('a'), video('b'), video('c')], now).plan!;
  assert.deepEqual(wide.items.map((i) => i.local), ['2026-11-15 17:00', '2026-11-16 02:00', '2026-11-16 17:00']);
  // one a day
  const one = planSlots({ ...RULES, max_per_day: 1 }, existing, [video('a'), video('b')], now).plan!;
  assert.deepEqual(one.items.map((i) => i.local), ['2026-11-16 02:00', '2026-11-17 02:00'], '15 Nov already has e1');
});

test('a plan leaves out what may not go: no release, one video twice, a file or a title already scheduled, a text that breaks the rules', () => {
  const now = at('2026-11-15T12:00:00Z');
  const sha = 'cd'.repeat(32);
  const existing = [post('e1', '2026-11-15T18:00:00Z', { sha256: sha, title: 'Two Jumps Left 😱' })];
  const r = planSlots(RULES, existing, [
    video('draft', { ready: 'это не выпуск сборки: в план идёт только файл из папки release/ сборки, черновик нет' }),
    video('e1'),
    video('same-file', { sha256: sha }),
    video('same-title', { title: 'two jumps left 💀' }),
    video('dash', { title: `Long ${String.fromCharCode(0x2014)} title here 😱` }),
    video('ok'),
    video('ok', { title: 'Another title for ok 😱' }),
    video('no-tag', { description: 'One line.' }),
  ], now);
  assert.deepEqual(r.plan!.items.map((i) => i.id), ['ok']);
  const why = Object.fromEntries(r.plan!.skipped.map((s) => [s.id, s.reason]));
  assert.match(why.draft, /черновик/);
  assert.equal(why.e1, 'уже в расписании');
  assert.match(why['same-file'], /этот файл уже стоит как e1/);
  assert.match(why['same-title'], /такое название уже у e1/);
  assert.match(why.dash, /тире/);
  assert.equal(r.plan!.skipped.filter((s) => s.id === 'ok')[0].reason, 'уже в плане');
  assert.match(why['no-tag'], /нет хэштега #roblox/);
});

test('no plan over a schedule with errors; a plan of an older schedule, of other rules or carried out once is refused', () => {
  const now = at('2026-11-15T12:00:00Z');
  const broken = [post('a', '2026-11-16T18:00:00Z'), post('b', '2026-11-16T18:00:00Z')];
  const no = planSlots(RULES, broken, [video('v')], now);
  assert.equal(no.plan, null);
  assert.equal(no.refused, 'в живом расписании 1 ошибка: сначала исправить');
  const existing = [post('e1', '2026-11-15T18:00:00Z')];
  const plan = planSlots(RULES, existing, [video('v1'), video('v2')], now).plan!;
  const ok = applyPlan(RULES, existing, plan, now);
  assert.equal(ok.ok, true);
  // the schedule moved on: a post was published meanwhile (same hash), another one was added (another hash)
  assert.equal(applyPlan(RULES, [{ ...existing[0], status: 'published' }], plan, now).ok, true, 'scheduled to published keeps the plan');
  const moved = applyPlan(RULES, [...existing, post('x', '2026-11-20T18:00:00Z')], plan, now);
  assert.equal(moved.ok, false);
  assert.match((moved as { reasons: string[] }).reasons.join(), /расписание изменилось/);
  // carried out: the fresh export has the plan's posts, the same plan again is refused
  const twice = applyPlan(RULES, ok.ok ? ok.schedule : [], plan, now);
  assert.equal(twice.ok, false);
  assert.ok((twice as { reasons: string[] }).reasons.some((x) => /расписание изменилось/.test(x)) && (twice as { reasons: string[] }).reasons.some((x) => /дважды|в одно время/.test(x)));
  assert.equal(applyPlan({ ...RULES, min_gap_minutes: 240 }, existing, plan, now).ok, false, 'other rules');
  assert.match((applyPlan(RULES, existing, plan, at('2026-11-15T13:30:00Z')) as { reasons: string[] }).reasons.join(), /v1: слот 2026-11-15 17:00 ближе 120 мин/);
  assert.notEqual(scheduleHash(existing), scheduleHash([...existing, post('x', '2026-11-20T18:00:00Z')]));
  assert.equal(scheduleHash(existing), scheduleHash([...existing, post('c', '2026-11-20T18:00:00Z', { status: 'cancelled' })]), 'a cancelled post holds nothing');
  assert.equal(rulesHash(RULES), rulesHash(JSON.parse(JSON.stringify({ ...RULES, slots: RULES.slots }))));
});

// mulberry32: a seed gives the same sequence on every machine
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('over 400 random schedules (seed 20261115): the plan leaves the schedule clean, each video once, in order, the same every time, refused when stale', () => {
  const R = rng(20261115);
  const int = (a: number, b: number) => a + Math.floor(R() * (b - a + 1));
  const pick = <T>(xs: T[]) => xs[int(0, xs.length - 1)];
  const zones = ['Europe/Moscow', 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'UTC'];
  const allSlots = ['00:30', '02:00', '06:15', '09:00', '12:00', '15:45', '17:00', '19:30', '21:00', '23:59'];
  let planned = 0, refusedStale = 0;
  for (let n = 0; n < 400; n++) {
    const slots = allSlots.filter(() => R() < 0.4);
    if (!slots.length) slots.push(pick(allSlots));
    const rules: PublishRules = {
      version: 1, timezone: pick(zones), slots, max_per_day: int(1, 4), min_gap_minutes: pick([0, 30, 60, 180, 240, 600]), never_same_time: R() < 0.9,
      lead_minutes: pick([0, 60, 120, 300]), title: { min_chars: 5, max_chars: 80, emoji_at_end: true }, description: {},
    };
    // dates across the DST changes of 2026 (Berlin 29 Mar and 25 Oct, New York 8 Mar and 1 Nov)
    const now = at(pick(['2026-03-07T10:00:00Z', '2026-03-28T22:10:00Z', '2026-10-24T20:00:00Z', '2026-10-31T23:59:00Z', '2026-11-15T12:00:00Z', '2026-12-31T21:30:00Z'])) + int(0, 600) * 60_000;
    // a clean live schedule: random posts around now, each kept only when the schedule stays without errors
    const existing: ScheduledPost[] = [];
    for (let k = 0, want = int(0, 14); k < 60 && existing.length < want; k++) {
      const p = post(`e${n}-${k}`, isoUtc(now + int(-3 * 1440, 10 * 1440) * 60_000), { status: pick(['scheduled', 'queued', 'published', 'cancelled']), sha256: R() < 0.5 ? (n * 1000 + k).toString(16).padStart(64, '0') : undefined });
      if (!checkSchedule(rules, [...existing, p], now).some((f) => f.severity === 'error')) existing.push(p);
    }
    const videos: PublishVideo[] = [];
    for (let k = 0, m = int(0, 8); k < m; k++) {
      const roll = R();
      if (roll < 0.1) videos.push(video(`v${n}-${k}`, { ready: 'ворота не пройдены: 5.1 2' }));
      else if (roll < 0.15 && existing.length) videos.push(video(`v${n}-${k}`, { title: pick(existing).title }));
      else if (roll < 0.2) videos.push(video(`v${n}-${k}`, { title: `No emoji at the end ${k}` }));
      else if (roll < 0.25 && videos.length) videos.push({ ...pick(videos) });
      else videos.push(video(`v${n}-${k}`, { title: `Video number ${n} ${k} 😱`, sha256: (n * 1000 + 500 + k).toString(16).padStart(64, '0') }));
    }
    const r = planSlots(rules, existing, videos, now, { horizonDays: 30 });
    assert.ok(r.plan, `schedule ${n} is clean, a plan is made`);
    const again = planSlots(rules, existing, videos, now, { horizonDays: 30 });
    assert.deepEqual(again, r, 'the same input gives the same plan');
    const { items, skipped } = r.plan;
    // every video is either planned or left out with a reason, never both, a planned id once
    assert.equal(items.length + skipped.length, videos.length);
    assert.equal(new Set(items.map((i) => i.id)).size, items.length);
    for (const s of skipped) assert.ok(s.reason.length > 0);
    // the order of the videos is kept, every slot is a slot of the rules, after now and the lead time
    const order = items.map((i) => videos.findIndex((v) => v.id === i.id));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    for (let i = 1; i < items.length; i++) assert.ok(at(items[i].at) > at(items[i - 1].at));
    for (const i of items) {
      assert.ok(at(i.at) >= now + rules.lead_minutes * 60_000, `${i.local} after the lead time`);
      assert.ok(rules.slots.includes(i.local.slice(11)), `${i.local} is a slot of ${rules.slots.join(',')} in ${rules.timezone}`);
      const v = videos.find((x) => x.id === i.id)!;
      assert.equal(v.ready, true);
    }
    // the schedule with the plan has no errors, and the plan applies to the schedule it was made from
    const after = applyPlan(rules, existing, r.plan, now);
    assert.equal(after.ok, true, `schedule ${n}: ${after.ok ? '' : after.reasons.join('; ')}`);
    assert.deepEqual(checkSchedule(rules, after.ok ? after.schedule : [], now).filter((f) => f.severity === 'error'), []);
    planned += items.length;
    // the schedule changed after the plan: a new post anywhere ahead, and the plan is refused
    const extra = post(`x${n}`, isoUtc(now + int(1, 20 * 1440) * 60_000), { title: `Unrelated ${n} 😱` });
    const stale = applyPlan(rules, [...existing, extra], r.plan, now);
    assert.equal(stale.ok, false);
    refusedStale++;
  }
  assert.ok(planned > 400, `planned ${planned} videos over the run`);
  assert.equal(refusedStale, 400);
});
