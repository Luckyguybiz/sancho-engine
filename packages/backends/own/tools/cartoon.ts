// A series of cartoons from its store (ADR 0012, decision 41): one tool for the steps of a next video.
//
//   node packages/backends/own/tools/cartoon.ts check-series SERIES
//   node packages/backends/own/tools/cartoon.ts new-episode SERIES ID "TITLE" [--into DIR]
//   node packages/backends/own/tools/cartoon.ts check-script SCRIPT.json
//   node packages/backends/own/tools/cartoon.ts lines SCRIPT.json SERIES [--act ID] --out LINES.json
//   node packages/backends/own/tools/cartoon.ts check-plan PLAN.json --lib LIB [--video FILE]
//   node packages/backends/own/tools/cartoon.ts build PLAN.json OUT.mp4 --lib LIB [--fps 60]
//   node packages/backends/own/tools/cartoon.ts record SERIES EPISODE PART PLAN.json --lib LIB [--video FILE] [--status TEXT]
//   node packages/backends/own/tools/cartoon.ts report SERIES [--parts ep/part,ep/part]
//
// check-script holds the script (script.json) to the standard before anything is staged or voiced. lines writes the
// order of the voices from the script (voice-lines.ts takes it). check-plan and build are render-blocky's check and
// its master. record puts what a part of an episode shows by the standard into the registry of the series; report
// prints the registry as one table (a rule, its norm, the reference, every part) and the journal of the owner's remarks.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkScript, scriptLines, type Script } from '../src/script.ts';
import { checkSeries, loadSeries, newEpisode, recordPart, remarksTable, seriesTable } from '../src/series.ts';
import { standardTable, type Measured } from '../src/standard.ts';

