// sancho build: the video of an episode on own code, no Studio, no Python, no system program (coordinator, 14 Nov).
//   solve -> states from core -> picture by the own renderer (renderVideo of @sancho/backend-own, a cached segment per
//   shot) -> finish() of @sancho/media (captions, mix, LUT, encode) -> gates (plan, script, the finished file, the words a
//   recogniser hears in it through recognize()) -> release.
// Every stage writes into the episode's engine/build[-variant]/ folder through a temporary file, with a content key and a
// manifest; a stage whose key did not change is taken as it is, and a release never overwrites an older version (7.4).
// A changed shot draws only its own segment again: the others keep their states and come from the segment cache.
// Some shots (--shots 1-12) make a draft, never a release. The Studio picture is the asset factory's reference
// (packages/pipeline/tools/studio-picture.ts), not a step of a video.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { evaluate, shotIndexAt, shotLabel } from '@sancho/core';
import { dataFile, CAPTION_FONT, REF_LIBRARY } from './data.ts';
import { captionGates, cameraPath, pathGates, pathRefFrom, pathRulesFrom, pictureMotion, sceneMotion, sceneGates, videoModel, NEEDS_WORD, type FrameRules, type PathMeasure, type VideoModel } from '@sancho/gates';
import { finish, finishKey, mediaTools, readCues, recognize, recognizerId, accept, probe, type FinishInput, type AcceptResult } from '@sancho/media';
import type { GateFinding } from '@sancho/schema';
import type { ShotRange } from '@sancho/backend-own/video';
import { requireLibrary, libraryDir } from '@sancho/assets/library-dir';
import { heavySlot } from '@sancho/platform';
import { loadConfig, loadEpisode, type Loaded } from './load.ts';
import { loadScriptEpisode, scriptStageGates, parseScriptId, type ScriptLoaded } from './script.ts';
import { runStage, stageDone, writeManifest, tempPath, fileSha256 } from './stage.ts';
import { probeMedia, loudness, finalFindings, type MediaInfo } from './media.ts';
import { runGates, loadWorldFor } from './gates.ts';
import { solveEpisode } from './solve.ts';
import { assetsPreflight, assetFindings, type AssetsCheck } from './preflight.ts';
import { buildReportText } from './report.ts';
import { referenceTable } from './reference.ts';

const sha = (x: string | Buffer) => crypto.createHash('sha256').update(x).digest('hex');

export interface BuildLog { stage: string; key: string; cached: boolean; seconds: number; out: string; error?: string; note?: string; model?: VideoModel }
export interface BuildResult { dir: string; release: string | null; log: BuildLog[]; draft?: string; gates?: BuildGateReport; range: FrameRange; picture?: { drawn: string[]; cached: string[] } }

/** the backends a video is built with: the own renderer only (Studio is the asset factory's reference tool,
 *  packages/pipeline/tools/studio-picture.ts, never a step of a video) */
export const BACKENDS = ['own'] as const;
/** a build stops on BuildOptions.signal (the screen «Сборка» shows «Остановить» only with this mark) */
export const BUILD_STOPS = true;

/** a stage's progress for a screen (the desktop shell's build view): start, done or taken from the cache, an error;
 *  done and total count frames while the picture is drawn */
export interface StageEvent { stage: string; status: 'start' | 'progress' | 'done' | 'cached' | 'error'; seconds?: number; out?: string; error?: string; note?: string; done?: number; total?: number }

export interface BuildOptions {
  /** plan shots from..to (numbers as on the sheets, both parts of a split shot): a draft of those shots, never a release */
  shots?: [number, number];
  /** never a release, even when every gate passes */
  draft?: boolean;
  /** encoder of the segments: final for a full build, draft for some shots or a draft (the segments the render session
   *  draws for a look are draft too, so a draft build takes them from the cache) */
  quality?: 'draft' | 'final';
  /** stop the build: when aborted, the build rejects at the nearest point (before a stage, in a wait, in the picture);
   *  finished stages and segments stay in the cache */
  signal?: AbortSignal;
  /** render pages (default: what the resource budget allows) */
  workers?: number;
  /** frames a second of the video (default: the plan's); the motion is a function of time, so any rate samples it */
  fps?: number;
  /** each stage as it starts, ends, comes from the cache or fails; the picture also reports its frames */
  onStage?: (e: StageEvent) => void;
}

/** an episode opened for a build: loaded, solved, with its build folder */
export interface OpenBuild { L: Loaded; isScript: boolean; dir: string; planName: string; root: string; solve: BuildLog }

