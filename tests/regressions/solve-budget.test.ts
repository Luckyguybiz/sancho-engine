// Regression (coordinator, 14 Nov): the solver ran for 14 minutes on the 81 shots of granny-loud and the quick look at the
// plan waited for it; then its budget in wall seconds failed the landings of others whenever the machine was busy. The
// budget is units of work (a coarse try 1, a full measure 3): a shot gets at most unitsPerShot of them and the episode at
// most episodeUnits, so the solution is the same on any machine under any load. The test checks the counters, that the
// same inputs give the same solution, and that every shot left with findings is in the list of the unsolved. The wall
// seconds are a fuse while working and a line of the `solve` report; their check is `npm run perf`, outside the landing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EvalContext } from '@sancho/core';
import { solveEpisode, readSolved, solveKey, shotFindings, loadWorldFor, unitsPerShot, SOLVE_BUDGET, type SolvedVersion } from '@sancho/pipeline';
import { grannyLoud, F } from '../support/granny-loud.ts';

const world = loadWorldFor('hub-v003');
/** the plan shots that still have findings, measured again on the solved shots (both parts of a split) */
const failing = (ctx: EvalContext, v: SolvedVersion) => {
  const c: EvalContext = { ...ctx, resolved: { ...ctx.resolved, shots: v.shots } };
  const by = new Map<number, number>();
  for (const s of v.shots) by.set(s.n as number, (by.get(s.n as number) ?? 0) + shotFindings(c, s, world, F).length);
  return [...by].filter(([, f]) => f > 0).map(([n]) => n).sort((a, b) => a - b);
};
const listed = (v: SolvedVersion) => v.unsolved.map((u) => u.shot).sort((a, b) => a - b);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-solve-'));

test('granny-loud is solved within its units: a shot within unitsPerShot, the episode within episodeUnits, the unsolved listed', async () => {
  const dir = tmp();
  try {
    const ctx = grannyLoud();
    const n = ctx.resolved.shots.length;
    assert.ok(n >= 80, `${n} shots`);
    const per = unitsPerShot(n);
    assert.ok(per * n <= SOLVE_BUDGET.episodeUnits && per >= 30, `${per} units a shot`);
    // no wall clock at all: only the units bound the work
    const v = await solveEpisode(ctx, F, dir, { force: true, fuse: false });
    assert.equal(v.fuse, 0, 'no shot was cut by a clock');
    assert.deepEqual(v.ms.map((m) => m.shot).sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1), 'every plan shot was solved');
    const over = v.ms.filter((m) => m.units > per);
    assert.deepEqual(over, [], `every shot within ${per} units`);
    const total = v.ms.reduce((a, m) => a + m.units, 0);
    assert.ok(total <= SOLVE_BUDGET.episodeUnits, `the episode spent ${total} of ${SOLVE_BUDGET.episodeUnits}`);
    assert.ok(v.ms.some((m) => m.units === per), 'some shot used its whole budget (the counter counts)');
    // the list of the unsolved is the shots that still fail, measured again on the solved shots
    assert.deepEqual(listed(v), failing(ctx, v), 'the unsolved list');
    for (const u of v.unsolved) assert.ok(u.findings > 0 && u.units <= per, `shot ${u.shot}: findings ${u.findings}, units ${u.units}`);
    // the same inputs give the same solution: a few shots solved again alone, on a fresh context
    const pick = [1, ...v.cameras.filter((c) => c.part).map((c) => c.shot).slice(0, 1), ...v.unsolved.map((u) => u.shot).slice(0, 2), n];
    const again = grannyLoud();
    const w = await solveEpisode(again, F, tmp(), { force: true, fuse: false, only: pick, workers: 2 });
    for (const s of pick) {
      const of = (x: SolvedVersion) => JSON.stringify({ shots: x.shots.filter((y) => y.n === s), cams: x.cameras.filter((c) => c.shot === s), st: x.staging.filter((m) => m.shot === s), units: x.ms.find((m) => m.shot === s)?.units });
      assert.equal(of(w), of(v), `shot ${s} solved again gives the same solution`);
    }
    // the solved version is read back for the same inputs
    const third = grannyLoud();
    assert.equal(solveKey(third, F), v.key, 'the key of the inputs is stable');
    const back = readSolved(third, F, dir);
    assert.ok(back, 'read back');
    assert.equal(third.resolved.shots.length, v.shots.length);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a shot whose units run out keeps its best camera and is listed as out of budget', async () => {
  const ctx = grannyLoud();
  // six units: the first measure and three coarse tries
  const v = await solveEpisode(ctx, F, tmp(), { force: true, fuse: false, units: 6, workers: 4 });
  assert.match(v.file, /не записано/, 'another budget writes no version');
  assert.deepEqual(v.ms.filter((m) => m.units > 6), [], 'every shot within 6 units');
  assert.deepEqual(listed(v), failing(ctx, v), 'the unsolved list');
  assert.ok(v.unsolved.some((u) => u.timedOut), 'some shot ran out of its units');
  for (const u of v.unsolved) assert.ok(u.findings > 0, `shot ${u.shot} is listed with its findings`);
});

// Audit K-3 (15 Nov): a version solved while the wall-clock fuse fired depends on the machine and its load; written under
// the key of the inputs it would stay there for good, and Mac and Windows would keep different plans for one key. Such a
// version is not written (and an old one is not read): the next solve on a free machine solves again.
test('a solve whose fuse fired writes nothing: a 1 ms fuse leaves the version folder empty', async () => {
  const ctx = grannyLoud();
  const dir = tmp();
  try {
    const v = await solveEpisode(ctx, F, dir, { force: true, fuseMs: 1, only: [1, 2, 3, 4] });
    assert.ok(v.fuse > 0, `предохранитель сработал в ${v.fuse} планах`);
    const w = await solveEpisode(grannyLoud(), F, dir, { force: true, fuseMs: 1 });
    assert.ok(w.fuse > 0 && /не записано: сработал предохранитель/.test(w.file), w.file);
    assert.deepEqual(fs.readdirSync(dir), [], 'nothing under the key of the inputs');
    // an old version written with a fired fuse is not taken from the cache
    const key = solveKey(ctx, F);
    fs.writeFileSync(path.join(dir, `solved-${key.slice(0, 16)}.json`), JSON.stringify({ ...w, key, fuse: 3 }));
    assert.equal(readSolved(grannyLoud(), F, dir), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
