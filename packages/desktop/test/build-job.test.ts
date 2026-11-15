// A build from the program: plans of the working folder, the button only with the own renderer (never the Studio
// path), stages as pipeline reports them, the final file and the gates, one build at a time.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildData, buildSupport, currentJob, jobView, listPlans, pictureLeft, startBuild, stopBuild, waitOf, type BuildJob } from '../src/build-job.ts';

test('plans of the working folder are pipeline ids <episode>/<plan>, one or two levels deep, script variants as <id>:<variant>', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-build-test-'));
  try {
    const put = (rel: string) => { const f = path.join(ws, 'episodes', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '{}'); };
    put('price-009/shots/full-70s.json');
    put('scripts-2026-11-13/granny-loud/shots/plan-auto.json');
    put('price-009/shots/.hidden.json');
    put('_rejected/old/shots/a.json');
    put('price-009/story/notes.json');
    put('scripts-2026-11-13/granny-loud/script.json');
    put('scripts-2026-11-13/granny-loud/engine/plan-auto.json');
    put('scripts-2026-11-13/granny-loud/engine/plan-director.json');
    put('scripts-2026-11-13/granny-loud/engine/plan-director.json.bak');
    assert.deepEqual(listPlans(ws), ['price-009/full-70s', 'scripts-2026-11-13/granny-loud', 'scripts-2026-11-13/granny-loud/plan-auto', 'scripts-2026-11-13/granny-loud:director']);
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});

test('the button needs the own renderer in pipeline; a Studio-only pipeline is refused, never started', async () => {
  let started = 0;
  const studioOnly = async () => ({ BACKENDS: ['studio'] as const, build: async () => { started++; return { dir: '', release: null }; } });
  assert.equal((await buildSupport(studioOnly)).ok, false);
  assert.match((await buildSupport(async () => ({}))).why, /нет конвейера/);
  await assert.rejects(startBuild('a/b', {}, studioOnly), /свой рендер|--backend own/);
  assert.equal(started, 0, 'Studio-путь не запускался');
});

test('stages come as pipeline reports them, then the file and the gates; a second build waits', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const seen: Record<string, unknown>[] = [];
  const fake = async () => ({
    BACKENDS: ['studio', 'own'] as const,
    build: async (_id: string, o: Record<string, unknown>) => {
      seen.push(o);
      const on = o.onStage as (e: Record<string, unknown>) => void;
      on({ stage: 'solve', status: 'start' });
      on({ stage: 'solve', status: 'cached', seconds: 0.1 });
      on({ stage: 'picture', status: 'start' });
      for (let i = 1; i <= 120; i++) on({ stage: 'picture', status: 'progress', done: i, total: 120 });
      await gate;
      on({ stage: 'picture', status: 'done', seconds: 40, out: '/w/picture.mp4' });
      return { dir: '/w/build', release: '/w/exports/a.mp4', gates: { pass: true, counts: { error: 0 } }, range: { from: 0, to: 120, total: 120, fps: 30 }, picture: { drawn: ['1', '2'], cached: ['3'] } };
    },
  });
  const job = await startBuild('ep/plan', { draft: false }, fake);
  assert.equal(job.state, 'running');
  assert.equal(typeof seen[0].onStage, 'function');
  assert.equal(seen[0].draft, false);
  await assert.rejects(startBuild('ep/other', {}, fake), /идёт сборка ep\/plan/);
  release();
  for (let i = 0; i < 50 && currentJob()?.state === 'running'; i++) await new Promise((r) => setTimeout(r, 10));
  const done = currentJob()!;
  assert.equal(done.state, 'done');
  assert.deepEqual(done.events.map((e) => `${e.stage} ${e.status}`), ['solve start', 'solve cached', 'picture start', 'picture progress', 'picture done'], 'кадры свёрнуты в одну строку хода');
  assert.equal(done.events[3].done, 120);
  assert.deepEqual(done.result, { release: '/w/exports/a.mp4', dir: '/w/build', draft: undefined, gates: { pass: true, counts: { error: 0 } }, range: { from: 0, to: 120, total: 120, fps: 30 }, picture: { drawn: 2, cached: 1 } });
});

test('a part of the plans is always a draft, passed to pipeline as shots', async () => {
  const seen: Record<string, unknown>[] = [];
  const fake = async () => ({ BACKENDS: ['own'] as const, build: async (_id: string, o: Record<string, unknown>) => { seen.push(o); return { dir: '/w', release: null, draft: '/w/drafts/a.mp4' }; } });
  const job = await startBuild('scripts/granny-loud', { shots: [1, 12] }, fake);
  await job.done;
  assert.deepEqual(seen[0].shots, [1, 12]);
  assert.equal(seen[0].draft, true);
  assert.equal(currentJob()?.result?.draft, '/w/drafts/a.mp4');
});

