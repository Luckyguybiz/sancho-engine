// A check of the same plan by the same engine on the same library is not made twice (26 Nov 2026: speed first; a check
// of a scene is 10 s, of the film of episode 1 over a minute, and the stager, the sheets and the watchers of the studio
// ask for it again and again on a plan that did not change). The print of a check is everything that can change its
// answer: the bytes of the plan, the words of the command, the engine's own code, the manifest of the library, and the
// files the plan names (the voices of its lines, its sounds, the video it measures) by their size and time. The answer
// is kept beside the segment cache, what the check printed and how it ended, and told again as it was.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** one hash of the engine's code: every .ts of the packages' src folders and of the tool's folder, by path and bytes */
export function sourcesHash(repo: string): string {
  const h = createHash('sha256');
  const walk = (dir: string): void => {
    let list: fs.Dirent[];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list.sort((p, q) => (p.name < q.name ? -1 : 1))) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'test' && !e.name.startsWith('.')) walk(f); }
      else if (/\.(ts|json)$/.test(e.name)) { h.update(path.relative(repo, f).split(path.sep).join('/')); h.update(fs.readFileSync(f)); }
    }
  };
  const packages = path.join(repo, 'packages');
  for (const p of fs.existsSync(packages) ? fs.readdirSync(packages).sort() : []) {
    walk(path.join(packages, p, 'src'));
    if (p === 'backends') for (const b of fs.readdirSync(path.join(packages, p)).sort()) { walk(path.join(packages, p, b, 'src')); walk(path.join(packages, p, b, 'tools')); }
  }
  return h.digest('hex');
}

/** the files a plan names: every string of it that is the path of a file there is, with its size and its time */
export function namedFiles(plan: unknown): string[] {
  const seen = new Set<string>(), out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      if (v.length < 4 || v.length > 400 || seen.has(v) || !/[\\/]/.test(v) || !/\.[A-Za-z0-9]{2,5}$/.test(v)) return;
      seen.add(v);
      try { const st = fs.statSync(v); if (st.isFile()) out.push(`${v} ${st.size} ${Math.round(st.mtimeMs)}`); } catch { /* not a file */ }
    } else if (Array.isArray(v)) for (const x of v) walk(x);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  walk(plan);
  return out.sort();
}

export interface CheckAnswer { code: number; out: string; err: string }
export interface CheckMemo {
  /** the answer of this very check made before, or null */
  hit: CheckAnswer | null;
  /** from now on what the process prints is kept */
  record(): void;
  /** the check ended as a check ends (not by an error of the tool): its answer is kept */
  save(code: number): void;
}

/** The memo of one check. `dir`: where answers are kept; `also`: more files whose size and time are in the print. */
export function openCheckMemo(o: { repo: string; dir: string; planText: string; plan: unknown; args: readonly string[]; library: string; also?: readonly string[] }): CheckMemo {
  const h = createHash('sha256');
  h.update('check 1\n').update(o.planText).update('\n').update(JSON.stringify(o.args)).update('\n').update(sourcesHash(o.repo)).update('\n');
  try { h.update(fs.readFileSync(path.join(o.library, 'manifest.json'))); } catch { h.update(`library ${o.library} without a manifest ${Date.now()}`); }
  for (const f of namedFiles(o.plan)) h.update('\n').update(f);
  for (const f of o.also ?? []) { try { const st = fs.statSync(f); h.update(`\n${f} ${st.size} ${Math.round(st.mtimeMs)}`); } catch { h.update(`\n${f} none`); } }
  const file = path.join(o.dir, `${h.digest('hex').slice(0, 32)}.json`);
  let hit: CheckAnswer | null = null;
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')) as CheckAnswer; if (typeof j.code === 'number' && typeof j.out === 'string' && typeof j.err === 'string') hit = j; } catch { /* not made yet */ }
  const kept = { out: [] as string[], err: [] as string[] };
  return {
    hit,
    record() {
      for (const [name, stream] of [['out', process.stdout], ['err', process.stderr]] as const) {
        const write = stream.write.bind(stream);
        stream.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => { kept[name].push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')); return (write as (...x: unknown[]) => boolean)(chunk, ...rest); }) as typeof stream.write;
      }
    },
    save(code) {
      try {
        fs.mkdirSync(o.dir, { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ code, out: kept.out.join(''), err: kept.err.join('') } satisfies CheckAnswer));
        fs.renameSync(tmp, file);
      } catch { /* a memo that cannot be written is a check made again next time */ }
    },
  };
}

/** The keys of the shots of a plan, kept by the print of what they are counted from (the same as a check's, without the
 *  words of the command that do not change a picture: which shots are asked, how many workers draw). The key of a shot
 *  is a hash over every state of every frame of it: 41 s of the 66 a layout of the film of episode 1 against the cache
 *  takes, and the film is laid out a dozen times a run, piece by piece. Kept as shot -> [frames, key, whole, prior];
 *  written when the process ends, merged with what another process wrote meanwhile. */
const NEUTRAL = new Set(['--cache-plan', '--keys', '--no-audio', '--no-sound-cache', '--check', '--timing']), NEUTRAL_VALUE = new Set(['--shots', '--workers', '--sheet', '--sheet-step', '--stills', '--at']);
export function keysMemo(o: { repo: string; dir: string; planText: string; plan: unknown; args: readonly string[]; library: string }): { get(shot: string, count: number): { key: string; whole?: string; prior?: string } | undefined; set(shot: string, count: number, v: { key: string; whole?: string; prior?: string }): void; text(name: string): string | undefined; putText(name: string, value: string): void; flush(): void } {
  const args: string[] = [];
  for (let i = 0; i < o.args.length; i++) { const x = o.args[i]; if (NEUTRAL.has(x)) continue; if (NEUTRAL_VALUE.has(x)) { i++; continue; } args.push(x); }
  const h = createHash('sha256');
  h.update('keys 1\n').update(o.planText).update('\n').update(JSON.stringify(args)).update('\n').update(sourcesHash(o.repo)).update('\n');
  try { h.update(fs.readFileSync(path.join(o.library, 'manifest.json'))); } catch { h.update(`library ${o.library} without a manifest ${Date.now()}`); }
  for (const f of namedFiles(o.plan)) h.update('\n').update(f);
  const file = path.join(o.dir, `${h.digest('hex').slice(0, 32)}.json`);
  // (a shot's row, or under a name with a # a text counted from the same print: the footfalls of a range of frames)
  type Row = [number, string, string | null, string | null] | string;
  const read = (): Record<string, Row> => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Row>; return j && typeof j === 'object' ? j : {}; } catch { return {}; } };
  const have = read(), fresh: Record<string, Row> = {};
  return {
    text(name) { const r = have[`#${name}`] ?? fresh[`#${name}`]; return typeof r === 'string' ? r : undefined; },
    putText(name, value) { fresh[`#${name}`] = value; },
    get(shot, count) { const r = have[shot] ?? fresh[shot]; return Array.isArray(r) && r[0] === count ? { key: r[1], ...(r[2] ? { whole: r[2] } : {}), ...(r[3] ? { prior: r[3] } : {}) } : undefined; },
    set(shot, count, v) { fresh[shot] = [count, v.key, v.whole ?? null, v.prior ?? null]; },
    flush() {
      if (!Object.keys(fresh).length) return;
      try {
        fs.mkdirSync(o.dir, { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ ...read(), ...fresh }));
        fs.renameSync(tmp, file);
      } catch { /* keys that cannot be kept are keys counted again */ }
    },
  };
}
