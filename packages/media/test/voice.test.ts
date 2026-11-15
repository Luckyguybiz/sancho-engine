// Voice: the provider interface, gate 3.1 before any request, the take cache key of the old tool, the assembly of lines
// and words from takes, pauses like the references and gate 3.2, whisper.cpp output to words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleVoice, assertSpeed, ElevenLabs, generateTakes, StubVoice, takeKey, voicePlan, prepareVoice, linesOf, lineCutFaults, withBudget, CHANNEL_VOICE, PLAN_DEFAULTS, type VoicePlan, type Take } from '../src/voice.ts';
import { VOICE_RULES, NEEDS_WORD } from '@sancho/gates';
import { pace, pauseGates, pauseStats, classify } from '../src/pace.ts';
import fs from 'node:fs';
import path from 'node:path';
import { vendorDir } from '@sancho/platform';
import { recognize, recognizerId, wordsFromWhisperJson } from '../src/asr.ts';
import os from 'node:os';
import { systemTools } from '../src/tools.ts';
import { SR } from '../src/audio.ts';

const plan = (over: Partial<VoicePlan> = {}): VoicePlan => ({
  ...PLAN_DEFAULTS, voice_id: 'rmPNNPiTz4z56MDYZdCO', model: 'eleven_v4', settings: { stability: 0.38, similarity_boost: 0.75, speed: 1.0 },
  blocks: { A: { lines: [1, 2], tag: '[fast-paced, energetic storyteller] ' }, B: { lines: [3], tag: '[fast-paced, energetic storyteller] ' } }, ...over,
});
const texts = { 1: 'Mom yelled.', 2: 'Then she shrank, fast.', 3: 'The end.' };
const script = { phrases: [{ n: 1, text: 'Mom yelled.' }, { n: 2, text: 'Then she shrank, fast.' }, { n: 3, text: 'The end.' }] };
const rules = { voiceId: 'rmPNNPiTz4z56MDYZdCO', stability: 0.38, similarity: 0.75, speed: 1 };

test('C1: one voice config: an episode without settings gets the channel rule; a departure (granny-loud 0.38) waits for the word', async () => {
  assert.equal(CHANNEL_VOICE.voiceId, VOICE_RULES.voiceId);
  assert.equal(CHANNEL_VOICE.similarity, VOICE_RULES.similarity);
  assert.equal(CHANNEL_VOICE.stability, VOICE_RULES.stability);
  assert.equal(VOICE_RULES.stability, 0.5); // Nikita's decision (project CLAUDE.md), the coordinator 14 Nov evening
  assert.deepEqual(voicePlan({ blocks: {} }).settings, { stability: VOICE_RULES.stability, similarity_boost: VOICE_RULES.similarity, speed: 1 });
  assert.equal(voicePlan({ blocks: {}, settings: { stability: 0.38, similarity_boost: 0.75, speed: 1 } }).settings.stability, 0.38);
  const stub = new StubVoice();
  // granny-loud: 0.38, no word yet: a warning that waits for Nikita's word; a draft may be voiced
  const a = await generateTakes(stub, { plan: plan(), texts, lang: 'en', script, have: () => false, save: () => {} });
  assert.deepEqual(a.findings.map((f) => [f.gate, f.severity]), [[NEEDS_WORD, 'warning']]);
  assert.equal(stub.calls.length, 2);
  // the take settings differ from what the episode document declares: an error, nothing is spent
  const b = await generateTakes(new StubVoice(), { plan: plan(), texts, lang: 'en', script, have: () => false, save: () => {}, episodeVoice: { stability: 0.5, similarity_boost: 0.75, speed: 1 } });
  assert.ok(b.findings.some((f) => f.severity === 'error' && f.requirement === '3.1'));
  assert.deepEqual(b.generated, []);
  // the word written in the episode: a note
  const c = await generateTakes(new StubVoice(), { plan: plan(), texts, lang: 'en', script, have: () => false, save: () => {}, episodeVoice: { stability: 0.38, similarity_boost: 0.75, speed: 1 }, word: true });
  assert.deepEqual(c.findings.map((f) => f.severity), ['info']);
});

