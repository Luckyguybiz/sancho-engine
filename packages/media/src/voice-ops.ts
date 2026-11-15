// The operations of the voice step (docs/APP.md: one name, one function; the button of the window, the command and an
// agent's tool call the same one): state, record, retake a block, level the pace, check the words, approve. An episode
// is its folder: the approved script (script-locked-v*.md with its .sha256), script.json, engine/voice-tags.json; the
// voice lives in engine/voice-ep (the place the pipeline reads). Rules that are code: the text is the approved script
// word for word (gate 3.1 before any request), the voice is the channel's unless the episode's document says its own,
// the speed is 1.0, characters are spent within a budget kept in spend.json, the key is read from the key store at the
// moment of a request and is never printed or written. Every operation leaves a line in the step's journal.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import type { GateFinding } from '@sancho/schema';
import { captionGates } from '@sancho/gates';
import {
  ElevenLabs, StubVoice, generateTakes, prepareVoice, assembleVoice, lineCutFaults, withBudget, takeKey, blockText,
  type KeyStore, type Take, type VoicePlan, type VoiceProvider, type VoiceMap, type DeliveryTag, type LineCutFault,
} from './voice.ts';
import { pace, pauseStats, pauseGates, type PauseStats } from './pace.ts';
import { recognize, type AsrResult } from './asr.ts';
import { readPcm16, resample, writeWav, SR } from './audio.ts';
import { mediaTools, type MediaTools } from './tools.ts';

/** where the voice of an episode lives, inside its folder */
export const VOICE_DIR = path.join('engine', 'voice-ep');
/** characters an episode may send without a new word (Nikita through the coordinator, 15 Nov 2026) */
export const VOICE_BUDGET = 6000;
const LANG = 'en' as const;

const readJson = <T>(f: string): T => JSON.parse(fs.readFileSync(f, 'utf8')) as T;
const writeJson = (f: string, x: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(x, null, 1)}\n`); };
const shaFile = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

interface Spend { budget: number; total: number; sent: { at: string; block: string; chars: number; file: string }[] }
interface EpisodeDoc { phrases: { n: number; text: string }[]; voice_settings?: { stability?: number; similarity_boost?: number; speed?: number }; voice_word?: { by?: string } }
export interface VoiceCheck {
  wer: number; words: number; heard: number; blocks: string[]; track_sha256?: string;
  mismatches: { t: number; line: number; block: string; text: string }[];
  word_times_off: { t: number; line: number; block: string; word: string; map_minus_heard_s: number }[];
}

/** everything the operations need of an episode folder; throws in Russian when the approved script is missing or changed */
function open(dir: string, voiceDir = path.join(dir, VOICE_DIR)) {
  const lockedFile = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^script-locked-v\d+\.md$/.test(f)).sort().pop() : undefined;
  if (!lockedFile) throw new Error('нет утверждённого текста (script-locked-v*.md): сначала утверди сценарий, озвучку не запускать (3.1)');
  const lockedPath = path.join(dir, lockedFile), shaPath = lockedPath.replace(/\.md$/, '.sha256');
  if (!fs.existsSync(shaPath)) throw new Error(`у ${lockedFile} нет файла .sha256: текст не утверждён (3.1)`);
  const tagsFile = path.join(dir, 'engine', 'voice-tags.json');
  const tags: Record<string, DeliveryTag> = fs.existsSync(tagsFile) ? readJson(tagsFile) : {};
  const doc = readJson<EpisodeDoc>(path.join(dir, 'script.json'));
  const vs = doc.voice_settings;
  const prepared = prepareVoice(fs.readFileSync(lockedPath), fs.readFileSync(shaPath, 'utf8'), vs ? { settings: { stability: vs.stability!, similarity_boost: vs.similarity_boost!, speed: vs.speed ?? 1 } } : {}, tags);
  const plan = prepared.plan, texts = prepared.texts, names = Object.keys(plan.blocks);
  const rawDir = path.join(voiceDir, 'audio', 'voice', 'raw');
  const stem = (name: string) => `${LANG}-${name}-a${takeKey(plan, LANG, blockText(plan, texts, name))}`;
  const have = (name: string) => fs.existsSync(path.join(rawDir, `${stem(name)}.pcm`)) && fs.existsSync(path.join(rawDir, `${stem(name)}.json`));
  const spendFile = path.join(voiceDir, 'spend.json');
  const spend = (): Spend => (fs.existsSync(spendFile) ? readJson<Spend>(spendFile) : { budget: VOICE_BUDGET, total: 0, sent: [] });
  const request = { plan, texts, lang: LANG, script: { phrases: doc.phrases }, episodeVoice: doc.voice_settings ?? null, word: !!doc.voice_word?.by };
  const journal = (op: string, by: string | undefined, result: Record<string, unknown>) => {
    fs.mkdirSync(voiceDir, { recursive: true });
    fs.appendFileSync(path.join(voiceDir, 'journal.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), op, by: by ?? 'не назван', ...result })}\n`);
  };
  return {
    dir, voiceDir, lockedFile, prepared, plan, texts, names, tags, doc, rawDir, stem, have, spendFile, spend, request, journal,
    mapFile: path.join(voiceDir, 'audio', 'voice-map-en.json'), pacedMap: path.join(voiceDir, 'paced', 'voice-map-paced.json'), pacedWav: path.join(voiceDir, 'paced', 'voice-paced.wav'),
    blockOfLine: (id: number) => names.find((n) => plan.blocks[n].lines.includes(id)) ?? '?',
  };
}

