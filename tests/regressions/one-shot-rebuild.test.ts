// Acceptance step of the product (coordinator, 14 Nov): a director's edit of one shot draws only that shot again. The own
// renderer keeps a segment per shot in a cache keyed by the shot's states (with its own renderer key), so the edit must
// change the states of that shot alone, after the whole chain a build runs: the plan, the rules, the solver (which solves
// every shot again: its key covers the episode) and the states of every frame. Some shots make a draft, never a release,
// and their segments are the same cache entries a full build of the episode takes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EvalContext } from '@sancho/core';
import { solveEpisode, frameRange, segmentStates, draftOf, releaseBlocked } from '@sancho/pipeline';
import { grannyLoud, F } from '../support/granny-loud.ts';

const solved = async (ctx: EvalContext) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-rebuild-'));
  try { await solveEpisode(ctx, F, dir, { force: true, fuse: false }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return { ctx };
};
// the episode as the director left it, solved once, and the states of its segments: both tests start from it
let base: Promise<{ L: { ctx: EvalContext }; full: ReturnType<typeof segmentStates> }> | null = null;
const original = () => (base ??= solved(grannyLoud()).then((L) => ({ L, full: segmentStates(L, frameRange(L)) })));

test('an edit of one shot changes the states of that shot alone: only its segment is drawn again', async () => {
  const { full: a } = await original();
  const n = 10;
  // the director changes the face of the hero of shot 10 (a field no solver touches)
  const after = await solved(grannyLoud((plan) => {
    const s = plan.shots[n - 1] as { actors: Record<string, { face?: string }>; cam?: { on?: string } };
    const who = s.cam?.on && s.actors[s.cam.on] ? s.cam.on : Object.keys(s.actors)[0];
    s.actors[who].face = s.actors[who].face === 'joy' ? 'anger' : 'joy';
  }));
  const b = segmentStates(after, frameRange(after));
  assert.deepEqual(b.map((s) => [s.id, s.frames]), a.map((s) => [s.id, s.frames]), 'the same shots and frames');
  const changed = b.filter((s, i) => s.sha !== a[i].sha).map((s) => s.id);
  const of10 = after.ctx.resolved.shots.map((s, i) => ({ s, i })).filter(({ s }) => s.n === n);
  assert.ok(changed.length > 0, 'the edit changed the picture');
  for (const id of changed) assert.ok(of10.some(({ s, i }) => id === String(s.part ? `${n}${s.part}` : n) || id === String(i + 1)), `segment ${id} was drawn again though only shot ${n} changed (${changed.join(', ')})`);
});

test('some shots make a draft, never a release, from the same segments a full build takes', async () => {
  const { L, full: f } = await original();
  const full = frameRange(L), part = frameRange(L, [1, 12]);
  assert.equal(part.from, 0);
  assert.ok(part.to < full.to && part.to > 0);
  assert.equal(draftOf({}, part), true, 'shots 1-12 are a draft');
  assert.equal(draftOf({}, full), false);
  assert.equal(draftOf({ draft: true }, full), true);
  // even every shot asked by number is a draft: a release is only the episode built whole
  const plan = Math.max(...L.ctx.resolved.shots.map((s) => s.n as number));
  assert.equal(draftOf({}, frameRange(L, [1, plan])), true);
  assert.equal(releaseBlocked({ draft: draftOf({}, part), lost: [], pass: true, counts: {} }), 'черновик');
  assert.throws(() => frameRange(L, [plan + 1, plan + 3]), /планов .* нет/);
  // the segments of the draft are the first segments of the full build, state for state
  const p = segmentStates(L, part);
  assert.deepEqual(p, f.slice(0, p.length));
  assert.equal(p.reduce((s, x) => s + x.frames, 0), part.to - part.from);
});