test('voice plan from the locked script: sha256 checked, tags only in brackets before an exact word, blocks of whole sentences', async () => {
  const crypto = await import('node:crypto');
  const md = Buffer.from(['# script', '1. Mom yelled at the bus.', '2. Then she shrank, fast, into a tiny version of herself.', '3. Nobody heard her.', '4. Help.', '5. The end of it all came quickly for everyone.'].join('\n'));
  const sha = crypto.createHash('sha256').update(md).digest('hex');
  assert.throws(() => prepareVoice(md, 'f'.repeat(64)), /sha256/);
  const r = prepareVoice(md, `${sha}  script-locked-v1.md`, {}, { 4: { before: 'Help.', tag: '[whispers]' } });
  assert.equal(r.texts[4], '[whispers] Help.');
  assert.equal(r.lines[4], 'Help.');
  assert.deepEqual(Object.values(r.plan.blocks).map((b) => b.lines), [[1, 2], [3, 4, 5]]); // 16 words end a block on a full stop
  assert.equal(r.plan.settings.speed, 1);
  assert.throws(() => prepareVoice(md, sha, {}, { 4: { before: 'Nope', tag: '[whispers]' } }), /нет слова/);
  assert.throws(() => prepareVoice(md, sha, {}, { 4: { before: 'Help.', tag: '[very quiet]' } }), /одно слово/);
});

test('the take key is the old voice.py block_key (granny-loud block A is raw/en-A-ah6dcfeb63)', () => {
  const p = plan({ blocks: { A: { lines: [1], tag: '' } } });
  assert.equal(takeKey(p, 'en', '[fast-paced, energetic storyteller] In this world, the louder you are, the bigger you get. Officer Duke never stops yelling.'), 'h6dcfeb63');
});

test('3.1 before any request: a text that is not the locked script spends nothing; cached blocks are not generated again', async () => {
  const stub = new StubVoice();
  const bad = await generateTakes(stub, { plan: plan(), texts: { ...texts, 2: 'Then she grew, fast.' }, lang: 'en', script, have: () => false, save: () => {}, rules });
  assert.ok(bad.findings.some((f) => f.requirement === '3.1' && f.severity === 'error'));
  assert.equal(stub.calls.length, 0);
  const saved: string[] = [];
  const ok = await generateTakes(stub, { plan: plan(), texts, lang: 'en', script, have: (n) => n === 'B', save: (n) => saved.push(n), rules });
  assert.deepEqual(ok.generated, ['A']); assert.deepEqual(ok.cached, ['B']); assert.deepEqual(saved, ['A']);
  assert.equal(stub.calls.length, 1);
  assert.equal(stub.calls[0].text, '[fast-paced, energetic storyteller] Mom yelled. Then she shrank, fast.');
});

test('C2: speed is 1.0 by code; a plan with another speed is stopped by 3.1 and the provider refuses it', async () => {
  assert.throws(() => assertSpeed({ speed: 1.5 }), /не ускоряется/);
  const stub = new StubVoice();
  const r = await generateTakes(stub, { plan: plan({ settings: { stability: 0.38, similarity_boost: 0.75, speed: 1.5 } }), texts, lang: 'en', script, have: () => false, save: () => {}, rules });
  assert.ok(r.findings.some((f) => f.requirement === '3.1' && f.text.includes('скорость')));
  assert.equal(stub.calls.length, 0);
  let fetched = 0;
  const el = new ElevenLabs({ get: async () => 'k' }, (async () => { fetched++; throw new Error('no network in tests'); }) as unknown as typeof fetch);
  await assert.rejects(el.generate('x', { voiceId: 'v', model: 'm', stability: 0.38, similarity: 0.75, speed: 1.5 as 1 }), /не ускоряется/);
  assert.equal(fetched, 0);
});

test('the key never leaves the key store: a missing key stops before any request', async () => {
  let fetched = 0;
  const el = new ElevenLabs({ get: async () => null }, (async () => { fetched++; return new Response('{}'); }) as unknown as typeof fetch);
  await assert.rejects(el.remaining(), /нет ключа/);
  assert.equal(fetched, 0);
});

test('assembly: lines in order, 0.19 s between lines of one speaker, words inside their lines, delivery tags not spoken', async () => {
  const stub = new StubVoice();
  const p = plan({ blocks: { A: { lines: [1, 2], tag: '[fast-paced, energetic storyteller] ' }, B: { lines: [3], tag: '' } } });
  const tx = { 1: 'Mom yelled.', 2: 'Then she [whispers] shrank, fast.', 3: 'The end.' };
  const takes: Record<string, { take: Take; meta: { ids: number[]; tag: string }; src: string }> = {};
  for (const n of ['A', 'B']) {
    const b = p.blocks[n];
    takes[n] = { take: await stub.generate(b.tag + b.lines.map((i) => tx[i as 1 | 2 | 3]).join(' '), { voiceId: 'v', model: 'm', stability: 0.38, similarity: 0.75, speed: 1 }), meta: { ids: b.lines, tag: b.tag }, src: n };
  }
  const r = assembleVoice(p, tx, takes);
  assert.deepEqual(r.map.lines.map((l) => l.id), [1, 2, 3]);
  assert.deepEqual(r.map.lines.flatMap((l) => l.words.map((w) => w.word)), ['Mom', 'yelled.', 'Then', 'she', 'shrank,', 'fast.', 'The', 'end.']);
  for (const l of r.map.lines) for (const w of l.words) assert.ok(w.start >= l.start - 1e-9 && w.end <= l.end + 1e-9 && w.end > w.start);
  const gap = r.map.lines[1].start - r.map.lines[0].end;
  assert.ok(gap > 0.1 && gap < 0.4, `gap ${gap}`);
  assert.equal(r.map.speedup, 1);
  assert.ok(Math.abs(r.voice.ch[0].length / SR - r.map.duration) < 1e-3);
});