function lastCheck(voiceDir: string): { k: number; check: VoiceCheck } | null {
  let k = 0;
  while (fs.existsSync(path.join(voiceDir, `check-${k + 1}.json`))) k++;
  return k ? { k, check: readJson<VoiceCheck>(path.join(voiceDir, `check-${k}.json`)) } : null;
}

// ---------------------------------------------------------------- state

export interface VoiceBlockState { name: string; lines: number[]; text: string; chars: number; recorded: boolean; seconds: number | null; attempts: number }
export interface VoiceState {
  /** none: nothing recorded; part: some blocks; recorded: every block, no track; paced: a track, not checked; checked; approved;
   *  orphan: a track and its map without the takes it was made of (a copied folder): recording again would spend characters */
  step: 'none' | 'part' | 'recorded' | 'paced' | 'checked' | 'approved' | 'orphan';
  /** what to do next, in Russian (the name of the operation) */
  next: string;
  locked: { file: string; sha256: string };
  voice: { voiceId: string; model: string; stability: number; similarity: number; speed: number };
  blocks: VoiceBlockState[];
  chars: { all: number; todo: number };
  /** gate 3.1 on the text the plan would send */
  findings: GateFinding[];
  spend: { total: number; budget: number; requests: number; retakes: number };
  key: boolean | null; // the provider's key is in the key store (null: not asked)
  track: { assembledS: number; pacedS: number; wpm: number; silenceShare: number; silenceMaxMs: number; gates: GateFinding[]; movedCuts: LineCutFault[]; fresh: boolean; file: string } | null;
  lines: { id: number; block: string; text: string; start: number; end: number }[];
  check: (VoiceCheck & { fresh: boolean }) | null;
  /** what an ear would catch on this track (from the report of its check) */
  ear: EarCheck | null;
  approved: { by: string; at: string; basis?: string } | null;
}

