// The standard of a cartoon (ADR 0012, decision 38): one list of rules with their numbers and where they come from,
// and the measures of a plan that read it: how dense the speech is, which lines start late, what the music misses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STANDARD, norm, rule, standardTable } from '../src/standard.ts';
import { lateLines, lettersOf, lineCaptions, musicGaps, musicIssues, smoothed, speechStats, wordsOf, type Said } from '../src/plan-checks.ts';
import { MOTION_GOALS } from '../src/motion-metric.ts';

test('the standard: every rule has its key once, its numbers, its norm in words, its source and its check', () => {
  assert.equal(new Set(STANDARD.map((r) => r.id)).size, STANDARD.length, 'ключи правил не повторяются');
  for (const r of STANDARD) {
    assert.ok(r.what && r.norm && r.source.length > 10, `у правила ${r.id} есть мерка, норма и источник`);
    assert.ok(['plan', 'file', 'sound', 'stager', 'voice', 'script', 'series'].includes(r.check));
    for (const v of Object.values(r.n)) assert.ok(Number.isFinite(v), `число правила ${r.id}`);
  }
  // the rules of 20 Nov 2026 (the owner's words about act 1) are there with their numbers
  assert.deepEqual([norm('wpm').min, norm('wpm minute').min, norm('speech').min, norm('silence').max, norm('silence').action], [55, 35, 0.4, 2.5, 6]);
  assert.deepEqual([norm('late').cut, norm('late').line, norm('empty').reaction, norm('faces').max, norm('still').share, norm('frozen').max, norm('action').min], [0.2, 0.25, 1, 0.55, 0.1, 1, 0.45]);
  assert.throws(() => rule('no such rule'), /нет правила/);
  // the measure of motion of a finished file reads the same list
  assert.deepEqual(MOTION_GOALS, { cutsPerMin: norm('cuts').min, shotMedian: norm('shot median').max, shotP90: norm('shot p90').max, diffP50: norm('change').min, stillPerMin: 1, stillMax: 2 });
});

test('the table of a report: a rule, its norm, the reference, what the episode shows', () => {
  const t = standardTable([{ id: 'wpm', value: '48', ok: false }, { id: 'faces', value: '30% (3 из 10)', ok: true }], { only: ['plan'] });
  assert.match(t, /\| слов в минуту по ролику \| от 55 \| 54-64 \| 48 \| НЕТ \|/);
  assert.match(t, /\| крупных и по грудь планов \| не больше 55% планов \| Takuto: около половины кадров крупные \| 30% \(3 из 10\) \| да \|/);
  assert.match(t, /\| пустой план, чёрный кадр \|.*\| не измерено \|/);
  assert.ok(!t.includes('склеек в минуту'), 'мерки готового файла в таблицу плана не идут');
});

const said = (t: number, len: number, text: string, who = 'A'): Said => ({ t, end: t + len, who, text });

test('the speech of a plan: the words a minute, each full minute, the share under a voice, the stretches without one', () => {
  assert.equal(wordsOf("Don't stop, JJ! It's 3 o'clock..."), 5, 'слова из букв и апострофов, как в замере референса; цифра не слово');
  assert.equal(lettersOf('Oh no! 12'), 4);
  const lines = [said(1, 2, 'one two three'), said(3.02, 2, 'four five'), said(10, 1, 'six'), said(70, 5, 'seven eight nine ten')];
  const s = speechStats(lines, 130);
  assert.equal(s.words, 10);
  assert.ok(Math.abs(s.wpm - (10 / 130) * 60) < 1e-9);
  assert.deepEqual(s.minutes, [6, 4], 'две полные минуты, реплика считается в минуте своего начала');
  // the first two lines are one stretch of speech (a breath of 0.02 s between them does not break it)
  assert.ok(Math.abs(s.share - (4.02 + 1 + 5) / 130) < 1e-9);
  assert.deepEqual(s.silences.slice(0, 2).map((x) => [x.from, Math.round(x.len * 100) / 100]), [[11, 59], [75, 55]]);
  assert.ok(s.silences.some((x) => x.from === 0 && Math.abs(x.len - 1) < 1e-9), 'тишина до первой реплики тоже тишина');
});

test('a line starts late: after the cut of its shot, or after the line before it; a line over another is never late', () => {
  const starts = [0, 4, 8, 12];
  const lines = [said(0.15, 2, 'on time'), said(2.9, 0.8, 'late after a line'), said(4.6, 1, 'late after a cut'), said(8.1, 3, 'on time'), said(9, 1, 'over the line before'), said(12.2, 1, 'just on time')];
  const late = lateLines(lines, starts, { cut: 0.2, line: 0.25 });
  assert.deepEqual(late.map((x) => [x.line.text, x.after, Math.round(x.late * 100) / 100]), [['late after a line', 'line', 0.75], ['late after a cut', 'cut', 0.6]]);
});