const [cmd, ...rest] = process.argv.slice(2);
const opt = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
const pos = rest.filter((x, i) => !x.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--')));
const BLOCKY = fileURLToPath(new URL('./render-blocky.ts', import.meta.url));
const today = () => new Date().toISOString().slice(0, 10);
const blocky = (args: string[]) => { const r = spawnSync(process.execPath, [BLOCKY, ...args], { stdio: 'inherit' }); return r.status ?? 1; };
const need = (n: number, usage: string) => { if (pos.length < n) { console.log(`cartoon.ts ${usage}`); process.exit(2); } };

if (cmd === 'check-series') {
  need(1, 'check-series SERIES');
  const gaps = checkSeries(path.resolve(pos[0])), s = loadSeries(path.resolve(pos[0]));
  console.log(gaps.length ? `серия ${s.id}: пропуски (${gaps.length}):\n  ${gaps.join('\n  ')}` : `серия ${s.id}: героев ${Object.keys(s.heroes).length}, мест ${Object.keys(s.places).length}, музыки ${s.music.length}, пропусков нет`);
  process.exit(gaps.length ? 1 : 0);
} else if (cmd === 'new-episode') {
  need(3, 'new-episode SERIES ID "TITLE" [--into DIR]');
  const e = newEpisode(path.resolve(pos[0]), pos[1], pos[2], { date: today(), into: opt('--into') });
  console.log(`эпизод ${e.id} «${e.title}» создан: ${e.folder}\nдальше: заполнить script.json, проверить (check-script), написать постановку актов`);
} else if (cmd === 'check-script') {
  need(1, 'check-script SCRIPT.json');
  const s = JSON.parse(fs.readFileSync(path.resolve(pos[0]), 'utf8')) as Script, r = checkScript(s);
  console.log(r.misses.length ? `сценарий ${s.id} (версия ${s.version}): промахи (${r.misses.length}):\n  ${r.misses.join('\n  ')}` : `сценарий ${s.id} (версия ${s.version}): стандарт выполнен`);
  console.log(standardTable(r.measured, { only: ['script', 'plan'] }).split('\n').filter((l) => !l.includes('не измерено')).join('\n'));
  process.exit(r.misses.length ? 1 : 0);
} else if (cmd === 'lines') {
  need(2, 'lines SCRIPT.json SERIES [--act ID] --out LINES.json');
  const s = JSON.parse(fs.readFileSync(path.resolve(pos[0]), 'utf8')) as Script, series = loadSeries(path.resolve(pos[1])), out = opt('--out');
  if (!out) throw new Error('куда писать заказ: --out LINES.json');
  const lines = scriptLines(s, opt('--act')).map((l, i) => {
    const hero = Object.values(series.heroes).find((h) => h.role === s.speakers[l.who]) ?? series.heroes[l.who];
    if (!hero?.voice) throw new Error(`у говорящего ${l.who} (шаг ${l.step}) нет голоса в серии`);
    return { id: `${l.step}-${i + 1}-${l.who}`, voice: hero.voice.id, text: l.text, label: l.who, set: `${hero.voice.model}|${hero.voice.stability}|${hero.voice.similarity}` };
  });
  const sets = new Set(lines.map((l) => l.set));
  if (sets.size > 1) throw new Error(`у голосов серии разные модель и настройки (${[...sets].join('; ')}): заказ пишется одним набором`);
  const [model, stability, similarity] = [...sets][0]?.split('|') ?? [];
  fs.writeFileSync(path.resolve(out), JSON.stringify({ model, stability: Number(stability), similarity: Number(similarity), lines: lines.map(({ set: _set, ...l }) => l) }, null, 1) + '\n');
  console.log(`заказ голосов: ${lines.length} реплик, ${lines.reduce((n, l) => n + l.text.length, 0)} символов -> ${out}`);
} else if (cmd === 'check-plan') {
  need(1, 'check-plan PLAN.json --lib LIB [--video FILE]');
  process.exit(blocky([pos[0], path.join(path.dirname(path.resolve(pos[0])), 'check.mp4'), '--lib', opt('--lib') ?? '', '--check', '--table', ...(opt('--video') ? ['--video', opt('--video')!] : [])]));
} else if (cmd === 'build') {
  need(2, 'build PLAN.json OUT.mp4 --lib LIB [--fps 60]');
  process.exit(blocky([pos[0], pos[1], '--lib', opt('--lib') ?? '', '--master', ...(opt('--fps') ? ['--fps', opt('--fps')!] : [])]));
} else if (cmd === 'record') {
  need(4, 'record SERIES EPISODE PART PLAN.json --lib LIB [--video FILE] [--status TEXT]');
  const [dir, episode, part, plan] = pos, file = path.join(fs.mkdtempSync(path.join(path.dirname(path.resolve(plan)), '.measures-')), 'm.json');
  try {
    blocky([plan, path.join(path.dirname(file), 'x.mp4'), '--lib', opt('--lib') ?? '', '--check', '--measures', file, ...(opt('--video') ? ['--video', opt('--video')!] : [])]);
    const m = JSON.parse(fs.readFileSync(file, 'utf8')) as { plan: string; seconds: number; shots: number; measured: Measured[] };
    recordPart(path.resolve(dir), episode, { id: part, file: opt('--video') ? path.resolve(opt('--video')!) : undefined, date: today(), seconds: m.seconds, shots: m.shots, plan: m.plan, measured: m.measured }, { status: opt('--status') });
    console.log(`записано в реестр серии: ${episode} · ${part}, мерок ${m.measured.length}, не выполнено ${m.measured.filter((x) => x.ok === false).length}`);
  } finally { fs.rmSync(path.dirname(file), { recursive: true, force: true }); }
} else if (cmd === 'report') {
  need(1, 'report SERIES [--parts ep/part,ep/part]');
  const dir = path.resolve(pos[0]);
  console.log(`${seriesTable(dir, { parts: opt('--parts')?.split(',') })}\n\n${remarksTable(dir)}`);
} else {
  console.log('cartoon.ts check-series | new-episode | check-script | lines | check-plan | build | record | report (см. начало файла)');
  process.exit(2);
}