/** «состояние»: what the voice of the episode has, read from its files; nothing is generated and nothing is spent */
export async function voiceState(dir: string, o: { keys?: KeyStore; voiceDir?: string } = {}): Promise<VoiceState> {
  const E = open(dir, o.voiceDir);
  const { plan, texts, names } = E;
  const attemptsOf = (n: string) => { let k = 0; while (fs.existsSync(path.join(E.rawDir, `attempt-${k + 1}`, `${E.stem(n)}.pcm`))) k++; return k; };
  const blocks: VoiceBlockState[] = names.map((n) => {
    const text = blockText(plan, texts, n), rec = E.have(n);
    return { name: n, lines: plan.blocks[n].lines, text, chars: text.length, recorded: rec, seconds: rec ? Number((fs.statSync(path.join(E.rawDir, `${E.stem(n)}.pcm`)).size / 2 / SR).toFixed(2)) : null, attempts: attemptsOf(n) + (rec ? 1 : 0) };
  });
  const dry = await generateTakes(new StubVoice(), { ...E.request, have: (n) => E.have(n), save: () => {} });
  const s = E.spend();
  const all = blocks.every((b) => b.recorded), any = blocks.some((b) => b.recorded);
  let track: VoiceState['track'] = null, lines: VoiceState['lines'] = [], check: VoiceState['check'] = null, approved: VoiceState['approved'] = null, ear: EarCheck | null = null;
  const measure = path.join(E.voiceDir, 'pace-measure.json');
  const trackFiles = fs.existsSync(E.pacedWav) && fs.existsSync(E.pacedMap) && fs.existsSync(measure);
  if (trackFiles) {
    const pm = readJson<{ assembled: PauseStats; paced: PauseStats; gates_3_2: GateFinding[]; takes?: string[] }>(measure);
    const asm = readJson<VoiceMap>(E.mapFile), map = readJson<VoiceMap>(E.pacedMap);
    const cuts = fs.existsSync(path.join(E.voiceDir, 'line-cuts.json')) ? readJson<{ moved: LineCutFault[] }>(path.join(E.voiceDir, 'line-cuts.json')).moved ?? [] : [];
    // fresh: built from the takes that are kept now (a retake after the build makes the track stale)
    const fresh = all && (pm.takes ? JSON.stringify(pm.takes) === JSON.stringify(names.map(E.stem)) && names.every((n) => fs.statSync(path.join(E.rawDir, `${E.stem(n)}.pcm`)).mtimeMs <= fs.statSync(E.pacedWav).mtimeMs + 1) : names.every((n) => fs.statSync(path.join(E.rawDir, `${E.stem(n)}.pcm`)).mtimeMs <= fs.statSync(E.pacedWav).mtimeMs + 1));
    track = { assembledS: asm.duration, pacedS: map.duration, wpm: pm.paced.wpm, silenceShare: pm.paced.silenceShare, silenceMaxMs: pm.paced.silenceMaxMs, gates: pm.gates_3_2 ?? [], movedCuts: cuts, fresh, file: path.relative(dir, E.pacedWav).split(path.sep).join('/') };
    lines = map.lines.map((l) => ({ id: l.id, block: E.blockOfLine(l.id), text: l.text.replace(/\s*\[[^\]]*\]\s*/g, ' ').trim(), start: l.start, end: l.end }));
    const lc = lastCheck(E.voiceDir);
    if (lc) {
      const sha = shaFile(E.pacedWav);
      const rep = fs.existsSync(path.join(E.voiceDir, 'VOICE-REPORT.json')) ? readJson<{ sha256_paced_voice?: string; approved?: { by: string; at: string; sha256: string; basis?: string } }>(path.join(E.voiceDir, 'VOICE-REPORT.json')) : {};
      const freshCheck = fresh && (lc.check.track_sha256 ?? rep.sha256_paced_voice) === sha;
      check = { ...lc.check, word_times_off: lc.check.word_times_off ?? [], fresh: freshCheck };
      if (freshCheck && (rep as { ear_check?: EarCheck }).ear_check) ear = (rep as { ear_check?: EarCheck }).ear_check!;
      if (freshCheck && rep.approved?.sha256 === sha) approved = { by: rep.approved.by, at: rep.approved.at, ...(rep.approved.basis ? { basis: rep.approved.basis } : {}) };
    }
  }
  const step: VoiceState['step'] = approved ? 'approved' : check?.fresh ? 'checked' : track?.fresh ? 'paced' : trackFiles && !all ? 'orphan' : all ? 'recorded' : any ? 'part' : 'none';
  const next = { none: 'записать', part: 'записать', recorded: 'выровнять темп', paced: 'сверить слова', checked: 'утвердить', approved: 'голос утверждён, дальше план', orphan: `дорожка есть, сырых дублей нет: повторная запись потратит ${dry.chars} символов` }[step];
  return {
    step, next, locked: { file: E.lockedFile, sha256: E.prepared.sha256 },
    voice: { voiceId: plan.voice_id, model: plan.model, stability: plan.settings.stability, similarity: plan.settings.similarity_boost, speed: plan.settings.speed },
    blocks, chars: { all: blocks.reduce((a, b) => a + b.chars, 0), todo: dry.chars }, findings: dry.findings,
    spend: { total: s.total, budget: s.budget, requests: s.sent.length, retakes: s.sent.length - new Set(s.sent.map((x) => x.file)).size },
    key: o.keys ? !!(await o.keys.get('elevenlabs-api-key')) : null, track, lines, check, ear, approved,
  };
}

// ---------------------------------------------------------------- record, retake

export interface RecordOptions {
  /** where the key lives (the platform's key store); not needed when a provider is given */
  keys?: KeyStore;
  /** a provider instead of ElevenLabs (tests, a local voice) */
  provider?: VoiceProvider;
  /** the limit of characters of this episode; left out: what spend.json holds, else VOICE_BUDGET */
  budget?: number;
  /** blocks to record again although they are recorded: the kept take moves to raw/attempt-N */
  retake?: string[];
  by?: string;
  onBlock?: (name: string, chars: number, seconds: number) => void;
  voiceDir?: string;
}
export interface RecordResult { findings: GateFinding[]; generated: string[]; cached: string[]; chars: number; spend: { total: number; budget: number }; stopped?: string }

/**
 * «записать»: the blocks that are not recorded are generated, gate 3.1 first; nothing is sent when it has an error.
 * With `retake`, «повторить блок»: the named blocks are generated again. Every saved take is counted in spend.json; the
 * request that would pass the budget is not sent, the takes before it are kept (stopped says why).
 */
