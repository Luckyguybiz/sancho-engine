// Titles and descriptions against the channel's rules, and the form of a title duplicates are found by.
import type { PublishTextRules } from '@sancho/schema';

const DASHES = /[–—]/;
const TAG = /#[\p{L}\p{N}_]+/gu;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** a title as duplicates are compared: case, emoji, hashtags, punctuation and spacing aside */
export function normTitle(t: string): string {
  return String(t ?? '').normalize('NFKC').toLowerCase().replace(TAG, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** length in characters as a person counts them (an emoji with its modifiers is one) */
export function charCount(t: string): number {
  let n = 0;
  for (const _ of graphemes.segment(t)) n++;
  return n;
}

function lastGrapheme(t: string): string {
  let last = '';
  for (const g of graphemes.segment(t.trimEnd())) last = g.segment;
  return last;
}

/** a number with its word in the right form: plural(4, 'запись', 'записи', 'записей') is "4 записи" */
export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100, b = a % 10;
  return `${n} ${a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many}`;
}

const chars = (n: number) => plural(n, 'символа', 'символов', 'символов');

const what = { title: 'название', description: 'описание' } as const;
const inside = { title: 'в названии', description: 'в описании' } as const;

/** problems of a text by the rules, in words; [] when it passes */
export function checkText(kind: 'title' | 'description', text: string | undefined, r: PublishTextRules = {}): string[] {
  const t = String(text ?? '');
  const out: string[] = [];
  const name = what[kind];
  if (kind === 'title' && !t.trim()) return [`${name} пустое`];
  const n = charCount(t);
  if (r.min_chars !== undefined && n < r.min_chars) out.push(`${name} короче ${chars(r.min_chars)} (${n})`);
  if (r.max_chars !== undefined && n > r.max_chars) out.push(`${name} длиннее ${chars(r.max_chars)} (${n})`);
  if (r.emoji_at_end && !/\p{Extended_Pictographic}/u.test(lastGrapheme(t))) out.push(`${name} не кончается эмодзи`);
  if (r.max_emoji !== undefined) {
    let emoji = 0;
    for (const g of graphemes.segment(t)) if (/\p{Extended_Pictographic}/u.test(g.segment)) emoji++;
    if (emoji > r.max_emoji) out.push(`${inside[kind]} ${emoji} эмодзи, можно не больше ${r.max_emoji}`);
  }
  const found = [...t.matchAll(TAG)].map((m) => m[0].toLowerCase());
  const tags = new Set(found);
  if (r.max_hashtags !== undefined && found.length > r.max_hashtags) out.push(`${inside[kind]} ${plural(found.length, 'хэштег', 'хэштега', 'хэштегов')}, можно не больше ${r.max_hashtags}`);
  for (const h of r.required_hashtags ?? []) {
    const tag = (h.startsWith('#') ? h : `#${h}`).toLowerCase();
    if (!tags.has(tag)) out.push(`${inside[kind]} нет хэштега ${tag}`);
  }
  const low = t.toLowerCase();
  for (const w of r.forbidden ?? []) if (w && low.includes(w.toLowerCase())) out.push(`${name} содержит запрещённое «${w}»`);
  if (DASHES.test(t)) out.push(`${name} содержит длинное или среднее тире`);
  return out;
}
