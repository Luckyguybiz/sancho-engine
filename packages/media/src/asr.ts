// Speech recognition with whisper.cpp (a bundled program with its model; replaces Python faster-whisper): words with
// times and probabilities for gate 3.6 (captions against speech) and the voice check after generation. The sound is
// handed over as 16 kHz mono 16-bit WAV written by own code; the full JSON output is parsed here.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { decodeAudio, wavBytes } from './audio.ts';
import type { MediaTools } from './tools.ts';

export interface HeardWord { word: string; start: number; end: number; p?: number }
export interface AsrResult { model: string; engine: 'whisper.cpp'; words: HeardWord[] }

interface WToken { text: string; offsets?: { from: number; to: number }; p?: number }
interface WSegment { text: string; offsets: { from: number; to: number }; tokens?: WToken[] }

const special = (t: string) => /^\s*(\[_|<\|)/.test(t);

/**
 * Words from whisper.cpp JSON (-oj or -ojf). With --max-len 1 --split-on-word each segment is one word with its own
 * times; otherwise words are built from tokens (a token that starts with a space starts a word).
 */
export function wordsFromWhisperJson(j: { transcription: WSegment[] }): HeardWord[] {
  const segs = j.transcription ?? [];
  const perWord = segs.length > 0 && segs.every((s) => s.text.trim().split(/\s+/).filter(Boolean).length <= 1);
  const out: HeardWord[] = [];
  if (perWord) {
    for (const s of segs) {
      const w = s.text.trim();
      if (!w || special(w)) continue;
      const ps = (s.tokens ?? []).filter((t) => !special(t.text) && t.p !== undefined).map((t) => t.p as number);
      out.push({ word: w, start: s.offsets.from / 1000, end: s.offsets.to / 1000, ...(ps.length ? { p: Number(Math.min(...ps).toFixed(3)) } : {}) });
    }
    return out;
  }
  let cur: HeardWord | null = null;
  for (const s of segs) for (const t of s.tokens ?? []) {
    if (special(t.text) || !t.offsets) continue;
    const startsWord = /^\s/.test(t.text) || !cur;
    const txt = t.text.trim();
    if (!txt) continue;
    if (startsWord) {
      if (cur) out.push(cur);
      cur = { word: txt, start: t.offsets.from / 1000, end: t.offsets.to / 1000, p: t.p };
    } else if (cur) { cur.word += txt; cur.end = t.offsets.to / 1000; if (t.p !== undefined) cur.p = Math.min(cur.p ?? 1, t.p); }
  }
  if (cur) out.push(cur);
  return out.map((w) => ({ ...w, ...(w.p !== undefined ? { p: Number(w.p.toFixed(3)) } : {}) }));
}

const fileShas = new Map<string, string>();
function fileSha(file: string): string {
  const st = fs.statSync(file), k = `${file}:${st.size}:${st.mtimeMs}`;
  let h = fileShas.get(k);
  if (!h) { h = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); fileShas.set(k, h); }
  return h;
}

/** the settings recognize() runs whisper.cpp with: a change here changes what is heard */
const RECOGNIZE_SETTINGS = 'beam 5, one word a segment, split on word, full json';

/**
 * What the recogniser is, by content: the program file, the model file and the settings of recognize(). The cache key
 * of anything it hears takes this (audit K2, 15 Nov: the key took the model's file name, so another model under the
 * same name, or a new whisper.cpp, kept the old words). null without a recogniser.
 */
export function recognizerId(tools: MediaTools, language = 'en'): string | null {
  if (!tools.has('whisper') || !tools.whisperModel) return null;
  const prog = tools.programFile?.('whisper') ?? null;
  return crypto.createHash('sha256').update([prog ? fileSha(prog) : 'program unknown', fileSha(tools.whisperModel), RECOGNIZE_SETTINGS, language].join('\n')).digest('hex');
}

/** recognise the speech of a video or sound file; English, beam 5, one word per segment */
export function recognize(tools: MediaTools, file: string, o: { language?: string; threads?: number; work?: string } = {}): AsrResult {
  if (!tools.has('whisper') || !tools.whisperModel) throw new Error('нет whisper.cpp или его модели: программа ставит их в комплекте (в дереве исходников node packages/desktop/tools/vendor.ts fetch)');
  const dir = fs.mkdtempSync(path.join(o.work ?? os.tmpdir(), 'asr-'));
  try {
    const pcm = decodeAudio(tools, file, { rate: 16000, channels: 1 });
    const wav = path.join(dir, 'a.wav');
    fs.writeFileSync(wav, wavBytes(pcm, 'pcm16'));
    const prefix = path.join(dir, 'out');
    tools.run('whisper', ['-m', tools.whisperModel, '-f', wav, '-l', o.language ?? 'en', '-t', String(o.threads ?? 4), '-bs', '5',
      '-ml', '1', '-sow', '-ojf', '-of', prefix, '-np']);
    const j = JSON.parse(fs.readFileSync(`${prefix}.json`, 'utf8'));
    return { model: path.basename(tools.whisperModel), engine: 'whisper.cpp', words: wordsFromWhisperJson(j) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
