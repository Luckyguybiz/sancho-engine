// Voice and story gates before any credits are spent:
// 3.1 the text sent to ElevenLabs is the approved script word for word, with the channel voice and Nikita's settings
//     (voice "roblox истории" rmPNNPiTz4z56MDYZdCO since 6 Nov 2026, speed 1.0: the voice is never sped up);
// 2.5 our own story: no long run of words, no large share of five-word phrases and no title taken from a reference
//     transcript (tools/ref_transcripts.py makes them with faster-whisper).
import type { GateFinding } from '@sancho/schema';
import { cleanWord } from '@sancho/core';

const words = (s: string) => s.split(/\s+/).map((w) => cleanWord(w).replace(/[^a-z0-9$']/g, '')).filter(Boolean);

export interface VoiceRequest { text: string; voiceId: string; model?: string; settings?: { stability?: number; similarity_boost?: number; speed?: number } }
export interface VoiceRules { voiceId: string; stability: number; similarity: number; speed: number }
export const VOICE_RULES: VoiceRules = { voiceId: 'rmPNNPiTz4z56MDYZdCO', stability: 0.5, similarity: 0.75, speed: 1.0 };

export interface VoiceSettings { stability?: number; similarity_boost?: number; speed?: number }

/** the gate of a finding that waits for Nikita's word: a release does not pass it until the word is written in the
 *  episode document (script.json voice_word); a draft is built with it */
export const NEEDS_WORD = 'voice-word';

/**
 * 3.1 settings (coordinator, 14 Nov): the take against the settings the episode declares, and the episode against the
 * channel rule (Nikita's decision: Eleven v4, stability 0.50, similarity 0.75, speed 1.0). A take made with other
 * settings than the episode declares is an error. An episode that departs from the channel rule (granny-loud was voiced
 * with stability 0.38) is shown on its own: a warning that waits for Nikita's word, then a note once the word is written.
 * The speed is never other than 1.0: the voice is not sped up.
 */
export function voiceSettingsGates(take: VoiceSettings | null, episode: VoiceSettings | null, o: { word?: boolean } = {}, R: VoiceRules = VOICE_RULES): GateFinding[] {
  const out: GateFinding[] = [];
  const names: [keyof VoiceSettings, string, number][] = [['stability', 'stability', R.stability], ['similarity_boost', 'similarity', R.similarity], ['speed', 'скорость', R.speed]];
  const differs = (a?: number, b?: number) => a !== undefined && b !== undefined && Math.abs(a - b) > 1e-6;
  if (take && episode) for (const [k, name] of names) if (differs(take[k], episode[k])) out.push({ gate: 'voice', requirement: '3.1', severity: 'error', text: `дубль записан с ${name} ${take[k]}, в документе эпизода ${episode[k]}` });
  const ep = episode ?? take;
  if (!ep) return out;
  if (differs(ep.speed, R.speed)) out.push({ gate: 'voice', requirement: '3.1', severity: 'error', text: `скорость ${ep.speed}: голос не ускоряем, нужна ${R.speed}` });
  const off = names.filter(([k]) => k !== 'speed').filter(([k, , rule]) => differs(ep[k], rule)).map(([k, name, rule]) => `${name} ${ep[k]} при правиле канала ${rule}`);
  if (off.length) {
    out.push(o.word
      ? { gate: 'voice', requirement: '3.1', severity: 'info', text: `голос эпизода: ${off.join(', ')}, слово Никиты записано` }
      : { gate: NEEDS_WORD, requirement: '3.1', severity: 'warning', text: `голос эпизода: ${off.join(', ')}: нужно слово Никиты, выпуск без него не проходит` });
  }
  return out;
}

/** 3.1: the request against the locked script; every word that differs is named with its place */
export function voiceGates(req: VoiceRequest, script: { phrases: { n: number; text: string }[] }, R: VoiceRules = VOICE_RULES): GateFinding[] {
  const out: GateFinding[] = [];
  const add = (text: string) => out.push({ gate: 'voice', requirement: '3.1', severity: 'error', text });
  if (req.voiceId !== R.voiceId) add(`голос ${req.voiceId}, нужен ${R.voiceId} («roblox истории»)`);
  const st = req.settings ?? {};
  if (st.speed !== undefined && Math.abs(st.speed - R.speed) > 1e-6) add(`скорость ${st.speed}: голос не ускоряем, нужна ${R.speed}`);
  if (st.stability !== undefined && Math.abs(st.stability - R.stability) > 1e-6) add(`stability ${st.stability}, нужна ${R.stability}`);
  if (st.similarity_boost !== undefined && Math.abs(st.similarity_boost - R.similarity) > 1e-6) add(`similarity ${st.similarity_boost}, нужна ${R.similarity}`);
  // word for word: a minimal edit script between the locked text and the request
  const A = script.phrases.flatMap((p) => words(p.text).map((w) => ({ w, n: p.n })));
  const B = words(req.text);
  const n = A.length, m = B.length;
  const D: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (A[i - 1].w === B[j - 1] ? 0 : 1));
  const diffs: string[] = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + (A[i - 1].w === B[j - 1] ? 0 : 1)) {
      if (A[i - 1].w !== B[j - 1]) diffs.push(`фраза ${A[i - 1].n}: «${A[i - 1].w}» стало «${B[j - 1]}»`);
      i--; j--;
    } else if (i > 0 && D[i][j] === D[i - 1][j] + 1) { diffs.push(`фраза ${A[i - 1].n}: пропущено «${A[i - 1].w}»`); i--; }
    else { diffs.push(`лишнее «${B[j - 1]}»${i > 0 ? ` после фразы ${A[i - 1].n}` : ' в начале'}`); j--; }
  }
  for (const d of diffs.reverse()) add(`текст озвучки не совпадает со сценарием: ${d}`);
  return out;
}