// a voice of tones (words) and silences (pauses) at 48 and 16 kHz
function toneVoice(words: { start: number; end: number }[], dur: number, rate: number): Float32Array {
  const x = new Float32Array(Math.round(dur * rate));
  for (const w of words) for (let i = Math.round(w.start * rate); i < Math.round(w.end * rate); i++) x[i] = 0.3 * Math.sin((2 * Math.PI * 300 * i) / rate) + 0.1 * Math.sin((2 * Math.PI * 1300 * i) / rate);
  return x;
}

test('C4: a 1.2 s pause between sentences is shortened from its middle; the words themselves are untouched; 3.2 sees it', () => {
  const ws = [{ word: 'Mom', start: 0.1, end: 0.5 }, { word: 'yelled.', start: 0.6, end: 1.1 }, { word: 'Then', start: 2.3, end: 2.7 }, { word: 'stop.', start: 2.8, end: 3.3 }];
  const map = { language: 'en', version: 't', model: 'm', speedup: 1 as const, duration: 3.8, words_total: 4, words_per_sec: 1, tail_s: 0.5, sample_rate: SR, lines: [{ id: 1, speaker: 'N', text: '', src: '', start: 0.1, end: 1.1, words: ws.slice(0, 2) }, { id: 2, speaker: 'N', text: '', src: '', start: 2.3, end: 3.3, words: ws.slice(2) }] };
  const x = toneVoice(ws, 3.8, SR), x16 = toneVoice(ws, 3.8, 16000);
  const before = pauseStats(ws, x16);
  assert.ok(before.silenceMaxMs > 1000);
  assert.ok(pauseGates(before).some((f) => f.requirement === '3.2' && f.severity === 'error'));
  const r = pace(x, x16, map);
  // the 100 ms pause inside the first line has no 40 ms of true silence away from the words: left as is
  assert.deepEqual(r.edits.map((e) => e.kind), ['before_last']);
  const cut = r.edits.find((e) => e.kind === 'before_last')!;
  assert.ok(cut.applied < -0.9 * SR, `cut ${cut.applied}`);
  const nw = r.map.lines.flatMap((l) => l.words);
  assert.ok(nw[2].start - nw[1].end < 0.3, `pause after ${nw[2].start - nw[1].end}`);
  // every word sample is the same after the edit (moved, not changed)
  for (const [k, w] of nw.entries()) {
    const a0 = Math.round(ws[k].start * SR) + 600, b0 = Math.round(nw[k].start * SR) + 600;
    for (let i = 0; i < 2000; i++) assert.ok(Math.abs(x[a0 + i] - r.voice[b0 + i]) < 1e-6, `word ${w.word} sample ${i}`);
  }
  assert.equal(r.map.speedup, 1);
});

test('pause kinds: sentence, comma, twist word, the last line', () => {
  const w = (s: string) => s.split(' ').map((word) => ({ word, start: 0, end: 0 }));
  assert.deepEqual(classify(w('Mom yelled, then. But no. End'), [1, 1, 1, 1, 1, 2]), ['inner', 'comma', 'twist', 'inner', 'before_last']);
  assert.deepEqual(classify(w('Go. Run.'), [1, 1]), ['sentence']);
});

