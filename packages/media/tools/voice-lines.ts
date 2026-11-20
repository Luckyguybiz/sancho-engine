// Lines of a cartoon spoken by several voices (the horizontal cartoon, ADR 0012): every line is one request, kept
// under the hash of its voice, settings and text, so a line is never ordered twice. The voice is never sped up (C2).
// The key is read from the system key store at the moment of a request and is never printed or written.
//
//   node packages/media/tools/voice-lines.ts LINES.json VOICE_DIR [--dry] [--budget 2000] [--account]
//        [--retake-below 11] [--join OUT.mp3 [--gap 0.7]]
//
// LINES.json: { model, stability?, similarity?, lines: [{ id, voice, text, label? }] }
// VOICE_DIR gets <key>.wav (48 kHz mono) and <key>.json (the text, the voice, the letters' times) for every line, and
// spend.json (what was sent, in characters). --dry counts what a run would send and sends nothing. --budget is the most
// one run may send. --account tells what the account has left and which of the plan's voices and models it knows.
// --retake-below N: a take that drags its words (fewer than N letters a second, lines of 15 letters and more) is
// ordered once more and the faster of the two is kept (the voice is never sped up: the pace comes from the take); the
// take remembers that it is the better of two, so it is not ordered a third time.
// --join lays the lines one after another, in the order of the file, with a gap of silence, and writes the order beside
// (OUT.txt).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { keychainStore, runProgram } from '@sancho/platform';
import { ElevenLabs, type VoiceSettings } from '../src/voice.ts';
import { SR, readWav, writeWav } from '../src/audio.ts';

interface Line { id: string; voice: string; text: string; label?: string }
interface Plan { model: string; stability?: number; similarity?: number; lines: Line[] }

const argv = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const [planFile, dirArg] = argv;
if (!planFile || !dirArg) { console.log('voice-lines.ts LINES.json VOICE_DIR [--dry] [--budget 2000] [--account] [--join OUT.mp3 [--gap 0.7]]'); process.exit(2); }
const plan = JSON.parse(fs.readFileSync(planFile, 'utf8')) as Plan;
const dir = path.resolve(dirArg);
fs.mkdirSync(dir, { recursive: true });
if (!plan.model) throw new Error('в файле реплик нет поля model: модель называет план, а не инструмент');
const settings = (voiceId: string): VoiceSettings => ({ voiceId, model: plan.model, stability: plan.stability ?? 0.5, similarity: plan.similarity ?? 0.75, speed: 1 });
const keyOf = (l: Line) => { const v = settings(l.voice); return createHash('sha256').update(JSON.stringify([v.voiceId, v.model, v.stability, v.similarity, v.speed, l.text])).digest('hex').slice(0, 20); };
const keys = { get: async (n: string) => keychainStore().get(n) };
const api = new ElevenLabs(keys);
const spendFile = path.join(dir, 'spend.json');
const spend = fs.existsSync(spendFile) ? (JSON.parse(fs.readFileSync(spendFile, 'utf8')) as { chars: number; requests: number }) : { chars: 0, requests: 0 };

