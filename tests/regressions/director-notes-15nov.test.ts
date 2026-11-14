// The granny-loud director's notes of 15 Nov (coordination/MESSAGES.md, 23:40 and 00:10) on the engine's rules and gates:
// the shot's pace sets the camera's strength; a hero growing on a word or flying off on a blow is small by design (5.2,
// 5.3, the figure under the captions); a giant lying down is not judged as standing (4.5); a close-up of a giant whose
// size a shot of the last seconds showed needs no reference (4.5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, type Rules, type ShotsJson } from '@sancho/core';
import type { ResolvedShot, Word } from '@sancho/schema';
import { judge, judgeWorld, type FrameMeasure, type FrameRules, type WorldMeasure } from '@sancho/gates';
import { withEngineRules, ENGINE_RULES } from '@sancho/pipeline';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const fx = read('packages/gates/test/fixtures/full-70s-frame-check.json');
const R = withEngineRules(fx.rules as Rules);
const F = R.frame as unknown as FrameRules;

/** two hand-framed shots of the Price plan's buyer, resolved by the engine's rules */
function two(edit: (a: Record<string, unknown>, b: Record<string, unknown>) => void, texts = ['She only whispers', 'He hit the wall']) {
  const ws: Word[] = texts.join(' ').split(' ').map((w, i) => ({ i, word: w, start: i * 0.4, end: i * 0.4 + 0.35 }));
  const shot = (w: number) => ({ w, at: fx.plan.shots[4].at, actors: { Bought: { place: [0.2, -3.4, -63.4], pose: 'idle_relaxed', face: 'calm' } }, cam: { eye: [3, 4.6, 5], look: [0.2, 3.6, -3.4], fov: 55, on: 'Bought' } });
  const a = shot(0) as Record<string, unknown>, b = shot(texts[0].split(' ').length) as Record<string, unknown>;
  edit(a, b);
  const plan = { ...structuredClone(fx.plan), start: 0, end: ws.length * 0.4, shots: [a, b] } as unknown as ShotsJson;
  return resolveEpisode(importShots(plan, ws, 'notes'), R).shots;
}

test("the director's pace wins: a calm shot moves gently whatever its words, an event shot hard whatever its words", () => {
  const [calm, ev] = two((a, b) => { a.pace = 'event'; b.pace = 'calm'; });
  const E = ENGINE_RULES.camera.energy;
  // shot 1 says "whispers" but is an event; shot 2 says "hit" but is calm
  assert.ok(Math.abs(calm.cam.orbit as number) > Math.abs(ev.cam.orbit as number), `${calm.cam.orbit} against ${ev.cam.orbit}`);
  assert.ok(Math.abs(Math.abs(ev.cam.orbit as number) / Math.abs(calm.cam.orbit as number) - E.calmShare / E.eventShare) < 0.02);
});

type Box = FrameMeasure['head'];
const box = (x0: number, y0: number, x1: number, y1: number): Box => [x0, y0, x1, y1, true] as unknown as Box;
const small = (o: Partial<FrameMeasure>): FrameMeasure => ({ t: 1, shot: 1, who: 'Cop', head: box(0.48, 0.62, 0.52, 0.66), body: box(0.45, 0.62, 0.55, 0.8), tag: null, headH: 0.04, bodyH: 0.18, turn: 0, cover: 0, coverBy: null, others: [], texts: {}, ...o }) as FrameMeasure;
const shot = { n: 1, t0: 0, t1: 2, actors: { Cop: {} }, cam: { on: 'Cop' } } as unknown as ResolvedShot;
const req = (fs: { requirement: string; text: string }[]) => fs.filter((f) => /мелко|фигура героя/.test(f.text)).map((f) => f.requirement);

test('a hero still growing to its size, or flying off on a blow, is small by design: no 5.2, 5.3 or figure under the captions', () => {
  assert.ok(req(judge(small({}), shot, F)).length >= 2, 'an ordinary small hero is a finding');
  assert.deepEqual(req(judge(small({ growing: true }), shot, F)), []);
  assert.deepEqual(req(judge(small({ knocked: true }), shot, F)).filter((r) => r === '5.3'), []);
});

const wm = (o: Partial<WorldMeasure>): WorldMeasure => ({ t: 1, shot: 1, who: 'G', wall: null, blocked: null, pass: [], overlap: [], look: [], view: { others: [], upright: 0.5, floor: 0.2, sky: 0.1, parts: 5, top: null, topShare: 0.2 }, giant: [], tiny: [], scale: [], ...o }) as WorldMeasure;

test('a close-up of a giant whose size a shot of the last seconds showed needs no reference; without the memory it does', () => {
  const m = wm({ scale: [{ who: 'G', kind: 'giant', ref: null, ratio: 0 }], heroHead: 0.3 });
  const g = { ...shot, cam: { on: 'G' } } as unknown as ResolvedShot;
  assert.ok(judgeWorld(m, g).some((f) => /без ориентира/.test(f.text)));
  assert.deepEqual(judgeWorld(m, { ...g, _scale_known: ['G'] } as unknown as ResolvedShot).filter((f) => f.requirement === '4.5'), []);
  // a wide shot is no close-up: the reference is still needed
  assert.ok(judgeWorld({ ...m, heroHead: 0.08 }, { ...g, _scale_known: ['G'] } as unknown as ResolvedShot).some((f) => /без ориентира/.test(f.text)));
  // the giant's mouth from below (3a of granny-loud): its head 12-14% of the height, the giant over half the frame
  assert.deepEqual(judgeWorld({ ...m, heroHead: 0.13, filled: { who: 'G', share: 0.52 } }, { ...g, _scale_known: ['G'] } as unknown as ResolvedShot).filter((f) => f.requirement === '4.5'), []);
  // the same close-up with no shot of the giant in the last 8 s: the reference is needed
  assert.ok(judgeWorld({ ...m, heroHead: 0.13, filled: { who: 'G', share: 0.52 } }, g).some((f) => /без ориентира/.test(f.text)));
});

