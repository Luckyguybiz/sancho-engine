// Coordinator, 15 Nov: 57 of 81 plans unsolved, 5.1 in 44, mostly heads of the crowd. The gates of faces and the main
// action (5.1, 5.3, 5.5) judge the plan's heroes (cam.on, cam.with, the actors of the key word); a head of the crowd at
// the edge is a note the solver still weighs (a tenth of a finding), never a refusal; an actor the plan frames in part on
// purpose (framed: 'legs' or 'waist', a giant's feet around a tiny hero) has its head gates silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, planHeroes, partFramed, type FrameMeasure, type FrameRules } from '@sancho/gates';
import type { ResolvedShot } from '@sancho/schema';

const F = { safe: { top: 0.15, bottom: 0.25, right: 0.12, left: 0.03 }, head_max: 0.3, hero_head_max: 0.3, head_min: 0.1, turn_max: 35, cover_max: 0.6, caption_band: [0.62, 0.78] } as unknown as FrameRules;
const shot = (cam: Record<string, unknown>, actors: Record<string, Record<string, unknown>> = {}) => ({ t0: 0, t1: 2, cam: { on: 'Max', ...cam }, actors: { Max: {}, Lily: {}, Crowd1: {}, Giant: {}, ...actors } }) as unknown as ResolvedShot;
const box = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y1, true] as unknown as FrameMeasure['head'];
const m = (others: FrameMeasure['others'], part = false): FrameMeasure => ({ t: 1, shot: 1, who: 'Max', head: box(0.4, 0.3, 0.5, 0.4), body: box(0.35, 0.3, 0.55, 0.6), tag: null, headH: 0.12, bodyH: 0.3, turn: 0, cover: 0, coverBy: null, others, texts: {}, part });
const errors = (fs: ReturnType<typeof judge>) => fs.filter((f) => f.severity === 'error').map((f) => `${f.requirement} ${f.text}`);

test('the heroes of a plan: the subject, its partner and the actors of the key word', () => {
  assert.deepEqual([...planHeroes(shot({ with: 'Lily' }))].sort(), ['Lily', 'Max']);
  assert.deepEqual([...planHeroes(shot({ with: ['Lily', 'Giant'] }))].sort(), ['Giant', 'Lily', 'Max']);
});

test('a head of the crowd at the edge is a note, a hero\'s head at the edge a finding', () => {
  const s = shot({ with: 'Lily' });
  const crowd = judge(m([{ who: 'Crowd1', head: box(0.9, 0.3, 0.98, 0.4), tag: null, hero: false }]), s, F);
  assert.deepEqual(errors(crowd), []);
  assert.ok(crowd.some((f) => f.severity === 'warning' && /голова Crowd1 \(не герой плана\) вне зоны/.test(f.text)));
  assert.deepEqual(errors(judge(m([{ who: 'Lily', head: box(0.9, 0.3, 0.98, 0.4), tag: null, hero: true }]), s, F)), ['5.1 голова Lily вне зоны (справа)']);
  // a price tag stays in the zone whoever wears it (Nikita: tags, signs, faces and the main action)
  assert.deepEqual(errors(judge(m([{ who: 'Crowd1', head: box(0.4, 0.3, 0.5, 0.4), tag: box(0.9, 0.2, 0.99, 0.25), hero: false }]), s, F)), ['5.5 ценник Crowd1 вне зоны (справа)']);
});

test('a giant framed by the legs on purpose: its head gates are silent, as the subject and as a hero', () => {
  const s = shot({ with: 'Giant' }, { Giant: { framed: 'legs' } });
  assert.ok(partFramed(s, 'Giant'));
  assert.deepEqual(errors(judge(m([{ who: 'Giant', head: box(0.3, -0.2, 0.7, 0.1), tag: null, hero: true, part: true }]), s, F)), []);
  const g = shot({ on: 'Giant' }, { Giant: { framed: 'waist' } });
  assert.deepEqual(errors(judge({ ...m([]), who: 'Giant', head: box(0.3, -0.6, 0.7, -0.1), headH: 0.5, part: true }, g, F)), []);
  // without the mark the gates work as before (a head cut by the top of the frame)
  assert.deepEqual(errors(judge(m([{ who: 'Giant', head: box(0.3, -0.2, 0.7, 0.1), tag: null, hero: true }]), shot({ with: 'Giant' }), F)), ['5.1 голова Giant вне зоны (сверху)']);
});
