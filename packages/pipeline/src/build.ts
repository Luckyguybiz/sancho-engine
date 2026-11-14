// sancho build: plan -> bake -> picture (Studio backend through the bake player and studio-rec) -> finish (the existing
// tools/finish: captions by words, voice and our music, catalog sounds, flash on location changes, LUT) -> release file.
// Every stage writes into production/<episode>/engine/<plan>/ with a content key; a stage whose key did not change is
// skipped (cache), and a release never overwrites an older version (requirement 7.4).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bake, lostFrames, repairRanges, frameMap, repairDriver, type BakedHeader } from '@sancho/backend-studio';
import { loadConfig, loadEpisode, loadFaces, type Loaded } from './load.ts';
import { loadScriptEpisode, scriptStageGates, parseScriptId, type ScriptLoaded } from './script.ts';
import { runStage, stageDone, writeManifest, tempPath } from './stage.ts';
import { probeMedia, loudness, finalFindings, type MediaInfo } from './media.ts';
import { runGates } from './gates.ts';
import { captionGates, type FrameRules } from '@sancho/gates';
import { solveEpisode } from './solve.ts';
import type { GateFinding } from '@sancho/schema';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TOOL_VERSION = 'build-1';
const sha = (x: string | Buffer) => crypto.createHash('sha256').update(x).digest('hex');
const fileSha = (p: string) => sha(fs.readFileSync(p));

export interface BuildLog { stage: string; key: string; cached: boolean; seconds: number; out: string; error?: string }
export interface BuildResult { dir: string; release: string | null; log: BuildLog[]; draft?: string; lost?: number[]; gates?: BuildGateReport }

function run(cmd: string[], opts: { env?: Record<string, string>; heavy?: boolean; cwd?: string } = {}) {
  const full = opts.heavy ? ['python3', '/Users/lucky/Documents/Workspace/bin/workspace.py', 'run-heavy', '--', ...cmd] : cmd;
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
export function diskReserve(seconds: number, freeBytes = freeDisk(), minFreeGB = 8): void {
  const need = minFreeGB * 1e9 + seconds * 36e6 * 1.33;
  if (freeBytes < need) throw new Error(`диск: свободно ${(freeBytes / 1e9).toFixed(1)} ГБ, для записи ${seconds.toFixed(0)} с нужно ${(need / 1e9).toFixed(1)} ГБ (8 ГБ остаются свободными)`);
}
function freeDisk(): number {
  const out = execFileSync('df', ['-k', REPO], { encoding: 'utf8' }).trim().split('\n').pop() as string;
  return Number(out.split(/\s+/)[3]) * 1024;
}

/**
 * E3: after a build only what the current build stands on stays in its folder: the current baked frames, picture, final,
 * recognised speech and their manifests, the lost-frame list, every gate report (small, one per judged final), the log,
 * the reference and the releases. Older stage outputs, temporary and failed files, capture leftovers and the finish work
 * folder go. Returns the bytes freed.
 */
export function pruneBuild(dir: string, keep: string[]): number {
  const keepSet = new Set(keep.flatMap((f) => [path.basename(f), `${path.basename(f)}.manifest.json`]));
  let freed = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'finish-work') { freed += dirSize(p); fs.rmSync(p, { recursive: true }); }
      continue;
    }
    if (keepSet.has(e.name) || /^gates-.*\.json$/.test(e.name) || e.name === 'build-log.json' || e.name.endsWith('.log')) continue;
    if (/^(baked|picture|final|asr|driver|repair)-/.test(e.name) || /\.(tmp|failed)-\d+/.test(e.name) || /\.(short|bad)-\d+\.mp4$/.test(e.name)) {
      freed += fs.statSync(p).size; fs.rmSync(p);
    }
  }
  return freed;
}
const dirSize = (d: string): number => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? dirSize(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);

function nextVersion(dir: string, stem: string): number {
  if (!fs.existsSync(dir)) return 1;
  let n = 0;
  for (const f of fs.readdirSync(dir)) { const m = new RegExp(`^${stem}-v(\\d+)\\.mp4$`).exec(f); if (m) n = Math.max(n, Number(m[1])); }
  return n + 1;
}

/** the hash of every file under the given folders (sources and data the stage depends on) */
function treeSha(dirs: string[]): string {
  const files: string[] = [];
  const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (f.name !== 'node_modules' && f.name !== '__pycache__') walk(p); } else files.push(p); } };
  for (const d of dirs) if (fs.existsSync(d)) walk(d);
  return sha(files.sort().map((f) => `${path.relative(REPO, f)}:${fileSha(f)}`).join('\n'));
}
const shaIf = (p?: string | null) => (p && fs.existsSync(p) ? fileSha(p) : 'none');