export interface RefTranscript { id: string; title?: string; text: string }
export interface SimilarityRules { shingle: number; share_max: number; run_max: number; title_max: number }
export const SIMILARITY_RULES: SimilarityRules = { shingle: 5, share_max: 0.1, run_max: 8, title_max: 0.6 };

/** 2.5: our script against every reference transcript */
export function similarityGates(script: { title?: string; phrases: { text: string }[] }, refs: RefTranscript[], R: SimilarityRules = SIMILARITY_RULES): { findings: GateFinding[]; worst: { id: string; share: number; run: number; title: number } | null } {
  const findings: GateFinding[] = [];
  const add = (text: string) => findings.push({ gate: 'story', requirement: '2.5', severity: 'error', text });
  const ours = words(script.phrases.map((p) => p.text).join(' '));
  const grams = (ws: string[]) => new Set(ws.map((_, i) => ws.slice(i, i + R.shingle).join(' ')).filter((g) => g.split(' ').length === R.shingle));
  const mine = grams(ours);
  const tw = new Set(words(script.title ?? ''));
  let worst: { id: string; share: number; run: number; title: number } | null = null;
  for (const ref of refs) {
    const theirs = words(ref.text);
    const g = grams(theirs);
    let shared = 0;
    for (const x of mine) if (g.has(x)) shared++;
    const share = mine.size ? shared / mine.size : 0;
    // longest common run of words (dynamic programming over the two word lists)
    let run = 0, at = 0;
    let prev = new Array(theirs.length + 1).fill(0);
    for (let i = 1; i <= ours.length; i++) {
      const cur = new Array(theirs.length + 1).fill(0);
      for (let j = 1; j <= theirs.length; j++) if (ours[i - 1] === theirs[j - 1]) { cur[j] = prev[j - 1] + 1; if (cur[j] > run) { run = cur[j]; at = i; } }
      prev = cur;
    }
    const rt = new Set(words(ref.title ?? ''));
    const inter = [...tw].filter((x) => rt.has(x)).length;
    const title = tw.size && rt.size ? inter / new Set([...tw, ...rt]).size : 0;
    if (!worst || share + run / 100 > worst.share + worst.run / 100) worst = { id: ref.id, share: +share.toFixed(3), run, title: +title.toFixed(2) };
    if (share > R.share_max) add(`${Math.round(share * 100)}% пятисловий совпадает с референсом ${ref.id}`);
    if (run > R.run_max) add(`${run} слов подряд как в референсе ${ref.id}: «${ours.slice(at - run, at).join(' ')}»`);
    if (title > R.title_max) add(`название похоже на референс ${ref.id} «${ref.title}»`);
  }
  return { findings, worst };
}
