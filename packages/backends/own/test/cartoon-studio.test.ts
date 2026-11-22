// Студия мультфильма (ADR 0013): сбор данных эпизода для просмотрщика. Серия и эпизод собраны во временной папке:
// акты подряд на одной раскладке, кадр просмотра к своему плану, строки постановки своего шага, таблица проверки,
// пути на экран только от папки проекта.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { episodeView, lensOf, parseCheck, seriesView, shotView, shownPath, stagingLines, stepAt, stillsOfAct } from '../tools/cartoon-studio.ts';

function project(): { root: string; series: string; ep: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-'));
  const series = path.join(root, 'series'), ep = path.join(root, 'episode-02'), voice = path.join(root, 'voice');
  fs.mkdirSync(series); fs.mkdirSync(voice);
  fs.writeFileSync(path.join(voice, 'a.wav'), 'RIFF');
  fs.writeFileSync(path.join(voice, 'a.json'), JSON.stringify({ seconds: 1.4 }));
  fs.writeFileSync(path.join(series, 'series.json'), JSON.stringify({
    id: 's', title: 'Серия', heroes: { JJ: { role: 'jj', color: '#ff5555', voice: { id: 'secret-voice-id', name: 'JJ VOICE', model: 'm', stability: 0.5, similarity: 0.75 } } },
    places: { castle: { file: 'castle.json', note: 'замок' } }, folders: { voice, sounds: path.join(root, 'sounds'), music: root },
  }));
  fs.writeFileSync(path.join(series, 'episodes.json'), JSON.stringify([{ id: 'episode-02', title: 'EP2', folder: ep, status: 'сценарий' }]));
  fs.mkdirSync(ep);
  fs.writeFileSync(path.join(ep, 'script.json'), JSON.stringify({ title: 'EP2', acts: [], steps: [{ id: '1.1', action: 'кухня', lines: [{ who: 'JJ', text: 'Hi!' }] }, { id: '2.1', action: 'замок', lines: [] }] }));
  const shot = (dur: number, rig?: string) => ({ dur, at: [0, 0, 0, 0], actors: { JJ: { place: [0, 0, 180], pose: 'rest' } }, cam: rig ? { on: 'JJ', rig } : { on: 'JJ', eye: [1.5, 2, 3], look: [0, 1, 0], fov: 40 }, fx: [{ type: 'dust', t: 0.2 }] });
  for (const [n, shots, step] of [[1, [shot(2, 'close'), shot(1)], '1.1'], [2, [shot(3)], '2.1']] as const) {
    const d = path.join(ep, `act-${n}`);
    fs.mkdirSync(path.join(d, 'stills'), { recursive: true });
    fs.writeFileSync(path.join(d, `plan-act-${n}.json`), JSON.stringify({
      id: `a${n}`, fps: 30, shots, _steps: [{ id: step, t: 0 }],
      lines: n === 1 ? [{ t: 0.1, who: 'JJ', text: 'Hi!', voice: path.join(voice, 'a.wav') }] : [],
      captions: [{ t0: 0, t1: 1, text: 'THAT MORNING', color: '#fff', at: 'top' }],
      audio: { music: [{ t: 0, file: path.join(root, 'Carefree.mp3') }], cues: [{ t: 0.5, file: path.join(root, 'sounds', 'random', 'pop.ogg') }] },
      accept: [{ gap: `ground JJ@step ${step}`, why: 'висит' }, { gap: 'ground JJ@step 9.9', why: 'чужой шаг' }],
    }));
    fs.writeFileSync(path.join(d, `make-act-${n}.mjs`), `const x = 1;\n// шаг ${step}: комментарий\nst.step('${step}')\n  .beat({ lens: 'point', eye: [1.50, 2.0, 3], look: [0, 1, 0] })\n  .beat({ lens: 'close' });\nst.step('9.9')\n  .beat({});\n`);
    fs.writeFileSync(path.join(d, `check-act-${n}.txt`), `план a${n}: пропусков нет\nстандарт: выполнен\n| Мерка | Норма | Референс | Эпизод | Выполнено |\n|---|---|---|---|---|\n| склеек в минуту | от 30 | 33 | 34 | да |\n| эффектов в минуту | справочно |  | 76 |  |\n`);
  }
  fs.writeFileSync(path.join(ep, 'act-1', 'stills', 't1_00.png'), '');
  fs.writeFileSync(path.join(ep, 'act-1', 'stills', 't2_50.png'), '');
  fs.writeFileSync(path.join(ep, 'act-1', 'stills', 't9_00.png'), '');
  return { root, series, ep };
}

