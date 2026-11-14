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
import { loadScriptEpisode } from './script.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TOOL_VERSION = 'build-1';
const sha = (x: string | Buffer) => crypto.createHash('sha256').update(x).digest('hex');
const fileSha = (p: string) => sha(fs.readFileSync(p));

export interface BuildLog { stage: string; key: string; cached: boolean; seconds: number; out: string }
export interface BuildResult { dir: string; release: string | null; log: BuildLog[]; draft?: string; lost?: number[] }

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

function nextVersion(dir: string, stem: string): number {
  if (!fs.existsSync(dir)) return 1;
  let n = 0;
  for (const f of fs.readdirSync(dir)) { const m = new RegExp(`^${stem}-v(\\d+)\\.mp4$`).exec(f); if (m) n = Math.max(n, Number(m[1])); }
  return n + 1;
}

export function build(id: string, o: { backend?: 'studio'; studioState?: string; skipPicture?: boolean } = {}): BuildResult {
  const cfg = loadConfig();
  // a script (production/<scripts>/<slug>/script.json) builds from its autoplan into <slug>/engine/build; a SHOTS plan
  // (production/<episode>/shots/<plan>.json) into <episode>/engine/<plan>
  const isScript = !id.endsWith('.json') && fs.existsSync(path.join(cfg.projectRoot, cfg.productionDir, id, 'script.json'));
  const L: Loaded = isScript ? loadScriptEpisode(id, cfg) : loadEpisode(id, cfg);
  const ep = L.ctx.episode;
  const [epName, planName] = isScript ? [id, path.basename(id)] : id.endsWith('.json') ? [path.basename(path.dirname(path.dirname(L.planPath))), path.basename(L.planPath, '.json')] : id.split('/');
  const dir = isScript ? path.join(cfg.projectRoot, cfg.productionDir, id, 'engine', 'build') : path.join(cfg.projectRoot, cfg.productionDir, epName, 'engine', planName);
  fs.mkdirSync(path.join(dir, 'release'), { recursive: true });
  const log: BuildLog[] = [];
  const stage = <T>(name: string, key: string, out: string, fn: () => T): string => {
    const t0 = Date.now();
    const cached = fs.existsSync(out);
    if (!cached) fn();
    log.push({ stage: name, key: key.slice(0, 12), cached, seconds: (Date.now() - t0) / 1000, out: path.relative(cfg.projectRoot, out) });
    return out;
  };
  // 1. episode and baked frames (core evaluate; the key covers the plan, words, rules, poses and rigs)
  // the key covers the solved shots (staging and camera solvers) and the core's own source: a change in either bakes again
  const coreDir = path.join(REPO, 'packages/core/src');
  const coreSha = sha(fs.readdirSync(coreDir).sort().map((f) => fileSha(path.join(coreDir, f))).join(''));
  const epJson = JSON.stringify({ ep, shots: L.ctx.resolved.shots, rules: L.rules, poses: L.ctx.poses, rigs: L.ctx.rigs, whProps: L.ctx.whProps, core: coreSha, v: TOOL_VERSION });
  const kBake = sha(epJson);
  const baked = stage('bake', kBake, path.join(dir, `baked-${kBake.slice(0, 12)}.json`), () => {
    const b = bake(L.ctx);
    const grade = ep.grade !== undefined ? ep.grade : (ep.light && !ep.warehouse ? { tint: [255, 244, 228], saturation: 0.08, contrast: -0.06, brightness: 0.03, bloom: [0.3, 24, 0.95], fill: [150, 146, 150] } : null);
    const header: BakedHeader = { fps: ep.fps, frames: b.n, duration: b.n / ep.fps, actors: Object.keys(ep.cast), faces: loadFaces(L.root, ep.cast, b.usedFaces),
      warehouse: !!ep.warehouse, whLight: ep.whLight ?? 'warm-gneef', light: ep.light ?? null, hide: ep.hide, grade: grade ?? null,
      tags: Object.fromEntries(Object.entries(ep.cast).filter(([, c]) => c.tag).map(([n, c]) => [n, c.tag as string])) };
    fs.writeFileSync(path.join(dir, `baked-${kBake.slice(0, 12)}.json`), JSON.stringify({ header, frames: b.frames }));
  });
  // 2. picture in Studio (second instance of the app), recorded by studio-rec through the heavy queue
  const kPic = sha(kBake + fileSha(path.join(REPO, 'packages/backends/studio/src/player.luau')));
  const picture = path.join(dir, `picture-${kPic.slice(0, 12)}.mp4`);
  const gapsFile = picture.replace(/\.mp4$/, '.gaps.json');
  if (!o.skipPicture) {
    // a cached picture counts only when it plays and has every frame (a machine stop left one without moov, 13 Nov)
    if (fs.existsSync(picture)) {
      const want = JSON.parse(fs.readFileSync(baked, 'utf8')).header.frames as number;
      let got = 0;
      try { got = countFrames(picture); } catch { got = 0; }
      if (got !== want) fs.renameSync(picture, picture.replace(/\.mp4$/, `.bad-${got}.mp4`));
    }
    const env = { STUDIO_REC_STATE: o.studioState ?? path.join(process.env.HOME ?? '', '.cache/studio-app/state.json') };
    const push = path.join(REPO, 'packages/backends/studio/tools/push_bake.py');
    const studioRec = path.join(cfg.projectRoot, 'orchestration/sancho-engine/tools/studio-rec/studio_rec.py');
    let pushed = false;
    stage('picture', kPic, picture, () => {
      pushed = true;
      run(['python3', push, 'setup', L.planPath], { env });
      const driver = path.join(dir, `driver-${kPic.slice(0, 12)}.luau`);
      run(['python3', push, 'push', baked, driver], { env });
      const want = JSON.parse(fs.readFileSync(baked, 'utf8')).header.frames as number;
      const lost = recordFrames(studioRec, driver, picture, want, env);
      if (lost.length) fs.writeFileSync(gapsFile, JSON.stringify({ lost }));
    });
    // 6.1: frames the capture lost are recorded again, only their shots, and spliced in; a picture with lost frames never
    // reaches a release (each lost frame repeats the one before it until then)
    for (let attempt = 1; attempt <= 2 && fs.existsSync(gapsFile); attempt++) {
      const lost = JSON.parse(fs.readFileSync(gapsFile, 'utf8')).lost as number[];
      const t0 = Date.now();
      if (!pushed) { // the picture came from an earlier run: Studio needs the actors and the baked frames again
        run(['python3', push, 'setup', L.planPath], { env });
        run(['python3', push, 'push', baked, path.join(dir, `driver-${kPic.slice(0, 12)}.luau`)], { env });
        pushed = true;
      }
      const left = repairPicture(dir, picture, lost, L, { studioRec, env, attempt });
      if (left.length) fs.writeFileSync(gapsFile, JSON.stringify({ lost: left }));
      else fs.rmSync(gapsFile);
      log.push({ stage: `repair ${attempt}`, key: `${lost.length} -> ${left.length}`, cached: false, seconds: (Date.now() - t0) / 1000, out: path.relative(cfg.projectRoot, picture) });
    }
  }
  // 3. finish with the existing tools (adapter): captions, mix, flash on location changes, LUT
  let release: string | null = null;
  if (fs.existsSync(picture)) {
    const voice = ep.audio.voice ? path.resolve(path.dirname(L.planPath), ep.audio.voice) : null;
    const kFin = sha(kPic + fileSha(picture) + JSON.stringify(ep.audio) + (voice ? fileSha(voice) : ''));
    const finalOut = path.join(dir, `final-${kFin.slice(0, 12)}.mp4`);
    stage('finish', kFin, finalOut, () => finish(L, picture, finalOut, dir));
    // a new version only when the final changed, and only with every frame recorded (6.1)
    const rel = path.join(dir, 'release');
    if (fs.existsSync(gapsFile)) {
      const lost = JSON.parse(fs.readFileSync(gapsFile, 'utf8')).lost as number[];
      fs.writeFileSync(path.join(dir, 'build-log.json'), JSON.stringify({ id, at: new Date().toISOString(), release: null, draft: path.relative(cfg.projectRoot, finalOut), lost, log }, null, 1));
      return { dir, release: null, log, draft: finalOut, lost };
    }
    const same = fs.readdirSync(rel).find((f) => f.endsWith('.mp4') && fileSha(path.join(rel, f)) === fileSha(finalOut));
    release = same ? path.join(rel, same) : path.join(rel, `${planName}-v${nextVersion(rel, planName)}.mp4`);
    if (!same) fs.copyFileSync(finalOut, release);
  }
  fs.writeFileSync(path.join(dir, 'build-log.json'), JSON.stringify({ id, at: new Date().toISOString(), release: release && path.relative(cfg.projectRoot, release), log }, null, 1));
  return { dir, release, log };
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
  const start = ep.start, end = ep.end, dur = end - start;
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