test('the rules remember a giant shown in the last 8 s', () => {
  const plan = structuredClone(fx.plan) as ShotsJson & { actors: Record<string, Record<string, unknown>> };
  plan.actors.BoughtGiant = { variant_of: 'Bought', scale: 3 };
  const ws: Word[] = 'one two three four five six'.split(' ').map((w, i) => ({ i, word: w, start: i * 0.5, end: i * 0.5 + 0.4 }));
  const shotG = (w: number) => ({ w, at: fx.plan.shots[4].at, actors: { BoughtGiant: { place: [0.2, -3.4, -63.4], pose: 'idle_relaxed', face: 'calm' } }, cam: { rig: 'medium', on: 'BoughtGiant' } });
  plan.shots = [shotG(0), shotG(3)] as unknown as ShotsJson['shots'];
  (plan as unknown as { start: number; end: number }).start = 0; (plan as unknown as { end: number }).end = 3;
  const r = resolveEpisode(importShots(plan, ws, 'memory'), R);
  assert.equal((r.shots[0] as { _scale_known?: string[] })._scale_known, undefined);
  assert.deepEqual((r.shots[1] as { _scale_known?: string[] })._scale_known, ['BoughtGiant']);
});

test('the exemptions end where the event ends: grown to size, or landed after the blow, a small hero is judged again', async () => {
  const { knockedAt, KNOCK_WINDOW } = await import('@sancho/gates');
  const s = { n: 1, t0: 0, t1: 3, actors: { Cop: { act: [{ t: 0.5, do: 'knocked' }] } }, cam: { on: 'Cop' } } as unknown as ResolvedShot;
  assert.equal(knockedAt(s, 'Cop', 0.4), false, 'before the blow');
  assert.equal(knockedAt(s, 'Cop', 0.9), true, 'in the flight');
  assert.equal(knockedAt(s, 'Cop', 0.5 + KNOCK_WINDOW + 0.05), false, 'lying after the flight: judged');
  // grown to the shot's size (growing false), the small hero is a finding again
  assert.ok(req(judge(small({ growing: false }), shot, F)).includes('5.3'));
  // neither exemption lets a head out of the frame through
  const out = judge(small({ growing: true, knocked: true, head: box(0.48, 0.9, 0.52, 0.96) }), shot, F).map((f) => f.text);
  assert.ok(out.some((t) => /голова вне зоны/.test(t)), out.join(' | '));
});

test('4.5 waits for a giant to finish growing on its word, and judges it once grown', async () => {
  const { evaluate } = await import('@sancho/core');
  const { worldMeasure } = await import('@sancho/gates');
  const { loadWorldFor } = await import('@sancho/pipeline');
  const poses = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
  const rigs = read('packages/backends/studio/data/rigs-hub-v003.json').actors;
  const plan = structuredClone(fx.plan) as ShotsJson & { actors: Record<string, Record<string, unknown>> };
  plan.actors.BoughtGiant = { variant_of: 'Bought', scale: 3 };
  const ws: Word[] = 'one two three four five six'.split(' ').map((w, i) => ({ i, word: w, start: i * 0.5, end: i * 0.5 + 0.4 }));
  plan.shots = [{ w: 0, at: fx.plan.shots[4].at, actors: { BoughtGiant: { place: [0.2, -3.4, -63.4], pose: 'idle_relaxed', face: 'calm', grow: 0.4, act: [{ w: 2, grow: 1, dur: 0.45 }] } }, cam: { rig: 'wide', on: 'BoughtGiant' } }] as unknown as ShotsJson['shots'];
  (plan as unknown as { start: number; end: number }).start = 0; (plan as unknown as { end: number }).end = 3;
  const ep = importShots(plan, ws, 'grow');
  const r = resolveEpisode(ep, R);
  const RF = R.frame;
  const ctx = { episode: ep, resolved: r, poses, rigs, frame: { top: RF.safe.top, right: RF.safe.right, left: RF.safe.left, head_target: RF.head_target, hero_target: RF.hero_target, head_min: RF.head_min } };
  const w = loadWorldFor('hub-v003');
  const s = r.shots[0];
  const at = (t: number) => { const st = evaluate(ctx, t); return { size: st.actors.find((a) => a.id === 'BoughtGiant')?.scale ?? 0, m: worldMeasure(st, s, w, rigs, ep.cast) }; };
  const mid = at(1.15), after = at(2.5);
  assert.ok(mid.size > 1.5 && mid.size < 2.95, `growing: ${mid.size}`);
  assert.deepEqual([...mid.m.giant, ...mid.m.scale].filter((g) => g.who === 'BoughtGiant'), [], 'not judged while it grows');
  assert.ok(after.size > 2.95);
  assert.ok([...after.m.giant, ...after.m.scale].some((g) => g.who === 'BoughtGiant') || !after.m.seen?.includes('BoughtGiant'), 'judged once grown (when in the picture)');
});
