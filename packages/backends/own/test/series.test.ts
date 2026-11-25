// A script as data and the store of a series (ADR 0012, decisions 40 and 41): the script is held to the standard before
// anything is staged; a plan takes its lines from the script and a line no shot has used is found; a series keeps its
// heroes, its episodes with their measures and the owner's remarks with the rules that catch them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ScriptReader, checkScript, scriptLines, type Script } from '../src/script.ts';
import { checkSeries, loadEpisodes, newEpisode, recordPart, remarksTable, seriesTable, type Series } from '../src/series.ts';

const line = (who: string, text: string) => ({ who, text });
const script = (o: Partial<Script> = {}): Script => ({
  id: 'ep', title: 'EP', version: 1, length: [50, 80], speakers: { A: 'a', B: 'b' },
  acts: [{ id: 'hook', title: 'Хук', from: 0, to: 10, hook: true }, { id: '1', title: 'Первый', from: 10, to: 40, cliff: 'дверь трещит' }, { id: '2', title: 'Второй', from: 40, to: 60 }],
  scenes: [{ id: 'hook', title: 'Хук', act: 'hook', seconds: 10 }, { id: '1-1', title: 'Кухня', act: '1', seconds: 30 }, { id: '2-1', title: 'Двор', act: '2', seconds: 20 }],
  steps: [
    { id: '0.1', seconds: 10, scene: 'hook', action: 'крик', lines: [line('A', 'Help me now, somebody help me, please, I do not want this at all!')] },
    { id: '1.1', seconds: 15, scene: '1-1', action: 'торт', plant: 'cake', lines: [line('A', 'A cake for my brother, he will love it so much, three layers and cream!'), line('B', 'Just one bite, nobody will know, I promise.')] },
    { id: '1.2', seconds: 15, scene: '1-1', action: 'погоня', lines: [line('A', 'Come back here right now, that cake is not for you, you little thief!'), line('B', 'Run, run, run, run!')] },
    { id: '2.1', seconds: 20, scene: '2-1', action: 'ответ', answer: 'cake', lines: [line('B', 'I am sorry, here is the last slice, take it, it is for you, really.'), line('A', 'For me? Nobody ever gave me anything, thank you, thank you so much!')] },
  ],
  music: [{ t: 0, track: 'Polka' }, { t: 10, track: 'Carefree' }], ...o,
});

test('a script holds the standard: the words a minute, a voice in every step, the hook, the cliffs, the scenes, what is planted', () => {
  const ok = checkScript(script());
  assert.deepEqual(ok.misses, [], 'плотный сценарий с хуком, обрывом и ответом на посев проходит');
  assert.ok(ok.measured.find((m) => m.id === 'wpm')!.ok);
  const s = script();
  s.steps[1].lines = []; s.steps[2].lines = [line('A', 'Hm.')]; s.steps[3].answer = undefined; s.acts[1].cliff = undefined; s.acts[0].to = 20; s.scenes[1].seconds = 50; s.steps[2].lines.push(line('C', 'Who?'));
  const bad = checkScript(s).misses.join('\n');
  for (const key of ['wpm:', 'script voice: шаг 1.1', 'script hook:', 'script cliff: у акта «Первый»', 'script scene: сцена «Кухня» длится 50', 'посев «cake» остался без ответа', 'говорит «C»']) assert.ok(bad.includes(key), `найдено «${key}»\n${bad}`);
  // a silence on purpose is named by the step itself
  const quiet = script();
  quiet.steps[2].lines = []; quiet.steps[2].silence = 'сердце замирает';
  assert.ok(!checkScript(quiet).misses.some((m) => m.startsWith('script voice')));
});

test('the lines of a plan come from the script by the step; a line no shot has used is found, a line is not used twice', () => {
  const r = new ScriptReader(script());
  assert.deepEqual(r.say('1.1', 1, { over: 0.4 }), { who: 'B', text: 'Just one bite, nobody will know, I promise.', over: 0.4 });
  assert.throws(() => r.say('1.1', 1), /уже стоит в плане/);
  assert.throws(() => r.say('1.1', 5), /нет реплики 5/);
  assert.throws(() => r.say('9.9', 0), /нет шага/);
  assert.deepEqual(r.unused({ act: '1' }).map((x) => x.split(' ')[0]), ['1.1#0', '1.2#0', '1.2#1']);
  assert.equal(scriptLines(script(), '1').length, 4);
  assert.equal(scriptLines(script()).length, 7);
});

