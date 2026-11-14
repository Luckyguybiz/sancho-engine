// Moments and the channel's clock without the system clock: a moment is milliseconds since 1970 UTC, the wall clock of
// a time zone comes from Intl (the same tz database on every machine of one Node version).

export interface Wall { y: number; m: number; d: number; hh: number; mm: number; ss: number }

const formats = new Map<string, Intl.DateTimeFormat>();
function format(tz: string): Intl.DateTimeFormat {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formats.set(tz, f);
  }
  return f;
}

/** a known IANA time zone */
export function validZone(tz: string): boolean {
  if (typeof tz !== 'string' || !tz) return false;
  try { format(tz); return true; } catch { return false; }
}

/** the wall clock of a moment in a time zone */
export function wallOf(ms: number, tz: string): Wall {
  const p: Record<string, number> = {};
  for (const x of format(tz).formatToParts(ms)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { y: p.year, m: p.month, d: p.day, hh: p.hour, mm: p.minute, ss: p.second };
}

const wallMs = (w: Pick<Wall, 'y' | 'm' | 'd' | 'hh' | 'mm'>) => Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm);

/** the moment a wall time of a time zone stands for, or null when that time does not exist there (a clock jump) */
export function momentOf(w: Pick<Wall, 'y' | 'm' | 'd' | 'hh' | 'mm'>, tz: string): number | null {
  const want = wallMs(w);
  let guess = want;
  for (let i = 0; i < 4; i++) {
    const diff = wallMs(wallOf(guess, tz)) - want;
    if (diff === 0) return guess;
    guess -= diff;
  }
  return null;
}

const two = (n: number) => String(n).padStart(2, '0');

/** "YYYY-MM-DD" of a moment on the channel's clock */
export function dayOf(ms: number, tz: string): string {
  const w = wallOf(ms, tz);
  return `${w.y}-${two(w.m)}-${two(w.d)}`;
}

/** "YYYY-MM-DD HH:MM" of a moment on the channel's clock */
export function localLabel(ms: number, tz: string): string {
  const w = wallOf(ms, tz);
  return `${w.y}-${two(w.m)}-${two(w.d)} ${two(w.hh)}:${two(w.mm)}`;
}

/** ISO 8601 UTC of a moment, to the second */
export function isoUtc(ms: number): string {
  const w = wallOf(ms, 'UTC');
  return `${w.y}-${two(w.m)}-${two(w.d)}T${two(w.hh)}:${two(w.mm)}:${two(w.ss)}Z`;
}

const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** a moment written with its zone (Z or an offset); a time without one is not a moment */
export function parseMoment(s: unknown): number | null {
  if (typeof s !== 'string' || !MOMENT.test(s)) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/** "HH:MM" 24 h as minutes of the day, or null */
export function slotMinutes(s: unknown): number | null {
  const m = typeof s === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** the calendar day n days after y-m-d */
export function addDays(y: number, m: number, d: number, n: number): { y: number; m: number; d: number } {
  const w = wallOf(Date.UTC(y, m - 1, d + n, 12), 'UTC');
  return { y: w.y, m: w.m, d: w.d };
}
