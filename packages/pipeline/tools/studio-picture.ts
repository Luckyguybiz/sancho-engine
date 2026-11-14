// The Studio picture of an episode: the asset factory's reference (coordinator, 14 Nov: Studio stays the factory of the
// asset library and the reference the own renderer is compared with; it is not a step of a video, which `sancho build`
// makes on own code). Bake every frame for player.luau, push it to the Studio instance this backend owns, record it with
// studio-rec through the heavy queue in parts of whole shots, record again the shots whose frames the capture lost and
// splice them in. Each step is a stage with a content key and a manifest, in <build folder>/studio-reference/.
//
//   node packages/pipeline/tools/studio-picture.ts ID [--state STUDIO_STATE.json]
//
// This is a Mac tool of the factory: it runs python3, the heavy queue of the workspace and studio-rec, never shipped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { diskSpace } from '@sancho/platform';
import { bake, lostFrames, repairRanges, frameMap, repairDriver, type BakedHeader } from '@sancho/backend-studio';
import { openBuild } from '../src/build.ts';
import { loadFaces, type Loaded } from '../src/load.ts';
import { runStage, stageDone, writeManifest } from '../src/stage.ts';
import type { BuildLog } from '../src/build.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const HEAVY = path.join(os.homedir(), 'Documents/Workspace/bin/workspace.py');
const sha = (x: string | Buffer) => crypto.createHash('sha256').update(x).digest('hex');
const fileSha = (p: string) => sha(fs.readFileSync(p));
const shaIf = (p?: string | null) => (p && fs.existsSync(p) ? fileSha(p) : 'none');

function run(cmd: string[], opts: { env?: Record<string, string>; heavy?: boolean; cwd?: string } = {}) {
  const full = opts.heavy ? ['python3', HEAVY, 'run-heavy', '--', ...cmd] : cmd;
  return execFileSync(full[0], full.slice(1), { cwd: opts.cwd, env: { ...process.env, ...(opts.env ?? {}) }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 << 20 });
}

export function countFrames(video: string): number {
  const out = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', video], { encoding: 'utf8' });
  return Number(out.trim()) || 0;
}

/** one studio-rec run; returns the clip frames it lost. With lost frames the picture is encoded from what the capture has
 * (each lost frame repeats the one before it) and the capture is removed either way. */
function recordFrames(studioRec: string, driver: string, out: string, n: number, env: Record<string, string>): number[] {
  const mov = out.replace(/\.mp4$/, '.capture.mov'), meta = out.replace(/\.mp4$/, '.capture.json');
  let err: unknown = null;
  try { run(['python3', studioRec, 'rec', driver, out], { env, heavy: true }); } catch (e) { err = e; }
  try {
    const cap = fs.existsSync(meta) ? JSON.parse(fs.readFileSync(meta, 'utf8')) : null;
    const lost = cap?.arrival ? lostFrames(cap.arrival, n) : null;
    if (lost === null || (err && !fs.existsSync(mov))) throw err ?? new Error(`picture: no capture map ${meta}`);
    if (lost.length) {
      if (fs.existsSync(out)) fs.rmSync(out); // studio-rec's own encode repeats frames silently at the gaps
      run(['python3', path.join(REPO, 'packages/backends/studio/tools/encode_capture.py'), mov, meta, out, '--frames', String(n)], { heavy: true });
    } else if (err) throw err;
    const got = countFrames(out);
    if (got !== n) { fs.renameSync(out, out.replace(/\.mp4$/, `.short-${got}.mp4`)); throw new Error(`picture: ${got} frames of ${n}`); }
    return lost;
  } finally {
    if (fs.existsSync(mov)) fs.rmSync(mov);
  }
}

/** record again only the shots with lost frames (one run through a frame map) and splice them in; returns frames still lost */
export function repairPicture(dir: string, picture: string, lost: number[], L: Loaded, o: { studioRec: string; env: Record<string, string>; attempt: number }): number[] {
  const ep = L.ctx.episode;
  const n = countFrames(picture);
  const map = frameMap(repairRanges(lost, L.ctx.resolved.shots, ep.fps, n));
  const stem = path.join(dir, `repair-${o.attempt}`);
  fs.writeFileSync(`${stem}.luau`, repairDriver(map, ep.fps));
  const missed = recordFrames(o.studioRec, `${stem}.luau`, `${stem}.mp4`, map.length, o.env);
  const use = map.map((_, i) => i).filter((i) => !missed.includes(i));
  fs.writeFileSync(`${stem}.map.json`, JSON.stringify({ frames: map, use }));
  const out = `${stem}.spliced.mp4`;
  run(['python3', path.join(REPO, 'packages/backends/studio/tools/splice.py'), picture, `${stem}.mp4`, `${stem}.map.json`, out], { heavy: true });
  if (countFrames(out) !== n) throw new Error(`repair: spliced picture has ${countFrames(out)} frames of ${n}`);
  fs.renameSync(out, picture);
  const fixed = new Set(use.map((i) => map[i]));
  return lost.filter((f) => !fixed.has(f));
}

