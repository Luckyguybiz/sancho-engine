// The report of a build for a reader (coordinator, 15 Nov: the first full episode is judged by its report): where the
// video is, the time of every stage, the acceptance next to the reference, the notes before the render, and the findings
// of the gates by plan (errors as stretches, notes counted). One text for the command line, the file beside the video
// (<video>.report.md) and the app.
import path from 'node:path';
import type { GateFinding } from '@sancho/schema';
import type { BuildResult } from './build.ts';

const num = (x: number, d = 1) => x.toFixed(d).replace('.', ',');
const planKey = (p: string): [number, string] => { const m = /^(\d+)(\w*)$/.exec(p); return m ? [Number(m[1]), m[2]] : [1e9, p]; };

/** the error findings by plan: the plan's name, then requirement and text with how many stretches of each */
export function findingsByPlan(findings: GateFinding[], severity: GateFinding['severity'] = 'error'): { plan: string; items: { requirement: string; text: string; count: number }[] }[] {
  const by = new Map<string, Map<string, { requirement: string; text: string; count: number }>>();
  for (const f of findings) {
    if (f.severity !== severity || !f.plan) continue;
    const m = by.get(f.plan) ?? new Map();
    // one line for a kind of finding: the numbers of a stretch differ, the kind does not
    const kind = `${f.requirement} ${f.text.replace(/ \(от [\d,]+ до [\d,]+ с, проб \d+\)/, '').replace(/[\d.,]+/g, '#')}`;
    const e = m.get(kind) ?? { requirement: f.requirement, text: f.text, count: 0 };
    e.count++; m.set(kind, e); by.set(f.plan, m);
  }
  return [...by].sort((a, b) => planKey(a[0])[0] - planKey(b[0])[0] || planKey(a[0])[1].localeCompare(planKey(b[0])[1])).map(([plan, m]) => ({ plan, items: [...m.values()].sort((a, b) => a.requirement.localeCompare(b.requirement)) }));
}

export function buildReportText(r: BuildResult, root = ''): string {
  const rel = (p: string) => (root && p.startsWith(root) ? path.relative(root, p) : p);
  const out: string[] = [];
  const video = r.release ?? r.draft;
  out.push(`# Сборка ${r.range.shots ? `планов ${r.range.shots[0]}-${r.range.shots[1]}` : 'целого эпизода'} · ${r.release ? 'выпуск' : 'черновик'}`, '');
  if (video) out.push(`Файл: ${rel(video)}`);
  out.push(`Кадров ${r.range.to - r.range.from} при ${r.range.fps} к/с (${num((r.range.to - r.range.from) / r.range.fps)} с)`, '');
  out.push('## Стадии', '', '| стадия | время | итог |', '|---|---|---|');
  let total = 0;
  for (const l of r.log) { total += l.seconds; out.push(`| ${l.stage} | ${l.cached ? 'из кэша' : `${num(l.seconds)} с`} | ${(l.error ? `ОШИБКА: ${l.error}` : l.note ?? '').replace(/\|/g, '/')} |`); }
  out.push(`| всего | ${num(total)} с | |`, '');
  const g = r.gates;
  if (!g) return out.join('\n') + '\n';
  out.push(`## Ворота: ${g.pass ? 'пройдены' : 'не пройдены'}`, '');
  out.push(`Ошибок по требованиям: ${Object.entries(g.counts).sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k}: ${v}`).join(', ') || 'нет'}. Титры против речи ${num(g.wer * 100)}%. ${g.loudness ? `Громкость ${num(g.loudness.lufs, 2)} LUFS, пик ${num(g.loudness.tp)} dBTP.` : 'Звука нет.'}`, '');
  if (g.accept) {
    out.push('## Приёмка рядом с образцом', '', '| замер | наше | образец | правило | в коридоре |', '|---|---|---|---|---|');
    for (const c of g.accept.checks) out.push(`| ${c.name} | ${c.ours} | ${c.ref} | ${c.rule} | ${c.pass ? 'да' : c.severity === 'warning' ? 'замечание' : 'НЕТ'} |`);
    out.push('');
  }
  const noPlan = g.findings.filter((f) => !f.plan && f.severity !== 'info' && f.gate !== 'accept');
  if (noPlan.length) { out.push('## Находки без плана', ''); for (const f of noPlan) out.push(`- ${f.severity === 'error' ? 'ошибка' : 'замечание'} ${f.requirement}: ${f.text}`); out.push(''); }
  const plans = findingsByPlan(g.findings);
  out.push(`## Ошибки ворот по планам (${plans.length})`, '');
  for (const p of plans) out.push(`- ${p.plan}: ${p.items.map((i) => `${i.requirement} ${i.text}${i.count > 1 ? ` (таких отрезков ${i.count})` : ''}`).join('; ')}`);
  if (!plans.length) out.push('нет');
  const notes = findingsByPlan(g.findings, 'warning');
  out.push('', `Замечаний по планам: ${notes.reduce((n, p) => n + p.items.reduce((k, i) => k + i.count, 0), 0)} в ${notes.length} планах (в файле отчёта ворот).`);
  return out.join('\n') + '\n';
}