export async function voiceRecord(dir: string, o: RecordOptions = {}): Promise<RecordResult> {
  const E = open(dir, o.voiceDir);
  const budget = o.budget ?? E.spend().budget ?? VOICE_BUDGET;
  if (!(budget > 0)) throw new Error('предел символов должен быть больше нуля');
  for (const n of o.retake ?? []) if (!E.plan.blocks[n]) throw new Error(`блока ${n} нет в плане голоса`);
  if (!o.provider && !o.keys) throw new Error('не дано хранилище ключей: записывать нечем');
  fs.mkdirSync(E.rawDir, { recursive: true });
  // 3.1 before anything is moved: a retake of a text that is not the approved script moves nothing
  const dry = await generateTakes(new StubVoice(), { ...E.request, have: (n) => E.have(n) && !(o.retake ?? []).includes(n), save: () => {} });
  if (dry.findings.some((f) => f.severity === 'error')) { E.journal(o.retake?.length ? 'повторить блок' : 'записать', o.by, { result: 'ворота 3.1 не пройдены', blocks: [] }); return { findings: dry.findings, generated: [], cached: dry.cached, chars: 0, spend: { total: E.spend().total, budget } }; }
  if (E.spend().total + dry.chars > budget) { const why = `предел ${budget} символов: потрачено ${E.spend().total}, нужно ещё ${dry.chars}. Стоп до слова Никиты.`; E.journal(o.retake?.length ? 'повторить блок' : 'записать', o.by, { result: why, blocks: [] }); return { findings: dry.findings, generated: [], cached: dry.cached, chars: 0, spend: { total: E.spend().total, budget }, stopped: why }; }
  for (const n of o.retake ?? []) {
    if (!E.have(n)) continue;
    let k = 1;
    while (fs.existsSync(path.join(E.rawDir, `attempt-${k}`, `${E.stem(n)}.pcm`))) k++;
    fs.mkdirSync(path.join(E.rawDir, `attempt-${k}`), { recursive: true });
    for (const ext of ['pcm', 'json']) fs.renameSync(path.join(E.rawDir, `${E.stem(n)}.${ext}`), path.join(E.rawDir, `attempt-${k}`, `${E.stem(n)}.${ext}`));
  }
  const base = o.provider ?? new ElevenLabs(o.keys!);
  // a request that fails for the network or the service is tried again; the budget is checked before every request
  const retrying: VoiceProvider = {
    name: base.name,
    ...(base.remaining ? { remaining: () => base.remaining!() } : {}),
    async generate(text, v, language) {
      for (let k = 0; ; k++) {
        try { return await base.generate(text, v, language); } catch (e) {
          const code = Number(/код (\d+)/.exec((e as Error).message)?.[1] ?? 0);
          if (k >= 2 || o.provider || (code && code !== 429 && code < 500)) throw e;
          await new Promise((r) => setTimeout(r, 4000 * (k + 1)));
        }
      }
    },
  };
  let stopped: string | undefined;
  const saved: string[] = [];
  try {
    await generateTakes(withBudget(retrying, budget, () => E.spend().total), {
      ...E.request, have: (n) => E.have(n),
      save(name, _key, take, meta) {
        const b = Buffer.alloc(take.pcm.length * 2);
        for (let i = 0; i < take.pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(take.pcm[i] * 32768))), i * 2);
        fs.writeFileSync(path.join(E.rawDir, `${E.stem(name)}.pcm`), b);
        writeJson(path.join(E.rawDir, `${E.stem(name)}.json`), { text: meta.text, ids: meta.ids, tag: meta.tag, alignment: take.alignment, chars: meta.text.length });
        const s = E.spend();
        s.budget = budget; s.total += meta.text.length; s.sent.push({ at: new Date().toISOString(), block: name, chars: meta.text.length, file: `${E.stem(name)}.pcm` });
        writeJson(E.spendFile, s);
        saved.push(name);
        o.onBlock?.(name, meta.text.length, take.pcm.length / take.rate);
      },
    });
  } catch (e) { stopped = (e as Error).message; }
  const chars = saved.reduce((a, n) => a + blockText(E.plan, E.texts, n).length, 0);
  E.journal(o.retake?.length ? 'повторить блок' : 'записать', o.by, { result: stopped ?? 'записано', blocks: saved, chars, spent: E.spend().total, budget });
  return { findings: dry.findings, generated: saved, cached: dry.cached, chars, spend: { total: E.spend().total, budget }, ...(stopped ? { stopped } : {}) };
}

/** «повторить блок»: one block (or several) recorded again; the take that was kept moves to raw/attempt-N */
export function voiceRetake(dir: string, blocks: string[], o: Omit<RecordOptions, 'retake'> = {}): Promise<RecordResult> {
  if (!blocks.length) throw new Error('не назван блок');
  return voiceRecord(dir, { ...o, retake: blocks });
}

// ---------------------------------------------------------------- pace

export interface PaceOpResult { assembledS: number; pacedS: number; edits: number; words: number; stats: PauseStats; gates: GateFinding[]; movedCuts: LineCutFault[] }

