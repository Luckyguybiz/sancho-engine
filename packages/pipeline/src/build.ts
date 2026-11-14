// sancho build: plan -> bake -> picture (Studio backend through the bake player and studio-rec) -> finish (the existing
// tools/finish: captions by words, voice and our music, catalog sounds, flash on location changes, LUT) -> release file.
// Every stage writes into production/<episode>/engine/<plan>/ with a content key; a stage whose key did not change is
// skipped (cache), and a release never overwrites an older version (requirement 7.4).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bake, type BakedHeader } from '@sancho/backend-studio';
import { loadConfig, loadEpisode, loadFaces, type Loaded } from './load.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TOOL_VERSION = 'build-1';
const sha = (x: string | Buffer) => crypto.createHash('sha256').update(x).digest('hex');
const fileSha = (p: string) => sha(fs.readFileSync(p));

export interface BuildLog { stage: string; key: string; cached: boolean; seconds: number; out: string }
export interface BuildResult { dir: string; release: string | null; log: BuildLog[] }

function run(cmd: string[], opts: { env?: Record<string, string>; heavy?: boolean; cwd?: string } = {}) {
  const full = opts.heavy ? ['python3', '/Users/lucky/Documents/Workspace/bin/workspace.py', 'run-heavy', '--', ...cmd] : cmd;
  return execFileSync(full[0], full.slice(1), { cwd: opts.cwd, env: { ...process.env, ...(opts.env ?? {}) }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 << 20 });
}

export function countFrames(video: string): number {
  const out = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', video], { encoding: 'utf8' });
  return Number(out.trim()) || 0;
}

function nextVersion(dir: string, stem: string): number {
  if (!fs.existsSync(dir)) return 1;
  let n = 0;
  for (const f of fs.readdirSync(dir)) { const m = new RegExp(`^${stem}-v(\\d+)\\.mp4$`).exec(f); if (m) n = Math.max(n, Number(m[1])); }
  return n + 1;
}

export function build(id: string, o: { backend?: 'studio'; studioState?: string; skipPicture?: boolean } = {}): BuildResult {
  const cfg = loadConfig();
  const L: Loaded = loadEpisode(id, cfg);
  const ep = L.ctx.episode;
  const [epName, planName] = id.endsWith('.json') ? [path.basename(path.dirname(path.dirname(L.planPath))), path.basename(L.planPath, '.json')] : id.split('/');
  const dir = path.join(cfg.projectRoot, cfg.productionDir, epName, 'engine', planName);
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
  const epJson = JSON.stringify({ ep, rules: L.rules, poses: L.ctx.poses, rigs: L.ctx.rigs, v: TOOL_VERSION });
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
  if (!o.skipPicture) {
    // a cached picture counts only when it plays and has every frame (a machine stop left one without moov, 13 Nov)
    if (fs.existsSync(picture)) {
      const want = JSON.parse(fs.readFileSync(baked, 'utf8')).header.frames as number;
      let got = 0;
      try { got = countFrames(picture); } catch { got = 0; }
      if (got !== want) fs.renameSync(picture, picture.replace(/\.mp4$/, `.bad-${got}.mp4`));
    }
    stage('picture', kPic, picture, () => {
      const env = { STUDIO_REC_STATE: o.studioState ?? path.join(process.env.HOME ?? '', '.cache/studio-app/state.json') };
      const push = path.join(REPO, 'packages/backends/studio/tools/push_bake.py');
      run(['python3', push, 'setup', L.planPath], { env });
      const driver = path.join(dir, `driver-${kPic.slice(0, 12)}.luau`);
      run(['python3', push, 'push', baked, driver], { env });
      try {
        run(['python3', path.join(cfg.projectRoot, 'orchestration/sancho-engine/tools/studio-rec/studio_rec.py'), 'rec', driver, picture], { env, heavy: true });
      } finally {
        for (const f of fs.readdirSync(dir)) if (f.endsWith('.capture.mov')) fs.rmSync(path.join(dir, f));
      }
      // a failed or short recording must not stay as a cached picture
      const want = JSON.parse(fs.readFileSync(baked, 'utf8')).header.frames as number;
      const got = fs.existsSync(picture) ? countFrames(picture) : 0;
      if (got !== want) {
        if (fs.existsSync(picture)) fs.renameSync(picture, picture.replace(/\.mp4$/, `.short-${got}.mp4`));
        throw new Error(`picture: recorded ${got} frames of ${want}`);
      }
    });
  }
  // 3. finish with the existing tools (adapter): captions, mix, flash on location changes, LUT
  let release: string | null = null;
  if (fs.existsSync(picture)) {
    const voice = ep.audio.voice ? path.resolve(path.dirname(L.planPath), ep.audio.voice) : null;
    const kFin = sha(kPic + fileSha(picture) + JSON.stringify(ep.audio) + (voice ? fileSha(voice) : ''));
    const finalOut = path.join(dir, `final-${kFin.slice(0, 12)}.mp4`);
    stage('finish', kFin, finalOut, () => finish(L, picture, finalOut, dir));
    // a new version only when the final changed
    const rel = path.join(dir, 'release');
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
