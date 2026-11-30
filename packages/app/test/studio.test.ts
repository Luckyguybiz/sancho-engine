// The studio's data in plain Node on a working folder made here: the list of videos with their steps and the next
// step, one version for the viewer (the gate report by the file's sha256, times of the file against the episode's
// clock, shots with their words, findings and notes), notes that outlive versions, a video by byte ranges and nothing
// of the disk outside the episodes, the publish schedule of a chosen folder.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { studioApi, type StudioContext } from '../src/api.ts';
import { fileResponse, insideFile } from '../src/files.ts';
import { setPipeline } from '../src/ops.ts';
import { buildDirOf, listVideos } from '../src/videos.ts';
import { watchState, type EpisodeShots } from '../src/watch.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-app-test-'));
const put = (f: string, data: string | Buffer | object) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data)); return f; };
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const EP = 'scripts-2026-11-13/granny-loud';

/** a working folder with one script episode: the director's plan built twice as drafts of shots 13-27 (60 fps, frames
 *  1128..2475 of the episode), the newer one with its gate report; a plan episode never built */
function workspace(): { ws: string; v1: Buffer; v2: Buffer } {
  const ws = tmp();
  const ep = path.join(ws, 'episodes', EP);
  put(path.join(ep, 'script.json'), { title: 'The Louder You Are, the Bigger You Get' });
  put(path.join(ep, 'engine', 'plan-auto.json'), { shots: new Array(81).fill({}) });
  put(path.join(ep, 'engine', 'plan-director.json'), { shots: new Array(94).fill({}) });
  put(path.join(ep, 'engine', 'voice-ep', 'paced', 'voice-map-paced.json'), {});
  const b = path.join(ep, 'engine', 'build-director');
  const v1 = Buffer.from('draft one'), v2 = Buffer.from('draft two');
  put(path.join(b, 'drafts', 'granny-loud-director-shots-13-27-v1.mp4'), v1);
  put(path.join(b, 'drafts', 'granny-loud-director-shots-13-27-v2.mp4'), v2);
  fs.utimesSync(path.join(b, 'drafts', 'granny-loud-director-shots-13-27-v1.mp4'), new Date('2026-11-15T01:00:00Z'), new Date('2026-11-15T01:00:00Z'));
  fs.utimesSync(path.join(b, 'drafts', 'granny-loud-director-shots-13-27-v2.mp4'), new Date('2026-11-15T01:16:00Z'), new Date('2026-11-15T01:16:00Z'));
  put(path.join(b, `gates-${sha(v2).slice(0, 12)}.json`), {
    final: 'final-x.mp4', sha256: sha(v2), range: { from: 1128, to: 2475, total: 7004, fps: 60, shots: [13, 27] }, pass: false, counts: { '5.1': 2, '4.6': 1 }, wer: 0.0175, loudness: { lufs: -15.1, tp: -1.5 },
    findings: [
      { gate: 'frame', requirement: '5.1', severity: 'error', shot: 14, plan: '14', t: 19.855, text: 'голова Kid вне зоны (слева)' },
      { gate: 'frame', requirement: '5.1', severity: 'error', shot: 13, plan: '13', t: 19.015, text: 'голова Cop вне зоны (справа)' },
      { gate: 'world', requirement: '4.6', severity: 'error', shot: 14, plan: '14', t: 21.315, text: 'герой за предметом сцены' },
      { gate: 'accept', requirement: '1.2', severity: 'warning', text: 'нет референса для приёмки' },
    ],
    path: { perShot: [{ shot: 13, label: '13', t0: 18.8 }, { shot: 14, label: '14', t0: 19.82 }, { shot: 15, label: '15', t0: 21.36 }] },
    accept: { checks: [{ key: 'cuts_per_min', name: 'склеек в минуту', ref: 63.8, ours: 76.6, rule: 'в пределах 20%', pass: false }] },
  });
  put(path.join(b, 'build-log-shots-13-27.json'), { id: `${EP}:director`, at: '2026-11-14T22:16:02.850Z', range: { from: 1128, to: 2475, total: 7004, fps: 60, shots: [13, 27] }, release: null, draft: 'episodes/x/drafts/granny-loud-director-shots-13-27-v2.mp4', reason: 'черновик', gates: `episodes/x/gates-${sha(v2).slice(0, 12)}.json`, log: [{ stage: 'solve' }, { stage: 'gates' }] });
  put(path.join(ws, 'episodes', 'price-009', 'shots', 'full-70s.json'), { shots: [{}, {}] });
  put(path.join(ws, 'episodes', 'price-009', 'episode.json'), { title: 'The Price' });
  put(path.join(ws, 'episodes', '_rejected', 'old', 'script.json'), {});
  return { ws, v1, v2 };
}