/** «выровнять темп»: the track and its word map from the takes, the pauses trimmed like the references (never the speed), gate 3.2 */
export function voicePace(dir: string, o: { tools?: MediaTools; by?: string; voiceDir?: string } = {}): PaceOpResult {
  const E = open(dir, o.voiceDir), tools = o.tools ?? mediaTools();
  const { plan, texts, names } = E;
  const takes: Record<string, { take: Take; meta: { ids: number[]; tag: string }; src: string }> = {};
  for (const n of names) {
    if (!E.have(n)) throw new Error(`блок ${n} не записан: сначала «записать»`);
    const meta = readJson<{ ids: number[]; tag: string; alignment: Take['alignment'] }>(path.join(E.rawDir, `${E.stem(n)}.json`));
    takes[n] = { take: { pcm: readPcm16(path.join(E.rawDir, `${E.stem(n)}.pcm`), SR).ch[0], rate: SR, alignment: meta.alignment }, meta: { ids: meta.ids, tag: meta.tag }, src: `raw/${LANG}-${n}` };
  }
  // the splits between lines that the service's late character times would have put into a word: moved to the silence
  const moved = names.flatMap((n) => lineCutFaults(takes[n].take, takes[n].meta, texts).map((f) => ({ ...f, block: n })));
  writeJson(path.join(E.voiceDir, 'line-cuts.json'), { boundaries: names.reduce((s2, n) => s2 + plan.blocks[n].lines.length - 1, 0), moved });
  const a = assembleVoice(plan, texts, takes);
  writeJson(path.join(E.voiceDir, 'audio', 'voice-plan.json'), plan);
  writeJson(E.mapFile, a.map);
  writeWav(path.join(E.voiceDir, 'audio', 'voice', 'voice-en.wav'), a.voice, 'pcm16');
  const x16 = resample(tools, a.voice, 16000).ch[0];
  const p = pace(a.voice.ch[0], x16, a.map);
  fs.mkdirSync(path.join(E.voiceDir, 'paced'), { recursive: true });
  writeWav(E.pacedWav, { rate: SR, ch: [p.voice] }, 'pcm16');
  writeJson(E.pacedMap, p.map);
  writeJson(path.join(E.voiceDir, 'paced', 'edit-map.json'), { rule: 'new = old + сумма applied_ms всех правок с t < old', edits: p.edits.map((e) => ({ t_old: e.t, delta_ms: Number(((e.applied / SR) * 1000).toFixed(3)) })) });
  writeJson(path.join(E.voiceDir, 'paced', 'report.json'), { edits: p.edits.map((e) => ({ i: e.i, kind: e.kind, after_word: e.after, t: e.t, s0: e.s0, s1: e.s1, was_ms: e.wasMs, target_ms: e.targetMs, delta: e.delta, applied_ms: Number(((e.applied / SR) * 1000).toFixed(3)) })), n: p.report.n, total_delta_ms: p.report.totalMs, old_duration_s: Number(p.report.oldS.toFixed(3)), new_duration_s: Number(p.report.newS.toFixed(3)), by_kind: p.report.byKind, words_unchanged: true });
  const words = (m: VoiceMap) => m.lines.flatMap((l) => l.words);
  const p16 = resample(tools, { rate: SR, ch: [p.voice] }, 16000).ch[0];
  const before = pauseStats(words(a.map), x16), after = pauseStats(words(p.map), p16);
  const gates = pauseGates(after);
  writeJson(path.join(E.voiceDir, 'pace-measure.json'), { assembled: before, paced: after, gates_3_2: gates, takes: names.map(E.stem) });
  E.journal('выровнять темп', o.by, { result: gates.some((g) => g.severity === 'error') ? 'ворота 3.2: ошибка' : 'готово', seconds: p.map.duration, edits: p.report.n });
  return { assembledS: a.map.duration, pacedS: p.map.duration, edits: p.report.n, words: a.map.words_total, stats: after, gates, movedCuts: moved };
}

// ---------------------------------------------------------------- what an ear would hear

export interface EarCheck {
  /** the level of speech of every block in the paced track, dB (frames of speech only), and its step from the blocks around */
  blocks: { name: string; db: number; step: number }[];
  /** blocks louder or quieter than both neighbours by more than 2 dB, or than the one neighbour at an end */
  loudOff: { name: string; db: number; step: number }[];
  /** joins of lines (where two takes or two lines of a take meet): a word cut off (sound ends at once, no decay) or a click */
  joins: { after: number; t: number; kind: 'обрыв' | 'щелчок'; detail: string }[];
  /** the three longest silences, ms, with the word before them */
  longest: { after: string; t: number; ms: number }[];
}

const EAR = { blockStepDb: 2, cutFromDb: -30, cutToDb: -60, cutMs: 5, clickJump: 0.25, clickQuietDb: -50 };

/**
 * What an ear would catch, measured on the paced track (coordinator 15 Nov: nobody listens at night, so the numbers stand in
 * for the ear): a block louder or quieter than its neighbours by more than 2 dB, a join of lines where a word is cut
 * off (the level falls from speech to silence within 5 ms, a word decays over tens of ms) or a click (one sample jumps
 * by a quarter of the scale where it is quiet), and the three longest silences.
 */
