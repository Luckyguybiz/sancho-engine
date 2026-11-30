// The audio tags of a line. The voices of the new films are ordered with tags in the text ([laughs], [whispers],
// [screams]: Eleven v4 plays them, the coordinator, 1 Dec 2026: they stay, the takes are livelier). A tag is a direction
// to the voice, not a word: it is never printed (captions, subtitles), never counted (words a minute, letters a second),
// and the mouth and the gestures do not move on it as on a word. The take key keeps the text as ordered.
import type { Alignment } from './gestures.ts';

/** a tag: a word or a few in square brackets */
export const TAG = /\[[^\]\n]{1,40}\]/g;

/** the text as it is heard and shown: no tags, no double spaces, no space before a mark */
export function spokenText(text: string): string {
  if (!text.includes('[')) return text;
  return text.replace(TAG, ' ').replace(/\s+/g, ' ').replace(/\s+([,.!?…])/g, '$1').trim();
}

/** does a text that is shown still carry a tag */
export const hasTag = (text: string): boolean => new RegExp(TAG.source).test(text);

/** the alignment of a take without the characters of its tags (and the spaces they leave), so its characters are the
 *  characters of spokenText(text) with their own times */
export function spokenAlignment(text: string, al: Alignment | null | undefined): Alignment | null | undefined {
  if (!al || !text.includes('[') || al.characters.length !== al.starts.length) return al;
  const keep = new Array<boolean>(al.characters.length).fill(true), chars = al.characters.join('');
  for (const m of chars.matchAll(TAG)) for (let i = m.index; i < m.index + m[0].length; i++) keep[i] = false;
  const out: Alignment = { characters: [], starts: [], ends: [] };
  for (let i = 0; i < al.characters.length; i++) {
    if (!keep[i]) continue;
    const c = al.characters[i], last = out.characters[out.characters.length - 1];
    // (a space where a tag was: one space between two words, none at the start or before a mark)
    if (/\s/.test(c) && (last === undefined || /\s/.test(last))) continue;
    if (/[,.!?…]/.test(c) && last !== undefined && /\s/.test(last)) { out.characters.pop(); out.starts.pop(); out.ends.pop(); }
    out.characters.push(c); out.starts.push(al.starts[i]); out.ends.push(al.ends[i]);
  }
  while (out.characters.length && /\s/.test(out.characters[out.characters.length - 1])) { out.characters.pop(); out.starts.pop(); out.ends.pop(); }
  return out;
}
