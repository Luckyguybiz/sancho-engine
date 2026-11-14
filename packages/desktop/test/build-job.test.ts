// A build from the program: plans of the working folder, the button only with the own renderer (never the Studio
// path), stages as pipeline reports them, the final file and the gates, one build at a time.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildData, buildSupport, currentJob, listPlans, startBuild } from '../src/build-job.ts';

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