export function earCheck(dir: string, o: { voiceDir?: string } = {}): EarCheck {
  const E = open(dir, o.voiceDir);
  if (!fs.existsSync(E.pacedWav)) throw new Error('дорожки нет: сначала «выровнять темп»');
  const x = readPcm16Wav(E.pacedWav), map = readJson<VoiceMap>(E.pacedMap);
  const H = Math.round(0.0025 * SR), n = Math.floor(x.length / H), e = new Float64Array(n);
  for (let k = 0; k < n; k++) { let s2 = 0; for (let i = k * H; i < (k + 1) * H; i++) s2 += x[i] * x[i]; e[k] = 10 * Math.log10(s2 / H + 1e-12); }
  const fr = (t: number) => Math.max(0, Math.min(n - 1, Math.floor((t * SR) / H)));
  // loudness of speech by block: the energy of the frames of speech of its lines
  const byBlock = new Map<string, { s: number; k: number }>();
  for (const l of map.lines) {
    const b = E.blockOfLine(l.id), acc = byBlock.get(b) ?? { s: 0, k: 0 };
    for (let k = fr(l.start); k <= fr(l.end); k++) if (e[k] > -45) { acc.s += 10 ** (e[k] / 10); acc.k++; }
    byBlock.set(b, acc);
  }
  const blocks = E.names.filter((b) => byBlock.get(b)?.k).map((b) => ({ name: b, db: Number((10 * Math.log10(byBlock.get(b)!.s / byBlock.get(b)!.k)).toFixed(1)), step: 0 }));
  blocks.forEach((b, i) => {
    const nb = [blocks[i - 1], blocks[i + 1]].filter(Boolean);
    const d = nb.map((q) => b.db - q.db);
    // the step is the smaller of the two (a block between a louder and a quieter one is not off)
    b.step = Number((d.every((v) => v > 0) ? Math.min(...d) : d.every((v) => v < 0) ? Math.max(...d) : 0).toFixed(1));
  });
  const loudOff = blocks.filter((b) => Math.abs(b.step) > EAR.blockStepDb);
  // the joins: from the end of a line's last word to the start of the next line's first word
  const joins: EarCheck['joins'] = [];
  const cut = Math.max(1, Math.round(EAR.cutMs / 2.5));
  for (let i = 0; i + 1 < map.lines.length; i++) {
    const a = map.lines[i], b = map.lines[i + 1];
    const k0 = fr(a.end - 0.06), k1 = fr(b.start + 0.02);
    for (let k = k0; k + cut < k1; k++) {
      if (e[k] > EAR.cutFromDb && e[k + cut] < EAR.cutToDb) { joins.push({ after: a.id, t: Number(((k * H) / SR).toFixed(3)), kind: 'обрыв', detail: `звук ${Math.round(e[k])} дБ обрывается до ${Math.round(e[k + cut])} дБ за ${EAR.cutMs} мс` }); break; }
    }
    const s0 = Math.floor(a.end * SR), s1 = Math.min(x.length - 1, Math.ceil(b.start * SR));
    for (let j = s0 + 1; j < s1; j++) {
      if (Math.abs(x[j] - x[j - 1]) > EAR.clickJump && e[fr(j / SR)] < EAR.clickQuietDb + 20) { joins.push({ after: a.id, t: Number((j / SR).toFixed(3)), kind: 'щелчок', detail: `скачок отсчёта ${Math.abs(x[j] - x[j - 1]).toFixed(2)} в тишине` }); break; }
    }
  }
  const pm = readJson<{ paced: PauseStats }>(path.join(E.voiceDir, 'pace-measure.json'));
  return { blocks, loudOff, joins, longest: pm.paced.longest.slice(0, 3) };
}