export interface BuildOptions { backend?: 'studio'; studioState?: string; skipPicture?: boolean; draft?: boolean }

export async function build(id: string, o: BuildOptions = {}): Promise<BuildResult> {
  const cfg = loadConfig();
  // a script (production/<scripts>/<slug>/script.json) builds from its autoplan into <slug>/engine/build; a SHOTS plan
  // (production/<episode>/shots/<plan>.json) into <episode>/engine/<plan>
  const sid = parseScriptId(id);
  const isScript = !id.endsWith('.json') && fs.existsSync(path.join(cfg.projectRoot, cfg.productionDir, sid.base, 'script.json'));
  const L: Loaded = isScript ? loadScriptEpisode(id, cfg) : loadEpisode(id, cfg);
  // 0. the solve stage: the solved version of the inputs, read back or made within the budget
  const tSolve = Date.now();
  const sv = await solveEpisode(L.ctx, L.rules.frame as unknown as FrameRules, L.solveDir);
  Object.assign(L, { solved: sv, staging: sv.staging, cameras: sv.cameras, heroes: sv.heroes, anchors: sv.anchors });
  const ep = L.ctx.episode;
  const [epName, planName] = isScript ? [sid.base, path.basename(sid.base)] : id.endsWith('.json') ? [path.basename(path.dirname(path.dirname(L.planPath))), path.basename(L.planPath, '.json')] : id.split('/');
  const dir = isScript ? path.join(cfg.projectRoot, cfg.productionDir, sid.base, 'engine', `build${sid.suffix}`) : path.join(cfg.projectRoot, cfg.productionDir, epName, 'engine', planName);
  fs.mkdirSync(path.join(dir, 'release'), { recursive: true });
  const log: BuildLog[] = [{ stage: 'solve', key: sv.key.slice(0, 12), cached: sv.cached, seconds: (Date.now() - tSolve) / 1000, out: path.relative(cfg.projectRoot, sv.file) }];
  const writeLog = (extra: Record<string, unknown>) => fs.writeFileSync(path.join(dir, 'build-log.json'), JSON.stringify({ id, at: new Date().toISOString(), ...extra, log }, null, 1));
  const timed = (name: string, key: string, out: string, make: (tmp: string) => Record<string, unknown>) => {
    const t0 = Date.now();
    let r: ReturnType<typeof runStage>;
    try { r = runStage(name, key, out, make); } catch (e) {
      // the log of a failed build says which stage stopped it and why (a crash left the log of the build before)
      const error = String((e as Error).message ?? e).slice(0, 2000);
      log.push({ stage: name, key: key.slice(0, 12), cached: false, seconds: (Date.now() - t0) / 1000, out: path.relative(cfg.projectRoot, out), error });
      writeLog({ release: null, reason: `${name}: ${error}` });
      throw e;
    }
    log.push({ stage: name, key: key.slice(0, 12), cached: r.cached, seconds: (Date.now() - t0) / 1000, out: path.relative(cfg.projectRoot, out) });
    return r.manifest;
  };
  const root = cfg.projectRoot;
  // 1. baked frames. The key (audit K2) covers the episode and its solved shots, the rules, poses, rigs, warehouse props,
  //    the world the solvers read, the face tables, and the source of every package the frames come from
  const libSha = sha(['library/cast/emotions.json', 'library/cast/characters.json', 'orchestration/sancho-engine/tools/warehouse/faces-extra.json', 'library/warehouse/catalog.json']
    .map((f) => shaIf(path.join(root, f))).join(''));
  const engineSha = treeSha(['packages/schema/src', 'packages/core/src', 'packages/gates/src', 'packages/pipeline/src', 'packages/backends/studio/src', 'packages/backends/studio/data'].map((d) => path.join(REPO, d)));
  const kBake = sha(JSON.stringify({ ep, shots: L.ctx.resolved.shots, rules: L.rules, poses: L.ctx.poses, rigs: L.ctx.rigs, whProps: L.ctx.whProps, frame: L.ctx.frame, v: TOOL_VERSION }) + libSha + engineSha);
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
  // 2. picture in Studio, recorded by studio-rec through the heavy queue. The key is the content of the baked frames (not
  //    the key of the bake: an engine change that leaves every frame the same keeps the recording) with the player, the
  //    push and record tools and the place the Studio instance has open
  const state = o.studioState ?? path.join(process.env.HOME ?? '', '.cache/studio-app/state.json');
  const env = { STUDIO_REC_STATE: state };
  const push = path.join(REPO, 'packages/backends/studio/tools/push_bake.py');
  const studioRec = path.join(root, 'orchestration/sancho-engine/tools/studio-rec/studio_rec.py');
  const place = fs.existsSync(state) ? (JSON.parse(fs.readFileSync(state, 'utf8')).place as string | undefined) : undefined;
  const kPic = sha(bakedM.sha256 + fileSha(path.join(REPO, 'packages/backends/studio/src/player.luau')) + fileSha(push) + treeSha([path.dirname(studioRec)]) + shaIf(place));
  const picture = path.join(dir, `picture-${kPic.slice(0, 12)}.mp4`);
  const gapsFile = picture.replace(/\.mp4$/, '.gaps.json');
  if (!o.skipPicture) {
    let pushed = false;
    const ensurePushed = () => {
      if (pushed) return;
      run(['python3', push, 'setup', L.planPath], { env });
      run(['python3', push, 'push', baked, path.join(dir, `driver-${kPic.slice(0, 12)}.luau`)], { env });
      pushed = true;
    };
    timed('picture', kPic, picture, (tmp) => {
      // recorded in parts of whole shots (about 25 s): a capture takes 36 MB a second and a long one was stopped by the
      // system (B2), each part is its own stage (a restart goes on from the first part not recorded, E2), the disk is
      // checked before each part and its capture is removed once encoded (E3); the parts are joined without re-encoding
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
          if (missed.length) { // one more take of the whole part before the shots are repaired one by one
            fs.rmSync(ptmp);
            missed = recordFrames(studioRec, drv, ptmp, map.length, env);
          }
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
    // the parts are not needed once the whole picture is checked and in place
    for (const f of fs.readdirSync(dir)) if (/^picture-.*\.part\d+\.(mp4|luau|mp4\.manifest\.json)$/.test(f) && f.startsWith(path.basename(picture, '.mp4'))) fs.rmSync(path.join(dir, f));
    // 6.1: frames the capture lost are recorded again, only their shots, and spliced in; a picture with lost frames never
    // reaches a release (each lost frame repeats the one before it until then)
    for (let attempt = 1; attempt <= 2 && fs.existsSync(gapsFile); attempt++) {
      const lost = JSON.parse(fs.readFileSync(gapsFile, 'utf8')).lost as number[];
      const t0 = Date.now();
      ensurePushed(); // the picture may come from an earlier run: Studio needs the actors and the baked frames again
      const left = repairPicture(dir, picture, lost, L, { studioRec, env, attempt });
      if (left.length) fs.writeFileSync(gapsFile, JSON.stringify({ lost: left }));
      else fs.rmSync(gapsFile);
      writeManifest('picture', kPic, picture, { frames: countFrames(picture), lost: left, repaired: attempt });
      log.push({ stage: `repair ${attempt}`, key: `${lost.length} -> ${left.length}`, cached: false, seconds: (Date.now() - t0) / 1000, out: path.relative(root, picture) });
    }
  }
  if (!stageDone(picture, kPic)) { writeLog({ release: null, reason: 'нет записи' }); return { dir, release: null, log }; }
  // 3. finish with the existing tools: captions, mix, flash on location changes, LUT. The key adds the content of every
  //    sound and look input and the finish tools themselves
  const base = path.dirname(L.planPath);
  const relp = (p?: string) => (p ? path.resolve(base, p) : null);
  const FIN = path.join(root, 'orchestration/sancho-engine/tools/finish');
  const music = relp(ep.audio.music) ?? path.join(root, 'library/audio/sources/music/numbers-temporex-loop18.wav'); // master.py's default
  const kFin = sha(kPic + fileSha(picture) + JSON.stringify({ audio: ep.audio, start: ep.start, end: ep.end, accent: ep.accent, lut: ep.lut, flashes: L.ctx.resolved.shots.filter((x) => x._flash).map((x) => x.t0) })
    + [relp(ep.audio.voice), relp(ep.audio.voiceMap), relp(ep.audio.sfxCues), music, relp(ep.lut)].map(shaIf).join('') + treeSha([path.join(FIN, 'captions'), path.join(FIN, 'audio'), path.join(FIN, 'color')]) + shaIf(path.join(FIN, 'finish.py')) + shaIf(path.join(FIN, 'lib.py')));
  const finalOut = path.join(dir, `final-${kFin.slice(0, 12)}.mp4`);
  timed('finish', kFin, finalOut, (tmp) => {
    finish(L, picture, tmp, dir);
    const info = probeMedia(tmp);
    const bad = finalFindings(info, { frames: want, fps: ep.fps }, null);
    if (bad.length) throw new Error(`finish: ${bad.map((f) => `${f.requirement} ${f.text}`).join('; ')}`);
    return { frames: info.frames, videoS: info.videoS, audioS: info.audioS };
  });
  // 4. gates (audit K1): the plan on SceneState, the script stage, the finished file (frames, sound, loudness) and the
  //    captions against the speech a recogniser hears in it. The report carries the hash of the file it judged (E13)
  const finalSha = fileSha(finalOut);
  const asrOut = path.join(dir, `asr-${finalSha.slice(0, 12)}.json`);
  timed('asr', sha(finalSha + 'small'), asrOut, (tmp) => {
    run([path.join(root, 'work/pause-asr-venv/bin/python'), path.join(REPO, 'packages/gates/tools/asr_words.py'), finalOut, tmp], { heavy: true });
    return { words: (JSON.parse(fs.readFileSync(tmp, 'utf8')).words as unknown[]).length };
  });
  const report = gateReport(L, isScript, finalOut, asrOut, want);
  const reportOut = path.join(dir, `gates-${finalSha.slice(0, 12)}.json`);
  const rtmp = `${reportOut}.tmp-${process.pid}`;
  fs.writeFileSync(rtmp, JSON.stringify({ final: path.basename(finalOut), sha256: finalSha, ...report }, null, 1));
  fs.renameSync(rtmp, reportOut);
  log.push({ stage: 'gates', key: finalSha.slice(0, 12), cached: false, seconds: report.seconds, out: path.relative(root, reportOut) });
  const lost = fs.existsSync(gapsFile) ? (JSON.parse(fs.readFileSync(gapsFile, 'utf8')).lost as number[]) : [];
  // 5. a release only for a full set of frames that passed every gate, never for a draft; versions are never overwritten
  const freed = pruneBuild(dir, [baked, picture, finalOut, asrOut, reportOut, gapsFile, path.join(dir, `driver-${kPic.slice(0, 12)}.luau`)]);
  if (freed) log.push({ stage: 'prune', key: `${(freed / 1e6).toFixed(0)} MB`, cached: false, seconds: 0, out: path.relative(root, dir) });
  const why = releaseBlocked({ draft: !!o.draft, lost, pass: report.pass, counts: report.counts });
  if (why) { writeLog({ release: null, draft: path.relative(root, finalOut), reason: why, gates: path.relative(root, reportOut), lost }); return { dir, release: null, log, draft: finalOut, lost, gates: report }; }
  const rel = path.join(dir, 'release');
  const same = fs.readdirSync(rel).find((f) => f.endsWith('.mp4') && fileSha(path.join(rel, f)) === finalSha);
  const release = same ? path.join(rel, same) : path.join(rel, `${planName}-v${nextVersion(rel, planName)}.mp4`);
  if (!same) {
    const tmp = tempPath(release);
    fs.copyFileSync(finalOut, tmp);
    if (fileSha(tmp) !== finalSha) throw new Error('release: the copy differs from the final');
    fs.renameSync(tmp, release);
  }
  writeLog({ release: path.relative(root, release), sha256: finalSha, gates: path.relative(root, reportOut) });
  return { dir, release, log, gates: report };
}

/** why a finished build may not become a release (null: it may): a draft, lost frames, a failed gate (audit K1, 6.1) */
export function releaseBlocked(r: { draft: boolean; lost: number[]; pass: boolean; counts: Record<string, number> }): string | null {
  if (r.draft) return 'черновик';
  if (r.lost.length) return `потеряно кадров ${r.lost.length}`;
  if (!r.pass) return `ворота не пройдены: ${Object.entries(r.counts).map(([k, v]) => `${k} ${v}`).join(', ')}`;
  return null;
}

export interface BuildGateReport { pass: boolean; counts: Record<string, number>; findings: GateFinding[]; wer: number; loudness: { lufs: number; tp: number }; media: MediaInfo; seconds: number }

/** every gate of a finished build, with requirement numbers */
export function gateReport(L: Loaded, isScript: boolean, finalOut: string, asrFile: string, frames: number): BuildGateReport {
  const t0 = Date.now();
  const ep = L.ctx.episode;
  const plan = runGates(L);
  const findings: GateFinding[] = [...plan.findings];
  if (isScript) findings.push(...scriptStageGates(L as ScriptLoaded).findings);
  const media = probeMedia(finalOut);
  const loud = loudness(finalOut);
  findings.push(...finalFindings(media, { frames, fps: ep.fps }, loud));
  const captions = ep.words.filter((w) => w.start >= ep.start - 1e-6 && w.start < ep.end).map((w) => ({ ...w, start: w.start - ep.start, end: w.end - ep.start }));
  const cg = captionGates(captions, JSON.parse(fs.readFileSync(asrFile, 'utf8')).words);
  findings.push(...cg.findings);
  const counts: Record<string, number> = {};
  for (const f of findings) if (f.severity === 'error') counts[f.requirement] = (counts[f.requirement] ?? 0) + 1;
  return { pass: !findings.some((f) => f.severity === 'error'), counts, findings, wer: +cg.wer.toFixed(4), loudness: loud, media, seconds: (Date.now() - t0) / 1000 };
}

/** finish a picture that exists (a re-encoded capture, a picture from another backend) into a draft final, never a release */
export function finishDraft(id: string, picture: string, name: string): string {
  const cfg = loadConfig();
  const L = loadEpisode(id, cfg);
  const [epName, planName] = id.split('/');
  const dir = path.join(cfg.projectRoot, cfg.productionDir, epName, 'engine', planName);
  const out = path.join(dir, `${name}.mp4`);
  if (fs.existsSync(out)) throw new Error(`${out} уже есть: версии не затираются`);
  finish(L, path.resolve(picture), out, dir);
  return out;
}

function finish(L: Loaded, picture: string, out: string, dir: string) {
  const root = L.root;
  const ep = L.ctx.episode;
  const PY = path.join(root, 'orchestration/sancho-engine/tools/refkit/.venv/bin/python');
  const FIN = path.join(root, 'orchestration/sancho-engine/tools/finish');
  const base = path.dirname(L.planPath);
  const rel = (p?: string) => (p ? path.resolve(base, p) : undefined);
  // the length in whole frames, as the bake counts them: the voice's own length (116.725 s) cut the picture one frame
  // short of the 3502 the plan has (6.1)
  const frames = Math.round((Math.round((ep.end - ep.start) * 1e4) / 1e4) * ep.fps);
  const start = ep.start, end = ep.end, dur = +(frames / ep.fps).toFixed(6);
  const work = path.join(dir, 'finish-work');
  fs.mkdirSync(work, { recursive: true });
  const cap = [PY, path.join(FIN, 'captions/make_captions.py'), '--words', rel(ep.audio.voiceMap) as string, '--out', path.join(work, 'captions'), '--start', String(start), '--end', String(end)];
  if (ep.accent) cap.push('--accent', ep.accent);
  run(cap);
  const mix = path.join(work, 'mix.wav');
  const au = [PY, path.join(FIN, 'audio/master.py'), '--voice', rel(ep.audio.voice) as string, '--out', mix, '--start', String(start), '--dur', String(dur), '--report', path.join(work, 'mix.json')];
  if (ep.audio.sfxCues) au.push('--sfx-cues', rel(ep.audio.sfxCues) as string);
  if (ep.audio.music) au.push('--music', rel(ep.audio.music) as string);
  run(au);
  // one white frame on a location change, like the old engine
  const flashes = L.ctx.resolved.shots.filter((s) => s._flash).map((s) => s.t0);
  let src = picture;
  if (flashes.length) {
    const boxes = flashes.map((t0) => `drawbox=x=0:y=0:w=iw:h=ih:color=white@0.85:t=fill:enable='between(t,${t0.toFixed(3)},${(t0 + 1 / ep.fps - 0.001).toFixed(3)})'`);
    src = path.join(work, 'picture-flash.mp4');
    run(['ffmpeg', '-loglevel', 'error', '-y', '-i', picture, '-vf', boxes.join(','), '-c:v', 'libx264', '-crf', '12', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-an', src], { heavy: true });
  }
  const fin = [PY, path.join(FIN, 'finish.py'), src, '--out', out, '--captions', path.join(work, 'captions'), '--audio', mix, '--dur', String(dur)];
  if (ep.lut) fin.push('--lut', rel(ep.lut) as string);
  run(fin, { heavy: true });
}