const SHOTS: EpisodeShots = {
  title: 'The Louder You Are',
  shots: [
    { label: '12', n: 12, t0: 17.9, t1: 18.8, hero: 'Cop', note: null, key: null },
    { label: '13', n: 13, t0: 18.8, t1: 19.82, hero: 'Cop', note: 'коп орёт', key: 'louder' },
    { label: '14', n: 14, t0: 19.82, t1: 21.36, hero: 'Kid', note: null, key: 'you' },
    { label: '15', n: 15, t0: 21.36, t1: 41.25, hero: 'Granny', note: null, key: null },
    { label: '28', n: 28, t0: 41.25, t1: 43, hero: 'Granny', note: null, key: null },
  ],
  words: [{ i: 60, word: 'quiet', start: 18.5, end: 18.7 }, { i: 61, word: 'The', start: 18.8, end: 18.95 }, { i: 62, word: 'louder', start: 19.0, end: 19.4 }, { i: 63, word: 'you', start: 19.9, end: 20.1 }, { i: 99, word: 'later', start: 41.3, end: 41.5 }],
};
const shots = async () => SHOTS;

test('«Ролики»: every episode with its plans, five steps in words, the next step; rejected folders stay out', async () => {
  const { ws } = workspace();
  try {
    const rows = listVideos(ws);
    assert.deepEqual(rows.map((r) => r.episode), ['price-009', EP]);
    const granny = rows[1];
    assert.equal(granny.title, 'The Louder You Are, the Bigger You Get');
    assert.deepEqual(granny.variants.map((v) => v.id), [`${EP}:director`, EP], 'the plan with the newest video first');
    const d = granny.variants[0];
    assert.deepEqual(d.steps.map((s) => `${s.key}:${s.state}`), ['script:ok', 'voice:ok', 'plan:ok', 'build:part', 'release:none']);
    assert.equal(d.steps[4].detail, 'нет: собраны части, выпуск даёт целый ролик');
    assert.match(d.steps[2].detail, /планов: 94/);
    assert.match(d.steps[3].detail, /планы 13-27 · ворота не пройдены, находок 3/);
    assert.equal(d.videos, 2);
    assert.equal(d.latest?.name, 'granny-loud-director-shots-13-27-v2');
    assert.deepEqual(d.next, { action: 'watch', text: 'Смотреть и принимать' });
    assert.deepEqual(granny.variants[1].next, { action: 'build', text: 'Собрать' }, 'the autoplan was never built');
    const price = rows[0].variants[0];
    assert.equal(price.id, 'price-009/full-70s');
    assert.deepEqual(price.steps.map((s) => s.state), ['none', 'none', 'ok', 'none', 'none']);
    // a build that stopped, and an episode without a voice
    put(path.join(ws, 'episodes', 'price-009', 'engine', 'full-70s', 'build-log.json'), { at: '2026-11-15T02:00:00Z', release: null, reason: 'picture: нет ассета', log: [{ stage: 'solve' }, { stage: 'picture', error: 'нет ассета Bench' }] });
    assert.match(listVideos(ws)[0].variants[0].steps[3].detail, /остановилась на шаге «кадры»: нет ассета Bench/);
    // the build screen shows the same log stage by stage
    const last = await (await call(context(ws), 'build-log?id=price-009/full-70s')).json() as { last: { result: string; stages: { stage: string; state: string; detail: string }[] } };
    assert.deepEqual([last.last.result, last.last.stages.map((x) => `${x.stage}:${x.state}`), last.last.stages[1].detail], ['stopped', ['solve:done', 'picture:error'], 'нет ассета Bench']);
    assert.equal(((await (await call(context(ws), 'build-log?id=nothing/here')).json()) as { last: unknown }).last, null);
    assert.equal(listVideos(ws)[0].variants[0].steps[3].state, 'bad');
    fs.rmSync(path.join(ws, 'episodes', EP, 'engine', 'voice-ep'), { recursive: true });
    assert.equal(listVideos(ws)[1].variants[0].next.action, 'voice');
    // a release: the next step is the publish schedule
    put(path.join(ws, 'episodes', EP, 'engine', 'voice-ep', 'paced', 'voice-map-paced.json'), {});
    put(path.join(buildDirOf(ws, `${EP}:director`)!, 'release', 'granny-loud-director-v1.mp4'), 'release');
    const rel = listVideos(ws)[1].variants[0];
    assert.equal(rel.steps[4].state, 'ok');
    assert.equal(rel.next.action, 'publish');
    assert.equal(buildDirOf(ws, '../../etc'), null);
    assert.equal(buildDirOf(ws, 'nothing/here'), null);
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});

test('«Ролики»: the length by the voice, the last thing done, the hook frame only from a video that begins with the first shot', async () => {
  const { ws } = workspace();
  try {
    const ctx = context(ws);
    const b = buildDirOf(ws, `${EP}:director`)!;
    // drafts of shots 13-27 have no hook in them; no length while the map of the voice does not say it
    let g = listVideos(ws)[1];
    assert.deepEqual([g.seconds, g.hook], [null, null]);
    assert.equal((await call(ctx, `thumb?id=${encodeURIComponent(`${EP}:director`)}`)).status, 404);
    assert.equal((await call(ctx, 'thumb?id=no/such')).status, 404);
    assert.equal((await call(ctx, 'thumb')).status, 404);
    // the voice gives the length; a note made later is the last thing done
    put(path.join(ws, 'episodes', EP, 'engine', 'voice-ep', 'paced', 'voice-map-paced.json'), { duration: 118.4 });
    put(path.join(ws, 'episodes', EP, 'engine', 'notes.json'), []);
    // "later" is later than every file this test has just written: a fixed date stopped being later on the day after it (19 Nov)
    const later = new Date(Math.floor(Date.now() / 1000) * 1000 + 3600_000);
    fs.utimesSync(path.join(ws, 'episodes', EP, 'engine', 'notes.json'), later, later);
    fs.utimesSync(path.join(ws, 'episodes', EP, 'engine', 'voice-ep', 'paced', 'voice-map-paced.json'), new Date('2026-11-14T10:00:00Z'), new Date('2026-11-14T10:00:00Z'));
    g = listVideos(ws)[1];
    assert.equal(g.seconds, 118.4);
    assert.deepEqual(g.last, { at: later.toISOString(), what: 'замечание' });
    // a draft of shots 1-12 and the whole clip begin with the first shot: the newer of them gives the frame
    const first = put(path.join(b, 'drafts', 'granny-loud-director-shots-1-12-v1.mp4'), 'first shots');
    fs.utimesSync(first, new Date('2026-11-15T02:00:00Z'), new Date('2026-11-15T02:00:00Z'));
    g = listVideos(ws)[1];
    assert.equal(g.hook?.id, `${EP}:director`);
    const key = g.hook!.key;
    assert.match(key, /^[0-9a-f]{16}$/);
    const whole = put(path.join(b, 'drafts', 'granny-loud-director-full-v1.mp4'), 'the whole clip');
    fs.utimesSync(whole, new Date('2026-11-15T03:00:00Z'), new Date('2026-11-15T03:00:00Z'));
    assert.notEqual(listVideos(ws)[1].hook!.key, key, 'новое видео даёт новый кадр');
    assert.equal(listVideos(ws)[0].hook, null, 'эпизод без видео остаётся без кадра');
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});

test('«Просмотр»: the report of this very file, times of the file, shots with words, findings and notes on them', async () => {
  const { ws } = workspace();
  try {
    const id = `${EP}:director`;
    const w = await watchState(ws, id, null, { shots });
    assert.deepEqual(w.versions.map((v) => v.key), ['draft/granny-loud-director-shots-13-27-v2.mp4', 'draft/granny-loud-director-shots-13-27-v1.mp4']);
    assert.equal(w.current, 'draft/granny-loud-director-shots-13-27-v2.mp4');
    assert.equal(w.video, `episodes/${EP}/engine/build-director/drafts/granny-loud-director-shots-13-27-v2.mp4`);
    assert.deepEqual([w.fps, w.frames, w.offset, w.duration], [60, 1347, 18.8, 22.45]);
    assert.deepEqual(w.range, { from: 1128, to: 2475, total: 7004, shots: [13, 27] });
    assert.deepEqual(w.report, { pass: false, counts: { '5.1': 2, '4.6': 1 }, wer: 0.0175, loudness: { lufs: -15.1, tp: -1.5 }, file: w.report!.file });
    // the shots of the file only (12 ends where the file starts, 28 starts where it ends), in the file's seconds
    assert.deepEqual(w.shots.map((s) => [s.label, s.t0, s.t1, s.errors]), [['13', 0, 1.02, 1], ['14', 1.02, 2.56, 2], ['15', 2.56, 22.45, 0]]);
    assert.deepEqual(w.shots[0].words, [61, 62]);
    assert.deepEqual(w.words.map((x) => [x.i, x.t0]), [[61, 0], [62, 0.2], [63, 1.1]]);
    assert.deepEqual(w.findings.map((f) => [f.t, f.plan, f.requirement]), [[0.215, '13', '5.1'], [1.055, '14', '5.1'], [2.515, '14', '4.6'], [null, null, '1.2']], 'by time, the file\'s seconds');
    assert.equal(w.accept.length, 1);
    assert.equal(w.detailed, true);
    // the older version has no report: its part of the episode comes from its name and the episode's shots
    const old = await watchState(ws, id, 'draft/granny-loud-director-shots-13-27-v1.mp4', { shots });
    assert.equal(old.report, null);
    assert.match(old.reportMissing!, /нет отчёта ворот/);
    assert.deepEqual([old.offset, old.duration, old.range?.shots], [18.8, 22.45, [13, 27]]);
    assert.deepEqual(old.findings, []);
    // the episode cannot be loaded: the shot starts of the report, no words
    const bare = await watchState(tmpCopy(ws), id, null, { shots: async () => null });
    assert.equal(bare.detailed, false);
    assert.deepEqual(bare.shots.map((s) => [s.label, s.t0, s.t1]), [['13', 0, 1.02], ['14', 1.02, 2.56], ['15', 2.56, 22.45]]);
    assert.deepEqual(bare.words, []);
    await assert.rejects(watchState(ws, id, 'draft/none.mp4', { shots }), /нет такой версии/);
    await assert.rejects(watchState(ws, 'no/such', null, { shots }), /нет такого ролика/);
    // a video never built: versions empty, nothing to play
    const never = await watchState(ws, EP, null, { shots });
    assert.deepEqual([never.versions.length, never.current, never.video], [0, null, null]);
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});

const copies: string[] = [];
/** a copy of a working folder: watchState caches the shots of an episode by the folder */
function tmpCopy(ws: string): string { const d = tmp(); fs.cpSync(ws, d, { recursive: true, preserveTimestamps: true }); copies.push(d); return d; }
test.after(() => { for (const d of copies) fs.rmSync(d, { recursive: true, force: true }); });

function context(ws: string | null, o: Partial<StudioContext> = {}): StudioContext {
  let pub: string | null = null;
  return { workspace: () => ws, now: () => Date.parse('2026-11-15T12:00:00Z'), reference: () => null, publishingDir: () => pub, setPublishingDir: (d) => { pub = d; }, pickFolder: async () => null, openPath: async () => {}, shots, ...o };
}
const call = (ctx: StudioContext, route: string, init?: RequestInit) => studioApi(new Request(`sancho://app/api/app/${route}`, init), route.split('?')[0], ctx);
const post = (ctx: StudioContext, route: string, body: unknown) => call(ctx, route, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

test('notes keep the episode\'s clock: made on a draft of some shots, they stand on the same moment of every version', async () => {
  const { ws } = workspace();
  try {
    const id = `${EP}:director`, ctx = context(ws);
    const version = 'draft/granny-loud-director-shots-13-27-v2.mp4';
    assert.equal((await post(ctx, 'notes', { id, text: '   ', version, t: 20, frame: 1200, shot: 14 })).status, 400);
    assert.equal((await post(ctx, 'notes', { id: 'no/such', text: 'x' })).status, 404);
    const r = await (await post(ctx, 'notes', { id, text: 'мальчик закрыт скамейкой', todo: 'сдвинуть камеру левее', version, t: 20.0, frame: 1200, shot: 14 })).json() as { notes: { id: string; status: string; t: number; created_at: string; todo?: string }[] };
    assert.deepEqual(r.notes.map((n) => [n.id, n.status, n.t, n.todo]), [['n1', 'open', 20, 'сдвинуть камеру левее']]);
    assert.match(r.notes[0].created_at, /^\d{4}-\d\d-\d\dT/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ws, 'episodes', EP, 'engine', 'notes.json'), 'utf8')).map((n: { frame: number; shot: number; author: string; version: string }) => [n.frame, n.shot, n.author, n.version]), [[1200, 14, 'человек', version]], 'the operation review.note keeps the frame, the shot, who and on what version');
    await post(ctx, 'notes', { id, text: 'второе', version, t: 19, frame: 1140, shot: 13 });
    // the note of 20.0 s of the episode falls in shot 14 of this file (1.02..2.56 s of the file)
    const w = await (await call(ctx, `watch?id=${encodeURIComponent(id)}`)).json() as { shots: { label: string; notes: number }[]; notes: unknown[] };
    assert.deepEqual(w.shots.map((s) => [s.label, s.notes]), [['13', 1], ['14', 1], ['15', 0]]);
    // closed in a version: it stays in the list, no longer counted on the strip; the autoplan has its own notes
    const closed = await (await post(ctx, 'notes/status', { id, note: 'n1', status: 'closed', version })).json() as { notes: { id: string; status: string; closed_version: string | null }[] };
    // closed in the version of the newest build (none here: the build folder has no log)
    assert.deepEqual(closed.notes.map((n) => [n.id, n.status, n.closed_version]), [['n1', 'closed', null], ['n2', 'open', undefined]]);
    assert.equal((await post(ctx, 'notes/status', { id, note: 'n9', status: 'closed' })).status, 400);
    assert.equal((await post(ctx, 'notes/status', { id, note: 'n2', status: 'done' })).status, 400);
    const again = await (await call(ctx, `watch?id=${encodeURIComponent(id)}`)).json() as { shots: { notes: number }[] };
    assert.deepEqual(again.shots.map((s) => s.notes), [1, 0, 0]);
    assert.deepEqual(((await (await call(ctx, `watch?id=${encodeURIComponent(EP)}`)).json()) as { notes: unknown[] }).notes, []);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws, 'episodes', EP, 'engine', 'notes.json'), 'utf8')).length, 2, 'with the episode');
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});