if (argv.includes('--account')) {
  // what the account knows, asked from the service itself: nothing is generated. Only names and numbers are printed
  const key = await keys.get('elevenlabs-api-key');
  if (!key) throw new Error('нет ключа ElevenLabs в хранилище системы (elevenlabs-api-key)');
  const ask = async (url: string) => { const r = await fetch(url, { headers: { 'xi-api-key': key } }); if (!r.ok) throw new Error(`ElevenLabs: ${url.split('/v1/')[1]}, код ${r.status}`); return r.json(); };
  const left = await api.remaining();
  console.log(`в аккаунте осталось ${left.chars} символов${left.tier ? `, тариф ${left.tier}` : ''}`);
  const models = (await ask('https://api.elevenlabs.io/v1/models')) as { model_id: string; name: string; can_do_text_to_speech?: boolean }[];
  console.log(`модели озвучки: ${models.filter((m) => m.can_do_text_to_speech).map((m) => m.model_id).join(', ')}`);
  console.log(`модель плана ${plan.model}: ${models.some((m) => m.model_id === plan.model && m.can_do_text_to_speech) ? 'есть' : 'НЕТ в аккаунте'}`);
  for (const id of new Set(plan.lines.map((l) => l.voice))) {
    try { const v = (await ask(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(id)}`)) as { name: string; category?: string }; console.log(`голос ${id}: ${v.name}${v.category ? ` (${v.category})` : ''}`); }
    catch (e) { console.log(`голос ${id}: не найден (${(e as Error).message})`); }
  }
}

const todo = plan.lines.filter((l) => !fs.existsSync(path.join(dir, `${keyOf(l)}.wav`)));
// the takes that drag their words and have not been taken twice yet
const paceMin = Number(opt('retake-below', '0')), letters = (t: string) => (t.match(/[A-Za-z]/g) ?? []).length;
const metaOf = (l: Line) => { const f = path.join(dir, `${keyOf(l)}.json`); return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as { seconds: number; takes?: number }) : null; };
const slowNow = (l: Line) => { const m = metaOf(l); return !!m && paceMin > 0 && letters(l.text) >= 15 && (m.takes ?? 1) < 2 && letters(l.text) / m.seconds < paceMin; };
const again = [...new Map(plan.lines.filter((l) => !todo.includes(l) && slowNow(l)).map((l) => [keyOf(l), l])).values()];
const chars = todo.reduce((s, l) => s + l.text.length, 0) + again.reduce((s, l) => s + l.text.length, 0);
const budget = Number(opt('budget', '2000'));
console.log(`реплик ${plan.lines.length}: в кэше ${plan.lines.length - todo.length}, заказать ${todo.length}${paceMin ? `, перезаказать медленных ${again.length} (новые медленные дубли перезакажутся тоже, до ${todo.filter((l) => letters(l.text) >= 15).reduce((s, l) => s + l.text.length, 0)} символов сверх)` : ''} (${chars} символов); по этой папке уже отправлено ${spend.chars}`);
if (argv.includes('--dry')) process.exit(0);
if (chars > budget) throw new Error(`заказ ${chars} символов больше предела запуска ${budget} (--budget)`);
const order = async (l: Line) => { const take = await api.generate(l.text, settings(l.voice)); spend.chars += l.text.length; spend.requests++; fs.writeFileSync(spendFile, JSON.stringify(spend)); return take; };
const keep = (l: Line, take: Awaited<ReturnType<typeof order>>, takes: number) => {
  const key = keyOf(l);
  writeWav(path.join(dir, `${key}.wav`), { rate: take.rate, ch: [take.pcm] }, 'pcm16');
  fs.writeFileSync(path.join(dir, `${key}.json`), JSON.stringify({ id: l.id, voice: l.voice, model: plan.model, text: l.text, seconds: take.pcm.length / take.rate, ...(takes > 1 ? { takes } : {}), alignment: take.alignment }));
};
let retaken = 0, faster = 0;
for (const l of todo) {
  let take = await order(l), takes = 1;
  // a new take that drags its words: one more, the faster of the two stays
  if (paceMin > 0 && letters(l.text) >= 15 && letters(l.text) / (take.pcm.length / take.rate) < paceMin && chars + l.text.length <= budget * 2) {
    const second = await order(l);
    takes = 2; retaken++;
    if (second.pcm.length / second.rate < take.pcm.length / take.rate) { take = second; faster++; }
  }
  keep(l, take, takes);
}
for (const l of again) {
  const was = metaOf(l)!, second = await order(l);
  retaken++;
  if (second.pcm.length / second.rate < was.seconds) { keep(l, second, 2); faster++; }
  else fs.writeFileSync(path.join(dir, `${keyOf(l)}.json`), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(dir, `${keyOf(l)}.json`), 'utf8')), takes: 2 }));
}
if (paceMin) console.log(`медленных дублей перезаказано ${retaken}, быстрее вышло ${faster}`);
for (const l of plan.lines) {
  const key = keyOf(l), f = path.join(dir, `${key}.wav`);
  console.log(`  ${l.id.padEnd(14)} ${key}  ${(readWav(f).ch[0].length / SR).toFixed(2).padStart(5)} с  ${todo.includes(l) ? 'записано' : 'из кэша '}  ${l.label ?? ''}`);
}

const join = opt('join');
if (join) {
  const gap = Number(opt('gap', '0.7')), parts: Float32Array[] = [], order: string[] = [];
  let t = 0;
  for (const [i, l] of plan.lines.entries()) {
    const x = readWav(path.join(dir, `${keyOf(l)}.wav`)).ch[0];
    order.push(`${String(i + 1).padStart(2)}. ${t.toFixed(1).padStart(5)} с  ${l.label ?? l.id}: «${l.text}»`);
    parts.push(x, new Float32Array(Math.round(gap * SR)));
    t += x.length / SR + gap;
  }
  const all = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  const out = path.resolve(join), wav = `${out}.wav`;
  writeWav(wav, { rate: SR, ch: [all] }, 'pcm16');
  runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '192k', out]);
  fs.rmSync(wav);
  fs.writeFileSync(out.replace(/\.[a-z0-9]+$/i, '.txt'), `${order.join('\n')}\n`);
  console.log(`склейка ${out}: ${t.toFixed(1)} с, порядок рядом в .txt`);
}