/** load an episode by id (a script id with its variant, a plan id or a SHOTS file), solve it, make its build folder */
export async function openBuild(id: string): Promise<OpenBuild> {
  const cfg = loadConfig();
  // a script (production/<scripts>/<slug>/script.json) builds from its plan into <slug>/engine/build[-variant]; a SHOTS
  // plan (production/<episode>/shots/<plan>.json) into <episode>/engine/<plan>
  const sid = parseScriptId(id);
  const isScript = !id.endsWith('.json') && fs.existsSync(path.join(cfg.projectRoot, cfg.productionDir, sid.base, 'script.json'));
  const L: Loaded = isScript ? loadScriptEpisode(id, cfg) : loadEpisode(id, cfg);
  const t0 = Date.now();
  const sv = await solveEpisode(L.ctx, L.rules.frame as unknown as FrameRules, L.solveDir);
  Object.assign(L, { solved: sv, staging: sv.staging, cameras: sv.cameras, heroes: sv.heroes, anchors: sv.anchors });
  const [epName, planName] = isScript ? [sid.base, path.basename(sid.base)] : id.endsWith('.json') ? [path.basename(path.dirname(path.dirname(L.planPath))), path.basename(L.planPath, '.json')] : id.split('/');
  const dir = isScript ? path.join(cfg.projectRoot, cfg.productionDir, sid.base, 'engine', `build${sid.suffix}`) : path.join(cfg.projectRoot, cfg.productionDir, epName, 'engine', planName);
  fs.mkdirSync(path.join(dir, 'release'), { recursive: true });
  const solve: BuildLog = { stage: 'solve', key: sv.key.slice(0, 12), cached: sv.cached, seconds: (Date.now() - t0) / 1000, out: path.relative(cfg.projectRoot, sv.file), note: sv.unsolved.length ? `не решено планов ${sv.unsolved.length}` : undefined };
  return { L, isScript, dir, planName: `${planName}${isScript ? sid.suffix : ''}`, root: cfg.projectRoot, solve };
}

/** frames [from, to) of the clip a build makes, and the plan shots in it */
export interface FrameRange { from: number; to: number; total: number; fps: number; shots: [number, number] | null }

/** the whole clip in whole frames as the plan counts them, or the frames of plan shots n0..n1 (both parts of a split) */
export function frameRange(L: Pick<Loaded, 'ctx'>, shots?: [number, number] | null, rate?: number): FrameRange {
  const ep = L.ctx.episode, fps = rate ?? ep.fps;
  if (!(fps > 0)) throw new Error(`частота кадров ${fps}`);
  const total = Math.round((Math.round((ep.end - ep.start) * 1e4) / 1e4) * fps);
  if (!shots) return { from: 0, to: total, total, fps, shots: null };
  const [n0, n1] = shots;
  const all = L.ctx.resolved.shots;
  const parts = all.filter((s) => (s.n as number) >= n0 && (s.n as number) <= n1);
  const plan = Math.max(...all.map((s) => s.n as number));
  if (!parts.length || n0 > n1 || n0 < 1 || n1 > plan) throw new Error(`планов ${n0}-${n1} нет: в плане ${plan}`);
  const from = Math.max(0, Math.round(Math.min(...parts.map((s) => s.t0)) * fps));
  const to = Math.min(total, Math.round(Math.max(...parts.map((s) => s.t1)) * fps));
  return { from, to, total, fps, shots: [n0, n1] };
}

/** the picture job of a range: one segment per resolved shot, a state per frame (time (from + i) / fps, as the render
 *  session's render-episode samples it, so segments either draws are the same cache entries) */
export function pictureJob(L: Pick<Loaded, 'ctx'>, r: FrameRange): { frames: number; fps: number; shots: ShotRange[]; state: (i: number) => ReturnType<typeof evaluate> } {
  const all = L.ctx.resolved.shots;
  const shots: ShotRange[] = [];
  for (let i = r.from; i < r.to; i++) {
    const si = shotIndexAt(all, i / r.fps);
    const id = shotLabel(all[si], si);
    const last = shots[shots.length - 1];
    if (last && last.id === id) last.end = i + 1 - r.from; else shots.push({ id, start: i - r.from, end: i + 1 - r.from });
  }
  return { frames: r.to - r.from, fps: r.fps, shots, state: (i) => evaluate(L.ctx, (i + r.from) / r.fps) };
}

/** a build of some shots, or one asked as a draft, is a draft: never a release (coordinator, 14 Nov) */
/** how long the picture waits for memory on a busy machine before the build gives up */
export const PICTURE_WAIT_MS = 45 * 60_000;

/**
 * Draw when the machine has the memory: the renderer's «не хватает ресурсов для рендера» is a wait, not an error. The
 * first try runs at once (a cached picture never waits); then the heavy slot is taken (it waits for the memory of a
 * page), the picture is tried again, and so on with a pause, until it is drawn or waitMs pass. Any other error is thrown
 * at once.
 */
export async function drawWhenMemory<T>(draw: () => Promise<T>, takeSlot: (waitMs: number) => Promise<{ release(): void }>, o: { waitMs?: number; pauseMs?: number; onWait?: (why: string) => void } = {}): Promise<T> {
  const short = (e: unknown) => /не хватает ресурсов для рендера/.test(String((e as Error)?.message ?? e));
  const until = Date.now() + (o.waitMs ?? PICTURE_WAIT_MS);
  try { return await draw(); } catch (e) { if (!short(e)) throw e; o.onWait?.(String((e as Error).message)); }
  for (;;) {
    const slot = await takeSlot(Math.max(1000, until - Date.now()));
    try { return await draw(); } catch (e) {
      if (!short(e) || Date.now() > until) throw e;
      o.onWait?.(String((e as Error).message));
    } finally { slot.release(); }
    await new Promise((r) => setTimeout(r, o.pauseMs ?? 20_000));
  }
}
export const draftOf = (o: Pick<BuildOptions, 'draft'>, r: FrameRange): boolean => !!o.draft || !!r.shots;