test('whisper.cpp JSON: one word per segment with probability, or words from tokens', () => {
  const perWord = { transcription: [
    { text: ' In', offsets: { from: 0, to: 70 }, tokens: [{ text: '[_BEG_]', p: 1 }, { text: ' In', p: 0.98, offsets: { from: 0, to: 70 } }] },
    { text: ' this', offsets: { from: 110, to: 270 }, tokens: [{ text: ' this', p: 0.9, offsets: { from: 110, to: 270 } }] },
  ] };
  assert.deepEqual(wordsFromWhisperJson(perWord), [{ word: 'In', start: 0, end: 0.07, p: 0.98 }, { word: 'this', start: 0.11, end: 0.27, p: 0.9 }]);
  const tokens = { transcription: [{ text: ' They\'re loud.', offsets: { from: 0, to: 900 }, tokens: [
    { text: ' They', p: 0.9, offsets: { from: 0, to: 200 } }, { text: '\'re', p: 0.8, offsets: { from: 200, to: 300 } },
    { text: ' loud', p: 0.95, offsets: { from: 350, to: 700 } }, { text: '.', p: 0.99, offsets: { from: 700, to: 720 } }, { text: '[_TT_45]', p: 1, offsets: { from: 900, to: 900 } }] }] };
  assert.deepEqual(wordsFromWhisperJson(tokens), [{ word: 'They\'re', start: 0, end: 0.3, p: 0.8 }, { word: 'loud.', start: 0.35, end: 0.72, p: 0.95 }]);
});

test('whisper.cpp from the bundle hears the bundled sample word by word, times in order', { skip: (() => { const t = systemTools(); return t.has('whisper') && t.whisperModel && fs.existsSync(path.join(vendorDir(), 'samples', 'jfk.wav')) ? false : 'нет whisper.cpp, модели или образца'; })() }, () => {
  const r = recognize(systemTools(), path.join(vendorDir(), 'samples', 'jfk.wav'), { threads: 2 });
  const text = r.words.map((w) => w.word.toLowerCase().replace(/[^a-z]/g, '')).join(' ');
  assert.match(text, /ask not what your country can do for you/);
  assert.ok(r.words.length >= 20 && r.words.length <= 26, `words ${r.words.length}`);
  for (let i = 1; i < r.words.length; i++) assert.ok(r.words[i].start >= r.words[i - 1].start && r.words[i].end >= r.words[i].start, `word ${i}`);
  assert.ok(r.words.every((w) => w.p === undefined || (w.p > 0 && w.p <= 1)));
});

test('a word after a delivery tag starts where its tag starts: the time the service gives a tag is the word\'s (granny-loud 0.50, "[shouting] STOP!")', () => {
  // as block P came back: the shout sounds at 1.04-1.28 s, the tag is given 0.96-1.28 and the letters 1.36-1.44
  const text = 'she yelled, [shouting] STOP!', chars = [...text];
  const st: number[] = [], en: number[] = [];
  const put = (a: number, b: number, n: number) => { for (let i = 0; i < n; i++) { st.push(a + ((b - a) * i) / n); en.push(a + ((b - a) * (i + 1)) / n); } };
  put(0.1, 0.3, 4); put(0.3, 0.7, 8); put(0.96, 1.28, 10); put(1.28, 1.36, 1); put(1.36, 1.44, 4); put(1.44, 1.76, 1);
  assert.equal(st.length, chars.length);
  const pcm = new Float32Array(Math.round(1.8 * SR));
  for (const [a, b] of [[0.1, 0.7], [1.04, 1.28]]) for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) pcm[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / SR);
  const [line] = linesOf({ pcm, rate: SR, alignment: { characters: chars, character_start_times_seconds: st, character_end_times_seconds: en } }, { ids: [1], tag: '' }, { 1: text });
  assert.deepEqual(line.words.map((w) => w.word), ['she', 'yelled,', 'STOP!']);
  assert.ok(Math.abs(line.words[2].start - 0.96) < 1e-9, `STOP! starts ${line.words[2].start}`); // not 1.36, after the shout is over
  assert.ok(Math.abs(line.words[1].end - 0.65) < 1e-9, `yelled, ends ${line.words[1].end}`); // the comma's end, the space after it is no word
});

