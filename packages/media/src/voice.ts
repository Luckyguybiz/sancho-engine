// Voice: the provider behind an interface (ElevenLabs today, a local voice later) and the assembly of a voice track and
// its word map from the generated takes (port of tools/pipeline/stages/voice voice.py build_en with b2.py and asm.py).
// Rules that are code, not settings: speed is always 1.0 (C2: the voice is never sped up or stretched), gate 3.1 runs
// before any request that spends characters, the key comes only from the system key store (platform) and is never
// printed, takes are cached under the hash of text and settings so an unchanged block is never generated again.
import crypto from 'node:crypto';
import type { GateFinding } from '@sancho/schema';
import { voiceGates, voiceSettingsGates, VOICE_RULES, type VoiceRules, type VoiceSettings as EpisodeVoice } from '@sancho/gates';
import { SR, type Pcm } from './audio.ts';

export interface VoiceSettings { voiceId: string; model: string; stability: number; similarity: number; speed: 1 }

/**
 * The voice an episode gets when its document says nothing: the channel rule, Nikita's decision (gates VOICE_RULES:
 * Eleven v4, stability 0.50, similarity 0.75), speed always 1.0. One config: nothing here repeats the numbers. An
 * episode that departs from the rule writes its own settings in its document (granny-loud: 0.38), and gate 3.1 shows
 * the departure as waiting for Nikita's word (NEEDS_WORD) until the word is written there.
 */
export const CHANNEL_VOICE: VoiceSettings = { voiceId: VOICE_RULES.voiceId, model: 'eleven_v4', stability: VOICE_RULES.stability, similarity: VOICE_RULES.similarity, speed: 1 };

export interface Alignment { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] }
export interface Take { pcm: Float32Array; rate: number; alignment: Alignment }

export interface KeyStore { get(name: string): Promise<string | null> }

export interface VoiceProvider {
  readonly name: string;
  /** characters left on the account, when the provider counts them */
  remaining?(): Promise<{ chars: number; tier?: string }>;
  generate(text: string, v: VoiceSettings, language?: string): Promise<Take>;
}

/** C2: a request with any speed but 1.0 cannot be made */
export function assertSpeed(v: { speed: number }): void {
  if (v.speed !== 1) throw new Error(`скорость голоса ${v.speed}: голос не ускоряется и не замедляется (C2)`);
}

