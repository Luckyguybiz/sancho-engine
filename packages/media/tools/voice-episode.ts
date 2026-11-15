// The voice of an episode from its approved script, on own code (voice.ts, pace.ts, asr.ts):
//   node packages/media/tools/voice-episode.ts --episode <episode dir> --out <voice dir> --stage plan|gen|build|check|report
//     [--budget <characters>] [--retake Q,L] [--old <previous voice dir>]
// plan:  the blocks, the text as it would be sent, gate 3.1, the characters to spend, what the account has left.
//        Nothing is generated.
// gen:   the blocks that are not cached are generated (gate 3.1 first). Every saved take is written to spend.json; the
//        run stops before a request that would pass --budget. --retake moves the kept takes of the named blocks to
//        raw/attempt-N and generates them again.
// build: the voice track and word map from the takes, then the pauses (speed is never changed), gate 3.2.
// check: the paced track through the recogniser against the words of the map (3.6), the report, and with --old how far
//        the phrase boundaries moved against the previous take. report: the report again from the last check.
// The key is read from the system key store at the moment of a request and is never printed or written.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { keychainStore } from '@sancho/platform';
import { captionGates } from '@sancho/gates';
import { ElevenLabs, StubVoice, generateTakes, prepareVoice, assembleVoice, lineCutFaults, withBudget, takeKey, blockText, type Take, type VoicePlan, type VoiceProvider, type VoiceMap, type DeliveryTag } from '../src/voice.ts';
import { pace, pauseStats, pauseGates } from '../src/pace.ts';
import { recognize } from '../src/asr.ts';
import { readPcm16, resample, writeWav, SR } from '../src/audio.ts';
import { mediaTools } from '../src/tools.ts';