test('two lines are split in the silence between them when the service times the end of a sentence late (granny-loud "her.|Then")', () => {
  // line 1 sounds 0.1-1.0 s, silence 1.0-1.1, line 2 sounds 1.1-1.7; the service says line 1 ends at 1.3 and line 2
  // starts at 1.38: the quietest frame between those times is inside line 2
  const t1 = 'see her.', t2 = 'Then go.', text = `${t1} ${t2}`, chars = [...text];
  const st: number[] = [], en: number[] = [];
  const put = (a: number, b: number, n: number) => { for (let i = 0; i < n; i++) { st.push(a + ((b - a) * i) / n); en.push(a + ((b - a) * (i + 1)) / n); } };
  put(0.1, 1.3, 8); put(1.3, 1.38, 1); put(1.38, 1.7, 8);
  const tone = (pcm: Float32Array, a: number, b: number, f: number) => { for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) pcm[i] = 0.3 * Math.sin((2 * Math.PI * f * i) / SR); };
  const pcm = new Float32Array(Math.round(1.9 * SR));
  tone(pcm, 0.1, 1.0, 220); tone(pcm, 1.1, 1.7, 330);
  const take: Take = { pcm, rate: SR, alignment: { characters: chars, character_start_times_seconds: st, character_end_times_seconds: en } };
  const lines = linesOf(take, { ids: [1, 2], tag: '' }, { 1: t1, 2: t2 });
  const cut = lines[0].y.length / SR;
  assert.ok(cut > 1.0 && cut < 1.1, `split at ${cut}`);
  assert.deepEqual(lineCutFaults(take, { ids: [1, 2], tag: '' }, { 1: t1, 2: t2 }).map((f) => [f.before, f.after]), [[1, 2]]);
  // spoken without a pause (no silence anywhere near): split where the service says, as before
  const fluent = new Float32Array(pcm.length);
  tone(fluent, 0.1, 1.7, 220);
  const fl = linesOf({ ...take, pcm: fluent }, { ids: [1, 2], tag: '' }, { 1: t1, 2: t2 });
  assert.ok(fl[0].y.length / SR >= 1.3 && fl[0].y.length / SR <= 1.39, `fluent split at ${fl[0].y.length / SR}`);
  assert.equal(lineCutFaults({ ...take, pcm: fluent }, { ids: [1, 2], tag: '' }, { 1: t1, 2: t2 }).length, 0);
});

test('the recogniser is known by content: another model under the same name, or another program, is another recogniser', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));
  try {
    const model = path.join(dir, 'ggml-small.bin'), prog = path.join(dir, 'whisper-cli');
    fs.writeFileSync(model, 'model one'); fs.writeFileSync(prog, 'program one');
    const tools = { ...systemTools(), has: () => true, whisperModel: model, programFile: () => prog };
    const a = recognizerId(tools)!;
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.equal(recognizerId(tools), a);
    assert.notEqual(recognizerId(tools, 'ru'), a);
    fs.writeFileSync(model, 'model two, the same name');
    const b = recognizerId(tools)!;
    assert.notEqual(b, a);
    fs.writeFileSync(prog, 'program two!');
    assert.notEqual(recognizerId(tools), b);
    assert.equal(recognizerId({ ...tools, whisperModel: null }), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a budget of characters: the request that would pass it is not sent, the blocks before it are kept', async () => {
  const stub = new StubVoice();
  let spent = 0;
  const p = plan(), a = '[fast-paced, energetic storyteller] Mom yelled. Then she shrank, fast.'.length;
  const saved: string[] = [];
  const run = generateTakes(withBudget(stub, a + 10, () => spent), { plan: p, texts, lang: 'en', script, have: () => false, save: (n, _k, _t, meta) => { saved.push(n); spent += meta.text.length; }, rules });
  await assert.rejects(run, /предел/);
  assert.deepEqual(saved, ['A']);      // block A fitted, block B would pass the limit
  assert.equal(stub.calls.length, 1); // and was never asked for
  assert.equal(spent, a);
});

test('3.2 by the sound: a word that ends softly is not a pause; a real pause of 0.9 s is an error', () => {
  // two words with loud cores; the first ends in a soft tail 20 dB under its core (an "s"), then 60 ms of silence
  const mk = (gap: number) => {
    const x = new Float32Array(Math.round((1.6 + gap) * 16000));
    const tone = (a: number, b: number, amp: number) => { for (let i = Math.round(a * 16000); i < Math.round(b * 16000); i++) x[i] = amp * Math.sin((2 * Math.PI * 300 * i) / 16000); };
    tone(0.1, 0.4, 0.3); tone(0.4, 0.84, 0.03); tone(0.9 + gap, 1.5 + gap, 0.3);
    return { x, words: [{ word: 'laters.', start: 0.1, end: 0.84 }, { word: 'Zero', start: 0.9 + gap, end: 1.5 + gap }] };
  };
  const soft = mk(0), s = pauseStats(soft.words, soft.x);
  assert.ok(s.silenceMaxMs >= 50 && s.silenceMaxMs <= 70, `silence ${s.silenceMaxMs}`);
  assert.ok(s.gapShare > 0.3, `the old figure counts the soft tail as a gap: ${s.gapShare}`);
  assert.ok(s.silenceShare < 0.06);
  assert.deepEqual(pauseGates(s), []);
  const long = mk(0.9), l = pauseStats(long.words, long.x);
  assert.ok(l.silenceMaxMs >= 940 && l.silenceMaxMs <= 980, `pause ${l.silenceMaxMs}`);
  assert.equal(l.longest[0].after, 'laters.');
  assert.ok(pauseGates(l).some((f) => f.severity === 'error' && f.requirement === '3.2'));
});