/** ElevenLabs text to speech with character timings, pcm 48 kHz. The key is read from the key store on each call. */
export class ElevenLabs implements VoiceProvider {
  readonly name = 'elevenlabs';
  private readonly keys: KeyStore;
  private readonly fetchFn: typeof fetch;
  constructor(keys: KeyStore, fetchFn: typeof fetch = fetch) { this.keys = keys; this.fetchFn = fetchFn; }
  private async key(): Promise<string> {
    const k = await this.keys.get('elevenlabs-api-key');
    if (!k) throw new Error('нет ключа ElevenLabs в хранилище системы (elevenlabs-api-key)');
    return k;
  }
  async remaining(): Promise<{ chars: number; tier?: string }> {
    const r = await this.fetchFn('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': await this.key() } });
    if (!r.ok) throw new Error(`ElevenLabs: подписка, код ${r.status}`);
    const d = (await r.json()) as { character_limit: number; character_count: number; tier?: string };
    return { chars: d.character_limit - d.character_count, tier: d.tier };
  }
  async generate(text: string, v: VoiceSettings, language?: string): Promise<Take> {
    assertSpeed(v);
    const body: Record<string, unknown> = { text, model_id: v.model, voice_settings: { stability: v.stability, similarity_boost: v.similarity, speed: 1.0 } };
    if (language && language !== 'en') body.language_code = language;
    const r = await this.fetchFn(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(v.voiceId)}/with-timestamps?output_format=pcm_48000`, {
      method: 'POST', headers: { 'xi-api-key': await this.key(), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`ElevenLabs: код ${r.status}`); // the body may echo the request; it is not printed
    const d = (await r.json()) as { audio_base64: string; alignment: Alignment };
    const b = Buffer.from(d.audio_base64, 'base64');
    const pcm = new Float32Array(b.length >> 1);
    for (let i = 0; i < pcm.length; i++) pcm[i] = b.readInt16LE(i * 2) / 32768;
    return { pcm, rate: SR, alignment: d.alignment };
  }
}

/** a provider for tests and dry runs: silence with evenly spread character times, counts what it was asked */
export class StubVoice implements VoiceProvider {
  readonly name = 'stub';
  calls: { text: string; v: VoiceSettings }[] = [];
  async remaining() { return { chars: 1e9 }; }
  async generate(text: string, v: VoiceSettings): Promise<Take> {
    assertSpeed(v);
    this.calls.push({ text, v });
    const per = 0.06, chars = [...text];
    const n = Math.round((chars.length * per + 0.2) * SR);
    const pcm = new Float32Array(n);
    // a tone while a character is spoken, silence at spaces: the assembly finds words and pauses in it
    chars.forEach((c, i) => { if (c.trim()) for (let k = Math.round(i * per * SR); k < Math.round((i + 1) * per * SR); k++) pcm[k] = 0.2 * Math.sin((2 * Math.PI * 220 * k) / SR); });
    // a word decays over 30 ms as a voice does (a tone that stops at once reads as a word cut off)
    const d = Math.round(0.03 * SR);
    for (let k = 1; k < n; k++) if (pcm[k - 1] !== 0 && pcm[k] === 0 && (k + 1 >= n || pcm[k + 1] === 0)) for (let j = 1; j <= d && k - j >= 0; j++) pcm[k - j] *= (j - 1) / d;
    return { pcm, rate: SR, alignment: { characters: chars, character_start_times_seconds: chars.map((_, i) => i * per), character_end_times_seconds: chars.map((_, i) => (i + 1) * per) } };
  }
}

/**
 * A provider that refuses a request that would pass a budget of characters (Nikita's limit for an episode): `spent` is
 * what has been sent so far, counted by the caller where the takes are saved. Nothing is requested past the limit.
 */
export function withBudget(p: VoiceProvider, budget: number, spent: () => number): VoiceProvider {
  return {
    name: p.name,
    ...(p.remaining ? { remaining: () => p.remaining!() } : {}),
    async generate(text, v, language) {
      const s = spent();
      if (s + text.length > budget) throw new Error(`предел ${budget} символов: потрачено ${s}, запрос ${text.length}. Стоп до слова Никиты.`);
      return p.generate(text, v, language);
    },
  };
}

// ---------------------------------------------------------------- plan, key, gate

export interface VoicePlan {
  voice_id: string; model: string; settings: { stability: number; similarity_boost: number; speed: number };
  narrator: string; narrator_tag: string; blocks: Record<string, { lines: number[]; tag: string }>;
  speakers: Record<string, string>; pauses: Record<string, number>; tail: number;
}
export const PLAN_DEFAULTS = { narrator: 'N', narrator_tag: '[fast-paced, energetic storyteller] ', speakers: {}, pauses: {}, tail: 0.8 };

/** a voice plan from the episode's document; what it leaves out is the channel voice (never another speed) */
export function voicePlan(p: Partial<VoicePlan> & { blocks: VoicePlan['blocks'] }): VoicePlan {
  return {
    ...PLAN_DEFAULTS, voice_id: CHANNEL_VOICE.voiceId, model: CHANNEL_VOICE.model, ...p,
    settings: { stability: CHANNEL_VOICE.stability, similarity_boost: CHANNEL_VOICE.similarity, speed: 1.0, ...(p.settings ?? {}) },
  };
}

export function blockText(plan: VoicePlan, texts: Record<number, string>, name: string): string {
  const b = plan.blocks[name];
  return b.tag + b.lines.map((i) => { const t = texts[i]; if (t === undefined) throw new Error(`строка ${i} блока ${name} не найдена в сценарии`); return t; }).join(' ');
}

/** Python json.dumps(obj, ensure_ascii=False, sort_keys=True) for the take key (settings are floats there: 1.0) */
function pyDumps(x: unknown): string {
  if (typeof x === 'string') return JSON.stringify(x);
  if (typeof x === 'number') return Number.isInteger(x) ? `${x}.0` : String(x);
  if (Array.isArray(x)) return `[${x.map(pyDumps).join(', ')}]`;
  const o = x as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}: ${pyDumps(o[k])}`).join(', ')}}`;
}

/** the cache key of a take, the same as voice.py block_key: a take is generated once per text and settings */
export function takeKey(plan: VoicePlan, lang: string, text: string): string {
  return 'h' + crypto.createHash('sha256').update(pyDumps([lang, text, plan.voice_id, plan.model, plan.settings]), 'utf8').digest('hex').slice(0, 8);
}

export interface GenerateRequest {
  plan: VoicePlan; texts: Record<number, string>; lang: 'en';
  /** the locked script the text must match word for word (3.1) */
  script: { phrases: { n: number; text: string }[] };
  have: (name: string, key: string) => boolean;    // a take with this key is cached
  save: (name: string, key: string, take: Take, meta: { text: string; ids: number[]; tag: string }) => void;
  reserve?: number;                                   // characters to keep for fixes (3000)
  rules?: VoiceRules;
  /** the voice settings the episode document declares (null: none) and whether Nikita's word is written there */
  episodeVoice?: EpisodeVoice | null;
  word?: boolean;
}

/**
 * Generate the blocks that are not cached. Gate 3.1 first (text against the locked script, voice, settings, speed);
 * then the account balance; nothing is requested when either fails. Returns what was sent.
 */
export async function generateTakes(provider: VoiceProvider, r: GenerateRequest): Promise<{ findings: GateFinding[]; generated: string[]; cached: string[]; chars: number }> {
  const plan = r.plan;
  const v: VoiceSettings = { voiceId: plan.voice_id, model: plan.model, stability: plan.settings.stability, similarity: plan.settings.similarity_boost, speed: plan.settings.speed as 1 };
  const names = Object.keys(plan.blocks);
  const todo = names.filter((n) => !r.have(n, takeKey(plan, r.lang, blockText(plan, r.texts, n))));
  const cached = names.filter((n) => !todo.includes(n));
  // 3.1 on the whole text the plan would send (tags are delivery, not words of the script): words, voice and speed
  // against the channel; the settings against the episode document and the channel rule (a departure waits for Nikita's
  // word: a warning, a draft may be voiced, a release may not pass)
  const spoken = names.map((n) => plan.blocks[n].lines.map((i) => r.texts[i]).join(' ')).join(' ').replace(/\s*\[[^\]]*\]\s*/g, ' ').trim();
  const R = r.rules ?? VOICE_RULES;
  const findings = [
    ...voiceGates({ text: spoken, voiceId: plan.voice_id, model: plan.model, settings: { speed: plan.settings.speed } }, r.script, R),
    ...voiceSettingsGates(plan.settings, r.episodeVoice ?? null, { word: r.word }, R),
  ];
  if (findings.some((f) => f.severity === 'error')) return { findings, generated: [], cached, chars: 0 };
  assertSpeed(v);
  const chars = todo.reduce((s, n) => s + blockText(plan, r.texts, n).length, 0);
  if (!todo.length) return { findings, generated: [], cached, chars: 0 };
  if (provider.remaining) {
    const left = await provider.remaining();
    if (left.chars - chars < (r.reserve ?? 3000)) throw new Error(`${provider.name}: осталось ${left.chars} символов, нужно ${chars} и запас ${r.reserve ?? 3000}. Стоп до решения Никиты.`);
  }
  for (const n of todo) {
    const text = blockText(plan, r.texts, n);
    const take = await provider.generate(text, v, r.lang);
    r.save(n, takeKey(plan, r.lang, text), take, { text, ids: plan.blocks[n].lines, tag: plan.blocks[n].tag });
  }
  return { findings, generated: todo, cached, chars };
}

// ---------------------------------------------------------------- the plan from the locked script (voice_prepare.py)

export interface DeliveryTag { before: string; tag: string }
export interface PreparedVoice { sha256: string; lines: Record<number, string>; texts: Record<number, string>; plan: VoicePlan }

/**
 * The voice plan from an approved script-locked-v*.md (port of pipeline/tools/voice_prepare.py): the file must have the
 * sha256 recorded next to it; its numbered lines are the words, never changed; one-word delivery tags go in square
 * brackets before an exact word; blocks by meaning: whole sentences, 14 to 28 words, at most 6 lines.
 */
export function prepareVoice(locked: Uint8Array, wantSha256: string, base: Partial<VoicePlan> = {}, tags: Record<string, DeliveryTag> = {}): PreparedVoice {
  const sha = crypto.createHash('sha256').update(locked).digest('hex');
  if (sha !== wantSha256.trim().split(/\s+/)[0]) throw new Error(`сценарий: sha256 ${sha.slice(0, 12)} не совпадает с утверждённым ${wantSha256.slice(0, 12)} (3.1)`);
  const lines: Record<number, string> = {};
  for (const l of Buffer.from(locked).toString('utf8').split(/\r?\n/)) { const m = /^(\d+)\.\s+(.+)$/.exec(l.trim()); if (m) lines[Number(m[1])] = m[2].trim(); }
  const ids = Object.keys(lines).map(Number).sort((a, b) => a - b);
  if (!ids.length || ids.some((v, i) => v !== i + 1)) throw new Error('сценарий: строки должны идти по номерам с 1 подряд');
  const texts: Record<number, string> = { ...lines };
  for (const [k, t] of Object.entries(tags)) {
    const n = Number(k);
    if (!/^\[[a-z ]+\]$/.test(t.tag) || t.tag.includes(' ')) throw new Error(`тег подачи «${t.tag}»: одно слово в квадратных скобках`);
    const words = (texts[n] ?? '').split(' ');
    const i = words.indexOf(t.before);
    if (i < 0) throw new Error(`тег подачи строки ${n}: нет слова «${t.before}»`);
    words.splice(i, 0, t.tag);
    texts[n] = words.join(' ');
  }
  const strip = (x: string) => x.replace(/\s*\[[^\]]*\]\s*/g, ' ').trim();
  for (const i of ids) if (strip(texts[i]) !== lines[i]) throw new Error(`тег подачи изменил текст строки ${i}`);
  const p = voicePlan({ ...base, blocks: {} });
  const letters = [...Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)), ...Array.from({ length: 19 }, (_, i) => `Z${i + 1}`)];
  const blocks: VoicePlan['blocks'] = {};
  let run: number[] = [], words = 0;
  const flush = () => { blocks[letters[Object.keys(blocks).length]] = { lines: run, tag: p.narrator_tag }; run = []; words = 0; };
  for (const i of ids) {
    run.push(i);
    words += lines[i].split(/\s+/).filter(Boolean).length;
    const end = /[.!?]$/.test(lines[i].replace(/"+$/, ''));
    if ((end && words >= 14) || run.length === 6 || words >= 28) flush();
  }
  if (run.length) flush();
  return { sha256: sha, lines, texts, plan: { ...p, blocks, speakers: {}, pauses: {}, tail: 0.8 } };
}

// ---------------------------------------------------------------- assembly (asm.py, b2.py, voice.py build_en)

const FR = Math.round(0.005 * SR); // 5 ms envelope frames

/** asm.env: RMS level in dB per 5 ms frame */
export function env5(x: Float32Array): Float64Array {
  const n = Math.floor(x.length / FR), e = new Float64Array(n);
  for (let k = 0; k < n; k++) { let s = 0; for (let i = k * FR; i < (k + 1) * FR; i++) s += x[i] * x[i]; e[k] = 20 * Math.log10(Math.sqrt(s / FR) + 1e-9); }
  return e;
}

/** asm.speech_bounds: first and last 5 ms frame above thr (samples) */
export function speechBounds(x: Float32Array, thr = -48): { a: number; b: number; e: Float64Array } {
  const e = env5(x);
  let first = -1, last = -1;
  for (let k = 0; k < e.length; k++) if (e[k] > thr) { if (first < 0) first = k; last = k; }
  if (first < 0) throw new Error('дубль без речи');
  return { a: first * FR, b: (last + 1) * FR, e };
}

/** asm.segments: source ranges with every silence longer than maxgap shortened to maxgap (tailkeep kept after speech) */
export function segments(x: Float32Array, o: { maxgap: number; thr?: number; lead: number; trail: number; tailkeep: number }): [number, number][] {
  const thr = o.thr ?? -48;
  let { a, b, e } = speechBounds(x, thr);
  a = Math.max(0, a - Math.trunc(o.lead * SR)); b = Math.min(x.length, b + Math.trunc(o.trail * SR));
  const segs: [number, number][] = [];
  let pos = a, k = Math.floor(a / FR);
  const end = Math.floor(b / FR);
  const runs: [number, number][] = [];
  while (k < end) {
    if (e[k] < thr) { let j = k; while (j < end && e[j] < thr) j++; if (((j - k) * FR) / SR > o.maxgap + 0.02) runs.push([k * FR, j * FR]); k = j; } else k++;
  }
  for (const [s, t] of runs) {
    const keep = Math.trunc(o.maxgap * SR), h1 = Math.trunc(Math.max(o.tailkeep, o.maxgap / 2) * SR), h2 = keep - h1;
    segs.push([pos, s + h1]); pos = t - h2;
  }
  segs.push([pos, b]);
  return segs;
}

export interface SegMap { src: number; out: number; len: number }

/**
 * asm.render: join the segments with 8 ms crossfades. The map says where each source sample lands. Fixed against the
 * old code: there every segment after a cut was mapped one crossfade (8 ms) early, so words after a long pause inside a
 * line were timed early by 8 ms per cut.
 */
export function joinSegments(x: Float32Array, segs: [number, number][], xf = Math.trunc(0.008 * SR)): { y: Float32Array; map: SegMap[] } {
  const parts: Float32Array[] = [];
  const map: SegMap[] = [];
  let cur = 0;
  segs.forEach(([s, t], k) => {
    let seg = x.slice(s, t);
    if (k > 0) {
      const prev = parts[parts.length - 1];
      const n = Math.min(xf, seg.length, prev.length);
      for (let i = 0; i < n; i++) { const w = n > 1 ? i / (n - 1) : 1; prev[prev.length - n + i] = prev[prev.length - n + i] * (1 - w) + seg[i] * w; }
      map.push({ src: s, out: cur - n, len: n }); // the crossfaded head sits under the previous tail
      seg = seg.slice(n);
      map.push({ src: s + n, out: cur, len: seg.length });
    } else map.push({ src: s, out: cur, len: seg.length });
    parts.push(seg); cur += seg.length;
  });
  const y = new Float32Array(cur);
  let o = 0;
  for (const p of parts) { y.set(p, o); o += p.length; }
  return { y, map };
}

/** asm.src2out: source seconds to output seconds; a time inside a cut snaps to the nearest kept edge */
export function srcToOut(map: SegMap[], t: number): number {
  const s = Math.trunc(t * SR);
  for (const m of map) if (m.src <= s && s < m.src + m.len) return (m.out + s - m.src) / SR;
  let best = map[0], bd = Infinity;
  for (const m of map) { const d = Math.min(Math.abs(s - m.src), Math.abs(s - (m.src + m.len))); if (d < bd) { bd = d; best = m; } }
  return s < best.src ? best.out / SR : (best.out + best.len) / SR;
}

export interface LineWord { word: string; start: number; end: number }

/**
 * Where a block take is split between two lines (5 ms frames). b2.lines_of took the quietest frame between the last
 * character of one line and the first of the next. The service's character times can run late by 0.1 to 0.3 s after a
 * sentence, and that frame then lies inside the next word (granny-loud: "her.|Then" at stability 0.5 in two takes
 * running, "backpack.|She" and "breath.|And" in the first take: the word was split and 0.16 s of silence put in it).
 * So when that frame is in sound (above -40 dB) and the stretch from the start of the last word before the boundary to
 * the end of the first word after it holds true silence (40 ms or more under -55 dB, 20 dB quieter than the frame),
 * the split goes to the middle of the longest such silence. Lines spoken without a pause are split as before.
 */
function lineCut(A: Alignment, e: Float64Array, a: { p0: number; p1: number }, b: { p0: number; p1: number }): { cut: number; narrow: number; moved: boolean } {
  const st = A.character_start_times_seconds, en = A.character_end_times_seconds, ch = A.characters;
  const pe = en[a.p1 - 1], ns = st[b.p0];
  const lo = Math.trunc(Math.min(pe, ns) / 0.005), hi = Math.trunc(Math.max(pe, ns) / 0.005) + 1;
  const top = hi > lo ? Math.min(hi, e.length - 1) : lo;
  let narrow = lo;
  for (let q = lo; q <= top && q < e.length; q++) if (e[q] < e[narrow]) narrow = q;
  if (!(e[narrow] > -40)) return { cut: narrow, narrow, moved: false };
  let ws = a.p1 - 1, we = b.p0;
  while (ws > a.p0 && !/\s/.test(ch[ws - 1])) ws--;
  while (we < b.p1 - 1 && !/\s/.test(ch[we + 1])) we++;
  const w0 = Math.trunc(st[ws] / 0.005), w1 = Math.min(e.length - 1, Math.trunc(en[we] / 0.005));
  let best: [number, number] | null = null;
  for (let q = w0; q <= w1; ) {
    if (e[q] < -55) { let j = q; while (j <= w1 && e[j] < -55) j++; if (j - q >= 8 && (!best || j - q > best[1] - best[0])) best = [q, j]; q = j; } else q++;
  }
  if (!best) return { cut: narrow, narrow, moved: false };
  let k = best[0];
  for (let q = best[0]; q < best[1]; q++) if (e[q] < e[k]) k = q;
  // the middle of the silence: the tail of one line and the breath before the other each keep their half
  return e[k] < e[narrow] - 20 ? { cut: (best[0] + best[1]) >> 1, narrow, moved: true } : { cut: narrow, narrow, moved: false };
}

/** b2.lines_of: split a block take into its lines between them (lineCut); word times per line */
export function linesOf(take: Take, meta: { ids: number[]; tag: string }, texts: Record<number, string>): { id: number; y: Float32Array; words: LineWord[] }[] {
  const A = take.alignment, st = A.character_start_times_seconds, en = A.character_end_times_seconds, ch = A.characters;
  const x = take.pcm, e = env5(x);
  let pos = [...meta.tag].length;
  const spans = meta.ids.map((i) => { const L = [...texts[i]].length; const s = { i, p0: pos, p1: pos + L }; pos += L + 1; return s; });
  const cuts = spans.slice(0, -1).map((sp, k) => lineCut(A, e, sp, spans[k + 1]).cut * FR);
  return spans.map((sp, k) => {
    const c0 = k === 0 ? 0 : cuts[k - 1];
    const c1 = k === spans.length - 1 ? x.length : cuts[k];
    const words: LineWord[] = [];
    let cur: LineWord | null = null, inTag = false, tagAt: number | null = null;
    for (let q = sp.p0; q < sp.p1; q++) {
      const c = ch[q];
      // delivery tags inside a line ([whispers], [shouting]) steer the voice and are not spoken: no word, no caption.
      // The time the service gives a tag belongs to the word after it: a shouted word can sound under its tag while
      // its letters are squeezed in after the sound (granny-loud at stability 0.5: "[shouting] STOP!" sounded at
      // 5.04-5.28 s, the tag was given 4.96-5.28 and the letters 5.36-5.44, so the caption came after the shout)
      if (c === '[') { inTag = true; tagAt = st[q]; if (cur) { words.push(cur); cur = null; } continue; }
      if (inTag) { if (c === ']') inTag = false; continue; }
      if (/\s/.test(c)) { if (cur) { words.push(cur); cur = null; } }
      else if (!cur) { cur = { word: c, start: (tagAt ?? st[q]) - c0 / SR, end: en[q] - c0 / SR }; tagAt = null; }
      else { cur.word += c; cur.end = en[q] - c0 / SR; }
    }
    if (cur) words.push(cur);
    return { id: sp.i, y: x.slice(c0, c1), words };
  });
}

export interface LineCutFault { block?: string; before: number; after: number; cutS: number; cutDb: number; quietS: number; quietDb: number }

/**
 * The line boundaries of a block take where the service's character times ran late and the split was moved to the
 * silence next to it (lineCut): where the old split would have been (cutS, in sound) and where it is now (quietS).
 */
export function lineCutFaults(take: Take, meta: { ids: number[]; tag: string }, texts: Record<number, string>): LineCutFault[] {
  const e = env5(take.pcm), out: LineCutFault[] = [];
  let pos = [...meta.tag].length;
  const spans = meta.ids.map((i) => { const L = [...texts[i]].length; const sp = { i, p0: pos, p1: pos + L }; pos += L + 1; return sp; });
  for (let k = 0; k + 1 < spans.length; k++) {
    const c = lineCut(take.alignment, e, spans[k], spans[k + 1]);
    if (c.moved) out.push({ before: spans[k].i, after: spans[k + 1].i, cutS: Number((c.narrow * 0.005).toFixed(3)), cutDb: Math.round(e[c.narrow]), quietS: Number((c.cut * 0.005).toFixed(3)), quietDb: Math.round(e[c.cut]) });
  }
  return out;
}

/** b2.prep at speed 1: shorten long silences inside a line to maxgap, words mapped into the shortened clip */
export function prepLine(y: Float32Array, words: LineWord[], maxgap = 0.3): { c: Float32Array; o0: number; o1: number; words: LineWord[] } {
  const segs = segments(y, { maxgap, lead: 0.005, trail: 0.03, tailkeep: 0.085 });
  const { y: c, map } = joinSegments(y, segs);
  const { a, b } = speechBounds(y);
  const o0 = srcToOut(map, a / SR), o1 = srcToOut(map, b / SR);
  const clamp = (v: number) => Math.min(Math.max(v, o0), o1);
  const src = (t: number) => Math.min(Math.max(t, a / SR), b / SR);
  return { c, o0, o1, words: words.map((w) => ({ word: w.word, start: clamp(srcToOut(map, src(w.start))), end: clamp(srcToOut(map, src(w.end))) })) };
}

/** voice.py gain_fade: line RMS (speech frames) to -23 dB within +-4 dB, peak at most 0.89, fades at the edges (3 ms, longer where the edge is loud) */
export function gainFade(c: Float32Array): Float32Array {
  const e = env5(c);
  let s = 0, n = 0;
  for (let k = 0; k < e.length; k++) if (e[k] > -48) { for (let i = k * FR; i < (k + 1) * FR; i++) s += c[i] * c[i]; n += FR; }
  const rms = 10 * Math.log10(s / Math.max(1, n) + 1e-12);
  const g = 10 ** (Math.min(4, Math.max(-4, -23 - rms)) / 20);
  const y = Float32Array.from(c, (v) => v * g);
  let pk = 0;
  for (const v of y) pk = Math.max(pk, Math.abs(v));
  if (pk > 0.89) for (let i = 0; i < y.length; i++) y[i] *= 0.89 / pk;
  // the edges fade out in 3 ms where they are quiet; where a line was cut out of fluent speech (a sentence split
  // across two phrases: "Monday, she was | shorter") the edge is still loud, and 3 ms is a word cut off: there the
  // fade is 25 ms at the end and 10 ms at the start, a decay instead of a stop (times of the words do not move)
  const edgeDb = (a: number, b: number) => { let s2 = 0; for (let i = a; i < b; i++) s2 += y[i] * y[i]; return 10 * Math.log10(s2 / Math.max(1, b - a) + 1e-12); };
  const w10 = Math.trunc(0.01 * SR);
  const loudEnd = y.length > 4 * w10 && edgeDb(y.length - w10, y.length) > -35, loudStart = y.length > 4 * w10 && edgeDb(0, w10) > -35;
  const fOut = Math.min(y.length >> 1, Math.trunc((loudEnd ? 0.025 : 0.003) * SR)), fIn = Math.min(y.length >> 1, Math.trunc((loudStart ? 0.01 : 0.003) * SR));
  const ramp = (i: number, f: number, smooth: boolean) => { const w = f > 1 ? i / (f - 1) : 0; return smooth ? 0.5 - 0.5 * Math.cos(Math.PI * w) : w; };
  for (let i = 0; i < fIn; i++) y[i] *= ramp(i, fIn, loudStart);
  for (let i = 0; i < fOut; i++) y[y.length - 1 - i] *= ramp(i, fOut, loudEnd);
  return y;
}

export interface VoiceMapLine { id: number; speaker: string; text: string; src: string; start: number; end: number; words: LineWord[] }
export interface VoiceMap {
  language: string; version: string; model: string; speedup: 1; duration: number; words_total: number; words_per_sec: number;
  tail_s: number; sample_rate: number; lines: VoiceMapLine[];
}

const r3 = (x: number) => Number(x.toFixed(3));

/**
 * The voice track and its word map from the takes of every block (voice.py build_en): lines in order, each shortened
 * inside, levelled, with 0.19 s between lines of one speaker and 0.24 s on a change (or the plan's pause), a tail.
 */
export function assembleVoice(plan: VoicePlan, texts: Record<number, string>, takes: Record<string, { take: Take; meta: { ids: number[]; tag: string }; src: string }>): { voice: Pcm; map: VoiceMap } {
  const spk: Record<number, string> = {};
  for (const id of Object.keys(texts)) spk[Number(id)] = plan.narrator;
  for (const [k, v] of Object.entries(plan.speakers ?? {})) spk[Number(k)] = v;
  const pauses: Record<number, number> = {};
  for (const [k, v] of Object.entries(plan.pauses ?? {})) pauses[Number(k)] = Number(v);
  const lns = new Map<number, { y: Float32Array; words: LineWord[]; src: string }>();
  for (const name of Object.keys(plan.blocks)) {
    const t = takes[name];
    if (!t) throw new Error(`нет дубля блока ${name}`);
    if (t.take.rate !== SR) throw new Error(`дубль ${name}: ${t.take.rate} Гц, нужно ${SR}`);
    for (const l of linesOf(t.take, t.meta, texts)) lns.set(l.id, { y: l.y, words: l.words, src: t.src });
  }
  const ids = [...lns.keys()].sort((a, b) => a - b);
  const chunks: Float32Array[] = [];
  const out: VoiceMapLine[] = [];
  let cur = 0;
  ids.forEach((i, n) => {
    const L = lns.get(i)!;
    const p = prepLine(L.y, L.words);
    let c = gainFade(p.c), base: number, shift: number;
    if (n === 0) { shift = p.o0; c = c.slice(Math.trunc(p.o0 * SR)); base = 0; }
    else {
      const prev = ids[n - 1];
      const gap = pauses[prev] ?? (spk[prev] !== spk[i] ? 0.24 : 0.19);
      const sil = Math.max(0, gap - (0.03 + p.o0));
      const ns = Math.round(sil * SR);
      chunks.push(new Float32Array(ns)); cur += ns;
      base = cur / SR - p.o0; shift = 0;
    }
    chunks.push(c); cur += c.length;
    out.push({ id: i, speaker: spk[i], text: texts[i], src: L.src, start: r3(base + p.o0 - shift), end: r3(base + p.o1 - shift),
      words: p.words.map((w) => ({ word: w.word, start: base + w.start - shift, end: base + w.end - shift })) });
  });
  chunks.push(new Float32Array(Math.trunc((plan.tail + 0.03) * SR)));
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const voice = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { voice.set(c, o); o += c.length; }
  for (const line of out) {
    line.words = line.words.map((w) => ({ word: w.word, start: r3(Math.max(w.start, line.start)), end: r3(Math.min(Math.max(w.end, w.start + 0.02), line.end)) }));
    line.words[0].start = line.start;
    line.words[line.words.length - 1].end = line.end;
  }
  const dur = total / SR, nw = out.reduce((s, l) => s + l.words.length, 0);
  return { voice: { rate: SR, ch: [voice] }, map: { language: 'en', version: 'sancho-media', model: plan.model, speedup: 1, duration: r3(dur), words_total: nw, words_per_sec: Number((nw / dur).toFixed(2)), tail_s: plan.tail, sample_rate: SR, lines: out } };
}