/** frame ranges of whole shots, about `seconds` each (a shot longer than that is a part of its own) */
export function pictureParts(shots: { t0: number; t1: number }[], fps: number, n: number, seconds = 25): [number, number][] {
  const parts: [number, number][] = [];
  let a = 0;
  for (let i = 0; i < shots.length; i++) {
    const end = i === shots.length - 1 ? n - 1 : Math.min(n - 1, Math.ceil(shots[i].t1 * fps - 1e-6) - 1);
    if ((end - a + 1) / fps >= seconds || i === shots.length - 1) { parts.push([a, end]); a = end + 1; }
  }
  if (a <= n - 1 && parts.length && parts[parts.length - 1][1] < n - 1) parts.push([a, n - 1]);
  return parts.filter(([x, y]) => y >= x);
}

/** the disk must keep 8 GB free after a capture of this many seconds (36 MB a second, a margin of a third) */
export function diskReserve(seconds: number, freeBytes = (diskSpace(REPO)?.freeGB ?? 0) * 2 ** 30, minFreeGB = 8): void {
  const need = minFreeGB * 1e9 + seconds * 36e6 * 1.33;
  if (freeBytes < need) throw new Error(`диск: свободно ${(freeBytes / 1e9).toFixed(1)} ГБ, для записи ${seconds.toFixed(0)} с нужно ${(need / 1e9).toFixed(1)} ГБ (8 ГБ остаются свободными)`);
}

/** the hash of every file under the given folders */
function treeSha(dirs: string[]): string {
  const files: string[] = [];
  const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (f.name !== 'node_modules' && f.name !== '__pycache__') walk(p); } else files.push(p); } };
  for (const d of dirs) if (fs.existsSync(d)) walk(d);
  return sha(files.sort().map((f) => `${path.relative(REPO, f)}:${fileSha(f)}`).join('\n'));
}

