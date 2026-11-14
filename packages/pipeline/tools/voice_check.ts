// Speech recognition against the voice map (requirement 3.1 after generation: nobody checks by ear): the words a
// recogniser hears in the assembled voice against the words of the approved text, by edit distance; every mismatch is
// named with its line and block, so only that block is generated again.
//   node voice_check.ts VOICE_EP_DIR ASR.json [OUT.json]
import fs from 'node:fs';
import path from 'node:path';
import { captionGates } from '@sancho/gates';
import type { Word } from '@sancho/schema';

const [dir, asrFile, outFile] = process.argv.slice(2);
const map = JSON.parse(fs.readFileSync(path.join(dir, 'audio/voice-map-en.json'), 'utf8')) as { lines: { id: number; words: { word: string; start: number; end: number }[] }[] };
const plan = JSON.parse(fs.readFileSync(path.join(dir, 'audio/voice-plan.json'), 'utf8')) as { blocks: Record<string, { lines: number[] }> };
const blockOf = (id: number) => Object.entries(plan.blocks).find(([, b]) => b.lines.includes(id))?.[0] ?? '?';
const words: (Word & { id: number })[] = [];
for (const l of map.lines) for (const w of l.words) words.push({ i: words.length, word: w.word, start: w.start, end: w.end, id: l.id });
const heard = JSON.parse(fs.readFileSync(asrFile, 'utf8')).words;
const r = captionGates(words, heard, { maxWer: 0.05 });
const rows = r.findings.filter((f) => f.t !== undefined).map((f) => {
  const w = words.reduce((b, x) => (Math.abs(x.start - (f.t as number)) < Math.abs(b.start - (f.t as number)) ? x : b), words[0]);
  return { t: f.t, line: w.id, block: blockOf(w.id), text: f.text };
});
const res = { wer: +r.wer.toFixed(4), words: words.length, heard: heard.length, mismatches: rows, blocks: [...new Set(rows.map((x) => x.block))] };
if (outFile) fs.writeFileSync(outFile, JSON.stringify(res, null, 1));
console.log(`WER ${(r.wer * 100).toFixed(1)}%, ${words.length} words, heard ${heard.length}`);
for (const x of rows) console.log(`  ${x.t?.toFixed(2)} s · line ${x.line} · block ${x.block} · ${x.text}`);
