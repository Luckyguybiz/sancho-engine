// docs/APP.md (Nikita, 15 Nov): everything is done through the application. Every action is an operation with one name
// and one function; the window, the command and an agent call it through runOperation, and what changed an episode is in
// the episode's journal. Here: the state of an episode by steps from its files, the journal, the remark and the decision
// of a review, and the release that appears only with passed gates and the decision «принять».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runOperation, listOperations, readJournal, type EpisodeInfo, type GateReportView } from '@sancho/pipeline';
import type { Note } from '@sancho/schema';

/** a working folder of the installed program with one episode «demo» */
function workspace(): { root: string; ep: string; build: string; done: () => void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-ops-'));
  const was = { p: process.env.SANCHO_PACKAGED, w: process.env.SANCHO_WORKSPACE };
  process.env.SANCHO_PACKAGED = '1'; process.env.SANCHO_WORKSPACE = root;
  const ep = path.join(root, 'episodes', 'demo');
  fs.mkdirSync(path.join(ep, 'engine'), { recursive: true });
  fs.writeFileSync(path.join(ep, 'script.json'), JSON.stringify({ title: 'Демо', phrases: [] }));
  const done = () => {
    for (const [k, v] of [['SANCHO_PACKAGED', was.p], ['SANCHO_WORKSPACE', was.w]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(root, { recursive: true, force: true });
  };
  return { root, ep, build: path.join(ep, 'engine', 'build-director'), done };
}
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const me = { actor: 'тест' };
const steps = async () => { const r = await runOperation<EpisodeInfo[]>('episodes.list', {}, me); assert.ok(r.ok, r.error); return Object.fromEntries(Object.entries(r.output![0].steps).map(([k, v]) => [k, v.state])); };

test('the operations have names, titles and inputs in words; an unknown one or a bad input is an error, not a throw', async () => {
  const names = listOperations().map((o) => o.name);
  for (const n of ['episodes.list', 'build.run', 'build.report', 'review.note', 'review.note_status', 'review.decide', 'release.make', 'journal.read']) assert.ok(names.includes(n), n);
  for (const o of listOperations()) assert.ok(o.title && o.input && !/[–—]/.test(o.title + o.input), o.name);
  assert.match((await runOperation('no.such', {}, me)).error!, /нет операции no\.such/);
  assert.match((await runOperation('review.note', { id: 'demo', t: -1, text: 'x' }, me)).error!, /t это секунда эпизода/);
  assert.match((await runOperation('build.run', { id: 'demo', shots: '12-3' }, me)).error!, /shots это/);
});

test('an episode stands on its steps by its files: script, voice, plan, build, review, release', async () => {
  const w = workspace();
  try {
    assert.deepEqual(await steps(), { script: 'waiting', voice: 'none', plan: 'none', build: 'none', review: 'none', release: 'none' });
    fs.mkdirSync(path.join(w.ep, 'engine/voice-ep/paced'), { recursive: true });
    fs.writeFileSync(path.join(w.ep, 'engine/voice-ep/paced/voice-map-paced.json'), JSON.stringify({ duration: 117.8 }));
    fs.writeFileSync(path.join(w.ep, 'engine/plan-auto.json'), '{}');
    assert.deepEqual([(await steps()).voice, (await steps()).plan], ['done', 'waiting']);
    fs.writeFileSync(path.join(w.ep, 'engine/plan-director.json'), '{}');
    assert.equal((await steps()).plan, 'done');
    // a build under way: the marker of a live process
    fs.mkdirSync(path.join(w.build, 'drafts'), { recursive: true });
    fs.writeFileSync(path.join(w.build, 'build-running.json'), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    assert.equal((await steps()).build, 'running');
    fs.rmSync(path.join(w.build, 'build-running.json'));
    // a build that stopped on a stage
    fs.writeFileSync(path.join(w.build, 'build-log.json'), JSON.stringify({ at: '2026-11-15T01:00:00Z', release: null, reason: 'picture: не хватает ресурсов', log: [] }));
    assert.equal((await steps()).build, 'error');
    // a draft: built, waits for the decision
    fs.writeFileSync(path.join(w.build, 'drafts/demo-director-full-v1.mp4'), 'video');
    fs.writeFileSync(path.join(w.build, 'build-log.json'), JSON.stringify({ at: '2026-11-15T02:00:00Z', release: null, draft: 'episodes/demo/engine/build-director/drafts/demo-director-full-v1.mp4', reason: 'ворота не пройдены', log: [] }));
    assert.deepEqual([(await steps()).build, (await steps()).review], ['done', 'waiting']);
  } finally { w.done(); }
});

test('a remark, a decision and a release go through operations and into the journal; a release needs gates and «принять»', async () => {
  const w = workspace();
  try {
    fs.mkdirSync(path.join(w.build, 'drafts'), { recursive: true });
    const video = path.join(w.build, 'drafts/demo-director-full-v1.mp4');
    fs.writeFileSync(video, 'the final bytes');
    fs.writeFileSync(video.replace(/\.mp4$/, '.solved.json'), JSON.stringify({ shots: [{ n: 1, part: 'a', t0: 0, t1: 0.9 }, { n: 1, part: 'b', t0: 0.9, t1: 1.3 }, { n: 2, t0: 1.3, t1: 3 }] }));
    const gates = path.join(w.build, 'gates-aaaaaaaaaaaa.json');
    const finding = { gate: 'frame', requirement: '5.1', severity: 'error', shot: 2, plan: '1b', text: 'голова вне зоны (справа) (от 0,96 до 1,26 с, проб 8)' };
    fs.writeFileSync(gates, JSON.stringify({ sha256: sha('the final bytes'), pass: false, counts: { '5.1': 1 }, findings: [finding], range: { shots: null }, accept: { checks: [{ name: 'склеек в минуту', ours: 76.6, ref: 63.8, rule: 'в пределах 20%', pass: false }] } }));
    fs.writeFileSync(path.join(w.build, 'build-log.json'), JSON.stringify({ at: '2026-11-15T02:00:00Z', release: null, draft: path.relative(w.root, video), reason: 'ворота не пройдены: 5.1 1', gates: path.relative(w.root, gates), log: [{ stage: 'picture', seconds: 812, cached: false, note: 'нарисовано планов 94' }] }));
    const id = 'demo:director';
    // the report by plan
    const rep = await runOperation<GateReportView>('build.report', { id }, me);
    assert.ok(rep.ok, rep.error);
    assert.deepEqual([rep.output!.pass, rep.output!.plans.map((p) => p.plan), rep.output!.accept[0].pass, rep.output!.stages[0].stage], [false, ['1b'], false, 'picture']);
    // a remark at a second of the episode: its plan from the solved version beside the video; kept as a schema Note in
    // engine/notes.json, the list the screen «Просмотр и приёмка» reads
    const note = await runOperation<Note>('review.note', { id, t: 1.0, text: 'рука закрывает лицо' }, { actor: 'координатор' });
    assert.ok(note.ok, note.error);
    assert.deepEqual([note.output!.id, note.output!.shot, note.output!.version, note.output!.status, note.output!.plan], ['n1', 1, 'draft/demo-director-full-v1.mp4', 'open', id]);
    assert.equal((JSON.parse(fs.readFileSync(path.join(w.ep, 'engine/notes.json'), 'utf8')) as Note[]).length, 1);
    // no release: the gates did not pass these bytes, and nobody accepted them
    assert.match((await runOperation('release.make', { id }, me)).error!, /нет отчёта ворот, который пропускает этот файл целиком/);
    fs.writeFileSync(gates, JSON.stringify({ sha256: sha('the final bytes'), pass: true, counts: {}, findings: [], range: { shots: null } }));
    assert.match((await runOperation('release.make', { id }, me)).error!, /не принят/);
    const back = await runOperation<{ decision: string; open_notes: number; gates_pass: boolean; whole: boolean }>('review.decide', { id, decision: 'return' }, { actor: 'координатор' });
    assert.deepEqual([back.output!.decision, back.output!.open_notes, back.output!.gates_pass, back.output!.whole], ['returned', 1, true, true]);
    assert.match((await runOperation('release.make', { id }, me)).error!, /не принят/);
    // the remark is closed, then a return has nothing to work on
    assert.ok((await runOperation('review.note_status', { id, note: 'n1', status: 'closed' }, { actor: 'постановщик' })).ok);
    assert.match((await runOperation('review.decide', { id, decision: 'return' }, me)).error!, /запиши хотя бы одно замечание/);
    assert.ok((await runOperation('review.decide', { id, decision: 'accept' }, { actor: 'координатор' })).ok);
    const rel = await runOperation<{ release: string; sha256: string }>('release.make', { id }, { actor: 'координатор' });
    assert.ok(rel.ok, rel.error);
    assert.equal(fs.readFileSync(rel.output!.release, 'utf8'), 'the final bytes');
    assert.ok(fs.existsSync(`${rel.output!.release}.sha256`) && fs.existsSync(rel.output!.release.replace(/\.mp4$/, '.gates.json')));
    assert.deepEqual(await steps().then((s) => [s.review, s.release]), ['done', 'done']);
    // the journal: every change with who, what and how it ended; reads and refused inputs are not in it
    const j = readJournal(id);
    assert.deepEqual(j.map((e) => [e.op, e.actor, e.ok]), [['review.note', 'координатор', true], ['release.make', 'тест', false], ['release.make', 'тест', false], ['review.decide', 'координатор', true],
      ['release.make', 'тест', false], ['review.note_status', 'постановщик', true], ['review.decide', 'тест', false], ['review.decide', 'координатор', true], ['release.make', 'координатор', true]]);
    assert.match(j[0].summary!, /замечание n1 на 1,00 с, план 1/);
    assert.match(j[8].summary!, /^выпуск demo-director-v1\.mp4/);
    const read = await runOperation('journal.read', { id, limit: 2 }, me);
    assert.equal((read.output as unknown[]).length, 2);
  } finally { w.done(); }
});

test('desktop, 15 Nov: each plan variant with its own build, review and release; the length and the last action; «что сделать» and the frame of a remark; the window\'s older records; the working folder of the window as the operation\'s root', async () => {
  const w = workspace();
  try {
    fs.mkdirSync(path.join(w.ep, 'engine/voice-ep/paced'), { recursive: true });
    fs.writeFileSync(path.join(w.ep, 'engine/voice-ep/paced/voice-map-paced.json'), JSON.stringify({ duration: 113.617 }));
    for (const v of ['auto', 'director']) fs.writeFileSync(path.join(w.ep, `engine/plan-${v}.json`), '{}');
    fs.mkdirSync(path.join(w.build, 'drafts'), { recursive: true });
    const video = path.join(w.build, 'drafts/demo-director-part-v1.mp4');
    fs.writeFileSync(video, 'bytes');
    fs.writeFileSync(path.join(w.build, 'gates-bbbbbbbbbbbb.json'), JSON.stringify({ pass: false, counts: { '5.1': 2, '4.6': 1 }, findings: [] }));
    fs.writeFileSync(path.join(w.build, 'build-log.json'), JSON.stringify({ at: '2026-11-15T03:00:00Z', release: null, draft: path.relative(w.root, video), gates: path.relative(w.root, path.join(w.build, 'gates-bbbbbbbbbbbb.json')), range: { from: 600, to: 1200, total: 6817, fps: 60 }, reason: 'ворота не пройдены', log: [] }));
    // an older decision of the window (no gates_pass, open_notes, whole) is read as one
    fs.writeFileSync(path.join(w.ep, 'engine/review.json'), JSON.stringify([{ plan: 'demo:director', version: 'draft/demo-director-part-v1.mp4', sha256: sha('bytes'), decision: 'returned', at: '2026-11-15T03:10:00Z', by: 'координатор' }]));
    let ep = (await runOperation<EpisodeInfo[]>('episodes.list', {}, me)).output![0];
    assert.equal(ep.seconds, 113.62);
    assert.deepEqual(ep.variants.map((v) => [v.id, v.steps.build.state, v.next]), [['demo', 'none', 'build'], ['demo:director', 'done', 'review']]);
    const b = ep.variants[1].steps.build;
    assert.deepEqual([b.range, b.pass, b.findings, b.video], [[10, 20], false, 3, path.relative(w.root, video)]);
    assert.match(ep.variants[1].steps.review.note!, /возвращён/);
    assert.deepEqual([ep.last?.op, ep.last?.actor], ['review.decide', 'по файлам']);
    // a remark with what to do and its frame; then the journal names the last action
    const n = await runOperation<Note>('review.note', { id: 'demo:director', t: 12.5, frame: 750, text: 'лицо под титром', todo: 'поднять камеру' }, { actor: 'координатор' });
    assert.ok(n.ok, n.error);
    assert.deepEqual([n.output!.frame, n.output!.todo], [750, 'поднять камеру']);
    assert.match((await runOperation('review.note', { id: 'demo:director', text: 'x', frame: -2 }, me)).error!, /frame это номер кадра/);
    ep = (await runOperation<EpisodeInfo[]>('episodes.list', {}, me)).output![0];
    assert.deepEqual([ep.last?.op, ep.last?.actor], ['review.note', 'координатор']);
  } finally { w.done(); }
});

test('an operation on the working folder the window chose: <root>/episodes, whatever the config says', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-root-'));
  try {
    fs.mkdirSync(path.join(root, 'episodes', 'other', 'engine'), { recursive: true });
    fs.writeFileSync(path.join(root, 'episodes', 'other', 'script.json'), JSON.stringify({ title: 'Другой', phrases: [] }));
    const r = await runOperation<EpisodeInfo[]>('episodes.list', {}, { actor: 'окно', root });
    assert.ok(r.ok, r.error);
    assert.deepEqual(r.output!.map((e) => [e.id, e.title]), [['other', 'Другой']]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('episode.look: the look of the finish set through an operation, its sum checked and written, the change in the journal', async () => {
  const w = workspace();
  try {
    fs.mkdirSync(path.join(w.ep, 'engine/look'), { recursive: true });
    fs.writeFileSync(path.join(w.ep, 'engine/look/own-look-test.cube'), 'LUT_3D_SIZE 2\n');
    assert.match((await runOperation('episode.look', { id: 'demo', lut: 'engine/look/own-look-test.cube', sha256: 'a'.repeat(64) }, me)).error!, /не совпадает с названной/);
    assert.match((await runOperation('episode.look', { id: 'demo', lut: '../x.cube' }, me)).error!, /без «\.\.»/);
    const r = await runOperation<{ lut: string; sha256: string }>('episode.look', { id: 'demo', lut: 'engine/look/own-look-test.cube', note: 'проба' }, { actor: 'координатор' });
    assert.ok(r.ok, r.error);
    const look = JSON.parse(fs.readFileSync(path.join(w.ep, 'script.json'), 'utf8')).look;
    assert.deepEqual([look.lut, look.sha256, look.by, look.note], ['engine/look/own-look-test.cube', sha('LUT_3D_SIZE 2\n'), 'координатор', 'проба']);
    assert.match(readJournal('demo').pop()!.summary!, /вид эпизода own-look-test\.cube/);
  } finally { w.done(); }
});
