// sancho publish: the schedule commands of the operator (docs/adr/0010-publish-schedule.md). Exit code 0: nothing to fix,
// the plan holds every video, the plan may be carried out; 1: findings, videos left out, a refused plan; 2: a file or an
// argument that cannot be used. Nothing goes to the network: the operator posts on Lucky Team by the plan.
//   sancho publish check --schedule FILE [--rules FILE] [--now ISO] [--json]
//   sancho publish plan  --schedule FILE --videos FILE [--rules FILE] [--now ISO] [--out FILE] [--json]
//   sancho publish apply --plan FILE --schedule FRESH_FILE [--rules FILE] [--now ISO] [--json]
//   sancho publish posted --plan FILE --schedule FILE      the operator has put the plan's posts on the platform: their
//                                                           slots are held until the next export shows them
// The rules default to rules.json next to the schedule (library/publishing/), now to the clock of this machine.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PublishFinding } from '@sancho/schema';
import { localLabel, parseMoment, plural } from './core/index.ts';
import { InputError } from './io.ts';
import { applyOp, checkOp, markPostedOp, planOp } from './ops.ts';

export const USAGE = `sancho publish check --schedule ФАЙЛ [--rules ФАЙЛ] [--now ISO] [--json]
sancho publish plan --schedule ФАЙЛ --videos ФАЙЛ [--rules ФАЙЛ] [--now ISO] [--out ФАЙЛ] [--json]
sancho publish apply --plan ФАЙЛ --schedule СВЕЖИЙ_ФАЙЛ [--rules ФАЙЛ] [--now ISO] [--json]
sancho publish posted --plan ФАЙЛ --schedule ФАЙЛ [--rules ФАЙЛ] [--json]`;

interface Io { out: (s: string) => void; err: (s: string) => void; clock: () => number }
const stdio: Io = { out: (s) => process.stdout.write(s + '\n'), err: (s) => process.stderr.write(s + '\n'), clock: () => Date.now() };

function findingLines(f: PublishFinding[]): string[] {
  return f.map((x) => `${x.severity === 'error' ? '×' : '·'} ${x.text}${x.severity === 'note' ? ' (в прошлом, для сведения)' : ''}`);
}

/** runs one publish command; returns the exit code */
export async function publishMain(args: string[], io: Io = stdio): Promise<number> {
  const [sub, ...rest] = args;
  const val = (k: string) => { const i = rest.indexOf(k); return i >= 0 && rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : undefined; };
  const json = rest.includes('--json');
  try {
    if (!['check', 'plan', 'apply', 'posted'].includes(sub ?? '')) throw new InputError(`команда publish: ${sub ?? 'не задана'}\n${USAGE}`);
    const scheduleFile = val('--schedule');
    if (!scheduleFile) throw new InputError(`нужен --schedule ФАЙЛ (выгрузка расписания)\n${USAGE}`);
    const nowArg = val('--now');
    const now = nowArg === undefined ? io.clock() : parseMoment(nowArg);
    if (now === null) throw new InputError(`--now ${nowArg}: нужен момент ISO с Z или смещением`);
    const input = { schedule: scheduleFile, rules: val('--rules'), now };

    if (sub === 'check') {
      const r = checkOp(input);
      const { rules, findings: f, errors } = r;
      if (json) io.out(JSON.stringify({ ok: errors === 0, findings: f }, null, 1));
      else {
        io.out(`расписание ${path.basename(scheduleFile)}: ${plural(r.posts.length, 'запись', 'записи', 'записей')}, правила ${path.basename(r.rulesFile)} (${rules.timezone}, слоты ${rules.slots.join(', ')}, не больше ${rules.max_per_day} в сутки, промежуток от ${rules.min_gap_minutes} мин)`);
        io.out(f.length ? findingLines(f).join('\n') : 'нарушений нет');
        if (errors) io.out(`${plural(errors, 'ошибка', 'ошибки', 'ошибок')}: исправить в расписании Lucky Team, выгрузить заново и проверить ещё раз`);
      }
      return errors ? 1 : 0;
    }

    if (sub === 'plan') {
      const videosFile = val('--videos');
      if (!videosFile) throw new InputError(`нужен --videos ФАЙЛ (новые ролики: id, title, description, release)\n${USAGE}`);
      const r = planOp({ ...input, videos: videosFile, out: val('--out') });
      const rules = r.rules;
      if (!r.plan) {
        if (json) io.out(JSON.stringify({ ok: false, refused: r.refused, findings: r.findings }, null, 1));
        else io.out(`план не построен: ${r.refused}\n${findingLines(r.findings).join('\n')}`);
        return 1;
      }
      if (json) io.out(JSON.stringify({ ok: r.plan.skipped.length === 0, file: r.file, plan: r.plan, findings: r.findings }, null, 1));
      else {
        io.out(`план ${r.file}`);
        io.out(r.plan.items.length ? r.plan.items.map((i) => `  ${i.local} (${rules.timezone}) · ${i.id} · ${i.title}`).join('\n') : '  в плане ни одного ролика');
        if (r.plan.skipped.length) io.out(`не вошли:\n${r.plan.skipped.map((s) => `  ${s.id}: ${s.reason}`).join('\n')}`);
        const notes = r.findings.filter((x) => x.severity === 'note');
        if (notes.length) io.out(findingLines(notes).join('\n'));
        io.out('перед постановкой: выгрузить свежее расписание и выполнить sancho publish apply --plan ПЛАН --schedule СВЕЖАЯ_ВЫГРУЗКА');
      }
      return r.plan.skipped.length ? 1 : 0;
    }

    const planFile = val('--plan');
    if (!planFile) throw new InputError(`нужен --plan ФАЙЛ\n${USAGE}`);
    if (sub === 'posted') {
      const r = markPostedOp({ ...input, plan: planFile });
      if (json) io.out(JSON.stringify(r, null, 1));
      else io.out(`отмечено поставленным: ${r.marks.map((m) => m.id).join(', ')} (${r.file}); их слоты заняты до следующей выгрузки расписания`);
      return 0;
    }
    // apply: the plan against the schedule exported right before posting
    const { rules, plan, result: a } = applyOp({ ...input, plan: planFile });
    const when = (iso: string) => localLabel(parseMoment(iso)!, rules.timezone);
    if (json) io.out(JSON.stringify(a, null, 1));
    else if (a.ok) {
      io.out(`план ${path.basename(planFile)} можно ставить: расписание то же, по которому он построен, нарушений после него нет`);
      io.out(plan.items.map((i) => `  ${when(i.at)} (${rules.timezone}) · ${i.id} · ${i.title}${i.release ? ` · ${i.release}` : ''}`).join('\n'));
    } else io.out(`план ${path.basename(planFile)} ставить нельзя:\n${a.reasons.map((x) => `  ${x}`).join('\n')}`);
    return a.ok ? 0 : 1;
  } catch (e) {
    if (e instanceof InputError) { io.err(e.message); return 2; }
    throw e;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await publishMain(process.argv.slice(2));
}
