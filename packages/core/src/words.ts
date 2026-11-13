// Words of the voice track and the small numeric helpers the port needs to match the old engine bit for bit.
import type { Word } from '@sancho/schema';

export interface VoiceMap { lines: { words: { word: string; start: number; end: number }[] }[] }

/** Flatten a voice map (tools voice-map-en.json) into global word indices, as shots.py does. */
export function wordsFromVoiceMap(vm: VoiceMap): Word[] {
  const out: Word[] = [];
  vm.lines.forEach((line, li) => {
    for (const w of line.words) out.push({ i: out.length, word: w.word, start: w.start, end: w.end, line: li });
  });
  return out;
}

/** shots.py clean_word: drop everything but letters, digits, underscore, apostrophe, dollar and dot; strip dots; lower case. */
export function cleanWord(w: string): string {
  return w.replace(/[^\p{L}\p{N}_'$.]/gu, '').replace(/^\.+|\.+$/g, '').toLowerCase();
}

/** Python round(x, n): halves go to the even neighbour (round(0.125, 2) == 0.12), unlike Math.round. */
export function pyRound(x: number, n = 0): number {
  const m = 10 ** n;
  const y = x * m;
  const f = Math.floor(y);
  const diff = y - f;
  let r: number;
  if (Math.abs(diff - 0.5) < 1e-9 * Math.max(1, Math.abs(y))) {
    // a true tie only when the decimal text of x ends in 5 at that digit
    const s = x.toFixed(n + 1);
    r = s.endsWith('5') && Math.abs(Number(s) - x) < 1e-12 * Math.max(1, Math.abs(x)) ? (f % 2 === 0 ? f : f + 1) : Math.round(y);
  } else r = Math.round(y);
  const out = r / m;
  return Object.is(out, -0) ? 0 : out;
}

/** time of word w plus dt, seconds of the voice track */
export function wordTime(words: readonly Word[], w: number, dt = 0): number {
  const x = words[w];
  if (!x) throw new Error(`word ${w} is outside the voice map (${words.length} words)`);
  return x.start + dt;
}