/** a 16-bit mono WAV of the voice folder as samples */
function readPcm16Wav(file: string): Float32Array {
  const b = fs.readFileSync(file);
  let o = 12;
  while (o + 8 <= b.length && b.toString('latin1', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4);
  const start = o + 8, len = Math.min(b.readUInt32LE(o + 4), b.length - start) >> 1, x = new Float32Array(len);
  for (let i = 0; i < len; i++) x[i] = b.readInt16LE(start + i * 2) / 32768;
  return x;
}

// ---------------------------------------------------------------- check, report, approve

function report(E: ReturnType<typeof open>, check: VoiceCheck, heard: { engine: string; model: string }, against?: string, approved?: { by: string; at: string; sha256: string; basis?: string }): Record<string, unknown> {
  const pm = readJson<{ assembled: PauseStats; paced: PauseStats; gates_3_2: unknown[] }>(path.join(E.voiceDir, 'pace-measure.json'));
  const asm = readJson<VoiceMap>(E.mapFile), map = readJson<VoiceMap>(E.pacedMap), s = E.spend();
  const rep: Record<string, unknown> = {
    source: { locked: E.lockedFile, sha256: E.prepared.sha256 },
    voice: { voice_id: E.plan.voice_id, model: E.plan.model, settings: E.plan.settings, narrator_tag: E.plan.narrator_tag },
    delivery_tags: E.tags, blocks: E.names.length, tool: 'sancho-media voice',
    elevenlabs_chars: { total: s.total, budget: s.budget, requests: s.sent.length, retakes: s.sent.length - new Set(s.sent.map((x) => x.file)).size },
    asr_check: { engine: heard.engine, model: heard.model, wer: check.wer, mismatches: check.mismatches, word_times_off: check.word_times_off },
    duration_s: { assembled: asm.duration, paced: map.duration },
    wpm: { assembled: pm.assembled.wpm, paced: pm.paced.wpm },
    silence_share: { assembled: pm.assembled.silenceShare, paced: pm.paced.silenceShare },
    gates_3_2: pm.gates_3_2,
    ear_check: earCheck(E.dir, { voiceDir: E.voiceDir }),
    longest_silence_ms: { assembled: pm.assembled.silenceMaxMs, paced: pm.paced.silenceMaxMs },
    files: { paced_voice: 'paced/voice-paced.wav', paced_map: 'paced/voice-map-paced.json', assembled: 'audio/voice/voice-en.wav', raw_takes: 'audio/voice/raw' },
    sha256_paced_voice: shaFile(E.pacedWav),
    ...(approved ? { approved } : {}),
  };
  if (against) {
    // how far the phrase boundaries moved against the previous take (what the plans and the staging were timed by)
    const old = readJson<VoiceMap>(path.join(against, 'paced', 'voice-map-paced.json'));
    const rows = map.lines.map((l) => { const o = old.lines.find((x) => x.id === l.id)!; return { id: l.id, start: l.start, end: l.end, d_start: Number((l.start - o.start).toFixed(3)), d_end: Number((l.end - o.end).toFixed(3)), d_len: Number((l.end - l.start - (o.end - o.start)).toFixed(3)) }; });
    const mean = (k: 'd_start' | 'd_end' | 'd_len') => Number((rows.reduce((x, r) => x + Math.abs(r[k]), 0) / rows.length).toFixed(3));
    const worst = (k: 'd_start' | 'd_end' | 'd_len') => rows.reduce((a, b) => (Math.abs(b[k]) > Math.abs(a[k]) ? b : a));
    const side = (k: 'd_start' | 'd_end' | 'd_len') => ({ max: worst(k)[k], at_line: worst(k).id, mean_abs: mean(k) });
    const shift = { against: path.basename(against), old_duration_s: old.duration, new_duration_s: map.duration, start: side('d_start'), end: side('d_end'), phrase_length: side('d_len') };
    writeJson(path.join(E.voiceDir, 'shift-vs-old.json'), { ...shift, lines: rows });
    rep.shift_vs_old = shift;
  }
  writeJson(path.join(E.voiceDir, 'VOICE-REPORT.json'), rep);
  return rep;
}

/**
 * «сверить слова»: the paced track through the recogniser against the words of the map (3.6): every word that is
 * heard differently with its line and block, and the words whose time in the map is far from the time heard. Writes
 * the report. `again`: the report from the last recognition, without the recogniser (the track has not changed).
 * `against`: the folder of the previous take, to say how far the phrase boundaries moved. `recognizer`: another one
 * than the bundled whisper.cpp (tests).
 */
export function voiceCheck(dir: string, o: { tools?: MediaTools; by?: string; again?: boolean; against?: string; voiceDir?: string; recognizer?: (file: string) => AsrResult } = {}): VoiceCheck {
  const E = open(dir, o.voiceDir);
  if (!fs.existsSync(E.pacedMap)) throw new Error('дорожки нет: сначала «выровнять темп»');
  const map = readJson<VoiceMap>(E.pacedMap);
  const caps = map.lines.flatMap((l) => l.words.map((w) => ({ ...w, line: l.id }))).map((w, i) => ({ ...w, i }));
  const last = lastCheck(E.voiceDir);
  if (o.again && !last) throw new Error('сверки ещё не было: сначала «сверить слова»');
  const k = o.again ? last!.k : (last?.k ?? 0) + 1;
  const heard: AsrResult = o.again ? readJson<AsrResult>(path.join(E.voiceDir, `asr-${k}.json`)) : (o.recognizer ? o.recognizer(E.pacedWav) : recognize(o.tools ?? mediaTools(), E.pacedWav));
  if (!o.again) writeJson(path.join(E.voiceDir, `asr-${k}.json`), heard);
  const g = captionGates(caps, heard.words);
  const mismatches = g.findings.filter((f) => f.t !== undefined).map((f) => { const w = caps.find((c) => c.start === f.t)!; return { t: f.t!, line: w.line, block: E.blockOfLine(w.line), text: f.text }; });
  // the recogniser's times are rough (about 0.15 s): a word the service timed away from its sound stands out
  const late = g.aligned.map(([i, j]) => ({ w: caps[i], d: Number((caps[i].start - heard.words[j].start).toFixed(3)) })).filter((x) => Math.abs(x.d) > 0.3)
    .map((x) => ({ t: x.w.start, line: x.w.line, block: E.blockOfLine(x.w.line), word: x.w.word, map_minus_heard_s: x.d }));
  const check: VoiceCheck = { wer: Number(g.wer.toFixed(4)), words: caps.length, heard: heard.words.length, mismatches, blocks: [...new Set(mismatches.map((m) => m.block))], word_times_off: late, track_sha256: o.again ? (last!.check.track_sha256 ?? shaFile(E.pacedWav)) : shaFile(E.pacedWav) };
  writeJson(path.join(E.voiceDir, `check-${k}.json`), check);
  report(E, check, heard, o.against);
  if (!o.again) E.journal('сверить слова', o.by, { result: `расхождение ${(check.wer * 100).toFixed(2)}%`, mismatches: mismatches.length });
  return check;
}

/**
 * «утвердить»: the voice as it is checked now becomes the episode's voice by somebody's word. Refused while a gate has
 * an error (3.1 on the text, 3.2 on the pauses), while the track is older than its takes or is not checked.
 */
export async function voiceApprove(dir: string, o: { by: string; basis?: string; voiceDir?: string }): Promise<{ by: string; at: string; sha256: string; basis?: string }> {
  if (!o.by?.trim()) throw new Error('утверждает кто-то: назови, кто');
  const E = open(dir, o.voiceDir), s = await voiceState(dir, { voiceDir: o.voiceDir });
  if (s.findings.some((f) => f.severity === 'error')) throw new Error('ворота 3.1 с ошибкой: утверждать нечего');
  if (!s.track?.fresh) throw new Error('дорожка старше дублей или её нет: сначала «выровнять темп»');
  if (s.track.gates.some((f) => f.severity === 'error')) throw new Error('ворота 3.2 с ошибкой (паузы): утверждать нельзя');
  if (!s.check?.fresh) throw new Error('эта дорожка не сверена: сначала «сверить слова»');
  const ear = earCheck(dir, { voiceDir: o.voiceDir });
  if (ear.joins.length) throw new Error(`стык фраз со звуком: ${ear.joins.map((j) => `после фразы ${j.after} ${j.kind}`).join(', ')}: перепиши блок`);
  const last = lastCheck(E.voiceDir)!;
  const heard = readJson<AsrResult>(path.join(E.voiceDir, `asr-${last.k}.json`));
  const approved = { by: o.by.trim(), at: new Date().toISOString(), sha256: shaFile(E.pacedWav), ...(o.basis?.trim() ? { basis: o.basis.trim() } : {}) };
  const prev = fs.existsSync(path.join(E.voiceDir, 'VOICE-REPORT.json')) ? readJson<{ shift_vs_old?: unknown }>(path.join(E.voiceDir, 'VOICE-REPORT.json')) : {};
  const rep = report(E, last.check, heard, undefined, approved);
  if (prev.shift_vs_old) writeJson(path.join(E.voiceDir, 'VOICE-REPORT.json'), { ...rep, shift_vs_old: prev.shift_vs_old });
  E.journal('утвердить', o.by, { result: `утверждён${approved.basis ? `: ${approved.basis}` : ''}`, seconds: s.track.pacedS, wer: s.check.wer, loud_off: ear.loudOff.length });
  return approved;
}

function inThread<T>(op: 'pace' | 'check', dir: string, o: Record<string, unknown>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const w = new Worker(new URL('./voice-worker.ts', import.meta.url), { workerData: { op, dir, o } });
    let settled = false;
    w.on('message', (m: { result?: T; error?: string }) => { settled = true; if (m.error) reject(new Error(m.error)); else resolve(m.result as T); });
    w.on('error', (e) => { settled = true; reject(e); });
    w.on('exit', (code) => { if (!settled) reject(new Error(`операция голоса оборвалась (код ${code})`)); });
  });
}
/** «выровнять темп» in a thread of its own: the calling process (the window) stays free */
export function voicePaceInThread(dir: string, o: { by?: string; voiceDir?: string } = {}): Promise<PaceOpResult> { return inThread('pace', dir, o); }
/** «сверить слова» in a thread of its own (the recogniser runs for about a minute) */
export function voiceCheckInThread(dir: string, o: { by?: string; again?: boolean; against?: string; voiceDir?: string } = {}): Promise<VoiceCheck> { return inThread('check', dir, o); }

/** the journal of the voice step, newest last */
export function voiceJournal(dir: string, voiceDir = path.join(dir, VOICE_DIR)): { at: string; op: string; by: string; result?: string }[] {
  const f = path.join(voiceDir, 'journal.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}