test('the music: a piece too long, a middle piece too short, a change that is not on a cut', () => {
  const starts = [0, 10, 70, 150, 260];
  const ok = musicIssues([{ t: 0, file: 'a' }, { t: 10, file: 'b' }, { t: 70, file: 'c' }, { t: 150, file: 'd' }], starts, 200, { min: 60, max: 90 }, 1 / 30);
  assert.deepEqual(ok, [], 'первый и последний кусок могут быть короткими: акт это часть ролика');
  const bad = musicIssues([{ t: 0, file: 'a' }, { t: 10, file: 'b' }, { t: 40.5, file: 'c' }, { t: 150, file: null }, { t: 260, file: 'e' }], starts, 300, { min: 60, max: 90 }, 1 / 30);
  assert.deepEqual(bad.map((x) => x.why.replace(/[\d.]+ с/g, 'N с').replace(/ на N с| с N с/, '')), ['кусок длится N с, короче 60', 'смена не на склейке', 'кусок длится N с, дольше 90']);
});

test('a measure over half a second: the mean of what is there, nothing where the actor is not in sight', () => {
  assert.deepEqual(smoothed([0, 0, 3, 0, 0, null, 6], 1), [0, 1, 1, 1, 0, null, 6]);
});

test('the words of the lines: a line after a line takes its place, a quick answer too, a line over a line goes a row higher', () => {
  const L = (t: number, dur: number, text: string) => ({ t, dur, text, color: '#fff' });
  // one after another: the old words give way the moment the new line starts; the last ones stay 0.3 s after the line
  assert.deepEqual(lineCaptions([L(0, 2, 'a'), L(2.02, 1, 'b')]).map((c) => [c.t0, c.t1, c.row ?? 0]), [[0, 2.02, 0], [2.02, 3.32, 0]]);
  // an answer on the last breath of the line before it (0.3 s): still one row, never two captions at once
  assert.deepEqual(lineCaptions([L(0, 2, 'a'), L(1.7, 1, 'b')]).map((c) => [c.t0, c.t1, c.row ?? 0]), [[0, 1.7, 0], [1.7, 3, 0]]);
  // a line over a line (a scream while the other still talks for a second): the second row, the first stays
  assert.deepEqual(lineCaptions([L(0, 2, 'a'), L(1, 0.6, 'b')]).map((c) => [c.t0, c.t1, c.row ?? 0]), [[0, 2.3, 0], [1, 1.9, 1]]);
  // a title of a shot at the bottom takes the place of the words; the answer window can be set
  assert.deepEqual(lineCaptions([L(0, 2, 'a')], [{ t0: 1.5 }]).map((c) => [c.t0, c.t1]), [[0, 1.5]]);
  assert.deepEqual(lineCaptions([L(0, 2, 'a'), L(1.7, 1, 'b')], [], { answer: 0.1 }).map((c) => c.row ?? 0), [0, 1]);
});

test('a track is not played round and does not fall silent inside its piece (the film of 20 Nov 2026 at 3:07)', () => {
  // «Scheming Weasel faster»: 89.13 s of file, the music itself ends at 85.93 s
  const sound = (file: string) => (file === 'weasel' ? { seconds: 89.13, quiet: [[85.93, 89.13]] as [number, number][] } : { seconds: 300, quiet: [] });
  // as it was: the piece from 102.57 to 192.47 asks for 90.9 s of the track: the track starts again, and 3.2 s of its tail are silent
  const was = musicGaps([{ t: 12.6, file: 'monkeys', from: 2 }, { t: 102.57, file: 'weasel', from: 1 }, { t: 192.47, file: 'snitch', from: 2 }], 343, sound);
  assert.deepEqual(was.map((x) => x.kind), ['loop', 'quiet']);
  assert.ok(Math.abs(was[0].at - 190.7) < 0.01 && Math.abs(was[1].at - 187.5) < 0.01);
  // as it is: the next track comes in at the cut of 190.67, nothing is played round; the track's silent tail stays (a gap a plan accepts with its reason)
  const now = musicGaps([{ t: 12.6, file: 'monkeys', from: 2 }, { t: 102.57, file: 'weasel', from: 1 }, { t: 190.67, file: 'snitch', from: 2 }], 343, sound);
  assert.deepEqual(now.map((x) => [x.kind, Number(x.at.toFixed(1))]), [['quiet', 187.5]]);
  // a silence named by the script is not a gap; a short pause of a piece neither
  assert.deepEqual(musicGaps([{ t: 0, file: 'a' }, { t: 50, file: null }, { t: 52, file: 'b' }], 100, () => ({ seconds: 300, quiet: [[20, 20.6]] })), []);
});
