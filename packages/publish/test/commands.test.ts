// The operator's files and commands: a release counts only with a passed gate report of its very file for the whole
// clip, a draft never; check, plan and apply with their exit codes and plain refusals.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { InputError, loadSchedule, releaseVerdict } from '../src/io.ts';
import { publishMain } from '../src/cli.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-publish-test-'));
const put = (f: string, data: string | Buffer) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); return f; };
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

/** a build folder with a release and a gate report of it */
function build(dir: string, name: string, report: Record<string, unknown> | null, where = 'release'): string {
  const body = Buffer.from(`video ${name}`);
  const file = put(path.join(dir, name, 'engine', 'build', where, `${name}-v1.mp4`), body);
  if (report) put(path.join(dir, name, 'engine', 'build', `gates-${name}.json`), JSON.stringify({ final: 'final-x.mp4', sha256: sha(body), range: { from: 0, to: 2100, total: 2100, fps: 30, shots: null }, counts: {}, ...report }));
  return file;
}

test('a video is ready only as a release of a build whose gate report passed that very file for the whole clip', () => {
  const d = tmp();
  try {
    assert.deepEqual(releaseVerdict(build(d, 'ok', { pass: true })).ready, true);
    assert.match(releaseVerdict(build(d, 'failed', { pass: false, counts: { '5.1': 3 } })).ready as string, /ворота не пройдены: 5\.1 3/);
    assert.match(releaseVerdict(build(d, 'unjudged', null)).ready as string, /нет отчёта ворот/);
    assert.match(releaseVerdict(build(d, 'part', { pass: true, range: { shots: [1, 12] } })).ready as string, /черновик/);
    assert.match(releaseVerdict(build(d, 'draft', { pass: true }, 'drafts')).ready as string, /черновик нет/);
    assert.match(releaseVerdict(path.join(d, 'nothing.mp4')).ready as string, /нет файла/);
    assert.match(releaseVerdict(undefined).ready as string, /нет файла выпуска/);
    // the copy of the report beside the release counts too (pipeline keeps <name>-vN.gates.json with the release)
    const body = Buffer.from('video beside');
    const beside = put(path.join(d, 'beside', 'engine', 'build', 'release', 'beside-v2.mp4'), body);
    put(beside.replace(/\.mp4$/, '.gates.json'), JSON.stringify({ sha256: sha(body), pass: true, range: { shots: null }, counts: {} }));
    assert.equal(releaseVerdict(beside).ready, true);
    // a report of another file (an older final) does not count for this one
    const other = build(d, 'other', { pass: true });
    fs.writeFileSync(other, 'changed after the gates');
    assert.match(releaseVerdict(other).ready as string, /нет отчёта ворот/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('a schedule export without the fields a post needs is refused with the record named', () => {
  const d = tmp();
  try {
    const f = put(path.join(d, 'schedule.json'), JSON.stringify([{ id: 'a', title: 'T', at: '2026-11-16T18:00:00Z', status: 'scheduled', source: 'lt' }, { id: 'b', title: 'T2', status: 'scheduled' }]));
    assert.throws(() => loadSchedule(f), (e: Error) => e instanceof InputError && /запись 2 \(b\): нет at, source/.test(e.message));
    assert.equal(loadSchedule(put(path.join(d, 's2.json'), JSON.stringify({ posts: [{ id: 'a', title: 'T', at: '2026-11-16T18:00:00Z', status: 'scheduled', source: 'lt' }] }))).length, 1);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('sancho publish check, plan and apply: exit codes, a plan file, a stale schedule refused', async () => {
  const d = tmp();
  const lines: string[] = [];
  const io = { out: (s: string) => lines.push(s), err: (s: string) => lines.push(`ERR ${s}`), clock: () => Date.parse('2026-11-15T12:00:00Z') };
  const run = async (...a: string[]) => { lines.length = 0; return publishMain(a, io); };
  try {
    const pub = path.join(d, 'library', 'publishing');
    put(path.join(pub, 'rules.json'), JSON.stringify({ version: 1, timezone: 'Europe/Moscow', slots: ['02:00', '17:00', '21:00'], max_per_day: 3, min_gap_minutes: 180, never_same_time: true, lead_minutes: 120, title: { min_chars: 10, emoji_at_end: true }, description: { required_hashtags: ['#roblox'] }, channel: { name: 'Sancho' } }));
    const live = [{ id: 'e1', title: 'Two Jumps Left 😱', at: '2026-11-15T18:00:00Z', status: 'scheduled', source: 'lucky-team 650d2106' }];
    const schedule = put(path.join(pub, 'schedule-2026-11-15.json'), JSON.stringify(live));
    assert.equal(await run('check', '--schedule', schedule), 0);
    assert.match(lines.join('\n'), /нарушений нет/);
    const bad = put(path.join(pub, 'schedule-bad.json'), JSON.stringify([...live, { ...live[0], id: 'e2', title: 'Other one 😨' }]));
    assert.equal(await run('check', '--schedule', bad), 1);
    assert.match(lines.join('\n'), /e1 и e2 в одно время: 2026-11-15 21:00/);

    const releases = path.join(d, 'production');
    const videos = put(path.join(d, 'videos.json'), JSON.stringify([
      { id: 'granny-loud', title: 'Granny Is Louder Than the Bell 😱', description: 'One line. #roblox', release: path.relative(d, build(releases, 'granny-loud', { pass: true })) },
      { id: 'draft-one', title: 'A Draft That Must Wait 😨', description: '#roblox', release: build(releases, 'draft-one', { pass: true }, 'drafts') },
    ]));
    const planFile = path.join(d, 'plan.json');
    assert.equal(await run('plan', '--schedule', schedule, '--videos', videos, '--out', planFile), 1, 'one video left out');
    const text = lines.join('\n');
    assert.match(text, /2026-11-15 17:00 \(Europe\/Moscow\) · granny-loud/);
    assert.match(text, /draft-one: это не выпуск сборки/);
    const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
    assert.equal(plan.items.length, 1);
    assert.equal(plan.items[0].sha256, sha(Buffer.from('video granny-loud')));

    assert.equal(await run('apply', '--plan', planFile, '--schedule', schedule), 0);
    assert.match(lines.join('\n'), /можно ставить/);
    // the operator has posted it and says so: the slot is held before any new export, the plan cannot be marked twice
    assert.equal(await run('posted', '--plan', planFile, '--schedule', schedule), 0);
    assert.match(lines.join('\n'), /отмечено поставленным: granny-loud/);
    assert.equal(await run('posted', '--plan', planFile, '--schedule', schedule), 2);
    assert.match(lines.join('\n'), /отметить нельзя/);
    assert.equal(await run('check', '--schedule', schedule), 0);
    assert.match(lines.join('\n'), /2 записи/, 'the export has one post, the mark is the second');
    const second = path.join(d, 'plan2.json');
    assert.equal(await run('plan', '--schedule', schedule, '--videos', videos, '--out', second), 1);
    assert.match(lines.join('\n'), /granny-loud: уже в расписании/);
    fs.rmSync(path.join(pub, 'posted.json'));
    // the operator posted it: the next export has it, the same plan is refused
    const after = put(path.join(pub, 'schedule-after.json'), JSON.stringify([...live, { id: 'granny-loud', title: plan.items[0].title, at: plan.items[0].at, status: 'scheduled', source: 'lucky-team new', sha256: plan.items[0].sha256 }]));
    assert.equal(await run('apply', '--plan', planFile, '--schedule', after), 1);
    assert.match(lines.join('\n'), /ставить нельзя:[\s\S]*расписание изменилось/);
    assert.equal(await run('check', '--schedule', after), 0);

    // inputs that cannot be used: exit 2 with a plain reason
    assert.equal(await run('plan', '--schedule', schedule), 2);
    assert.match(lines.join('\n'), /нужен --videos/);
    assert.equal(await run('check', '--schedule', path.join(d, 'none.json')), 2);
    assert.match(lines.join('\n'), /нет файла/);
    assert.equal(await run('check', '--schedule', schedule, '--now', '2026-11-15 12:00'), 2);
    assert.equal(await run('fly'), 2);
    put(path.join(d, 'r2', 'rules.json'), JSON.stringify({ version: 1, timezone: 'Mars/Olympus', slots: ['25:00'], max_per_day: 0, min_gap_minutes: 180, never_same_time: true, lead_minutes: 120, title: {}, description: {} }));
    assert.equal(await run('check', '--schedule', schedule, '--rules', path.join(d, 'r2', 'rules.json')), 2);
    assert.match(lines.join('\n'), /Mars\/Olympus.*неизвестен.*25:00.*max_per_day/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