/** the hash of every segment's states: what decides whether a segment is drawn again (the renderer adds its own key) */
export function segmentStates(L: Pick<Loaded, 'ctx'>, r: FrameRange): { id: string; frames: number; sha: string }[] {
  const job = pictureJob(L, r);
  return job.shots.map((s) => {
    const h = crypto.createHash('sha256');
    for (let i = s.start; i < s.end; i++) h.update(JSON.stringify(job.state(i)));
    return { id: s.id, frames: s.end - s.start, sha: h.digest('hex').slice(0, 20) };
  });
}

/** the episode's look for the own render (script.json look { lut, sha256 }, the path from the script's folder): the file
 *  must have the sum the episode names, a changed or missing file stops the finish */
export function episodeLook(L: Loaded): string | null {
  const S = L as Partial<ScriptLoaded>;
  const look = (S.script as { look?: { lut?: string; sha256?: string } } | undefined)?.look;
  if (!look?.lut || !S.scriptPath) return null;
  // the episode folder first; the installed program without it finds the look in the asset library (luts/, render 8579bf6)
  const inEpisode = path.resolve(path.dirname(S.scriptPath), look.lut);
  const inLibrary = path.join(libraryDir(), 'luts', path.basename(look.lut));
  const f = [inEpisode, inLibrary].find((p) => fs.existsSync(p));
  if (!f) throw new Error(`вид эпизода: нет ни ${inEpisode}, ни ${inLibrary} в библиотеке ассетов`);
  if (look.sha256 && fileSha256(f) !== look.sha256) throw new Error(`вид эпизода: сумма ${path.basename(f)} не совпадает с ${look.sha256.slice(0, 12)} из script.json`);
  return f;
}

/** the finish input of a range: the caption words and the voice of its frames, the episode's sound and look */
export function finishInput(L: Loaded, r: FrameRange, picture: string, root: string, o: { draft: boolean }): FinishInput {
  const ep = L.ctx.episode;
  const base = path.dirname(L.planPath);
  const rel = (p?: string) => (p ? path.resolve(base, p) : null);
  const voice = rel(ep.audio.voice);
  if (!voice || !fs.existsSync(voice)) throw new Error(`3.1: нет озвучки эпизода (${ep.audio.voice ?? 'voice не задан'}): финиш без голоса не собирается`);
  const t0 = ep.start + r.from / r.fps, t1 = ep.start + r.to / r.fps;
  const words = ep.words.filter((w) => w.start >= t0 - 1e-6 && w.start < t1).map((w) => ({ word: w.word, start: +(w.start - t0).toFixed(4), end: +(Math.min(w.end, t1) - t0).toFixed(4) }));
  const cues = rel(ep.audio.sfxCues);
  return {
    picture, fps: r.fps, frames: r.to - r.from, words, accent: ep.accent || undefined,
    voice, voiceStart: +t0.toFixed(6),
    // one music, ours by default (the media catalog's numbers-temporex-loop18); another only when the plan names it
    music: rel(ep.audio.music),
    sfxCues: cues ? readCues(JSON.parse(fs.readFileSync(cues, 'utf8'))) : undefined,
    catalog: dataFile('audioCatalog', root),
    font: CAPTION_FONT,
    // the look of the own render: the plan's lut, else the episode's (script.json look: own-look fitted by media over the
    // whole episode against the whole of Gneef, checked by its sha256), else none; never a path of one machine.
    // No sharpening (media, 14 Nov: sharpness 83.8 against Gneef's 89.8, unsharp 0.4 overshoots to 145.9)
    lut: rel(ep.lut) ?? episodeLook(L),
    sharpen: 'none',
    // the flash's colour from the rules (flash_color); the finish without it draws its own default
    ...(typeof (L.rules as { flash_color?: string }).flash_color === 'string' ? { flashColor: (L.rules as { flash_color?: string }).flash_color } : {}),
    flashes: L.ctx.resolved.shots.filter((s) => s._flash && s.t0 * r.fps >= r.from && s.t0 * r.fps < r.to).map((s) => +(s.t0 - r.from / r.fps).toFixed(4)),
    // slow for every final; a draft of some shots is a look, the faster preset is enough
    x264Preset: o.draft ? 'medium' : 'slow',
    out: '', work: '',
  };
}

/** A build with the marker of a build under way in its folder (build-running.json with the process id: the list of
 *  episodes shows «идёт» while that process lives), removed when the build ends either way. */
export async function build(id: string, o: BuildOptions = {}): Promise<BuildResult> {
  let marker: string | null = null;
  try {
    return await buildNow(id, o, (dir, range) => { marker = path.join(dir, 'build-running.json'); fs.writeFileSync(marker, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), id, range })); });
  } finally { if (marker) fs.rmSync(marker, { force: true }); }
}

