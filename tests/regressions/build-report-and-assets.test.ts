// Coordinator, 15 Nov, before the first full episode: the build must not stop on a missing asset in the middle of the
// picture (the assets of the whole range are checked before it, the gaps listed by plan), and its report must read by
// plan (stages with their time, the acceptance, the errors of the gates under each plan's name).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preflightTimes, assetFindings, findingsByPlan, buildReportText, type BuildResult } from '@sancho/pipeline';
import type { GateFinding, ResolvedShot } from '@sancho/schema';

test('the moments of a shot the asset check looks at: its edges and middle, the key word, every action and effect', () => {
  const s = { t0: 10, t1: 12, cam: { punch_t: 0.5 }, actors: { A: { act: [{ t: 1.2, dur: 0.2 }], props: [{ t0: 0.3, t1: 1.6 }] } }, fx: [{ t: 1.5 }] } as unknown as ResolvedShot;
  const ts = preflightTimes(s);
  assert.ok(ts.every((t) => t > 10 && t < 12));
  for (const want of [10.033, 11, 11.967, 10.6, 11.4, 10.367, 11.533]) assert.ok(ts.some((t) => Math.abs(t - want) < 0.04), `нет момента ${want}: ${ts.join(' ')}`);
  assert.deepEqual([...ts].sort((a, b) => a - b), ts);
});

test('the gaps are findings of 4.2 by plan', () => {
  const f = assetFindings([{ plan: '17b', shot: 21, missing: ['face max/shock', 'prop backpack'] }]);
  assert.deepEqual(f.map((x) => [x.requirement, x.severity, x.plan, x.text]), [['4.2', 'error', '17b', 'в плане 17b нет ассетов (2): face max/shock, prop backpack']]);
});

const f = (plan: string, requirement: string, text: string, severity: GateFinding['severity'] = 'error'): GateFinding => ({ gate: 'frame', requirement, severity, plan, shot: 1, text });

test('the report reads by plan: stages with their time, the acceptance, the errors under each plan in the plan order', () => {
  const findings = [f('10', '5.1', 'голова Max вне зоны (сверху) (от 15,78 до 16,05 с, проб 10)'), f('2b', '4.5', 'масштаб не читается'), f('2b', '5.1', 'голова вне зоны (слева) (от 2,67 до 2,88 с, проб 7)'),
    f('2b', '5.1', 'голова вне зоны (слева) (от 2,95 до 3,05 с, проб 4)'), f('2a', '5.1', 'голова массовки', 'warning')];
  assert.deepEqual(findingsByPlan(findings).map((p) => [p.plan, p.items.map((i) => `${i.requirement} x${i.count}`)]), [['2b', ['4.5 x1', '5.1 x2']], ['10', ['5.1 x1']]]);
  const r = { dir: '/b', release: null, draft: '/root/drafts/granny-full-v1.mp4', range: { from: 0, to: 7004, total: 7004, fps: 60, shots: null },
    log: [{ stage: 'solve', key: '', cached: true, seconds: 0.1, out: '' }, { stage: 'picture', key: '', cached: false, seconds: 812.4, out: '', note: 'нарисовано планов 94' }],
    gates: { pass: false, counts: { '5.1': 3, '4.5': 1 }, findings, wer: 0.018, loudness: { lufs: -15.13, tp: -1.5 }, media: {}, seconds: 7,
      accept: { pass: false, checks: [{ key: 'camera_smooth', name: 'плавная камера, %/с', ref: 31.2, ours: 39.3, rule: 'от 80% до 130%', pass: true }, { key: 'cuts_per_min', name: 'склеек в минуту', ref: 63.8, ours: 76.6, rule: 'в пределах 20%', pass: false }] } } } as unknown as BuildResult;
  const text = buildReportText(r, '/root');
  assert.match(text, /^# Сборка целого эпизода · черновик/);
  assert.match(text, /Файл: drafts[\\/]granny-full-v1\.mp4/);   // (the path as this system writes it)
  assert.match(text, /\| picture \| 812,4 с \| нарисовано планов 94 \|/);
  assert.match(text, /\| склеек в минуту \| 76\.6 \| 63\.8 \| в пределах 20% \| НЕТ \|/);
  assert.match(text, /## Ошибки ворот по планам \(2\)\n\n- 2b: 4\.5 масштаб не читается; 5\.1 голова вне зоны \(слева\) \(от 2,67 до 2,88 с, проб 7\) \(таких отрезков 2\)\n- 10: 5\.1 голова Max/);
  assert.ok(!/[–—]/.test(text));
});

// The first full episode (15 Nov) stopped at the picture: «не хватает ресурсов для рендера: память 2.0 из 16 ГБ», after
// one wait for the heavy slot. On a busy machine the memory comes and goes: the picture waits and tries again.
test('the picture waits for memory and tries again; another error or the end of the wait stops it', async () => {
  const { drawWhenMemory } = await import('@sancho/pipeline');
  const shortErr = () => new Error('не хватает ресурсов для рендера: память 2.0 из 16 ГБ, ядер 10');
  let tries = 0, slots = 0, released = 0;
  const waits: string[] = [];
  const takeSlot = async () => { slots++; return { release: () => { released++; } }; };
  const got = await drawWhenMemory(async () => { if (++tries <= 3) throw shortErr(); return 'picture'; }, takeSlot, { pauseMs: 1, onWait: (w) => waits.push(w) });
  assert.equal(got, 'picture');
  assert.deepEqual([tries, slots, released, waits.length], [4, 3, 3, 3], 'three waits, every slot released');
  // drawn at once: no slot at all
  slots = 0;
  assert.equal(await drawWhenMemory(async () => 'cached', takeSlot), 'cached');
  assert.equal(slots, 0);
  // another error is not a wait
  await assert.rejects(drawWhenMemory(async () => { throw new Error('4.2: в кадре нет ассетов'); }, takeSlot), /4\.2/);
  // the wait is over: the last error comes out
  await assert.rejects(drawWhenMemory(async () => { throw shortErr(); }, takeSlot, { waitMs: 5, pauseMs: 10 }), /не хватает ресурсов/);
});