const argv = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const episode = opt('episode'), out = opt('out'), stage = opt('stage', 'plan')!;
if (!episode || !out) { console.error('нужны --episode (папка эпизода) и --out (папка голоса)'); process.exit(2); }
const budget = Number(opt('budget', '0'));
const retake = (opt('retake') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const oldDir = opt('old');
const LANG = 'en' as const;
const readJson = <T>(f: string): T => JSON.parse(fs.readFileSync(f, 'utf8')) as T;
const writeJson = (f: string, x: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(x, null, 1)}\n`); };

// ---------------------------------------------------------------- the plan from the approved script
const lockedFile = fs.readdirSync(episode).filter((f) => /^script-locked-v\d+\.md$/.test(f)).sort().pop();
if (!lockedFile) { console.error('нет утверждённого текста script-locked-v*.md: озвучку не запускать (3.1)'); process.exit(1); }
const lockedPath = path.join(episode, lockedFile);
const want = fs.readFileSync(lockedPath.replace(/\.md$/, '.sha256'), 'utf8');
const tagsFile = path.join(episode, 'engine', 'voice-tags.json');
const tags: Record<string, DeliveryTag> = fs.existsSync(tagsFile) ? readJson(tagsFile) : {};
const doc = readJson<{ phrases: { n: number; text: string }[]; voice_settings?: { stability?: number; similarity_boost?: number; speed?: number }; voice_word?: { by?: string } }>(path.join(episode, 'script.json'));
// the episode's own settings, when its document has them; otherwise the channel rule (voice.ts CHANNEL_VOICE)
const prepared = prepareVoice(fs.readFileSync(lockedPath), want, doc.voice_settings ? { settings: { stability: doc.voice_settings.stability!, similarity_boost: doc.voice_settings.similarity_boost!, speed: doc.voice_settings.speed ?? 1 } } : {}, tags);
const plan: VoicePlan = prepared.plan, texts = prepared.texts;
const names = Object.keys(plan.blocks);
const rawDir = path.join(out, 'audio', 'voice', 'raw');
const stem = (name: string) => `${LANG}-${name}-a${takeKey(plan, LANG, blockText(plan, texts, name))}`;
const have = (name: string) => fs.existsSync(path.join(rawDir, `${stem(name)}.pcm`)) && fs.existsSync(path.join(rawDir, `${stem(name)}.json`));

if (oldDir) {
  const old = readJson<VoicePlan>(path.join(oldDir, 'audio', 'voice-plan.json'));
  const same = JSON.stringify(Object.entries(old.blocks)) === JSON.stringify(Object.entries(plan.blocks)) && old.narrator_tag === plan.narrator_tag && old.voice_id === plan.voice_id && old.model === plan.model;
  if (!same) { console.error('блоки, теги, голос или модель не те, что в прежнем плане: стоп'); process.exit(1); }
  console.log(`план как прежний: ${names.length} блоков, те же строки и теги, голос ${plan.voice_id}, модель ${plan.model}`);
}

interface Spend { budget: number; total: number; sent: { at: string; block: string; chars: number; file: string }[] }
const spendFile = path.join(out, 'spend.json');
const spend = (): Spend => (fs.existsSync(spendFile) ? readJson<Spend>(spendFile) : { budget, total: 0, sent: [] });

const keys = { get: async (n: string) => keychainStore().get(n) };
const request = { plan, texts, lang: LANG, script: { phrases: doc.phrases }, episodeVoice: doc.voice_settings ?? null, word: !!doc.voice_word?.by };

if (stage === 'plan') {
  const stub = new StubVoice();
  const r = await generateTakes(stub, { ...request, have: (n) => have(n), save: () => {} });
  const all = names.reduce((s, n) => s + blockText(plan, texts, n).length, 0);
  console.log(`утверждённый текст ${lockedFile}, sha256 ${prepared.sha256.slice(0, 12)} сходится`);
  console.log(`голос ${plan.voice_id}, модель ${plan.model}, stability ${plan.settings.stability}, similarity ${plan.settings.similarity_boost}, скорость ${plan.settings.speed}`);
  console.log(`блоков ${names.length}, символов всего ${all}; в кэше ${r.cached.length}, записать ${r.generated.length} блоков, ${r.chars} символов`);
  for (const f of r.findings) console.log(`ворота ${f.requirement} ${f.severity}: ${f.text}`);
  if (!r.findings.length) console.log('ворота 3.1: без находок');
  const s = spend();
  console.log(`потрачено по этой папке ${s.total} символов, предел ${budget || s.budget || 'не задан'}`);
  const left = await new ElevenLabs(keys).remaining();
  console.log(`на счёте ElevenLabs осталось ${left.chars} символов${left.tier ? `, тариф ${left.tier}` : ''}`);
  process.exit(r.findings.some((f) => f.severity === 'error') ? 1 : 0);
}

if (stage === 'gen') {
  if (!(budget > 0)) { console.error('нужен --budget: предел символов на эту папку'); process.exit(2); }
  fs.mkdirSync(rawDir, { recursive: true });
  for (const n of retake) {
    if (!plan.blocks[n]) { console.error(`блока ${n} нет в плане`); process.exit(2); }
    if (!have(n)) continue;
    let k = 1;
    while (fs.existsSync(path.join(rawDir, `attempt-${k}`, `${stem(n)}.pcm`))) k++;
    fs.mkdirSync(path.join(rawDir, `attempt-${k}`), { recursive: true });
    for (const ext of ['pcm', 'json']) fs.renameSync(path.join(rawDir, `${stem(n)}.${ext}`), path.join(rawDir, `attempt-${k}`, `${stem(n)}.${ext}`));
    console.log(`блок ${n}: прежний дубль в raw/attempt-${k}`);
  }
  const base = new ElevenLabs(keys);
  // a request that fails for the network or the service is tried again; the budget is checked before every request
  const retrying: VoiceProvider = {
    name: base.name,
    remaining: () => base.remaining(),
    async generate(text, v, language) {
      for (let k = 0; ; k++) {
        try { return await base.generate(text, v, language); } catch (e) {
          const m = (e as Error).message, code = Number(/код (\d+)/.exec(m)?.[1] ?? 0);
          if (k >= 2 || (code && code !== 429 && code < 500)) throw e;
          await new Promise((r) => setTimeout(r, 4000 * (k + 1)));
        }
      }
    },
  };
  const provider = withBudget(retrying, budget, () => spend().total);
  const r = await generateTakes(provider, {
    ...request, have: (n) => have(n),
    save(name, _key, take, meta) {
      const b = Buffer.alloc(take.pcm.length * 2);
      for (let i = 0; i < take.pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(take.pcm[i] * 32768))), i * 2);
      fs.writeFileSync(path.join(rawDir, `${stem(name)}.pcm`), b);
      writeJson(path.join(rawDir, `${stem(name)}.json`), { text: meta.text, ids: meta.ids, tag: meta.tag, alignment: take.alignment, chars: meta.text.length });
      const s = spend();
      s.budget = budget; s.total += meta.text.length; s.sent.push({ at: new Date().toISOString(), block: name, chars: meta.text.length, file: `${stem(name)}.pcm` });
      writeJson(spendFile, s);
      console.log(`${LANG}-${name} ${meta.text.length} символов ${(take.pcm.length / take.rate).toFixed(2)} с`);
    },
  });
  for (const f of r.findings) console.log(`ворота ${f.requirement} ${f.severity}: ${f.text}`);
  if (r.findings.some((f) => f.severity === 'error')) { console.error('ворота 3.1 не пройдены: ничего не записано'); process.exit(1); }
  console.log(`записано блоков ${r.generated.length}, из кэша ${r.cached.length}, символов этим запуском ${r.chars}; всего по папке ${spend().total} из ${budget}`);
  process.exit(0);
}

// ---------------------------------------------------------------- build and check
const tools = mediaTools();
const mapFile = path.join(out, 'audio', 'voice-map-en.json'), pacedMap = path.join(out, 'paced', 'voice-map-paced.json'), pacedWav = path.join(out, 'paced', 'voice-paced.wav');
const blockOfLine = (id: number) => names.find((n) => plan.blocks[n].lines.includes(id)) ?? '?';

if (stage === 'build') {
  const takes: Record<string, { take: Take; meta: { ids: number[]; tag: string }; src: string }> = {};
  for (const n of names) {
    if (!have(n)) { console.error(`нет дубля блока ${n}: сначала --stage gen`); process.exit(1); }
    const meta = readJson<{ ids: number[]; tag: string; alignment: Take['alignment'] }>(path.join(rawDir, `${stem(n)}.json`));
    takes[n] = { take: { pcm: readPcm16(path.join(rawDir, `${stem(n)}.pcm`), SR).ch[0], rate: SR, alignment: meta.alignment }, meta: { ids: meta.ids, tag: meta.tag }, src: `raw/${LANG}-${n}` };
  }
  // the splits between lines that the service's late character times would have put into a word: moved to the silence
  const moved = names.flatMap((n) => lineCutFaults(takes[n].take, takes[n].meta, texts).map((f) => ({ ...f, block: n })));
  writeJson(path.join(out, 'line-cuts.json'), { boundaries: names.reduce((s2, n) => s2 + plan.blocks[n].lines.length - 1, 0), moved });
  for (const f of moved) console.log(`граница фраз ${f.before}|${f.after} (блок ${f.block}): времена сервиса ставили разрез в звук (${f.cutS} с, ${f.cutDb} дБ), разрез перенесён в тишину (${f.quietS} с, ${f.quietDb} дБ)`);
  if (!moved.length) console.log('границы фраз: перенесённых разрезов нет');
  const a = assembleVoice(plan, texts, takes);
  writeJson(path.join(out, 'audio', 'voice-plan.json'), plan);
  writeJson(mapFile, a.map);
  writeWav(path.join(out, 'audio', 'voice', 'voice-en.wav'), a.voice, 'pcm16');
  const x16 = resample(tools, a.voice, 16000).ch[0];
  const p = pace(a.voice.ch[0], x16, a.map);
  fs.mkdirSync(path.join(out, 'paced'), { recursive: true });
  writeWav(pacedWav, { rate: SR, ch: [p.voice] }, 'pcm16');
  writeJson(pacedMap, p.map);
  writeJson(path.join(out, 'paced', 'edit-map.json'), { rule: 'new = old + сумма applied_ms всех правок с t < old', edits: p.edits.map((e) => ({ t_old: e.t, delta_ms: Number(((e.applied / SR) * 1000).toFixed(3)) })) });
  writeJson(path.join(out, 'paced', 'report.json'), { edits: p.edits.map((e) => ({ i: e.i, kind: e.kind, after_word: e.after, t: e.t, s0: e.s0, s1: e.s1, was_ms: e.wasMs, target_ms: e.targetMs, delta: e.delta, applied_ms: Number(((e.applied / SR) * 1000).toFixed(3)) })), n: p.report.n, total_delta_ms: p.report.totalMs, old_duration_s: Number(p.report.oldS.toFixed(3)), new_duration_s: Number(p.report.newS.toFixed(3)), by_kind: p.report.byKind, words_unchanged: true });
  const words = (m: VoiceMap) => m.lines.flatMap((l) => l.words);
  const p16 = resample(tools, { rate: SR, ch: [p.voice] }, 16000).ch[0];
  const before = pauseStats(words(a.map), x16), after = pauseStats(words(p.map), p16);
  const gates = pauseGates(after);
  writeJson(path.join(out, 'pace-measure.json'), { assembled: before, paced: after, gates_3_2: gates });
  console.log(`собрано ${a.map.duration} с, после темпа ${p.map.duration} с (${p.report.n} правок пауз, ${p.report.totalMs} мс); слов ${a.map.words_total}`);
  console.log(`темп ${after.wpm} слов в минуту, тишина ${Math.round(after.silenceShare * 1000) / 10}%, самая долгая пауза ${after.silenceMaxMs} мс`);
  for (const f of gates) console.log(`ворота ${f.requirement} ${f.severity}: ${f.text}`);
  process.exit(0);
}

if (stage === 'check' || stage === 'report') {
  const map = readJson<VoiceMap>(pacedMap);
  const caps = map.lines.flatMap((l) => l.words.map((w) => ({ ...w, line: l.id }))).map((w, i) => ({ ...w, i }));
  let k = 1;
  while (fs.existsSync(path.join(out, `asr-${k}.json`))) k++;
  // report: the report again from the last recognition (the track has not changed), without the recogniser
  if (stage === 'report') { k--; if (k < 1) { console.error('нет сверки: сначала --stage check'); process.exit(1); } }
  const heard = stage === 'report' ? readJson<ReturnType<typeof recognize>>(path.join(out, `asr-${k}.json`)) : recognize(tools, pacedWav);
  writeJson(path.join(out, `asr-${k}.json`), heard);
  const g = captionGates(caps, heard.words);
  const mismatches = g.findings.filter((f) => f.t !== undefined).map((f) => { const w = caps.find((c) => c.start === f.t)!; return { t: f.t, line: w.line, block: blockOfLine(w.line), text: f.text }; });
  // the time of every word of the map against the time the recogniser heard it (its times are rough, about 0.15 s): a
  // word the service timed away from its sound stands out
  const late = g.aligned.map(([i, j]) => ({ w: caps[i], d: Number((caps[i].start - heard.words[j].start).toFixed(3)) })).filter((x) => Math.abs(x.d) > 0.3)
    .map((x) => ({ t: x.w.start, line: x.w.line, block: blockOfLine(x.w.line), word: x.w.word, map_minus_heard_s: x.d }));
  const check = { wer: Number(g.wer.toFixed(4)), words: caps.length, heard: heard.words.length, mismatches, blocks: [...new Set(mismatches.map((m) => m.block))], word_times_off: late };
  writeJson(path.join(out, `check-${k}.json`), check);
  console.log(`сверка ${k}: слов ${check.words}, услышано ${check.heard}, расхождение ${(check.wer * 100).toFixed(2)}%`);
  for (const m of mismatches) console.log(`  ${m.t} с, строка ${m.line}, блок ${m.block}: ${m.text}`);
  console.log(`время слов против распознавателя: дальше 0,3 с ${late.length}`);
  for (const m of late) console.log(`  ${m.t} с, строка ${m.line}, блок ${m.block}: «${m.word}» в карте ${m.map_minus_heard_s > 0 ? 'позже' : 'раньше'} на ${Math.abs(m.map_minus_heard_s)} с`);
  // the report (the pipeline reads voice.settings of it for gate 3.1)
  const pm = readJson<{ assembled: ReturnType<typeof pauseStats>; paced: ReturnType<typeof pauseStats>; gates_3_2: unknown[] }>(path.join(out, 'pace-measure.json'));
  const asm = readJson<VoiceMap>(mapFile), s = spend();
  const report: Record<string, unknown> = {
    source: { locked: lockedFile, sha256: prepared.sha256 },
    voice: { voice_id: plan.voice_id, model: plan.model, settings: plan.settings, narrator_tag: plan.narrator_tag },
    delivery_tags: tags, blocks: names.length, tool: 'sancho-media voice-episode',
    elevenlabs_chars: { total: s.total, budget: s.budget, requests: s.sent.length, retakes: s.sent.length - new Set(s.sent.map((x) => x.block)).size },
    asr_check: { engine: heard.engine, model: heard.model, wer: check.wer, mismatches, word_times_off: late },
    duration_s: { assembled: asm.duration, paced: map.duration },
    wpm: { assembled: pm.assembled.wpm, paced: pm.paced.wpm },
    silence_share: { assembled: pm.assembled.silenceShare, paced: pm.paced.silenceShare },
    gates_3_2: pm.gates_3_2,
    longest_silence_ms: { assembled: pm.assembled.silenceMaxMs, paced: pm.paced.silenceMaxMs },
    files: { paced_voice: 'paced/voice-paced.wav', paced_map: 'paced/voice-map-paced.json', assembled: 'audio/voice/voice-en.wav', raw_takes: 'audio/voice/raw' },
    sha256_paced_voice: crypto.createHash('sha256').update(fs.readFileSync(pacedWav)).digest('hex'),
  };
  if (oldDir) {
    // how far the phrase boundaries moved against the previous take (what the plans and the staging were timed by)
    const old = readJson<VoiceMap>(path.join(oldDir, 'paced', 'voice-map-paced.json'));
    const rows = map.lines.map((l) => { const o = old.lines.find((x) => x.id === l.id)!; return { id: l.id, start: l.start, end: l.end, d_start: Number((l.start - o.start).toFixed(3)), d_end: Number((l.end - o.end).toFixed(3)), d_len: Number((l.end - l.start - (o.end - o.start)).toFixed(3)) }; });
    const abs = (k2: 'd_start' | 'd_end' | 'd_len') => rows.map((r) => Math.abs(r[k2]));
    const mean = (a: number[]) => Number((a.reduce((x, y) => x + y, 0) / a.length).toFixed(3));
    const worst = (k2: 'd_start' | 'd_end' | 'd_len') => rows.reduce((a, b) => (Math.abs(b[k2]) > Math.abs(a[k2]) ? b : a));
    const shift = { against: path.basename(oldDir), old_duration_s: old.duration, new_duration_s: map.duration,
      start: { max: worst('d_start').d_start, at_line: worst('d_start').id, mean_abs: mean(abs('d_start')) },
      end: { max: worst('d_end').d_end, at_line: worst('d_end').id, mean_abs: mean(abs('d_end')) },
      phrase_length: { max: worst('d_len').d_len, at_line: worst('d_len').id, mean_abs: mean(abs('d_len')) }, lines: rows };
    writeJson(path.join(out, 'shift-vs-old.json'), shift);
    report.shift_vs_old = { against: shift.against, start: shift.start, end: shift.end, phrase_length: shift.phrase_length };
    console.log(`границы фраз против ${shift.against}: начало до ${shift.start.max} с (строка ${shift.start.at_line}), в среднем ${shift.start.mean_abs} с; длина фразы до ${shift.phrase_length.max} с (строка ${shift.phrase_length.at_line}), в среднем ${shift.phrase_length.mean_abs} с`);
  }
  writeJson(path.join(out, 'VOICE-REPORT.json'), report);
  console.log(`длина ${map.duration} с, потрачено ${s.total} символов`);
  process.exit(0);
}

console.error(`неизвестный этап ${stage}`);
process.exit(2);