async function buildNow(id: string, o: BuildOptions, started: (dir: string, range: string) => void): Promise<BuildResult> {
  const emit = (e: StageEvent) => { try { o.onStage?.(e); } catch { /* a screen never stops a build */ } };
  emit({ stage: 'solve', status: 'start' });
  const B = await openBuild(id);
  const { L, dir, root } = B;
  emit({ stage: 'solve', status: B.solve.cached ? 'cached' : 'done', seconds: B.solve.seconds, out: B.solve.out, note: B.solve.note });
  const ep = L.ctx.episode;
  const r = frameRange(L, o.shots, o.fps);
  const draft = draftOf(o, r);
  const tag = r.shots ? `shots-${r.shots[0]}-${r.shots[1]}` : 'full';
  started(dir, r.shots ? `планы ${r.shots[0]}-${r.shots[1]}` : 'целиком');
  // the stop signal goes into every wait and into the picture (the heavy slot and the renderer end their waits on it)
  const stopWith: object = o.signal ? { signal: o.signal } : {};
  o.signal?.throwIfAborted();
  const log: BuildLog[] = [B.solve];
  const writeLog = (extra: Record<string, unknown>) => fs.writeFileSync(path.join(dir, `build-log${r.shots ? `-${tag}` : ''}.json`), JSON.stringify({ id, at: new Date().toISOString(), range: r, ...extra, log }, null, 1));
  const fail = (stage: string, t0: number, out: string, e: unknown): never => {
    // the log of a failed build says which stage stopped it and why
    const error = String((e as Error).message ?? e).slice(0, 2000);
    log.push({ stage, key: '', cached: false, seconds: (Date.now() - t0) / 1000, out: path.relative(root, out), error });
    emit({ stage, status: 'error', seconds: (Date.now() - t0) / 1000, error });
    writeLog({ release: null, reason: `${stage}: ${error}` });
    throw e;
  };
  const timed = (name: string, key: string, out: string, make: (tmp: string) => Record<string, unknown>) => {
    const t0 = Date.now();
    emit({ stage: name, status: 'start' });
    try {
      const s = runStage(name, key, out, make);
      log.push({ stage: name, key: key.slice(0, 12), cached: s.cached, seconds: (Date.now() - t0) / 1000, out: path.relative(root, out) });
      emit({ stage: name, status: s.cached ? 'cached' : 'done', seconds: (Date.now() - t0) / 1000, out: path.relative(root, out) });
      return s.manifest;
    } catch (e) { return fail(name, t0, out, e); }
  };

  // 0. the camera path against the corridors of the reference (B5), before anything is drawn: a dead camera stops here
  emit({ stage: 'path', status: 'start' });
  const tPath = Date.now();
  const path0 = cameraPath(L.ctx, r.from / r.fps, r.to / r.fps, 30);
  // the heroes' motion before the render (coordinator, 15 Nov: v3 never held still): the picture's motion with the
  // camera's shift out, and the heroes alone for their pauses
  const motion = pictureMotion(L.ctx, loadWorldFor(), r.from / r.fps, r.to / r.fps, 30);
  const heroes = sceneMotion(L.ctx, r.from / r.fps, r.to / r.fps, 30);
  // the model of media's measures on the video (the measurer of 15 Nov: pan and zoom, jumps, cuts, frozen, heroes
  // standing) judged against the table of the reference of the same span; written beside the accept of this draft, so
  // every build is one more check of the model (coordinator 15 Nov: off by over 15% is its defect)
  const model = videoModel(L.ctx, r.from / r.fps, r.to / r.fps);
  const rc = referenceTable();
  const asPath = { ...path0, smooth: model.smooth, jumpsPerMin: model.jumpsPerMin, cutsPerMin: model.cutsPerMin, frozen: model.frozen, hookShots: model.hookCuts, perShot: model.perShot };
  const pathFindings: GateFinding[] = [...pathGates(asPath, pathRefFrom(rc, asPath), pathRulesFrom(rc)), ...sceneGates(motion, heroes)];
  const pref = pathRefFrom(rc, asPath);
  const pathNote = `модель видео: камера ${model.smooth} %/с (панорама ${model.pan}, наезд ${model.zoom}; у образца ${pref.smooth}, наезд ${pref.zoom ?? '?'}), рывков ${model.jumpsPerMin} и склеек ${model.cutsPerMin} в минуту, замерло ${Math.round(model.frozen * 100)}%, герой стоит ${Math.round(model.stillShare * 100)}% (до ${model.longestStill} с); движение картинки ${motion.median} (события ${motion.p90}), герои стоят ${Math.round(heroes.standShare * 100)}%${model.hookCuts !== null ? `, планов за первые 10 с ${model.hookCuts}` : ''} (образец: ${pref.name})`;
  log.push({ stage: 'path', key: '', cached: false, seconds: (Date.now() - tPath) / 1000, out: '', note: pathNote, model });
  const dead = pathFindings.filter((f) => f.severity === 'error');
  if (dead.length) {
    const error = `до рендера: ${dead.map((f) => f.text).join('; ')}`;
    emit({ stage: 'path', status: 'error', error, note: pathNote });
    writeLog({ release: null, reason: error, path: path0, pathFindings });
    throw new Error(`1.2 ${error}`);
  }
  emit({ stage: 'path', status: 'done', seconds: (Date.now() - tPath) / 1000, note: pathNote });

  o.signal?.throwIfAborted();
  // 0b. the assets of the whole range before the picture (coordinator, 15 Nov): small previews of every shot say what the
  //     library lacks; a gap stops the build here with the whole list, not on the first frame in the middle of the picture
  {
    const tA = Date.now();
    emit({ stage: 'assets', status: 'start' });
    let check: AssetsCheck;
    try { check = await assetsPreflight(L, r, { cacheFile: path.join(dir, `assets-check-${tag}.json`), onProgress: (done, total) => emit({ stage: 'assets', status: 'progress', done, total }) }); }
    catch (e) { return fail('assets', tA, dir, e); }
    const note = check.gaps.length ? `нет ассетов в планах: ${check.gaps.map((g) => `${g.plan} (${g.missing.length})`).join(', ')}` : `кадров ${check.frames} в ${check.shots} планах, все ассеты на месте`;
    log.push({ stage: 'assets', key: check.key.slice(0, 12), cached: check.cached, seconds: (Date.now() - tA) / 1000, out: '', note });
    if (check.gaps.length) {
      const error = `4.2 до рендера: ${assetFindings(check.gaps).map((f) => f.text).join('; ')}`;
      emit({ stage: 'assets', status: 'error', error, note });
      writeLog({ release: null, reason: error, assets: check.gaps });
      throw new Error(error);
    }
    emit({ stage: 'assets', status: check.cached ? 'cached' : 'done', seconds: (Date.now() - tA) / 1000, note });
  }

  // 1. picture: the own renderer draws the shots whose states changed and takes the rest from the segment cache; the
  //    joined picture is named by its segments (their names are the content keys of their pixels)
  const tPic = Date.now();
  emit({ stage: 'picture', status: 'start', done: 0, total: r.to - r.from });
  const job = pictureJob(L, r);
  let picture = '';
  let drawn: string[] = [], cachedShots: string[] = [];
  try {
    // the segment cache is backend-own's (segmentsDir: SANCHO_SEGMENTS, else .cache/segments of the tree), shared with
    // render-episode, so segments either draws are the same entries
    const { renderVideo, segmentsDir } = await import('@sancho/backend-own/video');
    const tmp = path.join(dir, `picture-${tag}.tmp-${process.pid}.mp4`);
    const draw = () => { o.signal?.throwIfAborted(); return renderVideo({
      library: requireLibrary(), hide: ep.hide, frames: job.frames, fps: job.fps, state: job.state, shots: job.shots, out: tmp,
      cacheDir: segmentsDir(), quality: o.quality ?? (draft ? 'draft' : 'final'), workers: o.workers, mode: 'final',
      onProgress: (p) => emit({ stage: 'picture', status: 'progress', done: p.done, total: p.total }),
      // the renderer's own wait for memory is shown as it says it («жду память: свободно X ГБ…»)
      onWait: (why) => emit({ stage: 'picture', status: 'progress', note: why }),
      ...stopWith,
    }); };
    // not enough free memory for one render page (render's budget) is a wait, not an error: the heavy slot waits for the
    // memory of the reserve and a page (desktop, 14 Nov), then the picture is drawn; a cached picture never waits. The
    // memory of a busy machine comes and goes, so the wait is repeated until the picture is drawn or PICTURE_WAIT_MS pass
    // (the first full episode, 15 Nov, stopped here after one wait: «память 2.0 из 16 ГБ»)
    // one page runs from ONE_PAGE_GB of free memory (render, E28); how many pages after that is the renderer's budget
    const { ONE_PAGE_GB } = await import('@sancho/render/node/resources');
    const res = await drawWhenMemory(draw, (waitMs) => heavySlot('sancho build picture', { gb: ONE_PAGE_GB, waitMs, onWait: (why) => emit({ stage: 'picture', status: 'progress', note: why }), ...stopWith }),
      { onWait: (why) => emit({ stage: 'picture', status: 'progress', note: /^жд/.test(why) ? why : `ждёт память: ${why}` }) });
    drawn = res.shots.filter((s) => !s.cached).map((s) => s.id);
    cachedShots = res.shots.filter((s) => s.cached).map((s) => s.id);
    const key = sha(JSON.stringify({ segments: res.shots.map((s) => path.basename(s.file)), from: r.from, to: r.to, fps: r.fps }));
    picture = path.join(dir, `picture-${key.slice(0, 12)}.mp4`);
    const was = stageDone(picture, key);
    if (was) fs.rmSync(tmp);
    else { fs.renameSync(tmp, picture); writeManifest('picture', key, picture, { frames: res.frames, from: r.from, to: r.to, drawn, cached: cachedShots.length, codec: res.codec, workers: res.workers, budget: res.reason }); }
    log.push({ stage: 'picture', key: key.slice(0, 12), cached: !drawn.length, seconds: (Date.now() - tPic) / 1000, out: path.relative(root, picture),
      note: `нарисовано планов ${drawn.length}${drawn.length ? ` (${drawn.join(', ')})` : ''}, из кэша ${cachedShots.length}, страниц ${res.workers}${res.msPerFrame ? `, ${res.msPerFrame.toFixed(0)} мс на кадр` : ''}` });
    const last = log[log.length - 1];
    emit({ stage: 'picture', status: drawn.length ? 'done' : 'cached', seconds: last.seconds, out: last.out, note: last.note });
  } catch (e) { fail('picture', tPic, picture || dir, e); }

  // the encode and the recogniser are heavy: one heavy job on the machine at a time (platform heavySlot, across processes,
  // worktrees and the installed program); a stage taken from the cache does not wait for it
  const inSlot = async <T>(stage: string, needed: boolean, run: () => T): Promise<T> => {
    if (!needed) return run();
    o.signal?.throwIfAborted();
    const slot = await heavySlot(`sancho build ${stage}`, { gb: 2, onWait: (why) => emit({ stage, status: 'progress', note: why }), ...stopWith });
    try { return await run(); } finally { slot.release(); }
  };

  o.signal?.throwIfAborted();
  // 2. finish on own code: captions by words, the voice of the clip, one music, catalog sounds, flashes, LUT, one encode
  const inp = finishInput(L, r, picture, root, { draft });
  const kFin = finishKey({ ...inp, out: '', work: '' });
  const finalOut = path.join(dir, `final-${kFin.slice(0, 12)}.mp4`);
  await inSlot('finish', !stageDone(finalOut, kFin), () => timed('finish', kFin, finalOut, (tmp) => {
    const res = finish({ ...inp, out: tmp, work: path.join(dir, 'finish-work') });
    return { frames: res.info.frames, videoS: res.info.videoS, audioS: res.info.audioS, music: res.music, lufs: res.mix.master.I, lut: inp.lut ? path.basename(inp.lut) : null, lutSha256: inp.lut ? fileSha256(inp.lut) : null };
  }));
  // the journal names the look the finish graded with (coordinator, 15 Nov: own-look must be seen in the finish stage)
  { const fl = log[log.length - 1]; if (fl?.stage === 'finish') fl.note = inp.lut ? `вид ${path.basename(inp.lut)} (sha256 ${fileSha256(inp.lut).slice(0, 12)})` : 'без LUT'; }

  // 3. gates: the plan on SceneState, the script stage, the finished file (frames, sound, loudness) and the captions against
  //    the speech whisper.cpp hears in it. The report carries the hash of the file it judged (E13)
  const finalSha = fileSha256(finalOut);
  const asrOut = path.join(dir, `asr-${finalSha.slice(0, 12)}.json`);
  const tools = mediaTools();
  // the key by what the recogniser is (program, model and settings by content), not by the model file's name (audit K2)
  const kAsr = sha(finalSha + (recognizerId(tools) ?? 'none'));
  await inSlot('asr', !stageDone(asrOut, kAsr), () => timed('asr', kAsr, asrOut, (tmp) => {
    const heard = recognize(tools, finalOut, { work: dir });
    fs.writeFileSync(tmp, JSON.stringify(heard));
    return { words: heard.words.length, model: heard.model };
  }));
  emit({ stage: 'gates', status: 'start' });
  const report = gateReport(L, B.isScript, finalOut, asrOut, r, { release: !draft });
  // the camera path's corridors (before the render) and the acceptance of the finished file next to the reference
  report.path = path0;
  report.findings.push(...pathFindings);
  const refVideo = referenceVideo(root);
  if (refVideo) {
    emit({ stage: 'accept', status: 'start' });
    const tAcc = Date.now();
    const dur = Math.min(probe(tools, finalOut, false).videoS, probe(tools, refVideo, false).videoS);
    const acc = await inSlot('accept', true, () => accept(tools, finalOut, refVideo, { dur, loudness: report.loudness?.lufs ?? null, hook: r.from === 0 && r.to === r.total }));
    report.accept = acc;
    report.findings.push(...acceptFindings(acc));
    log.push({ stage: 'accept', key: '', cached: false, seconds: (Date.now() - tAcc) / 1000, out: path.relative(root, refVideo), note: acc.pass ? 'в коридорах' : `вне коридоров: ${acc.checks.filter((c) => !c.pass).map((c) => c.key).join(', ')}` });
    emit({ stage: 'accept', status: 'done', seconds: (Date.now() - tAcc) / 1000 });
  } else report.findings.push(referenceFinding(!draft));
  report.counts = {};
  for (const f of report.findings) if (f.severity === 'error') report.counts[f.requirement] = (report.counts[f.requirement] ?? 0) + 1;
  report.pass = !report.findings.some((f) => f.severity === 'error');
  const reportOut = path.join(dir, `gates-${finalSha.slice(0, 12)}.json`);
  const rtmp = `${reportOut}.tmp-${process.pid}`;
  fs.writeFileSync(rtmp, JSON.stringify({ final: path.basename(finalOut), sha256: finalSha, range: r, ...report }, null, 1));
  fs.renameSync(rtmp, reportOut);
  log.push({ stage: 'gates', key: finalSha.slice(0, 12), cached: false, seconds: report.seconds, out: path.relative(root, reportOut) });
  emit({ stage: 'gates', status: 'done', seconds: report.seconds, out: path.relative(root, reportOut), note: report.pass ? 'пройдены' : `не пройдены: ${Object.entries(report.counts).map(([k, v]) => `${k} ${v}`).join(', ')}` });

  // 4. a release only for the whole clip that passed every gate, never for a draft; versions are never overwritten. A
  //    draft is kept as its own version (drafts/<plan>-<range>-vN.mp4) so a look is never overwritten either
  const freed = pruneBuild(dir, [picture, finalOut, asrOut, reportOut]);
  if (freed) log.push({ stage: 'prune', key: `${(freed / 1e6).toFixed(0)} MB`, cached: false, seconds: 0, out: path.relative(root, dir) });
  const why = releaseBlocked({ draft, lost: [], pass: report.pass, counts: report.counts, needsWord: report.findings.filter((f) => f.gate === NEEDS_WORD).map((f) => f.text) });
  const pic = { drawn, cached: cachedShots };
  // the solved version a draft or a release was drawn from stays beside it (the folder of versions keeps the newest
  // few, and the known answers of the gates need the exact frames of a draft the coordinator decided on)
  // (written from memory: a solve whose fuse fired is not in that folder at all, K-3)
  const keepSolved = (kept: string) => { const v = (L as { solved?: { shots?: unknown } }).solved; if (v?.shots) fs.writeFileSync(kept.replace(/\.mp4$/, '.solved.json'), JSON.stringify(v)); };
  // the report for a reader beside the video (stages, acceptance, findings by plan)
  const keepReport = (res: BuildResult, video: string) => { fs.writeFileSync(video.replace(/\.mp4$/, '.report.md'), buildReportText(res, root)); return res; };
  if (why) {
    const kept = keepVersion(path.join(dir, 'drafts'), `${B.planName}-${tag}`, finalOut, finalSha);
    keepSolved(kept);
    writeLog({ release: null, draft: path.relative(root, kept), reason: why, gates: path.relative(root, reportOut) });
    return keepReport({ dir, release: null, log, draft: kept, gates: report, range: r, picture: pic }, kept);
  }
  // every gate passed for the whole clip: the video is a candidate, kept as a draft. The release appears only with the
  // decision «принять» of the review (docs/APP.md, Nikita 15 Nov): the operation release.make copies these very bytes
  // into release/ with their sha256 and the gate report that passed them
  const kept = keepVersion(path.join(dir, 'drafts'), `${B.planName}-${tag}`, finalOut, finalSha);
  keepSolved(kept);
  writeLog({ release: null, draft: path.relative(root, kept), candidate: true, sha256: finalSha, reason: RELEASE_WAITS, gates: path.relative(root, reportOut) });
  return keepReport({ dir, release: null, log, draft: kept, gates: report, range: r, picture: pic }, kept);
}

