// 3.6 captions match the speech: the caption words (the voice map words of the clip, one word per caption) against what a
// speech recogniser hears in the finished file. Alignment by edit distance over cleaned words; a caption word the voice
// does not say (or says differently) is a finding at its time. Pure: the recogniser runs outside (tools/asr_words.py).
import type { GateFinding, Word } from '@sancho/schema';
import { cleanWord } from '@sancho/core';

export interface HeardWord { word: string; start: number; end: number; p?: number }
const norm = (w: string) => cleanWord(w).replace(/[.$,]/g, '').replace(/^(\d+)000$/, '$1k');
const NUM: Record<string, string> = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', twelve: '12', twenty: '20', hundred: '100', thousand: '1000' };
const same = (a: string, b: string) => a === b || NUM[a] === b || NUM[b] === a || (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a)));

export function captionGates(captions: Word[], heard: HeardWord[], opts = { maxWer: 0.1 }): { findings: GateFinding[]; wer: number; aligned: [number, number][] } {
  const A = captions.map((w) => norm(w.word)), B = heard.map((w) => norm(w.word));
  const n = A.length, m = B.length;
  const D: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (same(A[i - 1], B[j - 1]) ? 0 : 1));
  const aligned: [number, number][] = [];
  const findings: GateFinding[] = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + (same(A[i - 1], B[j - 1]) ? 0 : 1)) {
      if (!same(A[i - 1], B[j - 1])) findings.push({ gate: 'captions', requirement: '3.6', severity: 'warning', t: captions[i - 1].start, text: `титр «${captions[i - 1].word}», в речи «${heard[j - 1].word}»` });
      aligned.push([i - 1, j - 1]); i--; j--;
    } else if (i > 0 && D[i][j] === D[i - 1][j] + 1) {
      findings.push({ gate: 'captions', requirement: '3.6', severity: 'warning', t: captions[i - 1].start, text: `титр «${captions[i - 1].word}» не слышен в речи` }); i--;
    } else { j--; }
  }
  findings.reverse(); aligned.reverse();
  const wer = n ? D[n][m] / n : 0;
  if (wer > opts.maxWer) findings.unshift({ gate: 'captions', requirement: '3.6', severity: 'error', text: `титры расходятся с речью: ${Math.round(wer * 100)}% слов (допустимо ${Math.round(opts.maxWer * 100)}%)` });
  return { findings, wer, aligned };
}
