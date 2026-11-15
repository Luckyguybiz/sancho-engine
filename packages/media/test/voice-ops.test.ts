// The operations of the voice step on a small episode with a stub voice: state, record within a budget, retake, pace,
// check, approve, and what each refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { StubVoice, type VoiceMap } from '../src/voice.ts';
import { voiceState, voiceRecord, voiceRetake, voicePace, voicePaceInThread, voiceCheck, voiceApprove, voiceJournal, earCheck, VOICE_DIR } from '../src/voice-ops.ts';
import { systemTools } from '../src/tools.ts';

const LINES = ['Mom yelled at the bus.', 'Then she shrank, fast.', 'I put her in my pocket.', 'She kept on yelling.', 'Nobody heard a thing.', 'Dad looked for her all day.', 'I said nothing.', 'She was mad for a week.'];

function episode(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-ops-'));
  const locked = `# test · locked v1\n\n${LINES.map((l, i) => `${i + 1}. ${l}`).join('\n')}\n`;
  fs.writeFileSync(path.join(dir, 'script-locked-v1.md'), locked);
  fs.writeFileSync(path.join(dir, 'script-locked-v1.sha256'), `${crypto.createHash('sha256').update(locked).digest('hex')}  script-locked-v1.md\n`);
  fs.writeFileSync(path.join(dir, 'script.json'), JSON.stringify({ phrases: LINES.map((text, i) => ({ n: i + 1, text })) }));
  fs.mkdirSync(path.join(dir, 'engine'));
  fs.writeFileSync(path.join(dir, 'engine', 'voice-tags.json'), JSON.stringify({ 4: { before: 'yelling.', tag: '[shouting]' } }));
  return dir;
}
const hasFfmpeg = systemTools().has('ffmpeg');