test('the store of a series: an episode from the template, its measures in the registry, one table, the remarks with their rules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-series-'));
  try {
    const series: Series = { id: 's', title: 'S', format: { width: 1920, height: 1080, fps: 30 }, places: {}, captions: {}, sounds: {}, music: [], stage: { rules: true },
      heroes: { A: { role: 'a', color: '#ff0000', gestures: 'calm', voice: { id: 'v', model: 'm', stability: 0.5, similarity: 0.75 } }, B: { role: 'b', color: 'red', gestures: 'dancing' } } };
    fs.writeFileSync(path.join(dir, 'series.json'), JSON.stringify(series));
    fs.writeFileSync(path.join(dir, 'remarks.json'), JSON.stringify([{ date: '2026-11-20', who: 'N', about: 'акт 1', words: 'не хватает движений', rules: ['still', 'frozen'] }, { date: '2026-11-21', who: 'N', about: 'акт 2', words: 'скучно', rules: ['fun'] }, { date: '2026-11-22', who: 'N', about: 'акт 2', words: 'ещё что-то', rules: [] }]));
    const gaps = checkSeries(dir).join('\n');
    for (const key of ['герой B: манеры жестов «dancing» нет', 'герой B: нет голоса', 'герой B: цвет слов', 'правила «fun» в стандарте нет', 'ни одно правило стандарта его не ловит']) assert.ok(gaps.includes(key), `найдено «${key}»\n${gaps}`);
    assert.ok(!gaps.includes('герой A'));
    // an episode from the template: the words of the template are filled, the script has the speakers of the series
    fs.mkdirSync(path.join(dir, 'template'));
    fs.writeFileSync(path.join(dir, 'template', 'README.md'), '# {{title}} ({{id}}), серия {{series}}, создан {{date}}\n');
    const e = newEpisode(dir, 'episode-02', 'SECOND', { date: '2026-11-21' });
    assert.equal(fs.readFileSync(path.join(e.folder, 'README.md'), 'utf8'), `# SECOND (episode-02), серия ${path.resolve(dir)}, создан 2026-11-21\n`);
    assert.deepEqual((JSON.parse(fs.readFileSync(path.join(e.folder, 'script.json'), 'utf8')) as Script).speakers, { A: 'a', B: 'b' });
    assert.throws(() => newEpisode(dir, 'episode-02', 'AGAIN', { date: '2026-11-21' }), /уже есть/);
    assert.throws(() => newEpisode(dir, 'Эпизод 3', 'X', { date: '2026-11-21' }), /строчные латинские/);
    // the measures of a part: the last replace the ones before; the table has a column for every part
    recordPart(dir, 'episode-02', { id: 'act-1', date: '2026-11-21', measured: [{ id: 'wpm', value: '48', ok: false }] });
    recordPart(dir, 'episode-02', { id: 'act-1', date: '2026-11-22', measured: [{ id: 'wpm', value: '96', ok: true }, { id: 'faces', value: '30%', ok: true }] }, { status: 'акт 1 готов' });
    assert.deepEqual(loadEpisodes(dir)[0].parts.map((p) => p.date), ['2026-11-22']);
    assert.equal(loadEpisodes(dir)[0].status, 'акт 1 готов');
    const t = seriesTable(dir);
    assert.match(t, /\| Мерка \| Норма \| Референс \| episode-02 · act-1 \|/);
    assert.match(t, /\| слов в минуту по ролику \| от 55 \| 54-64 \| 96 \|/);
    assert.match(remarksTable(dir), /«не хватает движений» \| актёр в кадре неподвижен; актёр в кадре неподвижен подряд \|/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a place of a series is finished when the sheet of its walk lies by it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'series-tour-'));
  try {
    fs.mkdirSync(path.join(dir, 'world'));
    for (const f of ['a.json', 'b.json', 'c.json']) fs.writeFileSync(path.join(dir, 'world', f), '{}');
    fs.writeFileSync(path.join(dir, 'tour-a.jpg'), 'x');
    const series = { id: 's', title: 'S', format: { width: 1920, height: 1080, fps: 30 }, heroes: {}, captions: {}, sounds: {}, music: [], stage: {},
      places: { a: { file: 'a.json', note: '', tour: 'tour-a.jpg' }, b: { file: 'b.json', note: '', legacy: true }, c: { file: 'c.json', note: '' }, d: { file: 'a.json', note: '', tour: 'no.jpg' } } };
    fs.writeFileSync(path.join(dir, 'series.json'), JSON.stringify(series));
    const gaps = checkSeries(dir);
    assert.deepEqual(gaps.filter((g) => /обхода/.test(g)).map((g) => g.split(':')[0]), ['место c', 'место d']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
