// The requests of the «Образцы» screen, /api/app/samples/<route>: the reference table of @sancho/media (what was
// measured, by which measurer, the numbers by length, the corridors) and «пересчитать», the measurement in a thread of
// its own under the machine's heavy slot. Nothing is decided here.
import fs from 'node:fs';
import path from 'node:path';
import { referenceState, corridorRows, measureReferenceInThread, CORRIDORS_FILE } from '@sancho/media';
import type { StudioContext } from '../api.ts';
import { json, fail } from '../api.ts';

interface Run { n: number; total: number; label: string; wait: string | null; startedAt: string }
let run: Run | null = null;
let last: { at: string; error?: string; ok?: string } | null = null;

/** the videos of the channel style beside the reference (measured for the reader when they are there) */
const OTHERS = ['0qXh-DmUzYU', 'NY5Ma2qKmzM'];

function start(ref: string): void {
  const others = OTHERS.map((id) => path.join(path.dirname(ref), `${id}${path.extname(ref)}`)).filter((f) => fs.existsSync(f));
  run = { n: 0, total: 0, label: 'ждёт очереди тяжёлых задач', wait: null, startedAt: new Date().toISOString() };
  measureReferenceInThread({ ref, ...(others.length ? { others } : {}), out: CORRIDORS_FILE }, {
    span: (s) => { if (run) Object.assign(run, { n: s.n, total: s.total, label: `${s.file}, первые ${s.dur} с`, wait: null }); },
    wait: (why) => { if (run) run.wait = why; },
  }).then((r) => { run = null; last = { at: new Date().toISOString(), ok: `образец ${r.reference} измерен` }; },
    (e: Error) => { run = null; last = { at: new Date().toISOString(), error: e.message }; });
}

export async function handle(req: Request, route: string, ctx: StudioContext): Promise<Response> {
  try {
    if (route === 'state' && req.method === 'GET') {
      const s = referenceState();
      const ref = ctx.reference();
      const spans = [{ title: 'Начало', ...s.table.spans.hook }, ...s.table.spans.by_length.map((x) => ({ title: `${x.dur} с`, ...x })), { title: 'Весь ролик', ...s.table.spans.whole }];
      return json(200, {
        measured: s.measured, fresh: s.fresh, measurerNow: s.measurerNow.slice(0, 12),
        measurer: { ...s.table.measurer, sha256: (s.table.measurer.sha256 || '').slice(0, 12) },
        reference: { ...s.table.reference, file: ref ? path.basename(ref) : null },
        spans: spans.map((x) => ({ title: x.title, dur: x.dur })),
        rows: corridorRows(s.table).map((r) => ({ ...r, values: spans.map((x) => x.numbers[r.key] ?? null) })),
        others: (s.table.others ?? []).map((o) => ({ id: o.id, spans: o.spans.map((x) => ({ dur: x.dur, numbers: x.numbers })) })),
        running: run, last,
      });
    }
    if (route === 'measure' && req.method === 'POST') {
      if (run) return fail(409, 'пересчёт уже идёт');
      const ref = ctx.reference();
      if (!ref || !fs.existsSync(ref)) return fail(409, 'ролика-образца нет в библиотеке: поставь библиотеку на экране «Система»');
      try { fs.accessSync(path.dirname(CORRIDORS_FILE), fs.constants.W_OK); } catch { return fail(409, 'таблица образца лежит внутри программы и здесь только читается: пересчёт делается в дереве исходников, новая таблица приходит с библиотекой'); }
      start(ref);
      return json(200, { started: true });
    }
    return fail(404, `нет такого запроса: ${route}`);
  } catch (e) {
    return fail(409, (e as Error).message);
  }
}