test('the voice step by its operations: record within the budget, pace, check, approve; a retake makes the track stale', { skip: !hasFfmpeg && 'нет ffmpeg' }, async () => {
  const dir = episode();
  try {
    const s0 = await voiceState(dir, { keys: { get: async () => null } });
    assert.equal(s0.step, 'none'); assert.equal(s0.next, 'записать'); assert.equal(s0.key, false);
    assert.deepEqual(s0.findings, []);
    assert.ok(s0.blocks.length >= 2 && s0.chars.todo === s0.chars.all && s0.chars.all > 100);
    assert.ok(s0.blocks.some((b) => b.text.includes('[shouting] yelling.')));

    // a budget smaller than the text: nothing is sent at all
    const stub = new StubVoice();
    const poor = await voiceRecord(dir, { provider: stub, budget: s0.chars.all - 1, by: 'тест' });
    assert.match(poor.stopped ?? '', /предел/);
    assert.equal(stub.calls.length, 0);
    assert.equal((await voiceState(dir)).step, 'none');

    const rec = await voiceRecord(dir, { provider: stub, budget: s0.chars.all + 200, by: 'тест' });
    assert.deepEqual(rec.generated, s0.blocks.map((b) => b.name));
    assert.equal(rec.spend.total, s0.chars.all);
    assert.equal(stub.calls.length, s0.blocks.length);
    const s1 = await voiceState(dir);
    assert.equal(s1.step, 'recorded'); assert.equal(s1.chars.todo, 0); assert.equal(s1.spend.total, s0.chars.all);
    // recorded blocks are not asked for again
    assert.deepEqual((await voiceRecord(dir, { provider: stub, by: 'тест' })).generated, []);
    assert.equal(stub.calls.length, s0.blocks.length);
    await assert.rejects(voiceApprove(dir, { by: 'тест' }), /выровнять темп/);

    // in a thread of its own (the window calls it so), then again in this one: the same track
    const pt = await voicePaceInThread(dir, { by: 'тест' });
    const p = voicePace(dir, { by: 'тест' });
    assert.equal(p.words, LINES.join(' ').split(' ').length);
    assert.equal(pt.pacedS, p.pacedS);
    const s2 = await voiceState(dir);
    assert.equal(s2.step, 'paced'); assert.equal(s2.lines.length, LINES.length);
    assert.equal(s2.lines[3].text, 'She kept on yelling.'); // the delivery tag is not a word
    assert.ok(fs.existsSync(path.join(dir, s2.track!.file)));
    await assert.rejects(voiceApprove(dir, { by: 'тест' }), /сверить слова/);

    // a recogniser that hears the words of the map; then one that hears a wrong word
    const map = JSON.parse(fs.readFileSync(path.join(dir, VOICE_DIR, 'paced', 'voice-map-paced.json'), 'utf8')) as VoiceMap;
    const heard = map.lines.flatMap((l) => l.words.map((w) => ({ word: w.word, start: w.start, end: w.end })));
    const wrong = voiceCheck(dir, { by: 'тест', recognizer: () => ({ model: 'fake', engine: 'whisper.cpp', words: heard.map((w, i) => (i === 2 ? { ...w, word: 'whispered' } : w)) }) });
    assert.equal(wrong.mismatches.length, 1); assert.equal(wrong.mismatches[0].line, 1); assert.equal(wrong.mismatches[0].block, 'A');
    const ok = voiceCheck(dir, { by: 'тест', recognizer: () => ({ model: 'fake', engine: 'whisper.cpp', words: heard }) });
    assert.equal(ok.wer, 0);
    assert.equal((await voiceState(dir)).step, 'checked');
    await assert.rejects(voiceApprove(dir, { by: ' ' }), /кто/);
    // what an ear would catch: every block's level, no cut word, no click, the longest pauses
    const ear = earCheck(dir);
    assert.equal(ear.blocks.length, s0.blocks.length); assert.deepEqual(ear.joins, []); assert.ok(ear.longest.length >= 1);
    const a = await voiceApprove(dir, { by: 'координатор', basis: 'сверка слов и ворота; на слух не прослушан' });
    assert.equal(a.basis, 'сверка слов и ворота; на слух не прослушан');
    assert.equal(a.by, 'координатор');
    const s3 = await voiceState(dir);
    assert.equal(s3.step, 'approved'); assert.equal(s3.approved?.by, 'координатор'); assert.match(s3.approved?.basis ?? '', /не прослушан/);
    assert.ok(s3.ear && s3.ear.joins.length === 0);
    const rep = JSON.parse(fs.readFileSync(path.join(dir, VOICE_DIR, 'VOICE-REPORT.json'), 'utf8'));
    assert.equal(rep.voice.settings.stability, 0.5); assert.equal(rep.voice.settings.speed, 1); assert.equal(rep.approved.by, 'координатор');

    // a retake: the old take is kept aside, the track is stale, the approval is gone
    await new Promise((r) => setTimeout(r, 20));
    const rt = await voiceRetake(dir, ['A'], { provider: stub, by: 'тест' });
    assert.deepEqual(rt.generated, ['A']);
    const s4 = await voiceState(dir);
    assert.equal(s4.step, 'recorded'); assert.equal(s4.approved, null); assert.equal(s4.blocks[0].attempts, 2); assert.equal(s4.spend.retakes, 1);
    await assert.rejects(voiceRetake(dir, ['ZZ'], { provider: stub }), /нет в плане/);
    // a folder copied without its takes: the track is there, recording again would spend characters, and it says so
    fs.rmSync(path.join(dir, VOICE_DIR, 'audio', 'voice', 'raw'), { recursive: true, force: true });
    const orphan = await voiceState(dir);
    assert.equal(orphan.step, 'orphan'); assert.match(orphan.next, new RegExp(`потратит ${orphan.chars.all} символов`));
    assert.ok(orphan.track && !orphan.track.fresh && orphan.lines.length === LINES.length);
    assert.deepEqual(voiceJournal(dir).map((j) => j.op), ['записать', 'записать', 'записать', 'выровнять темп', 'выровнять темп', 'сверить слова', 'сверить слова', 'утвердить', 'повторить блок']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('3.1 before the voice: a script changed after its approval, or one that is not approved, records nothing', async () => {
  const dir = episode();
  try {
    fs.appendFileSync(path.join(dir, 'script-locked-v1.md'), '9. One more line.\n');
    await assert.rejects(voiceState(dir), /sha256/);
    await assert.rejects(voiceRecord(dir, { provider: new StubVoice() }), /sha256/);
    fs.rmSync(path.join(dir, 'script-locked-v1.sha256'));
    await assert.rejects(voiceState(dir), /не утверждён/);
    fs.rmSync(path.join(dir, 'script-locked-v1.md'));
    await assert.rejects(voiceState(dir), /нет утверждённого текста/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