test('the decision of the review belongs to the exact file: accepted or returned, a return needs a note, a rebuilt file has none', async () => {
  const { ws, v2 } = workspace();
  try {
    const id = `${EP}:director`, ctx = context(ws);
    const version = 'draft/granny-loud-director-shots-13-27-v2.mp4';
    type W = { sha256: string; decision: { decision: string; at: string; gates_pass: boolean | null; open_notes: number; whole: boolean } | null; versions: { key: string; decision: string | null }[] };
    const before = await (await call(ctx, `watch?id=${encodeURIComponent(id)}`)).json() as W;
    assert.equal(before.decision, null);
    assert.equal(before.sha256, sha(v2));
    // nothing to return without a note; an unknown version or decision is refused
    assert.match(((await (await post(ctx, 'review', { id, version, decision: 'returned' })).json()) as { error: string }).error, /запиши хотя бы одно замечание/);
    assert.equal((await post(ctx, 'review', { id, version: 'draft/none.mp4', decision: 'accepted' })).status, 400);
    assert.equal((await post(ctx, 'review', { id, version, decision: 'maybe' })).status, 400);
    await post(ctx, 'notes', { id, text: 'мальчик закрыт скамейкой', version, t: 20, frame: 1200, shot: 14 });
    const back = await (await post(ctx, 'review', { id, version, decision: 'returned' })).json() as { decision: { decision: string; open_notes: number; gates_pass: boolean; whole: boolean; sha256: string } };
    assert.deepEqual([back.decision.decision, back.decision.open_notes, back.decision.gates_pass, back.decision.whole, back.decision.sha256], ['returned', 1, false, false, sha(v2)]);
    // the newest decision stands; the history stays in the file
    await post(ctx, 'review', { id, version, decision: 'accepted' });
    const after = await (await call(ctx, `watch?id=${encodeURIComponent(id)}`)).json() as W;
    assert.equal(after.decision?.decision, 'accepted');
    assert.match(after.decision?.at ?? '', /^\d{4}-\d\d-\d\dT/);
    // «Ролики» carries the word of the review: an accepted part asks for the whole clip next
    const row = listVideos(ws).find((r) => r.episode === EP)!.variants[0];
    assert.deepEqual([row.review, row.next], ['accepted', { action: 'build', text: 'Собрать весь ролик' }]);
    assert.match(row.steps[3].detail, /принято приёмкой$/);
    assert.deepEqual(after.versions.map((v) => [v.key.slice(-6), v.decision]), [['v2.mp4', 'accepted'], ['v1.mp4', null]]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws, 'episodes', EP, 'engine', 'review.json'), 'utf8')).length, 2);
    // the version is rebuilt under the same name: other bytes, no decision
    fs.writeFileSync(path.join(buildDirOf(ws, id)!, 'drafts', 'granny-loud-director-shots-13-27-v2.mp4'), 'draft two, rebuilt');
    const rebuilt = await (await call(ctx, `watch?id=${encodeURIComponent(id)}`)).json() as W;
    assert.equal(rebuilt.decision, null);
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});

