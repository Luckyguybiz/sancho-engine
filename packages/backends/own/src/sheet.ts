// The sheet of a film (the owner's rule of 26 Nov 2026: «весь реквизит и персонажи, включая переодевания, готовятся
// моделями/иконками до анимации»): a file assets.json in the folder of the film names every costume of every hero (a
// role and its outfit), every item and every mob with its frames. A plan of the film may use only what the sheet
// names. The sheet is approved by the owner; the mark of the approval is in the file with the print of the sheet's
// make-up it was given for. With an approved sheet a thing outside it is a gap of the plan (no picture is drawn);
// with a sheet not approved yet, or changed since, the same is told as a warning (the rule `asset draft`, on trial).
// Pure: the plan and the sheet in, lines out; finding and reading the file is the caller's.
import { createHash } from 'node:crypto';

export interface SheetEntry { role?: string; outfit?: number | string; kind?: string; source?: string; item?: string; frames?: string[] }
export interface FilmSheet {
  film?: string; heroes?: SheetEntry[]; items?: SheetEntry[]; mobs?: SheetEntry[];
  approved?: { print?: string; by?: string; time?: string };
}
interface PlanLike {
  cast?: Record<string, { role?: string; outfit?: number | string } | undefined>;
  shots: { actors?: Record<string, { props?: { kind?: string }[]; wear?: { kind?: string }[] } | undefined>; props?: { kind?: string }[] }[];
}

/** the print of a sheet's make-up (the costumes, the items with their source, the mobs with their frames): the names
 *  and the notes are not in it. The same as the studio's (studio/lib/assets.mjs, sheetPrint). */
export function sheetPrint(sheet: FilmSheet): string {
  const body = {
    heroes: (sheet.heroes ?? []).map((h) => `${h.role}|${h.outfit ?? 1}`).sort(),
    items: (sheet.items ?? []).map((i) => `${i.kind}|${i.source ?? ''}|${i.item ?? ''}`).sort(),
    mobs: (sheet.mobs ?? []).map((m) => `${m.kind}|${(m.frames ?? []).join(',')}`).sort(),
  };
  return createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 16);
}
/** is the sheet approved as it now is */
export const sheetApproved = (sheet: FilmSheet): boolean => !!sheet.approved?.print && sheet.approved.print === sheetPrint(sheet);

/** What a plan uses that its film's sheet does not name: one line for a costume or a thing, with the first shot it is
 *  in. `rule` is the name the lines begin with: `asset` (an approved sheet: gaps) or `asset draft` (warnings). */
export function sheetLines(plan: PlanLike, sheet: FilmSheet, rule: 'asset' | 'asset draft' = sheetApproved(sheet) ? 'asset' : 'asset draft'): string[] {
  const costumes = new Set((sheet.heroes ?? []).map((h) => `${h.role}|${h.outfit ?? 1}`));
  const kinds = new Set<string>();
  for (const x of [...(sheet.items ?? []), ...(sheet.mobs ?? [])]) { if (x.kind) kinds.add(x.kind); for (const f of x.frames ?? []) kinds.add(f); }
  const tail = rule === 'asset' ? 'нет в одобренном листе фильма: сначала лист (предмет или костюм с карточкой) и решение владельца, потом план' : 'нет в листе фильма (лист ещё не одобрен: предупреждение)';
  const out: string[] = [], said = new Set<string>();
  const miss = (key: string, line: string) => { if (said.has(key)) return; said.add(key); out.push(line); };
  plan.shots.forEach((s, si) => {
    for (const [id, a] of Object.entries(s.actors ?? {})) {
      const c = plan.cast?.[id];
      if (c?.role && !costumes.has(`${c.role}|${c.outfit ?? 1}`)) miss(`hero ${c.role}|${c.outfit ?? 1}`, `${rule} ${id}: план ${si + 1}, костюма ${c.role} (наряд ${c.outfit ?? 1}) ${tail}`);
      for (const q of [...(a?.props ?? []), ...(a?.wear ?? [])]) if (q.kind && !kinds.has(q.kind)) miss(`item ${q.kind}`, `${rule} ${q.kind}: план ${si + 1}, предмета ${q.kind} у ${id} ${tail}`);
    }
    for (const q of s.props ?? []) if (q.kind && !kinds.has(q.kind)) miss(`item ${q.kind}`, `${rule} ${q.kind}: план ${si + 1}, предмета сцены ${q.kind} ${tail}`);
  });
  return out;
}