test('a build that waits says so and is not an error; «Остановить» ends it as stopped, and only a pipeline that hears the signal gets the button', async () => {
  const machine = { availableGB: 0.9, pageGB: 1.5, holder: null };
  const hears = async () => ({
    BACKENDS: ['own'] as const, BUILD_STOPS: true,
    build: async (_id: string, o: Record<string, unknown>) => {
      const on = o.onStage as (e: Record<string, unknown>) => void;
      const signal = o.signal as AbortSignal;
      on({ stage: 'picture', status: 'start' });
      on({ stage: 'picture', status: 'progress', note: 'ждёт память: ждёт память: свободно 0.9 ГБ, задаче sancho build picture нужно 3.6' });
      await new Promise<void>((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)));
      return { dir: '', release: null };
    },
  });
  assert.equal((await buildSupport(hears)).stop, true);
  assert.equal((await buildSupport(async () => ({ BACKENDS: ['own'] as const, build: async () => ({ dir: '', release: null }) }))).stop, false, 'без BUILD_STOPS кнопки нет');
  assert.equal(stopBuild(), false, 'нечего останавливать');
  const job = await startBuild('ep/plan', {}, hears);
  await new Promise((r) => setTimeout(r, 5));
  const w = waitOf(job, machine)!;
  assert.equal(w.kind, 'memory');
  assert.equal(w.text, 'ждёт память: свободно 0.9 ГБ, задаче sancho build picture нужно 3.6', 'одно начало у текста');
  assert.deepEqual([w.freeGB, w.needGB], [0.9, 3.6], 'свободно сейчас по машине, нужно по слову сборки');
  assert.equal(w.since, job.events[1].at);
  assert.equal(job.state, 'running', 'ожидание не ошибка');
  assert.deepEqual(Object.keys(jobView(job)).filter((k) => ['done', 'pace', 'stop'].includes(k)), [], 'служебное на экран не уходит');
  assert.equal(stopBuild(), true);
  assert.equal(job.stopping, true);
  await job.done;
  assert.equal(job.state, 'stopped');
  assert.match(job.error ?? '', /остановлена кнопкой/);
  assert.equal(waitOf(job, machine), null);
  assert.equal(stopBuild(), false);
});

test('while the picture has started and no frame has come, the machine tells why: the queue of heavy jobs or the memory of one page', () => {
  const at = new Date(Date.now() - 10_000).toISOString();
  const job: BuildJob = { plan: 'ep/plan', state: 'running', started: at, events: [{ at, stage: 'picture', status: 'start' }] };
  const other = { pid: process.pid + 1, name: 'рендер ролика', at };
  assert.deepEqual(waitOf(job, { availableGB: 5, pageGB: 1.5, holder: other }), { kind: 'queue', since: at, text: 'ждёт тяжёлую задачу «рендер ролика»', holder: { name: 'рендер ролика', since: at } });
  assert.equal(waitOf(job, { availableGB: 1.2, pageGB: 1.5, holder: null })?.text, 'ждёт память: свободно 1.2 ГБ, одной странице рендера нужно 1.5');
  assert.equal(waitOf(job, { availableGB: 5, pageGB: 1.5, holder: { ...other, pid: process.pid } }), null, 'свой слот не очередь');
  assert.equal(waitOf({ ...job, events: [{ at: new Date().toISOString(), stage: 'picture', status: 'start' }] }, { availableGB: 1.2, pageGB: 1.5, holder: null }), null, 'первые секунды стадии не ожидание');
  // the queue as the build itself tells it
  const queued: BuildJob = { ...job, events: [{ at, stage: 'finish', status: 'progress', note: 'ждёт очереди тяжёлых задач: ждёт тяжёлую задачу «рендер ролика» (процесс 7, с 05:12)' }] };
  assert.deepEqual(waitOf(queued, { availableGB: 5, pageGB: 1.5, holder: other }), { kind: 'queue', since: at, text: 'ждёт тяжёлую задачу «рендер ролика» (процесс 7, с 05:12)', holder: { name: 'рендер ролика', since: at } });
  // how long the picture still takes: by the frames of the last minute
  const t = Date.now();
  const drawing: BuildJob = { ...job, events: [{ at, stage: 'picture', status: 'progress', done: 300, total: 900 }], pace: [{ at: t - 30_000, done: 100 }, { at: t, done: 300 }] };
  assert.equal(pictureLeft(drawing), 90);
  assert.equal(pictureLeft({ ...drawing, pace: [{ at: t, done: 300 }] }), null);
  assert.equal(pictureLeft(job), null);
});

test('the self-test says where a build takes its data: the library, the old places of the working folder, or nowhere (4.2)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-build-data-'));
  const keep = { lib: process.env.SANCHO_LIBRARY, packaged: process.env.SANCHO_PACKAGED };
  try {
    const lib = path.join(tmp, 'library-abc'), ws = path.join(tmp, 'Sancho Engine');
    const put = (f: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '{}'); };
    process.env.SANCHO_LIBRARY = lib;
    process.env.SANCHO_PACKAGED = '1';
    const { DATA_FILES } = await import('@sancho/pipeline/data');
    put(path.join(lib, DATA_FILES.poses[0]));
    put(path.join(lib, DATA_FILES.emotions[0]));
    put(path.join(ws, DATA_FILES.characters[1]));
    const some = await buildData(ws);
    assert.equal(some.ok, false);
    assert.deepEqual(some.from.lib, ['poses', 'emotions']);
    assert.deepEqual(some.from.old, ['characters']);
    assert.ok(some.from.none.includes('audioCatalog'));
    assert.match(some.detail, /из библиотеки 2 из \d+ .* из рабочей папки: characters .* нет: .*4\.2/);
    for (const [inLib] of Object.values(DATA_FILES)) put(path.join(lib, inLib));
    const all = await buildData(ws);
    assert.equal(all.ok, true, all.detail);
    assert.equal(all.from.lib.length, Object.keys(DATA_FILES).length, 'the library wins over the old place');
    assert.equal((await buildData(ws, async () => null)).detail, 'в программе нет конвейера сборки (packages/pipeline)');
  } finally {
    for (const [k, v] of [['SANCHO_LIBRARY', keep.lib], ['SANCHO_PACKAGED', keep.packaged]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