/** bake and record the Studio picture of an episode; returns the picture, the frames still lost and the stage log */
export async function studioPicture(id: string, o: { studioState?: string } = {}): Promise<{ picture: string | null; lost: number[]; log: BuildLog[] }> {
  const B = await openBuild(id);
  const { L, root } = B;
  const ep = L.ctx.episode;
  const dir = path.join(B.dir, 'studio-reference');
  fs.mkdirSync(dir, { recursive: true });
  const log: BuildLog[] = [B.solve];
  const timed = (name: string, key: string, out: string, make: (tmp: string) => Record<string, unknown>) => {
    const t0 = Date.now();
    const r = runStage(name, key, out, make);
    log.push({ stage: name, key: key.slice(0, 12), cached: r.cached, seconds: (Date.now() - t0) / 1000, out: path.relative(root, out) });
    return r.manifest;
  };
  // 1. baked frames. The key covers the episode and its solved shots, the rules, poses, rigs, warehouse props, the face
  //    tables, and the source of every package the frames come from
  const libSha = sha(['library/cast/emotions.json', 'library/cast/characters.json', 'orchestration/sancho-engine/tools/warehouse/faces-extra.json', 'library/warehouse/catalog.json']
    .map((f) => shaIf(path.join(root, f))).join(''));
  const engineSha = treeSha(['packages/schema/src', 'packages/core/src', 'packages/gates/src', 'packages/pipeline/src', 'packages/backends/studio/src', 'packages/backends/studio/data'].map((d) => path.join(REPO, d)));
  const kBake = sha(JSON.stringify({ ep, shots: L.ctx.resolved.shots, rules: L.rules, poses: L.ctx.poses, rigs: L.ctx.rigs, whProps: L.ctx.whProps, frame: L.ctx.frame, v: 'studio-1' }) + libSha + engineSha);
  const baked = path.join(dir, `baked-${kBake.slice(0, 12)}.json`);
  const bakedM = timed('bake', kBake, baked, (tmp) => {
    const b = bake(L.ctx);
    const grade = ep.grade !== undefined ? ep.grade : (ep.light && !ep.warehouse ? { tint: [255, 244, 228], saturation: 0.08, contrast: -0.06, brightness: 0.03, bloom: [0.3, 24, 0.95], fill: [150, 146, 150] } : null);
    const header: BakedHeader = { fps: ep.fps, frames: b.n, duration: b.n / ep.fps, actors: Object.keys(ep.cast), faces: loadFaces(L.root, ep.cast, b.usedFaces),
      warehouse: !!ep.warehouse, whLight: ep.whLight ?? 'warm-gneef', light: ep.light ?? null, hide: ep.hide, grade: grade ?? null,
      tags: Object.fromEntries(Object.entries(ep.cast).filter(([, c]) => c.tag).map(([n, c]) => [n, c.tag as string])) };
    fs.writeFileSync(tmp, JSON.stringify({ header, frames: b.frames }));
    if (b.frames.length !== b.n) throw new Error(`bake: ${b.frames.length} frames of ${b.n}`);
    return { frames: b.n };
  });
  const want = bakedM.checks.frames as number;
  // 2. picture in Studio, recorded by studio-rec through the heavy queue. The key is the content of the baked frames with
  //    the player, the push and record tools and the place the Studio instance has open
  const state = o.studioState ?? path.join(os.homedir(), '.cache/studio-app/state.json');
  const env = { STUDIO_REC_STATE: state };
  const push = path.join(REPO, 'packages/backends/studio/tools/push_bake.py');
  const studioRec = path.join(root, 'orchestration/sancho-engine/tools/studio-rec/studio_rec.py');
  const place = fs.existsSync(state) ? (JSON.parse(fs.readFileSync(state, 'utf8')).place as string | undefined) : undefined;
  const kPic = sha(bakedM.sha256 + fileSha(path.join(REPO, 'packages/backends/studio/src/player.luau')) + fileSha(push) + treeSha([path.dirname(studioRec)]) + shaIf(place));
  const picture = path.join(dir, `picture-${kPic.slice(0, 12)}.mp4`);
  const gapsFile = picture.replace(/\.mp4$/, '.gaps.json');
  let pushed = false;
  const ensurePushed = () => {
    if (pushed) return;
    run(['python3', push, 'setup', L.planPath], { env });
    run(['python3', push, 'push', baked, path.join(dir, `driver-${kPic.slice(0, 12)}.luau`)], { env });
    pushed = true;
  };
  timed('picture', kPic, picture, (tmp) => {
    // recorded in parts of whole shots (about 25 s): a long capture was stopped by the system (B2), each part is its own
    // stage (a restart goes on from the first part not recorded, E2), the disk is checked before each part and its
    // capture is removed once encoded (E3); the parts are joined without re-encoding
    const parts = pictureParts(L.ctx.resolved.shots, ep.fps, want);
    const files: string[] = [];
    const lost: number[] = [];
    parts.forEach(([a, b], i) => {
      const part = picture.replace(/\.mp4$/, `.part${String(i + 1).padStart(2, '0')}.mp4`);
      const m = timed(`part ${i + 1}/${parts.length}`, sha(`${kPic}:${a}:${b}`), part, (ptmp) => {
        diskReserve((b - a + 1) / ep.fps);
        ensurePushed();
        const map = Array.from({ length: b - a + 1 }, (_, k) => a + k);
        const drv = part.replace(/\.mp4$/, '.luau');
        fs.writeFileSync(drv, repairDriver(map, ep.fps));
        let missed = recordFrames(studioRec, drv, ptmp, map.length, env);
        if (missed.length) { fs.rmSync(ptmp); missed = recordFrames(studioRec, drv, ptmp, map.length, env); }
        return { frames: countFrames(ptmp), from: a, to: b, lost: missed.map((k) => a + k) };
      });
      files.push(part);
      lost.push(...((m.checks.lost as number[]) ?? []));
    });
    const list = `${tmp}.parts.txt`;
    fs.writeFileSync(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
    run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', tmp]);
    fs.rmSync(list);
    const got = countFrames(tmp);
    if (got !== want) throw new Error(`picture: the joined parts have ${got} frames of ${want}`);
    if (lost.length) fs.writeFileSync(gapsFile, JSON.stringify({ lost }));
    else if (fs.existsSync(gapsFile)) fs.rmSync(gapsFile);
    return { frames: got, lost, parts: parts.length };
  });
  for (const f of fs.readdirSync(dir)) if (/^picture-.*\.part\d+\.(mp4|luau|mp4\.manifest\.json)$/.test(f) && f.startsWith(path.basename(picture, '.mp4'))) fs.rmSync(path.join(dir, f));
  // 6.1: frames the capture lost are recorded again, only their shots, and spliced in
  for (let attempt = 1; attempt <= 2 && fs.existsSync(gapsFile); attempt++) {
    const lost = JSON.parse(fs.readFileSync(gapsFile, 'utf8')).lost as number[];
    const t0 = Date.now();
    ensurePushed();
    const left = repairPicture(dir, picture, lost, L, { studioRec, env, attempt });
    if (left.length) fs.writeFileSync(gapsFile, JSON.stringify({ lost: left }));
    else fs.rmSync(gapsFile);
    writeManifest('picture', kPic, picture, { frames: countFrames(picture), lost: left, repaired: attempt });
    log.push({ stage: `repair ${attempt}`, key: `${lost.length} -> ${left.length}`, cached: false, seconds: (Date.now() - t0) / 1000, out: path.relative(root, picture) });
  }
  const lost = fs.existsSync(gapsFile) ? (JSON.parse(fs.readFileSync(gapsFile, 'utf8')).lost as number[]) : [];
  return { picture: stageDone(picture, kPic) ? picture : null, lost, log };
}

if (import.meta.main) {
  const a = process.argv.slice(2);
  if (!a[0]) { console.log('studio-picture.ts ID [--state STUDIO_STATE.json]'); process.exit(2); }
  const i = a.indexOf('--state');
  const r = await studioPicture(a[0], { studioState: i >= 0 ? a[i + 1] : undefined });
  for (const l of r.log) console.log(`${l.stage.padEnd(10)} ${l.cached ? 'из кэша' : `${l.seconds.toFixed(1)} с`}  ${l.out}`);
  console.log(r.picture ? `эталон Studio: ${r.picture}${r.lost.length ? `, потеряно кадров ${r.lost.length}` : ''}` : 'записи нет');
}