test('a release is made on «Просмотр» by the product\'s operation: only an accepted whole clip with passed gates; every write of the review is an operation on the working folder', async () => {
  const { ws } = workspace();
  try {
    const id = `${EP}:director`, ctx = context(ws);
    const b = buildDirOf(ws, id)!;
    const whole = Buffer.from('the whole clip');
    const file = put(path.join(b, 'drafts', 'granny-loud-director-full-v1.mp4'), whole);
    fs.utimesSync(file, new Date('2026-11-15T03:00:00Z'), new Date('2026-11-15T03:00:00Z'));
    put(path.join(b, `gates-${sha(whole).slice(0, 12)}.json`), { sha256: sha(whole), range: { from: 0, to: 7004, total: 7004, fps: 60, shots: null }, pass: true, counts: {}, findings: [] });
    put(path.join(b, 'build-log.json'), { at: '2026-11-15T03:00:00Z', range: { from: 0, to: 7004, total: 7004, fps: 60, shots: null }, release: null, draft: 'x', reason: 'ворота пройдены: ждёт решения приёмки', gates: `gates-${sha(whole).slice(0, 12)}.json`, log: [] });
    const version = 'draft/granny-loud-director-full-v1.mp4';
    type W = { release: { can: boolean; why: string | null }; decision: { decision: string; by: string } | null; current: string };
    const watch = async (v = version) => await (await call(ctx, `watch?id=${encodeURIComponent(id)}&v=${encodeURIComponent(v)}`)).json() as W;
    assert.deepEqual((await watch()).release, { can: false, why: 'ролик ещё не принят' });
    assert.equal(listVideos(ws).find((r) => r.episode === EP)!.variants[0].steps[4].detail, 'нет: ворота пройдены, ждёт приёмки');
    assert.deepEqual([(await post(ctx, 'release', { id, version })).status], [409]);
    // accepted by the operation, as the person at the window
    const ok = await (await post(ctx, 'review', { id, version, decision: 'accepted' })).json() as { decision: { decision: string; by: string; whole: boolean; gates_pass: boolean } };
    assert.deepEqual([ok.decision.decision, ok.decision.by, ok.decision.whole, ok.decision.gates_pass], ['accepted', 'человек', true, true]);
    const row = listVideos(ws).find((r) => r.episode === EP)!.variants[0];
    assert.deepEqual([row.next, row.steps[4].detail], [{ action: 'watch', text: 'Сделать выпуск' }, 'нет: принят, осталось сделать выпуск']);
    assert.deepEqual((await watch()).release, { can: true, why: null });
    // a part of the clip never offers the button, and the request says why before the operation is asked
    assert.deepEqual((await watch('draft/granny-loud-director-shots-13-27-v2.mp4')).release, { can: false, why: 'это отрезок: выпуск даёт только целый ролик' });
    const part = await post(ctx, 'release', { id, version: 'draft/granny-loud-director-shots-13-27-v2.mp4' });
    assert.deepEqual([part.status, ((await part.json()) as { error: string }).error], [409, 'выпуска не будет: это отрезок: выпуск даёт только целый ролик']);
    assert.equal((await post(ctx, 'release', { id, version: 'draft/none.mp4' })).status, 404);
    // the release: the same bytes, its sha256 and gate report beside it, and the viewer opens it
    const made = await (await post(ctx, 'release', { id, version })).json() as { release: string; sha256: string };
    assert.equal(made.sha256, sha(whole));
    const rel = path.join(b, made.release);
    assert.deepEqual(fs.readFileSync(rel), whole);
    assert.ok(fs.existsSync(`${rel}.sha256`) && fs.existsSync(rel.replace(/\.mp4$/, '.gates.json')));
    const shown = await watch(made.release);
    assert.deepEqual([shown.current, shown.release.why], [made.release, 'это уже выпуск']);
    // every change went into the episode's journal, by the person at the window
    const journal = fs.readFileSync(path.join(ws, 'episodes', EP, 'engine', 'operations.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { op: string; actor: string; ok: boolean });
    assert.deepEqual(journal.map((j) => [j.op, j.actor, j.ok]), [['review.decide', 'человек', true], ['release.make', 'человек', true]]);
    // a pipeline without the root of an operation would act on another folder: refused, never run
    let ran = 0;
    setPipeline({ runOperation: async () => { ran++; return { ok: true, seconds: 0 }; } });
    const refused = await post(ctx, 'review', { id, version, decision: 'accepted' });
    assert.deepEqual([refused.status, ((await refused.json()) as { error: string }).error, ran], [400, 'в этой сборке программы нет операций приёмки на рабочей папке', 0]);
  } finally { setPipeline(null); fs.rmSync(ws, { recursive: true, force: true }); }
});
test('a video goes to the page by byte ranges; nothing but the videos of the episodes leaves the disk', async () => {
  const { ws, v2 } = workspace();
  try {
    const ctx = context(ws);
    const rel = `episodes/${EP}/engine/build-director/drafts/granny-loud-director-shots-13-27-v2.mp4`;
    const all = await call(ctx, `media?f=${encodeURIComponent(rel)}`);
    assert.deepEqual([all.status, all.headers.get('content-type'), all.headers.get('accept-ranges'), all.headers.get('content-length')], [200, 'video/mp4', 'bytes', String(v2.length)]);
    assert.equal(Buffer.from(await all.arrayBuffer()).toString(), 'draft two');
    const part = await call(ctx, `media?f=${encodeURIComponent(rel)}`, { headers: { range: 'bytes=2-4' } });
    assert.deepEqual([part.status, part.headers.get('content-range'), await part.text()], [206, `bytes 2-4/${v2.length}`, 'aft']);
    const tail = await call(ctx, `media?f=${encodeURIComponent(rel)}`, { headers: { range: 'bytes=-3' } });
    assert.deepEqual([tail.status, await tail.text()], [206, 'two']);
    const open = await call(ctx, `media?f=${encodeURIComponent(rel)}`, { headers: { range: 'bytes=6-' } });
    assert.deepEqual([open.status, open.headers.get('content-range'), await open.text()], [206, `bytes 6-8/${v2.length}`, 'two']);
    assert.equal((await call(ctx, `media?f=${encodeURIComponent(rel)}`, { headers: { range: 'bytes=99-' } })).status, 416);
    assert.equal((await call(ctx, `media?f=${encodeURIComponent(rel)}`, { method: 'HEAD' })).body, null);
    // not a video, outside the episodes, out of the folder, an absolute path, a link that leads out
    put(path.join(ws, 'episodes', 'secret.json'), '{}');
    put(path.join(ws, 'cache', 'x.mp4'), 'x');
    const outside = put(path.join(tmpCopy(ws), 'out.mp4'), 'outside');
    // (Windows gives the right to make a link only to an administrator or in the developer mode: without it the
    // case of a link is left out, the rest of the test stands)
    let linked = true;
    try { fs.symlinkSync(outside, path.join(ws, 'episodes', 'link.mp4')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EPERM') throw e; linked = false; }
    for (const f of ['episodes/secret.json', 'cache/x.mp4', `episodes/../cache/x.mp4`, `../${path.basename(ws)}/${rel}`, path.join(ws, rel), ...(linked ? ['episodes/link.mp4'] : []), 'episodes/none.mp4', ''])
      assert.equal((await call(ctx, `media?f=${encodeURIComponent(f)}`)).status, 404, f);
    if (linked) assert.equal(insideFile(ws, 'episodes/link.mp4'), null);
    assert.equal((await call(ctx, 'media?ref=1')).status, 404, 'no reference in the library');
    const ref = put(path.join(ws, 'library', 'refs', 'reference.mp4'), 'reference');
    assert.equal(await (await call(context(ws, { reference: () => ref }), 'media?ref=1')).text(), 'reference');
    assert.equal(fileResponse(new Request('sancho://app/x', { headers: { range: 'lines=1-2' } }), ref).status, 416);
    // the places of the heroes in a frame need a video and a moment
    assert.equal((await call(ctx, 'watch/frame?id=no/such&t=1')).status, 400);
    assert.equal((await call(ctx, `watch/frame?id=${encodeURIComponent(EP)}&t=-1`)).status, 400);
    assert.equal((await call(ctx, `watch/frame?id=${encodeURIComponent(EP)}`)).status, 400);
    // before a working folder is chosen nothing is served
    assert.equal((await call(context(null), 'videos')).status, 409);
    assert.equal((await call(ctx, 'nothing')).status, 404);
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});

test('«Выкладка»: videos with a release and their texts by the rules, a plan of the chosen ones, the mark of the posted, no file written by hand', async () => {
  const { ws } = workspace();
  try {
    const ctx = context(ws);
    const id = `${EP}:director`;
    assert.match(((await (await call(ctx, 'publish')).json()) as { problem: string }).problem, /нет rules\.json/);
    const dir = path.join(ws, 'publishing');
    put(path.join(dir, 'rules.json'), { version: 1, timezone: 'Europe/Moscow', slots: ['02:00', '17:00', '21:00'], max_per_day: 3, min_gap_minutes: 180, never_same_time: true, lead_minutes: 120,
      title: { min_chars: 10, max_chars: 40, emoji_at_end: true, max_emoji: 1, forbidden: ['#shorts'] }, description: { required_hashtags: ['#shorts'], max_hashtags: 3, template: '{one_line_story}\n\n#shorts #roblox' } });
    const live = [{ id: 'lt-1', title: 'Fear 🤯', at: '2026-11-15T18:00:00Z', status: 'scheduled', source: 'lt' }, { id: 'lt-0', title: 'Old 😱', at: '2026-11-14T23:00:00Z', status: 'published', source: 'lt' }];
    put(path.join(dir, 'schedule-2026-11-15.json'), live);
    type C = { id: string; name: string; ready: true | string; title: string; description: string; problems: { title: string[]; description: string[] }; state: string; when: string | null };
    type S = { problem: string | null; schedule: string; posts: number; posted: number; findings: { kind: string; severity: string }[]; candidates: C[]; days: { slots: { time: string; post: { id: string; status: string } | null; planned: boolean }[] }[]; plan: { file: string; plan: { items: { id: string; local: string }[] } } | null; planStale: boolean };
    const get = async () => (await (await call(ctx, 'publish')).json()) as S;
    // only drafts so far: nothing to publish
    assert.deepEqual((await get()).candidates, []);
    // a release with its gate report beside it: the video appears with the script's title and the template's description
    const release = put(path.join(buildDirOf(ws, id)!, 'release', 'granny-loud-director-v1.mp4'), 'release');
    put(release.replace(/\.mp4$/, '.gates.json'), { sha256: sha(Buffer.from('release')), pass: true, range: { shots: null }, counts: {} });
    let s = await get();
    assert.deepEqual(s.candidates.map((c) => [c.id, c.ready, c.state, c.title, c.description]), [[id, true, 'new', 'The Louder You Are, the Bigger You Get', '#shorts #roblox']]);
    assert.deepEqual(s.candidates[0].problems, { title: ['название не кончается эмодзи'], description: [] });
    // a plan with a title against the rules leaves the video out, with the reason
    const early = await (await post(ctx, 'publish/plan', { ids: [id] })).json() as { skipped: { id: string; reason: string }[] };
    assert.match(early.skipped[0].reason, /не кончается эмодзи/);
    // the texts are checked as they are typed and kept with the episode
    const typed = await (await post(ctx, 'publish/text', { id, title: 'Granny Is Louder #shorts 😱😱', description: 'One line.' })).json() as { problems: { title: string[]; description: string[] } };
    assert.deepEqual(typed.problems, { title: ['в названии 2 эмодзи, можно не больше 1', 'название содержит запрещённое «#shorts»'], description: ['в описании нет хэштега #shorts'] });
    const good = await (await post(ctx, 'publish/text', { id, title: 'Granny Is Louder Than the Bell 😱', description: 'She shushed the whole town.\n\n#shorts #roblox' })).json() as { problems: { title: string[]; description: string[] } };
    assert.deepEqual(good.problems, { title: [], description: [] });
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws, 'episodes', EP, 'engine', 'publish.json'), 'utf8'))[id].title, 'Granny Is Louder Than the Bell 😱');
    assert.equal((await post(ctx, 'publish/text', { id: 'no/such', title: 'x' })).status, 404);
    // the plan of the chosen video: the nearest free slot, written as a file for the operator
    assert.equal((await post(ctx, 'publish/plan', { ids: [] })).status, 409, 'nothing chosen');
    assert.equal((await post(ctx, 'publish/plan', { ids: [EP] })).status, 409, 'the autoplan has no release');
    const made = await (await post(ctx, 'publish/plan', { ids: [id] })).json() as { file: string; refused: string | null; skipped: unknown[] };
    assert.deepEqual([path.basename(made.file), made.refused, made.skipped], ['plan-2026-11-15-15-00.json', null, []]);
    s = await get();
    assert.deepEqual([s.candidates[0].state, s.candidates[0].when, s.planStale], ['planned', '2026-11-15 17:00', false]);
    assert.deepEqual(s.days[0].slots.map((c) => [c.time, c.post?.id ?? null, c.planned]), [['02:00', 'lt-0', false], ['17:00', id, true], ['21:00', 'lt-1', false]]);
    // the operator has posted it: the slot is held without a new export, the plan is carried out and cannot be marked twice
    assert.deepEqual(await (await post(ctx, 'publish/posted', {})).json(), { marked: [id] });
    s = await get();
    assert.deepEqual([s.candidates[0].state, s.candidates[0].when, s.posted, s.posts, s.planStale], ['posted', '2026-11-15 17:00', 1, 3, true]);
    assert.deepEqual(s.days[0].slots[1].post, { id, title: 'Granny Is Louder Than the Bell 😱', status: 'posted' });
    assert.equal((await post(ctx, 'publish/posted', {})).status, 409);
    assert.match(((await (await post(ctx, 'publish/plan', { ids: [id] })).json()) as { skipped: { reason: string }[] }).skipped[0].reason, /уже в расписании|этот файл уже стоит/);
    // the next export shows the post itself: the mark drops out, nothing is counted twice
    put(path.join(dir, 'schedule-2026-11-16.json'), [...live, { id: 'lt-2', title: 'Granny Is Louder Than the Bell 😱', at: '2026-11-15T14:00:00Z', status: 'scheduled', source: 'lt' }]);
    s = await get();
    assert.deepEqual([s.candidates[0].state, s.posts, s.posted, s.findings.length], ['scheduled', 3, 0, 0]);
    // a release whose gates did not pass is shown with the reason and never planned
    const bad = put(path.join(buildDirOf(ws, EP)!, 'release', 'granny-loud-v1.mp4'), 'unjudged');
    put(bad.replace(/\.mp4$/, '.gates.json'), { sha256: sha(Buffer.from('unjudged')), pass: false, range: { shots: null }, counts: { '5.1': 2 } });
    s = await get();
    assert.match(s.candidates.find((c) => c.id === EP)!.ready as string, /ворота не пройдены: 5\.1 2/);
    // a schedule with two at one time: an error, and no plan
    put(path.join(dir, 'schedule-2026-11-17.json'), [live[0], { ...live[0], id: 'twin', title: 'Twin 😱' }]);
    assert.deepEqual((await get()).findings.map((f) => `${f.kind}:${f.severity}`), ['same_time:error']);
    assert.match(((await (await post(ctx, 'publish/plan', { ids: [id] })).json()) as { refused: string }).refused, /1 ошибка/);
    // another folder is picked: it is remembered
    const other = path.join(ws, 'elsewhere');
    put(path.join(other, 'rules.json'), fs.readFileSync(path.join(dir, 'rules.json'), 'utf8'));
    const picked = context(ws, { pickFolder: async () => other });
    assert.equal(((await (await post(picked, 'publish/folder', {})).json()) as { dir: string }).dir, other);
    assert.equal(((await (await call(picked, 'publish')).json()) as { dir: string }).dir, other);
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});