test('the episode: acts follow each other on one timeline, lines last as long as their take, music, sounds, captions, steps', () => {
  const { series } = project();
  const e = episodeView(series, 'episode-02');
  assert.equal(e.seconds, 6);
  assert.deepEqual(e.timeline.shots.map((s) => [s.act, s.i, s.t, s.lens, s.step]), [[1, 1, 0, 'close', '1.1'], [1, 2, 2, 'point', '1.1'], [2, 1, 3, 'point', '2.1']]);
  assert.deepEqual(e.timeline.lines.map((l) => [l.t, l.dur, l.take]), [[0.1, 1.4, true]]);
  assert.deepEqual(e.timeline.music.map((m) => [m.t, m.title, !!m.cont]), [[0, 'Carefree', false], [3, 'Carefree', true]], 'трек через границу актов идёт дальше');
  assert.deepEqual(e.timeline.cues.map((c) => [c.t, c.name]), [[0.5, 'random/pop'], [3.5, 'random/pop']]);
  assert.deepEqual(e.timeline.fx.map((f) => f.t), [0.2, 2.2, 3.2]);
  assert.equal(e.timeline.captions[1].t0, 3);
  assert.equal(e.acts[0].shotsWithStill, 2);
  assert.equal(e.acts[0].check!.rows[0].ok, true);
  assert.equal(e.folder, 'episode-02', 'путь на экран от папки проекта');
});

test('a shot: its still, its record, the step of the script, its lines with the take, the staging lines of its step, the accepted gaps of the step', () => {
  const { series } = project();
  const v = shotView(series, 'episode-02', 1, 2);
  assert.equal(v.still, '/proj/episode-02/act-1/stills/t2_50.png');
  assert.equal(v.step, '1.1');
  assert.equal(v.scriptStep?.action, 'кухня');
  assert.deepEqual(v.lines, [], 'реплика первого плана не попадает во второй');
  assert.deepEqual(v.accept.map((a) => a.gap), ['ground JJ@step 1.1']);
  assert.ok(v.staging);
  assert.equal(v.staging!.file, 'episode-02/act-1/make-act-1.mjs');
  assert.equal(v.staging!.lines[0].text, '// шаг 1.1: комментарий', 'комментарий над шагом относится к нему');
  assert.deepEqual(v.staging!.lines.filter((l) => l.hit).map((l) => l.n), [4], 'строка с глазом объектива плана отмечена');
  assert.ok(!v.staging!.lines.some((l) => l.text.includes('9.9')), 'следующий шаг не входит');
  const first = shotView(series, 'episode-02', 1, 1);
  assert.equal(first.lines[0].voice, '/proj/voice/a.wav');
  assert.throws(() => shotView(series, 'episode-02', 1, 9), /нет плана 9/);
  assert.throws(() => shotView(series, 'episode-03', 1, 1), /нет эпизода episode-03/);
});

test('the series screen shows a voice by its name, never its key; no path of this machine', () => {
  const { series, root } = project();
  const s = seriesView(series, path.join(root, 'no-library'));
  const text = JSON.stringify(s);
  assert.ok(!text.includes('secret-voice-id'));
  assert.ok(!text.includes(root));
  assert.equal(s.heroes[0].skin, null, 'без библиотеки скина нет, и это видно');
  assert.equal(s.episodes[0].acts, 2);
});

test('the small pieces: check table, staging, steps, stills, lenses, paths', () => {
  const c = parseCheck('план x\n| Мерка | Норма | Референс | Эпизод | Выполнено |\n|---|---|---|---|---|\n| a | b | c | d | нет |\n');
  assert.deepEqual(c.head, ['план x']);
  assert.deepEqual(c.rows, [{ measure: 'a', norm: 'b', ref: 'c', value: 'd', ok: false }]);
  assert.equal(stagingLines('x', '1.1'), null);
  assert.equal(stepAt([{ id: '1', t: 0 }, { id: '2', t: 5 }], 4.99), '1');
  assert.equal(stepAt([{ id: '1', t: 0 }, { id: '2', t: 5 }], 4.9999999), '2', 'сумма длин планов с ошибкой округления не уводит в прежний шаг');
  assert.equal(stepAt([{ id: '1', t: 0 }, { id: '2', t: 5 }], 5), '2');
  assert.deepEqual(stillsOfAct(['t0_50.png', 't0_90.png', 'x.png'], [0, 1], [1, 1]), ['t0_50.png', null]);
  assert.equal(lensOf({ rig: 'face' }), 'face');
  assert.equal(lensOf({ eye: [1, 2, 3] }), 'point');
  assert.equal(shownPath('/a/b/c.txt', '/a'), 'b/c.txt');
  assert.equal(shownPath('/elsewhere/c.txt', '/a'), 'c.txt');
});