/** why a build whose gates all passed is still not a release */
export const RELEASE_WAITS = 'ворота пройдены: ждёт решения приёмки (выпуск делает операция release.make после «принять»)';

/** beside a release its sha256 (shasum's line) and the gate report that passed those very bytes (coordinator, 15 Nov:
 *  only a release with passed gates goes to the publish plan, and what passed it lies next to it) */
export function releaseSidecars(release: string, reportFile: string, sha: string): { sha256: string; gates: string } {
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8')) as { sha256?: string; pass?: boolean; range?: { shots?: unknown } };
  if (report.sha256 !== sha || report.pass !== true || report.range?.shots) throw new Error(`выпуск: отчёт ворот ${path.basename(reportFile)} не пропускает этот файл целиком`);
  if (fileSha256(release) !== sha) throw new Error('выпуск: файл отличается от проверенного');
  const shaFile = `${release}.sha256`, gates = release.replace(/\.mp4$/, '.gates.json');
  fs.writeFileSync(shaFile, `${sha}  ${path.basename(release)}\n`);
  fs.copyFileSync(reportFile, gates);
  return { sha256: shaFile, gates };
}

/** a copy of the final as the next version in a folder (the same bytes already there: that version); checked by sha256 */
export function keepVersion(dir: string, stem: string, file: string, fileHash: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const same = fs.readdirSync(dir).find((f) => f.endsWith('.mp4') && f.startsWith(`${stem}-v`) && fileSha256(path.join(dir, f)) === fileHash);
  if (same) return path.join(dir, same);
  let n = 0;
  for (const f of fs.readdirSync(dir)) { const m = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-v(\\d+)\\.mp4$`).exec(f); if (m) n = Math.max(n, Number(m[1])); }
  const out = path.join(dir, `${stem}-v${n + 1}.mp4`);
  const tmp = tempPath(out);
  fs.copyFileSync(file, tmp);
  if (fileSha256(tmp) !== fileHash) { fs.rmSync(tmp); throw new Error('выпуск: копия отличается от финала'); }
  fs.renameSync(tmp, out);
  return out;
}

/**
 * E3: after a build only what the current build stands on stays in its folder: the current picture, final, recognised
 * speech and their manifests, every gate report (small, one per judged final), the logs, the reference, the drafts and the
 * releases. Older stage outputs, temporary and failed files and the finish work folder go. Returns the bytes freed.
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
    if (keepSet.has(e.name) || /^gates-.*\.json$/.test(e.name) || /^build-log.*\.json$/.test(e.name) || e.name.endsWith('.log')) continue;
    if (/^(baked|picture|final|asr|driver|repair)-/.test(e.name) || /\.(tmp|failed)-\d+/.test(e.name) || /\.(short|bad)-\d+\.mp4$/.test(e.name)) {
      freed += fs.statSync(p).size; fs.rmSync(p);
    }
  }
  return freed;
}
const dirSize = (d: string): number => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? dirSize(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);

/** why a finished build may not become a release (null: it may): a draft, lost frames, a failed gate (audit K1, 6.1) */
export function releaseBlocked(r: { draft: boolean; lost: number[]; pass: boolean; counts: Record<string, number>; needsWord?: string[] }): string | null {
  if (r.draft) return 'черновик';
  if (r.lost.length) return `потеряно кадров ${r.lost.length}`;
  if (!r.pass) return `ворота не пройдены: ${Object.entries(r.counts).map(([k, v]) => `${k} ${v}`).join(', ')}`;
  // a departure from the channel rule waits for Nikita's word written in the episode document (voice: 0.38 of granny-loud)
  if (r.needsWord?.length) return `нужно слово Никиты: ${r.needsWord.join('; ')}`;
  return null;
}

export interface BuildGateReport { pass: boolean; counts: Record<string, number>; findings: GateFinding[]; wer: number; loudness: { lufs: number; tp: number } | null; media: MediaInfo; seconds: number; path?: PathMeasure; accept?: AcceptResult }

/** the reference video of the acceptance (config referenceVideo, from the project folder), when it is there */
export function referenceVideo(root: string): string | null {
  // the asset library's first (the installed program has nothing else), then the project's (config referenceVideo)
  const lib = path.join(libraryDir(), REF_LIBRARY.video);
  if (fs.existsSync(lib)) return lib;
  const rel = loadConfig().referenceVideo;
  if (!rel) return null;
  const p = path.isAbsolute(rel) ? rel : path.join(root, rel);
  return fs.existsSync(p) ? p : null;
}

/** no reference for the acceptance: a release is refused (audit K-4), a draft carries a note */
export function referenceFinding(release: boolean): GateFinding {
  return { gate: 'accept', requirement: '1.2', severity: release ? 'error' : 'warning', text: `нет референса для приёмки (ни ${REF_LIBRARY.video} в библиотеке ассетов, ни referenceVideo проекта): коридоры готового файла не проверены${release ? ', выпуск без приёмки не делается' : ''}` };
}

/** 1.2 after the finish: every corridor the finished file misses next to the reference is a finding (a release waits) */
export function acceptFindings(a: Pick<AcceptResult, 'checks'>): GateFinding[] {
  return a.checks.filter((c) => !c.pass).map((c) => ({ gate: 'accept', requirement: '1.2', severity: 'error' as const, text: `${c.name}: ${c.ours} при ${c.ref} у референса (${c.rule})` }));
}

/** every gate of a finished build, with requirement numbers; a range is judged on its own shots and words */
export function gateReport(L: Loaded, isScript: boolean, finalOut: string, asrFile: string, r: FrameRange, o: { release?: boolean } = {}): BuildGateReport {
  const t0 = Date.now();
  const ep = L.ctx.episode, shots = L.ctx.resolved.shots;
  const plan = runGates(L);
  const inRange = (f: GateFinding) => !r.shots || !f.shot || !shots[f.shot - 1] || ((shots[f.shot - 1].n as number) >= r.shots[0] && (shots[f.shot - 1].n as number) <= r.shots[1]);
  const findings: GateFinding[] = plan.findings.filter(inRange);
  if (isScript) findings.push(...scriptStageGates(L as ScriptLoaded, { release: o.release }).findings);
  const media = probeMedia(finalOut);
  const loud = loudness(finalOut);
  findings.push(...finalFindings(media, { frames: r.to - r.from, fps: r.fps }, loud));
  const c0 = ep.start + r.from / r.fps, c1 = ep.start + r.to / r.fps;
  const captions = ep.words.filter((w) => w.start >= c0 - 1e-6 && w.start < c1).map((w) => ({ ...w, start: w.start - c0, end: Math.min(w.end, c1) - c0 }));
  const cg = captionGates(captions, JSON.parse(fs.readFileSync(asrFile, 'utf8')).words);
  findings.push(...cg.findings);
  const counts: Record<string, number> = {};
  for (const f of findings) if (f.severity === 'error') counts[f.requirement] = (counts[f.requirement] ?? 0) + 1;
  return { pass: !findings.some((f) => f.severity === 'error'), counts, findings, wer: +cg.wer.toFixed(4), loudness: loud, media, seconds: (Date.now() - t0) / 1000 };
}

/** finish a picture that exists (another backend's, a reference) into a draft of the whole clip: never a release */
export async function finishPicture(id: string, picture: string, name: string): Promise<string> {
  const B = await openBuild(id);
  const r = frameRange(B.L);
  const out = path.join(B.dir, 'drafts', `${name}.mp4`);
  if (fs.existsSync(out)) throw new Error(`${out} уже есть: версии не затираются`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const inp = finishInput(B.L, r, path.resolve(picture), B.root, { draft: true });
  const tmp = tempPath(out);
  finish({ ...inp, out: tmp, work: path.join(B.dir, 'finish-work') });
  fs.renameSync(tmp, out);
  return out;
}
