// A video of a block world (ADR 0012) from a plan file, on the own renderer: the plan's shots in the engine's own shot
// format (actors with poses, faces and actions, the camera, effects, props of the place), timed by seconds instead of
// a voice track; spoken lines as coloured text at the bottom of the frame with the speaker's mouth moving; music and
// sounds mixed to about -14 LUFS; a contact sheet. No voice, no finish, no gates (those are laid out for the portrait
// frame).
//
//   node packages/backends/own/tools/render-blocky.ts PLAN.json OUT.mp4 --lib BLOCKY_LIB [--final | --master] [--picture FILM.mp4]
//        [--fps 60] [--size 854x480] [--workers N] [--shots 2-4] [--sheet OUT.jpg [--sheet-step 2]] [--no-audio]
//        [--stills DIR [--at 1.5,12@0.4] [--tune '{"sun":2}']] [--timing] [--check [--feet]] [--sizes] [--frame [--fix]]
//
// --master is the film's one lossy generation: libx264 by a constant quality (CRF 18, slow) with the words laid over the
// frames in the same run, the sound in AAC at 320 kbit/s. --fps draws the same plan at another rate: every moment of a
// plan is told in seconds, so the film is the same and only has more frames.
//
// --cache-plan [--keys] [--dump-states DIR] tells what a video of the plan would draw and what it takes from the segment
// cache, without drawing anything: the shots to draw, their frames, the phases' seconds (the studio's queue estimates
// a render by it). A shot's states count its seconds from the start of the shot, so an edit before it keeps its key.
// --no-sound-cache mixes the sound anew even when a sound made of the same takes, cues and music is in .cache/sound.
// The report's `phases` tells where the seconds of a run went (loading, check, picture, sound, sheet, motion).
//
// --check finds what the frames would lack without drawing them (an actor over nothing, a face or a prop the library
// does not have, two captions on the screen at once); a video does the same check first and does not start on a gap.
// --sizes tells how large the heroes are in every shot without drawing it: the share of the frame's height the tallest
// hero in sight takes, the seconds nobody takes a fifth of it, the count of close shots.
//
// PLAN.json: { id, fps, width, height, cast, speakers: { <actor>: { color } },
//   shots: [{ dur, at, actors, cam, fx, props, light, beam }], lines: [{ t, who, text, dur?, color? }], captions: [{ t0, t1, text, color }],
//   audio: { music: { file, gain?, fadeIn?, fadeOut? }, cues: [{ t, file, gain?, from?, dur? }] }, accept: [{ gap, why }],
//   life: true | { breath, sway, look }, steps: true, lighting: 'game' }.
// `lighting: 'game'` lights the world as the game itself does (ADR 0012, decision 47): faces by their way, smooth
// lighting of corners, levels of sky and block light baked by the library, heroes in the light where they stand with a
// round spot under them, the game's sky; no sun with a shadow map. Off unless the plan asks (the film's light stays).
// `steps` turns on the planted steps of the core (steps.ts): a walk whose feet stand where they stepped, knees, a turn on
// the spot before the way, arcs at the corners of a path, a run with a flight. Off unless the plan asks.
// `life` is the profile of a horizontal cartoon: between its actions a body breathes (the head nods a little, free arms
// swing a little), sways about its feet and turns its head to who speaks. Off unless the plan asks: the engine's rule
// for the vertical videos (a body at rest is still) stays as it is. An actor of a shot with `life: false` stands still.
// A shot's `light` names a lighting of the library (lighting/<name>.json) instead of its day. A shot's `beam` is a beam of
// sun through a window (src/beam.ts, ADR 0012 decision 51): a soft warm patch on the floor that may creep, lights the
// bodies in it and is shaded by the frame of the window; the film's light only. --stills draws single
// frames (the middle of every shot, or --at: seconds, or shot@seconds into it) instead of the video.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { angles, at, chain, evaluate, fromAxisAngle, inv, lookAt, lookVector, mul, point, position, rad, vector, resolveEpisode, rigMetricsOf, rotation, shotIndexAt, type EvalContext, type PoseLibrary, type RigMetrics, type Rules, type StepLook, type WarehouseProp } from '@sancho/core';
import type { ActSpec, ActorInShot, CamSpec, CastEntry, CFrame, Episode, FxSpec, LightState, R6Part, SceneState, ShotSpec, Vec3 } from '@sancho/schema';
import { decodePng, encodePng, toRgb } from '@sancho/assets/png';
import { libraryKey } from '@sancho/assets/keys';
import { BLOCKY_POSES, REFERENCE_TUNE, V2_SHADER_TUNE, gameImage } from '@sancho/assets/blocky-library';
import { GAME_COLORS, gameFont, layOver, plateBox, smoothFont, wordsImage, type Box, type GameUi, type SmoothFont, type SmoothFontRecord, type Words } from '../src/game-text.ts';
import { fxImages, particleParts, particles, type Body, type FxSpec as GameFx, type Particle } from '../src/particles.ts';
import { missingEffects } from '../src/effects.ts';
import { actionPosesOf, poseHolds, TOUCH_POSES } from '../src/posehold.ts';
import { beamAt, beamErrors, type Beam } from '../src/beam.ts';
import { groundBoxes, standsOnNothing } from '@sancho/assets/ground';
import { onWater, type Water } from '@sancho/assets/water';
import type { PartRecord } from '@sancho/schema';
import { runProgram, tryProgram } from '@sancho/platform';
import '@sancho/render/node/chrome';
import { renderHost } from '@sancho/render/node/host';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { startServer } from '@sancho/render/node/server';
import { framesOf as countFrames, pageGaps, renderVideo, segmentPlan, segmentsDir, type ShotRange } from '../src/video.ts';
import { ffmpegVersion } from '@sancho/render/node/encode';
import { fileURLToPath } from 'node:url';
import { STOPS_BODY, STOPS_SIGHT, Solids, type Obb, type ZoneSolids } from '@sancho/assets/blocky-solid';
import { hasTag, spokenText } from '../src/speech.ts';
import { blockBefore, edgeCut, headCut, shoulderShot, ThingSolid, thingTouches, bodiesMeet, pickAddressee, ghostSeen, hiddenByBody, spotInFrame, armPitch, blinks, boxTopUnder, flightIssues, jerkRuns, lensJumps, obbOverlap, postureOf, restPoints, supportGap, boxCover, faceBox, faceSeen, headInFrame, inFrame, lensStep, tPose, fistBox, frameFilled, gripIssues, handTouches, headAngle, heldIssues, longAxis, palmShift, screenBox, type GripIssue, type ScreenBox } from '../src/plan-checks.ts';
import { DIG_EVERY, DIG_GRIP, LIE_GRIP, digAt, gameHead, gameHold, gripTurn, isTool, itemArm, swivels, toolTip } from '@sancho/core';
import { armsOutOfTorso } from '../src/arms.ts';
import { RIDE_LAG, heldLens, holdTrack } from '../src/lens-hold.ts';
import { GRIPS, alignTurn, carryGap, carryShift, closeArms, feetY, moved, turnedAbout, type Grip } from '../src/carry.ts';
import { keysMemo, openCheckMemo } from '../src/memo.ts';
import { REPO_ROOT } from '@sancho/assets/library-dir';
import { itemsToLens } from '../src/item-face.ts';
import { bodyBlocks, bodyBoxes, bodyHits, bodyMotion, faceCovered, foreground, headVeiled, headOverTop, lateLines, lensIssues, lensMotion, lettersOf, creatureOf, heldGaps, kneeSpikes, limbsAtLens, overShoulder, seesHead, lineCaptions, longestRun, lowerHalf, mobTrack, pointInFrame, musicGaps, musicIssues, sightOf, smoothed, soles, speechStats, type Said } from '../src/plan-checks.ts';
import { isAdvisory, norm, standardTable, type Measured } from '../src/standard.ts';
import { sheetLines, type FilmSheet } from '../src/sheet.ts';
import { heldStrides, strideSample, type StrideNorm, type StrideSample } from '../src/stride-held.ts';
import { poseFlips, worksOnSomething, type FidgetNorm } from '../src/fidget.ts';
import { extraMoves, lifeExtras } from '../src/purpose.ts';
import { motionMisses, motionOf } from '../src/motion-metric.ts';
import { loudnessSteps, readWavMono } from '../src/wav.ts';
import { mouthSteps, mouthWindows, type Mouth } from '../src/mouth.ts';
import { faceArtMisses, legacyHeldItems, mobMisses } from '../src/library-checks.ts';
import { MOBS_BEFORE_WOLVES, mobModelOf } from '@sancho/assets/blocky-entity';

/** a line of words on the picture: at the bottom (speech, a title), or a badge at the top with the icon of the sun
 *  (`sun`: how high it stands, 1 noon, 0 the horizon): a deadline that stays while the story goes on under it */
interface Caption { t0: number; t1: number; text: string; color: string; at?: 'top'; icon?: 'sun'; sun?: number; row?: number; /** a plate's place in the corner among the plates shown at once */ slot?: number; /** the frame under a title is filled with this colour (a black screen) */ back?: string; /** the words of a line of a hero (not a title of a shot) */ line?: boolean }
/** a line: `voice` is its recorded take (a wav): the line lasts as long as the take, the mouth opens with its sound */
/** `stop`: the take is cut after so many seconds (a shout broken off by a blow: the same voice starts its next sound) */
interface Line { t: number; who: string; text: string; dur?: number; color?: string; voice?: string; gain?: number; sub?: boolean; stop?: number }
interface Cue { t: number; file: string; gain?: number; from?: number; dur?: number }
/** a piece of music: from its second to the next piece's; `file: null` is silence; `from` where in the track it starts */
interface Track { t: number; file: string | null; gain?: number; from?: number }
interface Music { file: string; gain?: number; fadeIn?: number; fadeOut?: number }
interface Steps { grass: string[]; wood?: string[]; woodIn?: [number, number, number, number][]; gain?: number }
interface BlockyPlan {
  id: string; fps: number; width: number; height: number;
  cast: Record<string, CastEntry>;
  speakers?: Record<string, { color: string }>;
  shots: { dur: number; light?: string; beam?: Beam; at: number[]; actors: Record<string, ActorInShot>; cam: CamSpec; fx?: FxSpec[]; [k: string]: unknown }[];
  lines?: Line[];
  captions?: Caption[];
  audio?: {
    /** one track under the whole video, or the pieces of a schedule (each brought to `level` LUFS when it is set) */
    music?: Music | Track[]; level?: number; fadeOut?: number;
    /** how much the music gives way under a voice: on unless 0 */
    duck?: number;
    cues?: Cue[];
    /** steps: a sound at every moment a sole comes down, by the ground under it */
    steps?: Steps;
    /** where a sound may come from: the catalogs of the licensed library, the folder of the game's own sounds, the
     *  folder of the voice takes. With it set, a sound from anywhere else is a gap of the plan */
    sources?: { catalogs?: string[]; game?: string; voice?: string };
  };
  accept?: { gap: string; why: string }[];
  /** the water of the place: rectangles [x0, z0, x1, z1] with the height of the surface, in the studs of the place.
   *  The engine draws water as solid blocks; with this a body on its surface is named (the rule `water`) */
  water?: Water[];
  /** where each step of the script starts (a plan of the stager) */
  _steps?: { id: string; t: number }[];
  /** life in the pauses (the horizontal cartoon's profile; off by default): true, or the share of each motion */
  life?: boolean | { breath?: number; sway?: number; look?: number };
  /** planted steps (off by default): feet that stand where they stepped, knees, a turn before the way, arcs at corners;
   *  `{ look: 'reference' }` swings straight arms wide with an upright body (the cartoons made from skins) */
  steps?: boolean | { look: 'reference' | StepLook };
  /** how the world is lit: 'cinema' (the default: the sun with its shadow map) or 'game' (the game's own light) */
  lighting?: 'cinema' | 'game';
}

/** where the seconds of a run go (the report's `phases`): loading and the plan, the check, the picture (keys of the
 *  cache, drawing, joining), the sound, the sheet, the measure of motion; from the start of the process */
const phases: Record<string, number> = {};
let phaseAt = 0;
const lap = (name: string) => { const now = performance.now(); phases[name] = Number(((now - phaseAt) / 1000).toFixed(1)); phaseAt = now; };
const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const [planFile, out] = a;
const lib = opt('--lib');
if (!planFile || !out || !lib) { console.log('render-blocky.ts PLAN.json OUT.mp4 --lib BLOCKY_LIB [--final] [--workers N] [--shots 2-4] [--sheet OUT.jpg [--sheet-step 2]] [--no-audio] [--stills DIR [--at 1.5,12@0.4] [--tune JSON]] [--timing]'); process.exit(2); }
const library = path.resolve(lib);
const planText = fs.readFileSync(path.resolve(planFile), 'utf8');
const plan = JSON.parse(planText) as BlockyPlan;
// The audio tags of a line ([laughs]) are directions to the voice: the plan's lines and captions are shown, counted and
// checked without them (speech.ts; a plan staged before the stager took them out still has them)
for (const l of (plan.lines ?? []) as { text: string; who?: string }[]) if (typeof l.text === 'string' && l.text.includes('[')) l.text = spokenText(l.text);
for (const c of (plan.captions ?? []) as { text?: string }[]) if (typeof c.text === 'string' && hasTag(c.text)) c.text = spokenText(c.text);
// A check of the same plan by the same engine on the same library is told again, not made again (memo.ts). Not for a
// check that writes something (--fix, --measures) and not when asked (--no-memo, SANCHO_NO_MEMO).
const checkMemo = a.includes('--check') && !a.includes('--fix') && !a.includes('--measures') && !a.includes('--no-memo') && !process.env.SANCHO_NO_MEMO && !Object.keys(process.env).some((k) => /^SANCHO_.*(DUMP|DEBUG)/.test(k))
  ? openCheckMemo({ repo: REPO_ROOT, dir: path.join(path.dirname(segmentsDir()), 'checks'), planText, plan, args: a.slice(2), library, also: [path.resolve(out)] }) : null;
if (checkMemo?.hit) { process.stdout.write(checkMemo.hit.out); process.stderr.write(checkMemo.hit.err); process.exit(checkMemo.hit.code); }
checkMemo?.record();
// The keys of the shots of this plan counted before are not counted again (memo.ts, keysMemo): kept when the process ends
const keysKept = !a.includes('--no-memo') && !process.env.SANCHO_NO_MEMO ? keysMemo({ repo: REPO_ROOT, dir: path.join(path.dirname(segmentsDir()), 'keys'), planText, plan, args: a.slice(2), library }) : undefined;
process.on('exit', () => keysKept?.flush());
if (plan.lighting !== undefined && plan.lighting !== 'cinema' && plan.lighting !== 'game') throw new Error(`план: lighting «${plan.lighting}», бывает cinema или game`);
// a beam of sun through a window (decision 51): its field is checked before anything is drawn
for (const [i, sh] of plan.shots.entries()) if (sh.beam !== undefined) { const e = beamErrors(sh.beam); if (e.length) throw new Error(`план ${i + 1}: ${e.join('; ')}`); }
// the frames of a prop the library lacks are not drawn: a frame it lacks would blink out of the picture (video 8, v15,
// 3 Dec 2026: a bat whose library had one frame of its wings). A plan whose frames are all in the library is as it was
{
  const there = new Map<string, boolean>();
  const has = (k: string) => { if (!there.has(k)) there.set(k, /^[A-Za-z0-9_]+$/.test(k) && fs.existsSync(path.join(library, 'props', `${k}.json`))); return there.get(k)!; };
  for (const [i, sh] of plan.shots.entries()) for (const p of ((sh as { props?: unknown[] }).props ?? []) as { kind?: string; frames?: string[]; every?: number }[]) {
    if (!Array.isArray(p.frames) || !p.frames.length) continue;
    const lack = p.frames.filter((k) => !has(k));
    if (!lack.length) continue;
    const keep = p.frames.filter(has);
    console.warn(`frames ${p.kind}: план ${i + 1}, в библиотеке нет кадров ${lack.join(', ')}: ${keep.length ? `взяты ${keep.join(', ')}` : 'стоит своим кадром'}`);
    if (keep.length) p.frames = keep; else { delete p.frames; delete p.every; }
  }
}
/** the look constants of the plan's frames: --engine v1|v2 preset, plan lighting, then what --tune asks */
const enginePreset = opt('--engine') === 'v2' ? V2_SHADER_TUNE : opt('--engine') === 'v1' ? REFERENCE_TUNE : {};
const planTune0 = { ...enginePreset, ...(plan.lighting ? { lighting: plan.lighting } : {}), ...(opt('--tune') ? JSON.parse(opt('--tune')!) as Record<string, unknown> : {}) };
const planTune = Object.keys(planTune0).length ? planTune0 : undefined;
// --size WxH draws the plan in another frame (a draft to approve the animation by is drawn small: the plan, its timing and
// its lenses are the same, the picture is scaled); the words of the frame are laid out for that frame
if (opt('--size')) {
  const m = /^(\d+)x(\d+)$/.exec(opt('--size')!);
  if (!m || Number(m[1]) < 160 || Number(m[2]) < 90 || Number(m[1]) % 2 || Number(m[2]) % 2) throw new Error(`--size ${opt('--size')}: ширина x высота, чётные, от 160x90`);
  plan.width = Number(m[1]); plan.height = Number(m[2]);
}
if (opt('--fps')) { plan.fps = Number(opt('--fps')); if (!(plan.fps >= 12 && plan.fps <= 120)) throw new Error(`--fps ${opt('--fps')}: частота кадров от 12 до 120`); }
/** which plan was drawn: a plan edited while its render waits in the queue is told from the one the render read */
const planHash = createHash('sha256').update(planText).digest('hex').slice(0, 12);
const readLib = <T>(rel: string): T => JSON.parse(fs.readFileSync(path.join(library, rel), 'utf8')) as T;
const strip = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));
const r3 = (x: number) => Math.round(x * 1000) / 1000;

let t = 0;
// a shot's length may be a whole count of frames (a third of a second has no end in decimals): the sum keeps nine places
const starts = plan.shots.map((s) => { const t0 = t; t = Math.round((t + s.dur) * 1e9) / 1e9; return t0; });
const total = t;
const shotAt = (time: number) => { let i = 0; while (i + 1 < starts.length && time >= starts[i + 1] - 1e-9) i++; return i; };

// ---------------------------------------------------------------- lines: a caption and the speaker's mouth
/** how long a line stays: by its length, a word takes its time */
const takes = new Map<string, { seconds: number; loud: number[] }>();
/** the take of a line: how long it is and how loud each twentieth of a second of it is */
const takeOf = (l: Line) => {
  if (!l.voice) return undefined;
  let x = takes.get(l.voice);
  if (!x) { if (!fs.existsSync(l.voice)) throw new Error(`голос: нет файла ${l.voice}`); const w = readWavMono(l.voice); x = { seconds: w.x.length / w.rate, loud: loudnessSteps(w, 0.05) }; takes.set(l.voice, x); }
  return x;
};
const lineDur = (l: Line) => { const d = l.dur ?? takeOf(l)?.seconds ?? Math.min(4.2, Math.max(1.2, 0.5 + 0.06 * l.text.length)); return l.stop !== undefined ? Math.min(d, l.stop) : d; };
const captions: Caption[] = [...(plan.captions ?? [])];
// the words of the lines at the bottom of the frame (plan-checks.ts, lineCaptions). `sub: false`: a line whose words a
// title shows
captions.push(...lineCaptions((plan.lines ?? []).filter((l) => l.sub !== false).map((l) => ({ t: l.t, dur: lineDur(l), text: l.text, color: l.color ?? plan.speakers?.[l.who]?.color ?? '#ffffff' })), (plan.captions ?? []).filter((p) => p.at === undefined && !p.back)).map((c) => ({ ...c, line: true })));
/** what a caption of the plan is in the game's hand: a line of chat, a title, a card of time, a counter, a deadline */
const kindOf = (c: Caption): Words['kind'] => (c.line ? 'line' : c.at !== 'top' ? 'title' : c.icon === 'sun' ? 'deadline' : /^#?f{6}$/i.test(c.color) ? 'card' : 'counter');
const wordsOf = (c: Caption): Words => ({ text: c.text, color: c.color, kind: kindOf(c), row: c.row, left: c.sun, back: c.back, slot: c.slot });
/** a counter and a deadline shown at once stand one under the other in the corner: each takes the highest place free
 *  when it comes and keeps it */
const isPlate = (c: Caption) => { const k = kindOf(c); return k === 'counter' || k === 'deadline'; };
{
  const plates = captions.filter(isPlate).sort((p, q) => p.t0 - q.t0);
  for (const [i, c] of plates.entries()) {
    const taken = new Set(plates.slice(0, i).filter((o) => o.t1 > c.t0 + 1e-6).map((o) => o.slot ?? 0));
    let k = 0;
    while (taken.has(k)) k++;
    if (k) c.slot = k;
  }
}
/** a filled frame lies under every other piece of words of its moment, whenever each began */
const backFirst = (p: Caption, q: Caption): number => (p.back ? 0 : 1) - (q.back ? 0 : 1) || p.t0 - q.t0;
/** the game's font, bars and clock from the library (the pictures of the user's own copy of the game) */
/** the box of a thing of the library about its own points (studs at scale 1): where its model really is, from its
 *  mesh, and each square face of the model as a thin plate (an umbrella over a head covers the face only where its
 *  canopy or handle is, not across the whole box round them; decision 51). `mesh` is the frame of the model in the
 *  thing, `plates` its faces in the model's own space (the solid of the thing: decision 53) */
interface PropModel { cf: CFrame; half: Vec3; faces: { cf: CFrame; half: Vec3 }[]; mesh: CFrame; plates: [Vec3, Vec3, boolean][]; solid?: ThingSolid }
const texturesOnce = new Map<string, ReturnType<typeof decodePng> | null>();
/** is the middle of a face of a model clear (glass): the alpha of its texture there (the atlas of the library, or the
 *  picture of an item of the game) */
function clearAt(texture: string | undefined, u: number, v: number): boolean {
  const key = texture ?? '';
  if (!texturesOnce.has(key)) { const f = texture ? path.join(library, 'images', `${libraryKey(texture)}.png`) : ''; texturesOnce.set(key, f && fs.existsSync(f) ? decodePng(fs.readFileSync(f)) : null); }
  const a = texturesOnce.get(key);
  if (!a || a.channels !== 4) return false;
  const x = Math.min(a.width - 1, Math.max(0, Math.floor(u * a.width))), y = Math.min(a.height - 1, Math.max(0, Math.floor(v * a.height)));
  return a.data[(y * a.width + x) * 4 + 3] < 128;
}
const propBoxes = new Map<string, PropModel | null>();
function propBox(kind: string): PropModel | null {
  if (!propBoxes.has(kind)) {
    const f = path.join(library, 'props', `${kind}.json`);
    let box: PropModel | null = null;
    if (fs.existsSync(f)) {
      const part = ((JSON.parse(fs.readFileSync(f, 'utf8')) as { parts?: { cf: CFrame; mesh?: { id: string }; textureId?: string }[] }).parts ?? [])[0];
      const mf = part?.mesh ? path.join(library, 'meshes', `${libraryKey(part.mesh.id)}.json`) : '';
      if (part && mf && fs.existsSync(mf)) {
        const mesh = JSON.parse(fs.readFileSync(mf, 'utf8')) as { positions: number[]; uvs?: number[] }, pos = mesh.positions, uvs = mesh.uvs ?? [], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < pos.length; i++) { lo[i % 3] = Math.min(lo[i % 3], pos[i]); hi[i % 3] = Math.max(hi[i % 3], pos[i]); }
        // a face is four points in a row of the mesh (a square of a block's side): its box, a hair thick
        const faces: { cf: CFrame; half: Vec3 }[] = [], plates: [Vec3, Vec3, boolean][] = [];
        for (let v = 0; v + 12 <= pos.length; v += 12) {
          const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
          for (let k = 0; k < 12; k++) { a[k % 3] = Math.min(a[k % 3], pos[v + k]); b[k % 3] = Math.max(b[k % 3], pos[v + k]); }
          faces.push({ cf: mul(part.cf, at([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2])), half: [Math.max(0.01, (b[0] - a[0]) / 2), Math.max(0.01, (b[1] - a[1]) / 2), Math.max(0.01, (b[2] - a[2]) / 2)] });
          const u = (uvs[(v / 3) * 2] + uvs[(v / 3) * 2 + 2] + uvs[(v / 3) * 2 + 4] + uvs[(v / 3) * 2 + 6]) / 4, w = (uvs[(v / 3) * 2 + 1] + uvs[(v / 3) * 2 + 3] + uvs[(v / 3) * 2 + 5] + uvs[(v / 3) * 2 + 7]) / 4;
          plates.push([[a[0], a[1], a[2]], [b[0], b[1], b[2]], uvs.length ? clearAt(part.textureId, u, w) : false]);
        }
        box = { cf: mul(part.cf, at([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2])), half: [(hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, (hi[2] - lo[2]) / 2], faces, mesh: part.cf, plates };
      }
    }
    propBoxes.set(kind, box);
  }
  return propBoxes.get(kind)!;
}
/** a thing of a frame as boxes of the world: its model box, the frame of its model (for its solid) */
function thingOf(q: SceneState['props'][number]): { kind: string; model: PropModel; box: Obb; at: CFrame; k: number } | null {
  if (!q.visible || !q.asset.startsWith('wh:')) return null;
  const kind = q.asset.slice(3), model = propBox(kind);
  if (!model) return null;
  const k = q.scale ?? 1, c = model.cf;
  return { kind, model, box: { cf: mul(q.cf, [c[0] * k, c[1] * k, c[2] * k, ...c.slice(3)] as unknown as CFrame), half: [model.half[0] * k, model.half[1] * k, model.half[2] * k] }, at: mul(q.cf, [model.mesh[0] * k, model.mesh[1] * k, model.mesh[2] * k, ...model.mesh.slice(3)] as unknown as CFrame), k };
}
const solidOf = (m: PropModel): ThingSolid => (m.solid ??= new ThingSolid(m.plates));
/** the long way of a thing's model (from the handle to the blade of a shovel), once a model */
const axes = new Map<PropModel, [Vec3, Vec3] | null>();
const axisOf = (m: PropModel): [Vec3, Vec3] | null => { if (!axes.has(m)) axes.set(m, longAxis(m.plates)); return axes.get(m)!; };
let gameImagesOnce: Set<string> | undefined;
/** the pictures of the library that are the game's own (the manifest names their source): the keys of their files */
function gameImages(): Set<string> {
  if (gameImagesOnce) return gameImagesOnce;
  const mf = path.join(library, 'manifest.json'), out = new Set<string>();
  if (fs.existsSync(mf)) for (const e of (JSON.parse(fs.readFileSync(mf, 'utf8')) as { entries: { path: string; source?: string }[] }).entries) if ((/of the user's own copy of the game$/.test(e.source ?? '') || (e as { how?: string }).how === 'blocky-emote') && e.path.startsWith('images/')) out.add(e.path.slice(7).replace(/\.png$/, ''));
  return (gameImagesOnce = out);
}
let uiOnce: GameUi | undefined;
function gameUi(): GameUi {
  if (uiOnce) return uiOnce;
  const file = (n: string) => path.join(library, 'images', `${libraryKey(gameImage('ui', n))}.png`);
  if (!fs.existsSync(file('font'))) throw new Error(`в библиотеке ${library} нет шрифта игры (${path.basename(file('font'))}): надписи рисуются шрифтом самой игры, собери библиотеку из её архива (cli-blocky --jar)`);
  const img = (n: string) => decodePng(fs.readFileSync(file(n)));
  const ui: GameUi = { font: gameFont(img('font')), bars: {}, clock: [] };
  for (const c of ['yellow', 'red', 'pink', 'purple', 'blue', 'green', 'white'] as const) if (fs.existsSync(file(`bossbar_${c}_background`)) && fs.existsSync(file(`bossbar_${c}_progress`))) ui.bars[c] = { background: img(`bossbar_${c}_background`), progress: img(`bossbar_${c}_progress`) };
  for (let i = 0; i < 64 && fs.existsSync(file(`clock_${String(i).padStart(2, '0')}`)); i++) ui.clock.push(img(`clock_${String(i).padStart(2, '0')}`));
  // the words font: the one place that names it is the library's fonts/words.json (tools/font-page.ts writes it);
  // without it, or with `game`, the words are in the game's font page (decision 53)
  const words = wordsFont();
  if (words) ui.words = words;
  return (uiOnce = ui);
}
/** the words font the library names (fonts/words.json), or none: the game's font */
function wordsFont(): SmoothFont | undefined {
  const choice = path.join(library, 'fonts', 'words.json');
  if (!fs.existsSync(choice)) return undefined;
  const name = (JSON.parse(fs.readFileSync(choice, 'utf8')) as { font?: string }).font;
  if (!name || name === 'game') return undefined;
  const rec = JSON.parse(fs.readFileSync(path.join(library, 'fonts', `${name}.json`), 'utf8')) as SmoothFontRecord;
  return smoothFont(decodePng(fs.readFileSync(path.join(library, 'fonts', rec.page))), rec);
}
/** the picture of a face of a character by its content (a name of an emotion and its mouth, the eyes open): two names
 *  drawn the same are one picture (decision 53: the mouths are told apart by their pictures, not by their names) */
const facePics = new Map<string, string | null>();
function facePicture(character: string, name: string): string | null {
  const key = `${character}/${name}`;
  if (!facePics.has(key)) {
    const file = path.join(library, 'characters', `${character}.json`);
    const id = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as { faces?: Record<string, string> }).faces?.[name] : undefined;
    const img = id ? path.join(library, 'images', `${libraryKey(id)}.png`) : '';
    facePics.set(key, img && fs.existsSync(img) ? createHash('sha1').update(decodePng(fs.readFileSync(img)).data).digest('hex').slice(0, 16) : null);
  }
  return facePics.get(key)!;
}
const characterOf = (who: string) => ((plan.cast[who] as { role?: string } | undefined)?.role ?? who);
/** the loudness of a line without a take: a voice that opens and shuts its mouth about four times a second */
const SPOKEN = [0.3, 0.3, 0.6, 0.6, 0.3, 0.3, 0, 0, 0.6, 0.6, 0.3, 0.3, 0.6, 0.6, 0, 0];
for (const l of plan.lines ?? []) {
  const d = lineDur(l), end = l.t + d, take = takeOf(l), character = characterOf(l.who);
  let steps: Mouth[] | null = null;
  // a line goes on over a cut (a second angle inside it): the speaker's mouth moves in every shot the line sounds in
  for (let si = shotAt(l.t); si < plan.shots.length && starts[si] < end - 1e-6; si++) {
    const shot = plan.shots[si], spec = shot.actors[l.who];
    if (!spec) continue; // the speaker is off the frame: a caption alone
    const acts = (spec.act ??= []);
    // the emotion in force at a moment of the shot: the actor's own, then every face its actions set (mouths apart)
    const emotionAt = (u: number) => {
      let f = spec.face ?? 'calm';
      for (const x of [...acts].sort((p, q) => (p.t ?? 0) - (q.t ?? 0))) if (typeof x.face === 'string' && !(x as { talk?: boolean }).talk && (x.t ?? 0) <= u + 1e-9) f = x.face;
      return f.replace(/\.m[12]$/, '');
    };
    const u0 = Math.max(l.t, starts[si]) - starts[si], u1 = Math.min(end - starts[si], shot.dur - 0.02);
    if (u1 <= u0 + 1e-6) continue;
    // the mouth follows the sound of the take (open on a loud step, half open on a quieter one, shut in a gap), told by
    // the pictures of the emotion the line starts with
    if (!steps) {
      const emotion = emotionAt(u0), same = (x: Mouth, y: Mouth) => { const p = facePicture(character, emotion + x), q = facePicture(character, emotion + y); return p !== null && p === q; };
      steps = mouthSteps(take ? take.loud : Array.from({ length: Math.ceil(d / 0.05) }, (_, i) => SPOKEN[i % SPOKEN.length]), same);
    }
    let last = '?';
    for (let k = Math.max(0, Math.floor((starts[si] + u0 - l.t) / 0.1 + 1e-9)); k < steps.length; k++) {
      const u = Math.max(u0, l.t + k * 0.1 - starts[si]);
      if (u >= u1) break;
      if (steps[k] !== last) { acts.push({ t: r3(u), face: emotionAt(u) + steps[k], talk: true } as ActSpec); last = steps[k]; }
    }
    acts.push({ t: r3(u1), face: emotionAt(u1), talk: true } as ActSpec);
  }
}
// an emotion set while a line is spoken would otherwise wait for the next mouth: actions go in the order of time
for (const s of plan.shots) for (const spec of Object.values(s.actors)) spec.act?.sort((p, q) => (p.t ?? 0) - (q.t ?? 0));

// the cuts of a talk (the stager's talkCuts) stand on one side of the line between the two; where a lens of them stands
// in a wall or sees its hero through one and every one of the other side is clear, all of them take the other side
// (the animator of video 9 chose the side by hand, `_intercutSide`; the coordinator, 2 Dec 2026: «по проверке»)
{
  const solidsT = plan.shots.some((sh) => (sh.cam as { alt?: unknown }).alt) ? solidsOf() : null;
  if (solidsT) {
    const groups = new Map<number, number[]>();
    for (const [i, sh] of plan.shots.entries()) { const g = (sh.cam as { talk?: number }).talk; if (typeof g === 'number') groups.set(g, [...(groups.get(g) ?? []), i]); }
    const world = (sh: (typeof plan.shots)[number], p: number[]): Vec3 => { const a0 = (sh.at ?? [0, 0, 0, 0]) as number[], a = rad(a0[3] ?? 0), c = Math.cos(a), s = Math.sin(a); return [a0[0] + c * p[0] + s * p[2], (a0[1] ?? 0) + p[1], a0[2] - s * p[0] + c * p[2]]; };
    const clear = (sh: (typeof plan.shots)[number], eye: number[], look: number[]) => solidsT.segment(world(sh, look), world(sh, eye), STOPS_SIGHT) === null;
    for (const list of groups.values()) {
      const cams = list.map((i) => ({ sh: plan.shots[i], cam: plan.shots[i].cam as { eye?: number[]; look?: number[]; alt?: { eye: number[]; look: number[] } } }));
      if (cams.every((x) => x.cam.eye && x.cam.look && clear(x.sh, x.cam.eye, x.cam.look))) continue;
      if (!cams.every((x) => x.cam.alt && clear(x.sh, x.cam.alt.eye, x.cam.alt.look))) continue;
      for (const x of cams) { x.cam.eye = x.cam.alt!.eye; x.cam.look = x.cam.alt!.look; }
    }
  }
}
// ---------------------------------------------------------------- the episode
const episode: Episode = {
  schema: 'sancho-episode/1', id: plan.id, fps: plan.fps, start: 0, end: total, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
  words: starts.map((s, i) => ({ i, word: `shot${i + 1}`, start: s, end: s + 0.1 })),
  cast: plan.cast,
  // the effects of a shot are not the core's: they are the game's own particles (particles.ts), laid in below
  shots: plan.shots.map(({ dur: _dur, light: _light, beam: _beam, fx: _fx, ...s }, i) => ({ ...s, w: i }) as ShotSpec),
};
const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;
const resolved = resolveEpisode(episode, RULES);
if (resolved.errors.length) { console.error(`план ${plan.id} не сходится:\n  ${resolved.errors.join('\n  ')}`); process.exit(1); }
const poses = Object.assign({}, ...['poses/poses.json', 'poses/engine-poses.json', 'poses/blocky-poses.json'].filter((f) => fs.existsSync(path.join(library, f))).map((f) => strip(readLib(f)))) as PoseLibrary;
const ctx: EvalContext = {
  episode, resolved, poses,
  rigs: readLib<{ actors: Record<string, RigMetrics> }>('rigs.json').actors,
  whProps: readLib<{ props: Record<string, WarehouseProp> }>('props/metrics.json').props,
  // the plan's cameras are set by hand (cam.auto false or an eye): the portrait safe zone of the engine is not used
  frame: { top: 0, head_target: 0.2, hero_target: 0.3 },
  ...(plan.steps ? { steps: true, ...(typeof plan.steps === 'object' ? { stepLook: plan.steps.look } : {}) } : {}),
};
const fps = plan.fps, W = plan.width, H = plan.height;
const lights = new Map<string, LightState>();
const lightOf = (name: string) => { let l = lights.get(name); if (!l) { l = readLib<LightState>(`lighting/${name}.json`); lights.set(name, l); } return l; };
// ---------------------------------------------------------------- life in the pauses
const life = plan.life ? { breath: 1, sway: 1, look: 1, ...(typeof plan.life === 'object' ? plan.life : {}) } : null;
/** an actor's own phase of a motion: every body breathes and sways at its own moment */
const phase = (name: string, k: number) => { let h = 2166136261; for (const ch of `${name}/${k}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return ((h >>> 0) / 4294967296) * Math.PI * 2; };
const smooth = (x: number) => { const v = Math.min(1, Math.max(0, x)); return v * v * (3 - 2 * v); };
/** How still an actor of a shot stands at a moment of it: 0 while it walks, runs or is moved (its steps are its
 *  motion), 1 at rest, a fifth of a second between the two. */
function stillness(spec: ActorInShot, u: number, dur: number): number {
  let w = 1;
  for (const a of (spec.act ?? []) as (ActSpec & { walk?: unknown; enter?: unknown; move?: unknown; dur?: number })[]) {
    if (!a.walk && !a.enter && !a.move) continue;
    const t0 = a.t ?? 0, t1 = a.walk && a.dur === undefined ? dur : t0 + (a.dur ?? 0.22);
    w = Math.min(w, 1 - smooth((u - t0 + 0.2) / 0.2) * (1 - smooth((u - t1) / 0.2)));
  }
  return w;
}
/** The state of a moment with the life of the pauses on it: the parts of the bodies turned a little about their own
 *  pivots after the engine has posed them. What a body holds goes with the sway of the whole body; arms that hold
 *  something or are bent do not swing. */
function alive(s: SceneState, time: number): SceneState {
  if (!life) return s;
  const si = shotIndexAt(resolved.shots, time), shot = plan.shots[si], u = time - starts[si];
  const line = (plan.lines ?? []).find((l) => time >= l.t - 0.05 && time < l.t + lineDur(l) + 0.25 && shotAt(l.t) === si && shot.actors[l.who]);
  const byId = new Map(s.actors.map((a) => [a.id, a]));
  const carried = new Map<string, CFrame>();
  const yawOf = (v: Vec3) => Math.atan2(v[0], v[2]), wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
  const clampTo = (x: number, m: number) => Math.max(-m, Math.min(m, x));
  const actors = s.actors.map((a) => {
    const spec = shot.actors[a.id] as (ActorInShot & { life?: boolean }) | undefined;
    const T = a.parts?.Torso;
    if (!a.visible || !a.parts || !T || !spec || spec.life === false) return a;
    // a body that lies, falls or is tipped over is left as the engine posed it
    const calm = stillness(spec, u, shot.dur) * (T[7] > 0.9 ? 1 : 0);
    if (calm <= 0) return a;
    const rig = rigMetricsOf(ctx.rigs, plan.cast, a.id), k = a.scale;
    if (!rig.pivots?.Head) return a;
    const parts = { ...a.parts } as Record<R6Part, CFrame>;
    const turn = (names: readonly R6Part[], pivot: Vec3, R: CFrame): CFrame => {
      const M = chain(at(pivot), R, at([-pivot[0], -pivot[1], -pivot[2]]));
      for (const n of names) if (parts[n]) parts[n] = mul(M, parts[n]);
      return M;
    };
    const rotT = rotation(T), local = (R: CFrame) => chain(rotT, R, inv(rotT));
    const pivotOf = (p: R6Part): Vec3 => { const v = rig.pivots![p]!; return point(T, [v[0] * k, v[1] * k, v[2] * k]); };
    const holds = (spec.props ?? []).some((pr) => (pr.t0 === undefined || u >= pr.t0) && (pr.t1 === undefined || u < pr.t1)) || !!(a as { bend?: Record<string, number> }).bend?.['Right Arm'] || !!(a as { bend?: Record<string, number> }).bend?.['Left Arm'];
    // the head turns to who speaks: by 45 degrees at most, and never more than 65 off its own body
    const speaker = line && line.who !== a.id ? byId.get(line.who) : undefined;
    if (life.look && speaker?.visible && speaker.parts?.Head) {
      const to: Vec3 = [speaker.parts.Head[0] - parts.Head[0], 0, speaker.parts.Head[2] - parts.Head[2]];
      if (Math.hypot(to[0], to[2]) > 0.5) {
        const fwd = lookVector(parts.Head), rel = wrap(yawOf(fwd) - yawOf(lookVector(T)));
        const add = clampTo(clampTo(rel + wrap(yawOf(to) - yawOf(fwd)), rad(65)) - rel, rad(45));
        const w = smooth((time - (line!.t - 0.05)) / 0.3) * (1 - smooth((time - (line!.t + lineDur(line!) - 0.1)) / 0.35));
        turn(['Head'], pivotOf('Head'), angles(0, add * life.look * calm * w, 0));
      }
    }
    // who speaks plays the line with the head: it nods with the loudness of the take, and holds a tilt and a turn of
    // its own for each line (a head that only opens its mouth reads as a still picture)
    if (line && line.who === a.id && life.look) {
      const take = takeOf(line), lu = time - line.t, k20 = lu / 0.05;
      const loud = take ? (take.loud[Math.floor(k20)] ?? 0) * (1 - (k20 % 1)) + (take.loud[Math.floor(k20) + 1] ?? 0) * (k20 % 1) : 0.5 + 0.5 * Math.sin(lu * 9);
      const on = smooth(lu / 0.18) * (1 - smooth((lu - lineDur(line) + 0.1) / 0.3)) * calm, own = phase(`${a.id}/${(line.t - starts[si]).toFixed(3)}`, 7);
      turn(['Head'], pivotOf('Head'), local(chain(angles(0, rad(7 * Math.sin(own) * on), 0), angles(rad((2.5 - 7 * loud) * on), 0, 0), angles(0, 0, rad(6 * Math.cos(own * 1.7) * on)))));
    }
    // breathing: the head nods a little, free arms swing a little (as the game's own arms at rest). The waves run by the
    // shot's own seconds (u), as the turn of a line is seeded by its moment in the shot: a shot edited before this one
    // moves nothing in it, so its segment stays in the cache (the beach redrew every later shot of a part for it)
    const b = life.breath * calm, ph = phase(a.id, 1);
    if (b) {
      turn(['Head'], pivotOf('Head'), local(angles(rad(1.3 * b * Math.sin(u * 1.85 + ph)), 0, 0)));
      if (!holds) {
        for (const [arm, out] of [['Right Arm', 1], ['Left Arm', -1]] as const) {
          turn([arm], pivotOf(arm), local(angles(rad(2.2 * b * Math.sin(u * 1.85 + ph + 0.7)), 0, rad(out * 1.2 * b * (1 + Math.sin(u * 1.4 + ph))))));
        }
      }
    }
    // sway: the whole body about the point under it, and what it holds with it
    const w = life.sway * calm;
    if (w) {
      const foot: Vec3 = [T[0], T[1] - rig.torso_rel[1] * k, T[2]];
      carried.set(a.id, turn(['Head', 'Torso', 'Right Arm', 'Left Arm', 'Right Leg', 'Left Leg'], foot, local(angles(rad(0.6 * w * Math.sin(u * 1.5 + phase(a.id, 2))), 0, rad(0.9 * w * Math.sin(u * 1.18 + phase(a.id, 3)))))));
    }
    return { ...a, parts, root: parts.Torso };
  });
  // a held prop is named after its actor (<actor><n><kind>): it goes with the body's sway
  const props = s.props.map((p) => {
    for (const [id, M] of carried) if (p.id.startsWith(id) && /^\d/.test(p.id.slice(id.length))) return { ...p, cf: mul(M, p.cf), ...(p.part ? { part: { ...p.part, cf: mul(M, p.part.cf) } } : {}) };
    return p;
  });
  return { ...s, actors, props };
}
/** where the heroes of a shot look together (decision 53; the owner's words of 22 Nov 2026 about the kitchen: «два
 *  персонажа смотрят вообще в сторону куда-то… два персонажа вверх»): a point of the place or the head of a hero, and
 *  who looks there (the stager turns their bodies to it, the heads turn here) */
interface Gaze { at?: number[]; on?: string; who: string[] }
/** the point a gaze of a shot looks at, in the world, at a moment */
function gazePoint(s: SceneState, si: number): Vec3 | null {
  const g = plan.shots[si].gaze as Gaze | undefined;
  if (!g) return null;
  if (g.on) { const h = s.actors.find((x) => x.id === g.on)?.parts?.Head; return h ? position(h) : null; }
  if (!g.at) return null;
  const sat = plan.shots[si].at;
  return point(mul(at([sat[0], sat[1] ?? 0, sat[2]]), angles(0, rad(sat[3] ?? 0), 0)), [g.at[0], g.at[1] ?? 0, g.at[2] ?? 0]);
}
/** The heads of the heroes of a gaze turned to its point: round the neck to the side (up to 70 degrees off the body)
 *  and up or down (up to 45), after the life of the pauses. */
function gazed(s: SceneState, time: number): SceneState {
  const si = shotIndexAt(resolved.shots, time), g = plan.shots[si].gaze as Gaze | undefined, to = g ? gazePoint(s, si) : null;
  // (the talk first: who speaks and is not of the gaze looks at whom it speaks to, not at the lens)
  const s1 = talked(s, time);
  if (!g || !to) return s1;
  const actors = s1.actors.map((a) => (!g.who.includes(a.id) || a.id === g.on || !a.visible ? a : turnHead(a, to, 1, null)));
  return { ...s1, actors };
}
const wrapA = (x: number) => Math.atan2(Math.sin(x), Math.cos(x)), clampA = (x: number, m: number) => Math.max(-m, Math.min(m, x));
/** A head turned round its neck to a point of the world: to the side the whole way, at most 70 degrees off the body,
 *  and up or down, at most 45; by a share `w` of the turn (0: as the pose has it). `lens`: the eye of the camera, when
 *  the face must stay turned to it at most `TALK.lens` degrees (the hero of a shot of talk shows its face). `soft` (the
 *  talk): a point behind the body or behind the lens turns the head less and less instead of to the nearer limit, so a
 *  point crossing straight behind never throws the head from one side to the other between two frames. */
function turnHead(a: SceneState['actors'][number], to: Vec3, w0: number, lens: Vec3 | null, soft = false): SceneState['actors'][number] {
  const aim = headAim(a, to, lens, soft);
  return aim ? applyAim(a, aim.rel, aim.up, w0 * aim.w) : a;
}
/** where a head would turn to look at a point: the turn off the body (at most 70 degrees), the height of the look (at
 *  most 45), and how much of it (`soft`: less behind the body or the lens) */
function headAim(a: SceneState['actors'][number], to: Vec3, lens: Vec3 | null, soft: boolean): { rel: number; up: number; w: number } | null {
  const T = a.parts?.Torso, H = a.parts?.Head;
  if (!T || !H) return null;
  const hp = position(H), d: Vec3 = [to[0] - hp[0], to[1] - hp[1], to[2] - hp[2]], body = lookVector(T), yaw = (v: Vec3) => Math.atan2(v[0], v[2]);
  let wantWorld = yaw(d), w = 1;
  if (lens) {
    const yc = yaw([lens[0] - hp[0], 0, lens[2] - hp[2]]), off = wrapA(wantWorld - yc), cap = rad(TALK.lens);
    if (Math.abs(off) > cap) { wantWorld = yc + Math.sign(off) * cap; if (soft) w *= 1 - smooth((Math.abs(off) - cap) / rad(50)); }
  }
  const rel0 = wrapA(wantWorld - yaw(body));
  if (soft) w *= 1 - smooth((Math.abs(rel0) - rad(110)) / rad(50));
  return { rel: clampA(rel0, rad(70)), up: clampA(Math.atan2(d[1], Math.hypot(d[0], d[2])), rad(45)), w };
}
/** a head turned `rel` off the body and looking `up`, by a share `w` of the way from where the pose has it */
function applyAim(a: SceneState['actors'][number], rel: number, up: number, w: number): SceneState['actors'][number] {
  const T = a.parts?.Torso, H = a.parts?.Head;
  if (!T || !H || w <= 1e-4) return a;
  const rig = rigMetricsOf(ctx.rigs, plan.cast, a.id), pv = rig.pivots?.Head;
  if (!pv) return a;
  const k = a.scale, pivot = point(T, [pv[0] * k, pv[1] * k, pv[2] * k]);
  const look = lookVector(H), body = lookVector(T), yaw = (v: Vec3) => Math.atan2(v[0], v[2]);
  const side = w * wrapA(rel - wrapA(yaw(look) - yaw(body)));
  const R1 = fromAxisAngle([0, 1, 0], side), turned = vector(R1, look);
  const pitch = w * (up - Math.atan2(turned[1], Math.hypot(turned[0], turned[2])));
  const across: Vec3 = [-turned[2], 0, turned[0]], n = Math.hypot(across[0], across[2]);
  const R = n > 1e-6 ? mul(fromAxisAngle([across[0] / n, 0, across[2] / n], pitch), R1) : R1;
  const M = chain(at(pivot), R, at([-pivot[0], -pivot[1], -pivot[2]]));
  return { ...a, parts: { ...a.parts, Head: mul(M, H) } };
}
/** the numbers of the rule `gaze` (the owner's remark of 25 Nov 2026 about episode 1, #110) */
const TALK = norm('gaze');
/** how upright a body stands or sits, 0-1 (a lying or sleeping one does not turn its head to a voice; a body that lies
 *  down stops turning over a part of its fall, not on one frame) */
const uprightness = (a: SceneState['actors'][number]) => { const T = a.parts?.Torso; return T ? smooth((T[7] - 0.55) / 0.35) : 0; };
const upright = (a: SceneState['actors'][number]) => uprightness(a) > 0.5;
/** the line a moment of talk belongs to: the last one begun before it that sounds or ended less than `TALK.after` ago */
function talkLine(time: number): number {
  const ls = plan.lines ?? [];
  let best = -1;
  for (const [i, l] of ls.entries()) if (l.t <= time + 1e-6 && time < l.t + lineDur(l) + TALK.after && (best < 0 || l.t >= ls[best].t)) best = i;
  return best;
}
/** whom a line is said to: the upright hero nearest the speaker as the line starts (one for the whole line: chosen on
 *  every frame, two heroes at about one distance took the speaker's head from one to the other and back) */
const addressees = new Map<number, string | null>();
/** A film whose picture is kept as the owner approved it: the list blender-engine/frozen.json of the project, found
 *  above the plan (series/<film>/scenes/<part>/plan.json), names a folder on the plan's path. Such a film keeps the old
 *  rules of the picture (4 Dec 2026: videos 6-10). */
function keptFilm(): boolean {
  const parts = path.resolve(planFile).split(/[\\/]/);
  let dir = path.dirname(path.resolve(planFile));
  for (let i = 0; i < 6; i++) {
    const f = path.join(dir, 'blender-engine', 'frozen.json');
    if (fs.existsSync(f)) {
      try { return ((JSON.parse(fs.readFileSync(f, 'utf8')) as { films?: string[] }).films ?? []).some((x) => parts.includes(x)); } catch { return false; }
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return false;
}
const talkUnder = process.env.SANCHO_TALK_UNDER ? process.env.SANCHO_TALK_UNDER === '1' : keptFilm();
function addresseeOf(li: number): string | null {
  if (addressees.has(li)) return addressees.get(li)!;
  const l = (plan.lines ?? [])[li], s0 = evaluate(ctx, Math.min(total - 1e-3, l.t + 0.05)), mh = s0.actors.find((x) => x.id === l.who && x.visible)?.parts?.Head;
  let best: string | null = null;
  if (mh) {
    // (a hero the plan marks `aside` in the shot of the line stands by: it is spoken to only when nobody else is near)
    const me = position(mh), cast = plan.shots[shotIndexAt(resolved.shots, Math.min(total - 1e-3, l.t + 0.05))]?.actors as Record<string, { aside?: boolean } | undefined> | undefined;
    const cands: { id: string; d: number; aside: boolean }[] = [];
    // (a head under the speaker's feet is under its floor or down a pit: the dummy CAM of video 4 under the floor of a
    // house took every line of s09, s19, s21, s25, s44, and the speakers looked 45 degrees down at it, their crowns to
    // the lens; video 5 s29 JJ over the golem in the pit; the coordinator, 4 Dec 2026). The films whose picture is
    // kept (keptFilm) and SANCHO_TALK_UNDER=1: as before
    const me0 = s0.actors.find((x) => x.id === l.who && x.visible);
    const legs = (['Left Leg', 'Right Leg'] as const).map((n) => me0?.parts?.[n]).filter((x): x is NonNullable<typeof x> => !!x);
    const feet = legs.length && !talkUnder ?Math.min(...legs.map((x) => position(x)[1])) - 6 * (5 / 32) * (me0?.scale ?? 1) : -Infinity;
    for (const b of s0.actors) {
      const h = b.id !== l.who && b.visible && upright(b) ? b.parts?.Head : undefined;
      if (!h) continue;
      const p = position(h);
      if (p[1] < feet) continue;
      cands.push({ id: b.id, d: Math.hypot(p[0] - me[0], p[2] - me[2]), aside: !!cast?.[b.id]?.aside });
    }
    best = pickAddressee(cands, TALK.near);
  }
  addressees.set(li, best);
  return best;
}
/** where a hero looks in the talk of a line and how much: who speaks at whom it speaks, who listens near the speaker at
 *  the speaker (less and less over the last 2 studs of the reach); the whole turn fades out over `TALK.turn` at the end
 *  of the line's time */
function talkPoint(s: SceneState, li: number, a: SceneState['actors'][number], time: number): { p: Vec3; w: number } | null {
  const l = (plan.lines ?? [])[li], sp = s.actors.find((x) => x.id === l.who && x.visible)?.parts?.Head;
  if (!sp || !a.parts?.Head) return null;
  const end = l.t + lineDur(l) + TALK.after, fade = 1 - smooth((time - (end - TALK.turn)) / TALK.turn);
  const hp = position(a.parts.Head), spp = position(sp);
  if (a.id !== l.who) { const d = Math.hypot(hp[0] - spp[0], hp[2] - spp[2]); return d <= TALK.near ? { p: spp, w: fade * (1 - smooth((d - (TALK.near - 2)) / 2)) } : null; }
  const to = addresseeOf(li), h = to ? s.actors.find((x) => x.id === to && x.visible)?.parts?.Head : undefined;
  return h ? { p: position(h), w: fade } : null;
}
/** Who talks looks at whom it talks to, who listens looks at who talks (the owner of 25 Nov 2026: «персонажи всё время
 *  смотрят не в ту сторону»; the engine turned only the heroes of a gaze the plan names, and the hero of every other
 *  shot to the lens). While a line sounds and a little after it, the heads of the upright heroes near the speaker turn
 *  to it and its head to the one it speaks to; the hero of the shot keeps its face turned to the lens at most
 *  `TALK.lens` degrees. Every change is continuous (the manager of 25 Nov 2026 saw heads jerk on the beach): a new
 *  line turns the heads from the old point to the new one over `TALK.turn` seconds, the end of a line's time lets them
 *  go back over as long; on a cut they are where they are. */
function talked(s: SceneState, time: number): SceneState {
  const li = process.env.SANCHO_NO_TALK ? -1 : talkLine(time);
  if (li < 0) return s;
  const si = shotIndexAt(resolved.shots, time), l = (plan.lines ?? [])[li], from = Math.max(l.t, starts[si]);
  const ramp = from <= starts[si] + 1e-6 ? 1 : smooth((time - from) / TALK.turn);
  const before = ramp < 1 ? talkLine(l.t - 1e-3) : -1, on = resolved.shots[si]?.cam?.on, eye = position(s.camera.cf);
  const actors = s.actors.map((a) => {
    // (who walks or runs looks where it goes: the talk turns the head of a body at rest, fading as it sets off)
    const spec = plan.shots[si].actors[a.id], up = a.visible ? uprightness(a) * (spec ? stillness(spec, time - starts[si], plan.shots[si].dur) : 1) : 0;
    if (up <= 0) return a;
    // (who hides does not turn its head to who speaks: a head that follows the talk gives the hiding place away; the
    // lessons audit of 28 Nov 2026, the scripts of videos 3-5 have hide_peek)
    if (spec && HIDE_POSE.test(planPoseAt(spec, time - starts[si]).name)) return a;
    const lens = a.id === on ? eye : null, aimOf = (x: { p: Vec3; w: number } | null) => { const m = x ? headAim(a, x.p, lens, true) : null; return m ? { ...m, w: m.w * x!.w } : null; };
    const cur = aimOf(talkPoint(s, li, a, time)), was = before >= 0 && before !== li && ramp < 1 ? aimOf(talkPoint(s, before, a, time)) : null;
    // (the angles are blended, not the points: a line from one speaker to the other can pass by the head itself)
    if (cur && was) return applyAim(a, was.rel + (cur.rel - was.rel) * ramp, was.up + (cur.up - was.up) * ramp, (was.w + (cur.w - was.w) * ramp) * up);
    if (cur) return applyAim(a, cur.rel, cur.up, cur.w * ramp * up);
    if (was) return applyAim(a, was.rel, was.up, was.w * (1 - ramp) * up);
    return a;
  });
  return { ...s, actors };
}
/** The face of the hero of a shot never fills the frame (the owner of 25 Nov 2026, #112: «планы на лицо слишком
 *  близкие бывают»; piece 2, shot 108: Mikey's face the whole frame): where its head is taller than `TIGHT.head` of
 *  the frame, the lens takes a wider angle until it is not (the shoulders come into the frame), up to `TIGHT.fov` degrees. */
const TIGHT = norm('tight');
/** the angle the plan asked for at the moments where the lens took a wider one: the size of a shot (a face, a chest)
 *  is the one the plan staged, so the rules of faces (faces, face pair, hang) count a shot by it and not by the
 *  widened picture (with a head held at 40% no shot ever reached their 47.5% and the three rules fell silent) */
const stagedFov = new Map<number, number>();
/** by how much the frame `s` asks its lens to be wider for the head of the hero of its shot (the tangent of half
 *  the angle, 1: as the plan has it) */
function tightNeed(s: SceneState, si: number): number {
  const on = resolved.shots[si]?.cam?.on;
  const a = on ? s.actors.find((x) => x.id === on && x.visible) : undefined, H0 = a?.parts?.Head, hh = a ? rigMetricsOf(ctx.rigs, plan.cast, a.id).half?.Head : undefined;
  if (!a || !H0 || !hh) return 1;
  const box = { cf: H0, half: [hh[0] * a.scale, hh[1] * a.scale, hh[2] * a.scale] as Vec3 };
  let cam = s.camera;
  for (let i = 0; i < 3; i++) {
    const sb = screenBox({ ...s, camera: cam }, box, W, H), q = point(inv(cam.cf), position(H0));
    if (!sb || q[2] > -0.05) break;
    const share = (sb.y1 - sb.y0) / H;
    if (share <= TIGHT.head + 1e-3) break;
    // (the lens stays where it stands and takes a wider angle: a step back put it behind a shoulder or into a wall)
    const fovY = (2 * Math.atan(Math.tan(rad(cam.fovY) / 2) * (share / TIGHT.head) * 1.01) * 180) / Math.PI;
    if (fovY > TIGHT.fov) { cam = { ...cam, fovY: Math.max(cam.fovY, TIGHT.fov) }; break; }
    cam = { ...cam, fovY };
  }
  return cam === s.camera ? 1 : Math.tan(rad(cam.fovY) / 2) / Math.tan(rad(s.camera.fovY) / 2);
}
/** One widening for a whole shot: the most any of its moments asks (every third frame is asked). Taken frame by
 *  frame, the angle followed the head: a hero that bent, hopped or came nearer made the lens pump (part 5 of the
 *  beach, shot 24: 42 degrees, 48.7 on the next frame; the rule `camera` told 139 such places on the plans of
 *  25 Nov 2026). The moves of the plan's own lens stay: the widening multiplies them. */
const tightOf = new Map<number, number>();
/** A standing lens (the plan's `lens: 'hold'`, lens-hold.ts; the owner of 1 Dec 2026 on video 9: «Вот это закрепление
 *  камеры мне вообще не нравится»): a shot on a hero takes the lens of its first moment and keeps it; the hero moves in
 *  the frame, and a hero who walks off is followed by a turn of the lens, smooth and late. A point lens (`eye`) stands
 *  already; an orbit a beat names (`why`) moves as the core draws it. A plan without the word is drawn as before. */
const LENS_HOLD = (plan as { lens?: string }).lens === 'hold';
const holdOf = new Map<number, { eye: Vec3; look: Vec3; fovY: number; track: (u: number) => Vec3; ride: boolean } | null>();
function holdShot(si: number): { eye: Vec3; look: Vec3; fovY: number; track: (u: number) => Vec3; ride: boolean } | null {
  if (holdOf.has(si)) return holdOf.get(si)!;
  const cam = resolved.shots[si]?.cam as (CamSpec & { why?: unknown; eye?: unknown; orbit?: number; track?: unknown }) | undefined, on = cam?.on;
  let out: { eye: Vec3; look: Vec3; fovY: number; track: (u: number) => Vec3; ride: boolean } | null = null;
  if (LENS_HOLD && cam && typeof on === 'string' && !cam.eye && !(cam.orbit && cam.why)) {
    // (the held one in the hands of who holds it: the lens holds the body where it is carried, carried())
    const t0 = starts[si], s0 = carried(grounded(evaluate(ctx, t0), t0), t0), eye = position(s0.camera.cf), look = (s0.camera.target as Vec3 | undefined) ?? (() => { const v = lookVector(s0.camera.cf); return [eye[0] + v[0] * 10, eye[1] + v[1] * 10, eye[2] + v[2] * 10] as Vec3; })();
    const f0 = Math.round(t0 * fps), f1 = Math.max(f0 + 1, Math.round((t0 + plan.shots[si].dur) * fps)), samples: { u: number; at: Vec3 }[] = [];
    for (let f = f0; f <= f1; f += 2) {
      const a = carried(grounded(evaluate(ctx, f / fps), f / fps), f / fps).actors.find((x) => x.id === on), T = a?.parts?.Torso;
      if (T) samples.push({ u: f / fps - t0, at: position(T) });
    }
    // (a piece of a run rides beside the runner: no dead zone, a short lag, the eye goes along)
    // (a hero that flies in the shot is ridden along as a runner is: the lens of a dive stayed on the sky)
    const flies = ((plan.shots[si]?.actors?.[on] as { act?: { fly?: unknown }[] } | undefined)?.act ?? []).some((x) => Array.isArray(x.fly));
    const ride = cam.track === true || flies, track = holdTrack(samples, ride ? { dead: 0, lag: RIDE_LAG } : {});
    // a piece of a run cut by the stager (`cam.action`) keeps the chase where its lens would stand in a wall or see the
    // hero through one (the mine of video 9, c13, 2 Dec 2026: the lenses from behind and the side went into the tunnel's
    // walls): it takes another side round the hero, then the same farther, the first whose line from the head to the
    // eye is clear at the start and the end of the piece. The coordinator: «бери другую сторону или общий план».
    const clear = (cam as { action?: unknown }).action ? clearLens(eye, look, track, plan.shots[si].dur, si, on) : null;
    out = { eye: clear ?? eye, look, fovY: s0.camera.fovY, track, ride };
  }
  holdOf.set(si, out);
  return out;
}
/** the turns round the hero (degrees) and the distances (shares) a piece of a run tries for its lens, in order */
const CLEAR_TURNS = [0, 60, -60, 120, -120, 180], CLEAR_FAR = [1, 1.4];
/**
 * A piece of a run keeps its lens out of the bodies too (video 3 s13 plans 20 and 24, 4 Dec 2026, the beach animator:
 * the lens from behind stood inside the chicken that ran after the hero, «ОБЪЕКТИВ В ТЕЛЕ»): the eye, carried along the
 * piece, stays LENS_BODY away from every visible body but the hero's and every thing of the place (a mob, a crate) at
 * the start, the middle and the end of the piece; else the next side round the hero is taken, as for a wall, and when
 * no side is clear, the farthest try (CLEAR_FAR_BODY). Films kept as approved (frozen.json) draw as before
 * (SANCHO_ACTION_BODIES=1/0 says it by hand).
 */
const LENS_BODY = 0.3 * 2.5, CLEAR_FAR_BODY = 2;
const actionBodies = process.env.SANCHO_ACTION_BODIES ? process.env.SANCHO_ACTION_BODIES === '1' : !keptFilm();
/** the gap from a point to a box (under 0 inside) */
function boxGap(b: Obb, p: Vec3): number {
  const q = point(inv(b.cf), p), o = [0, 1, 2].map((j) => Math.max(0, Math.abs(q[j]) - b.half[j]));
  return o.some((v) => v > 0) ? Math.hypot(o[0], o[1], o[2]) : -Math.min(...[0, 1, 2].map((j) => b.half[j] - Math.abs(q[j])));
}
/** the nearest gap from a point to a visible body (not the hero's) or a thing of the place no bigger than a house */
function bodyGap(s: SceneState, p: Vec3, hero: string | undefined): number {
  let best = Infinity;
  for (const a of s.actors) {
    if (a.id === hero || !a.visible || !a.parts) continue;
    const h = rigMetricsOf(ctx.rigs, plan.cast, a.id).half;
    if (h) for (const b of bodyBoxes(a as never, h)) best = Math.min(best, boxGap(b.box, p));
  }
  for (const q of s.props) {
    const t = thingOf(q);
    if (t && Math.max(...t.box.half) * 2 <= 30) best = Math.min(best, boxGap(t.box, p));
  }
  return best;
}
function clearLens(eye: Vec3, look: Vec3, track: (u: number) => Vec3, dur: number, si = -1, hero?: string): Vec3 | null {
  const solids = groundSolids === undefined ? (groundSolids = solidsOf()) : groundSolids;
  if (!solids) return null;
  const end = track(dur), seen = (e: Vec3, l: Vec3) => solids.segment(l, e, STOPS_SIGHT) === null;
  const states = actionBodies && si >= 0 ? [0, dur / 2, dur].map((u) => ({ u, s: carried(grounded(evaluate(ctx, starts[si] + u), starts[si] + u), starts[si] + u) })) : [];
  const free = (e: Vec3) => states.every(({ u, s }) => { const d = track(u); return bodyGap(s, [e[0] + d[0], e[1], e[2] + d[2]], hero) >= LENS_BODY; });
  const ok = (e: Vec3) => seen(e, look) && seen([e[0] + end[0], e[1], e[2] + end[2]], [look[0] + end[0], look[1], look[2] + end[2]]) && free(e);
  if (ok(eye)) return null;
  const dx = eye[0] - look[0], dz = eye[2] - look[2];
  for (const far of states.length ? [...CLEAR_FAR, CLEAR_FAR_BODY] : CLEAR_FAR) for (const turn of CLEAR_TURNS) {
    const a = rad(turn), x = (dx * Math.cos(a) - dz * Math.sin(a)) * far, z = (dx * Math.sin(a) + dz * Math.cos(a)) * far;
    const e: Vec3 = [look[0] + x, look[1] + (eye[1] - look[1]) * far, look[2] + z];
    if (ok(e)) return e;
  }
  return null;
}
function lensHold(s: SceneState, time: number): SceneState {
  if (!LENS_HOLD) return s;
  const si = shotIndexAt(resolved.shots, time), h = si >= 0 ? holdShot(si) : null;
  if (!h) return s;
  const cam = resolved.shots[si].cam as CamSpec & { push?: number; ease?: string }, u = time - starts[si], dur = plan.shots[si].dur;
  const x = Math.max(0, Math.min(1, u / Math.max(dur, 1e-6))), m = cam.ease === 'smooth' ? x * x * (3 - 2 * x) : x;
  const { eye, look } = heldLens(h.eye, h.look, h.track(u), cam.push ?? 0, m, h.ride);
  return { ...s, camera: { ...s.camera, cf: lookAt(eye, look), fovY: h.fovY, target: look } };
}
function shotTight(si: number): number {
  let k = tightOf.get(si);
  if (k !== undefined) return k;
  k = 1;
  if (typeof resolved.shots[si]?.cam?.on === 'string') {
    const f0 = Math.round(starts[si] * fps), f1 = Math.max(f0 + 1, Math.round((starts[si] + plan.shots[si].dur) * fps));
    for (let f = f0; f < f1; f += 3) k = Math.max(k, tightNeed(lensHold(evaluate(ctx, f / fps), f / fps), si));
    k = Math.max(k, tightNeed(lensHold(evaluate(ctx, (f1 - 1) / fps), (f1 - 1) / fps), si));
  }
  tightOf.set(si, k);
  return k;
}
function framed(s: SceneState, time: number): SceneState {
  const si = shotIndexAt(resolved.shots, time), k = si >= 0 && plan.shots[si] ? shotTight(si) : 1;
  if (k <= 1 + 1e-6) return s;
  const fovY = Math.max(s.camera.fovY, Math.min(TIGHT.fov, (2 * Math.atan(Math.tan(rad(s.camera.fovY) / 2) * k) * 180) / Math.PI));
  if (fovY <= s.camera.fovY + 1e-9) return s;
  stagedFov.set(time, s.camera.fovY);
  return { ...s, camera: { ...s.camera, fovY } };
}
/** A thing a hand holds lies in the palm, as a hand of the game holds one (decision 53; the owner's words of 22 Nov
 *  2026: «гарлик… он не в руке, на 24 секунде он просто внутри руки»): a thing whose middle the core put inside the fist
 *  goes out of it to the front of the palm. A thing held by its end (an umbrella, a sword) stays where its pose put it. */
function held(s: SceneState, time: number): SceneState {
  const si = shotIndexAt(resolved.shots, time), shot = plan.shots[si], u = time - starts[si];
  let props: SceneState['props'] | null = null;
  for (const a of s.actors) {
    const spec = shot.actors[a.id], half = a.visible && a.parts ? rigMetricsOf(ctx.rigs, plan.cast, a.id).half : undefined;
    if (!spec?.props?.length || !half) continue;
    for (const [i, pr] of spec.props.entries()) {
      // (an item of the game stands where the game's hand holds it, its handle in the fist on purpose: ADR 0014)
      if (!ctx.whProps?.[pr.kind] || ctx.whProps[pr.kind].display || pr.hand === 'Head' || (pr.t0 !== undefined && u < pr.t0) || (pr.t1 !== undefined && u >= pr.t1)) continue;
      const id = `${a.id}${i + 1}${pr.kind}`, k = (props ?? s.props).findIndex((q) => q.id === id), q = k >= 0 ? (props ?? s.props)[k] : undefined, thing = q ? thingOf(q) : null;
      const shift = thing ? palmShift(a, half, pr.hand === 'Left' ? 'Left' : 'Right', thing.box) : null;
      if (!q || !shift) continue;
      props ??= [...s.props];
      props[k] = { ...q, cf: [q.cf[0] + shift[0], q.cf[1] + shift[1], q.cf[2] + shift[2], ...q.cf.slice(3)] as unknown as CFrame };
    }
  }
  return props ? { ...s, props } : s;
}
/** A flat item of the game in a hand turns its face to the lens (item-face.ts): the items of the kind `generated` the
 *  actors of the shot hold at this moment, but for one the plan or the library turns itself (`turn`). A plan asks for
 *  it by `"flat_items": "lens"` at its top (a film in the making changes its picture when it says so, not when the
 *  engine does: 302 shots of two films hold such items, 26 Nov 2026); without the word they are held as the game
 *  holds them, by their edge to who looks from the front. */
function faced(s: SceneState, time: number): SceneState {
  const si = shotIndexAt(resolved.shots, time), shot = plan.shots[si];
  if (!shot || (plan as { flat_items?: string }).flat_items !== 'lens') return s;
  let flat: Set<string> | null = null;
  for (const [id, a] of Object.entries(shot.actors)) for (const [i, pr] of (a.props ?? []).entries()) {
    const W = ctx.whProps?.[pr.kind];
    if (W?.display?.kind === 'generated' && (pr as { turn?: unknown }).turn === undefined && !W.turn) (flat ??= new Set()).add(`${id}${i + 1}${pr.kind}`);
  }
  return flat ? itemsToLens(s, (propId) => flat!.has(propId)) : s;
}
/** the light of the shot over a state, with the beam of the shot at this moment */
const lit = (s: SceneState, time: number): SceneState => {
  const si = shotIndexAt(resolved.shots, time), shot = plan.shots[si];
  const light = shot.light ? { ...lightOf(shot.light), flash: s.light.flash } : s.light;
  const beam = shot.beam ? beamAt(shot.beam, shot.at, time - starts[si]) : null;
  return beam ? { ...s, light: { ...light, beam } as LightState } : light === s.light ? s : { ...s, light };
};
/** What the actors of a shot wear (a bow tie, a veil, a rope round the chest): props of the library on a part of the
 *  body, where the part is at this moment. `at` is the place of the prop's foot in the part's frame (studs: x to the
 *  actor's right, y up, z to its back), `turn` its turn there in degrees (x, y, z). An item of the game on the head
 *  without `at` is worn where the game wears it (ADR 0014: a flat thing over the top of the head, a block round it). */
interface Worn { kind: string; part: R6Part; at?: Vec3; scale?: number; turn?: Vec3; t0?: number; t1?: number }
function worn(s: SceneState, time: number): SceneState {
  const si = shotIndexAt(resolved.shots, time), shot = plan.shots[si], u = time - starts[si], extra: SceneState['props'] = [];
  for (const a of s.actors) {
    const wear = (shot.actors[a.id] as (ActorInShot & { wear?: Worn[] }) | undefined)?.wear;
    if (!wear || !a.visible || !a.parts) continue;
    for (const [i, w] of wear.entries()) {
      const part = a.parts[w.part];
      if (!part || (w.t0 !== undefined && u < w.t0) || (w.t1 !== undefined && u >= w.t1)) continue;
      const k = a.scale, t = w.turn ?? [0, 0, 0], display = ctx.whProps?.[w.kind]?.display;
      if (!w.at) {
        const hh = w.part === 'Head' && display ? rigMetricsOf(ctx.rigs, plan.cast, a.id).half?.Head : undefined;
        if (!hh || !display) throw new Error(`план ${si + 1}, ${a.id}: ${w.kind} на ${w.part} без at (без места носится только предмет игры на голове)`);
        const g = gameHead(part, display, 2 * hh[1] * k, k), cf = t.some((v) => v !== 0) ? mul(g.cf, angles(rad(t[0]), rad(t[1]), rad(t[2]))) : g.cf;
        extra.push({ id: `${a.id}.wear${i}.${w.kind}`, asset: `wh:${w.kind}`, cf, scale: g.scale * (w.scale ?? 1), visible: true });
        continue;
      }
      extra.push({ id: `${a.id}.wear${i}.${w.kind}`, asset: `wh:${w.kind}`, cf: chain(part, at([w.at[0] * k, w.at[1] * k, w.at[2] * k]), angles(rad(t[0]), rad(t[1]), rad(t[2]))), scale: (w.scale ?? 1) * k, visible: true });
    }
  }
  return extra.length ? { ...s, props: [...s.props, ...extra] } : s;
}
// ---------------------------------------------------------------- the game's particles
/** where the bodies of a state are: the points the effects are born at */
function bodiesOf(s: SceneState): Record<string, Body> {
  const out: Record<string, Body> = {};
  for (const a of s.actors as (SceneState['actors'][number] & { parts?: Partial<Record<R6Part, CFrame>>; bend?: Partial<Record<R6Part, number>> })[]) {
    const head = a.parts?.Head, torso = a.parts?.Torso, half = a.visible && head && torso ? rigMetricsOf(ctx.rigs, plan.cast, a.id).half : undefined;
    if (!head || !torso || !half?.Head) continue;
    const hh = half.Head[1] * 2 * a.scale, hp = position(head), look: Vec3 = [-head[5], -head[8], -head[11]], front = half.Head[2] * a.scale + 0.12;
    const hand = (side: 'Right' | 'Left'): Vec3 => { const pn = `${side} Arm` as R6Part, c = a.parts?.[pn], h = half[pn]; return c && h ? point(lowerHalf(c, pn, a.bend?.[pn] ?? 0), [0, -h[1] * a.scale, 0]) : position(torso); };
    const feet = soles(a as never, half), fy = feet.length ? Math.min(...feet.map((f) => f.low)) : hp[1] - hh * 3.5;
    out[a.id] = {
      head: hp, top: [hp[0], hp[1] + hh * 0.75, hp[2]], chest: position(torso), k: hh / 1.25,
      mouth: [hp[0] + look[0] * front, hp[1] - hh * 0.24 + look[1] * front, hp[2] + look[2] * front], eyes: [hp[0] + look[0] * front, hp[1] + hh * 0.06 + look[1] * front, hp[2] + look[2] * front],
      feet: feet.length ? [(feet[0].at[0] + feet[feet.length - 1].at[0]) / 2, fy, (feet[0].at[2] + feet[feet.length - 1].at[2]) / 2] : [hp[0], fy, hp[2]],
      hands: { Right: hand('Right'), Left: hand('Left') },
    };
  }
  return out;
}
const shotFx = plan.shots.map((s) => (s.fx ?? []) as unknown as GameFx[]);
const bodyCache = new Map<number, Record<string, Body>>();
/** the bodies at a moment of the film, kept for the frames around it (a particle asks where its body was when it was born) */
function bodiesAt(time: number): Record<string, Body> {
  const key = Math.round(time * 1000);
  let b = bodyCache.get(key);
  if (!b) { if (bodyCache.size > 900) bodyCache.clear(); b = bodiesOf(evaluate(ctx, time)); bodyCache.set(key, b); }
  return b;
}
/** the game's particles of the effects of the shot at a moment */
function sparksAt(time: number, lens?: CFrame): Particle[] {
  const si = shotIndexAt(resolved.shots, time), fx: readonly GameFx[] = shotFx[si];
  if (!fx.length) return [];
  const sat = plan.shots[si].at, origin = mul(at([sat[0], sat[1] ?? 0, sat[2]]), angles(0, rad(sat[3] ?? 0), 0)), end = starts[si] + plan.shots[si].dur - 1e-4;
  return particles(fx, time - starts[si], { bodies: (w) => bodiesAt(Math.min(end, starts[si] + Math.round(w * 30) / 30)), world: (q) => point(origin, [q[0], q[1], q[2]]), seed: si + 1, ...(lens ? { right: [lens[3], lens[6], lens[9]] as Vec3, eye: [lens[0], lens[1], lens[2]] as Vec3 } : {}) });
}
/** the game's particles laid into the state (their age counts from the start of the shot: the page draws them from their
 *  instances and does not read it, and a film's clock in the state would change the shot's key with every edit before it) */
function sparked(s: SceneState, time: number): SceneState {
  const ps = sparksAt(time, s.camera.cf);
  return ps.length ? { ...s, fx: [...s.fx, { id: `game${s.shot}`, kind: 'sparks', cf: at([0, 0, 0]), age: Math.round((time - starts[shotIndexAt(resolved.shots, time)]) * 1e6) / 1e6, seed: 0, params: {}, instances: particleParts(ps, s.camera.cf) }] } : s;
}
/** the things the hands of each actor hold at a moment: their ids in a state and the hand (what an arm turned out of the
 *  torso carries with it, arms.ts) */
const heldAt = (time: number) => {
  const si = shotIndexAt(resolved.shots, time), shot = plan.shots[si], u = time - starts[si];
  return (id: string) => (shot.actors[id]?.props ?? []).flatMap((pr, i) => (pr.hand === 'Head' || (pr.t0 !== undefined && u < pr.t0) || (pr.t1 !== undefined && u >= pr.t1) ? [] : [{ id: `${id}${i + 1}${pr.kind}`, side: pr.hand === 'Left' ? ('Left' as const) : ('Right' as const) }]));
};
// (the arms are taken out of the torso before a hand takes its thing: the thing goes with the hand)
/** A prop of the place with `ground` stands on what carries under it (the owner, 25 and 26 Nov 2026: «краб левитирует»,
 *  four notes): the height of a plan is a guess of who staged it, the ground is known here. The floor is looked for
 *  from a stud and a half over the plan's height to six under it; the lowest point of the prop's model comes onto it.
 *  A prop in the air of a throw (`to` with an arc, on its way) is left to its arc. */
let groundSolids: Solids | null | undefined;
/** The held body in the hands of who holds it (carry.ts; the owner after video 10, 2 Dec 2026: «переноска с воздухом
 *  между героями»): moved whole every frame, with the things in its hands and its tag, so that its grip lies in the
 *  holder's. */
function heldSpec(si: number, id: string): { by: string; grip: Grip } | null {
  const h = (plan.shots[si]?.actors?.[id] as { held?: { by?: unknown; grip?: unknown } } | undefined)?.held;
  if (!h || typeof h.by !== 'string') return null;
  const grip = (GRIPS as readonly string[]).includes(String(h.grip)) ? (h.grip as Grip) : 'arms';
  return { by: h.by, grip };
}
// (twice: once over the bodies the plan poses, for the checks of the ground and the walls; once more after the life of
// the pauses and the arms put out of the torso, which move the holder's hands a little: the animator of video 10, b18
// plan 6, «ладони MIKV в 0.80 стада от тела JJ» from the moment the life began to sway them)
function carried(s: SceneState, time: number): SceneState {
  const si = shotIndexAt(resolved.shots, time);
  if (si < 0 || !Object.values(plan.shots[si]?.actors ?? {}).some((x) => (x as { held?: unknown }).held)) return s;
  let actors = s.actors, props = s.props, labels = s.labels, camera = s.camera;
  // (only a lens the engine set round the place: a cam of its own rig or a cut of a talk; a point the author set by
  // hand already looks where the body is carried, the test minute m01 plans 6 and 7)
  const pc = plan.shots[si]?.cam as { on?: unknown; eye?: unknown; talk?: unknown } | undefined, on = pc && (!pc.eye || pc.talk !== undefined) ? pc.on : undefined;
  for (let a of s.actors) {
    const h = heldSpec(si, a.id);
    let by = h ? actors.find((x) => x.id === h.by) : undefined;
    if (!h || !by || !a.parts || !by.parts) continue;
    const half = rigMetricsOf(ctx.rigs, plan.cast, a.id).half ?? {};
    // (the held body first takes the holder's heading, turned about its own torso)
    const turn = alignTurn(by as never, a as never, h.grip), pivot = a.parts.Torso ? position(a.parts.Torso) : null;
    if (turn && pivot) {
      const id = a.id, parts0 = Object.fromEntries(Object.entries(a.parts).map(([k, cf]) => [k, turnedAbout(cf as CFrame, pivot, turn)]));
      const mine0 = (pid: string) => pid.startsWith(id) && /^\d/.test(pid.slice(id.length));
      actors = actors.map((x) => (x.id === id ? { ...x, parts: parts0, root: turnedAbout(x.root, pivot, turn) } as typeof x : x));
      props = props.map((p) => (mine0(p.id) ? { ...p, cf: turnedAbout(p.cf, pivot, turn) } : p));
      a = actors.find((x) => x.id === id)!;
    }
    // (a holder much bigger than the held one closes its arms in on the narrower body, carry.ts closeArms; one of its
    // size keeps the plan's pose: the animator of video 5, 4 Dec 2026, the golem holds the baby on its palms)
    const byHalf = rigMetricsOf(ctx.rigs, plan.cast, by.id).half ?? {}, closed = closeArms(by as never, byHalf, a as never, half, h.grip);
    if (closed) { const bid = by.id; actors = actors.map((x) => (x.id === bid ? { ...x, parts: closed } as typeof x : x)); by = actors.find((x) => x.id === bid)!; }
    const d0 = carryShift(by as never, byHalf, a as never, half, h.grip);
    if (!d0) continue;
    // a held body never goes into the ground: it is set on it (a landing with someone hanging below, b19 of video 10)
    const d: [number, number, number] = [d0[0], d0[1], d0[2]], foot = feetY(a as never, half), T = a.parts?.Torso;
    const solids = foot !== null && T ? (groundSolids === undefined ? (groundSolids = solidsOf()) : groundSolids) : null;
    if (solids && foot !== null && T) {
      const top = solids.floor([T[0] + d[0], foot + d[1] + 1.5, T[2] + d[2]], 1.5, 6);
      if (top !== null && foot + d[1] < top) d[1] = top - foot;
    }
    const parts = Object.fromEntries(Object.entries(a.parts ?? {}).map(([k, cf]) => [k, moved(cf as CFrame, d)]));
    actors = actors.map((x) => (x.id === a.id ? { ...x, parts, root: moved(x.root, d) } as typeof x : x));
    const mine = (pid: string) => pid.startsWith(a.id) && /^\d/.test(pid.slice(a.id.length));
    props = props.map((p) => (mine(p.id) ? { ...p, cf: moved(p.cf, d) } : p));
    labels = labels.map((l) => (l.id === `Tag_${a.id}` ? { ...l, cf: moved(l.cf, d) } : l));
    // (a shot of the held one goes with its body: the lens was set round its place on the ground, and a face cut of its
    // line showed an empty street while it talked in the holder's hands, the test minute of 2 Dec 2026, plan 8)
    if (on === a.id) {
      const tg = camera.target as Vec3 | undefined;
      camera = { ...camera, cf: moved(camera.cf, d), ...(tg ? { target: [tg[0] + d[0], tg[1] + d[1], tg[2] + d[2]] as Vec3 } : {}) };
    }
  }
  return { ...s, actors, props, labels, camera };
}
function grounded(s: SceneState, time: number): SceneState {
  const si = shotIndexAt(resolved.shots, time), set = ((plan.shots[si] as { props?: { kind: string; ground?: boolean; frames?: string[]; every?: number; t0?: number; to?: number[]; tm?: number; dur?: number; arc?: number }[] }).props ?? []);
  if (!set.some((p) => p.ground)) return s;
  // (the table of solids is read at the first prop that asks for the ground: a plan without one pays nothing)
  const solids = (groundSolids === undefined ? (groundSolids = solidsOf()) : groundSolids);
  if (!solids) return s;
  const u = time - starts[si];
  const props = s.props.map((q) => {
    const i = /^set(\d+)/.exec(q.id), pr = i ? set[Number(i[1]) - 1] : undefined;
    if (!pr?.ground || q.id !== `set${i![1]}${pr.kind}`) return q;
    if (pr.to && pr.arc && u >= (pr.tm ?? 0) && u < (pr.tm ?? 0) + (pr.dur ?? 0.4)) return q;
    const W = ctx.whProps?.[q.asset.replace(/^wh:/, '')], k = q.scale ?? 1;
    const low = W ? (W.box_center[1] - W.box_size[1] / 2) * k : 0;
    const top = solids.floor([q.cf[0], q.cf[1] + low, q.cf[2]], 1.5, 6);
    if (top === null) return q;
    const to = [...q.cf];
    to[1] = top - low;
    return { ...q, cf: to as unknown as CFrame };
  });
  return { ...s, props };
}
const state = (time: number): SceneState => sparked(lit(worn(faced(held(carried(armsOutOfTorso(gazed(alive(framed(lensHold(carried(grounded(evaluate(ctx, time), time), time), time), time), time), time), (id) => rigMetricsOf(ctx.rigs, plan.cast, id).half, heldAt(time)), time), time), time), time), time), time);
/** what a pose of the plan says of a thing in the hand: the library's pose file, else the engine's own poses (a library
 *  built before the marks); the engine's hold poses need a thing too */
const TOOL_POSES: Record<string, string> = { hold_item_forward: 'any', hold_out_r: 'any' };
/** the things that fly by themselves (a bat with a letter, a bee, a gull): one that hangs in the air is not a float */
/** poses a body hangs in the air in by its own will */
const HOVER_POSE = /^(float|hover|fly|levitat)/;
/** a body that hides: its pose says so (hide_peek and its kin) */
const HIDE_POSE = /^hide/;
const FLYERS = /^(bat|bee|parrot|phantom|ghast|allay|vex|gull|seagull|bird|butterfly|firefly|cloud|balloon)/;
const poseMark = (name: string): { tool?: string; back?: boolean; wide?: boolean } => {
  const own = (BLOCKY_POSES as unknown as Record<string, { tool?: string; back?: boolean; wide?: boolean } | string>)[name], lib = poses[name] as { tool?: string; back?: boolean; wide?: boolean } | undefined;
  const o = typeof own === 'object' ? own : undefined;
  return { tool: lib?.tool ?? o?.tool ?? TOOL_POSES[name], back: lib?.back ?? o?.back, wide: lib?.wide ?? o?.wide };
};
/** The pose of the plan an actor of a shot is in at a moment (its own, then the last act with a pose begun by then), and
 *  whether a pose is still blending in (stillness() reads the acts the same way). */
function planPoseAt(spec: ActorInShot, u: number): { name: string; blending: boolean } {
  let name = typeof spec.pose === 'string' ? spec.pose : 'rest', blending = false;
  for (const x of [...(spec.act ?? [])].sort((p, q) => (p.t ?? 0) - (q.t ?? 0)) as (ActSpec & { dur?: number })[]) {
    if (typeof x.pose !== 'string' || (x.t ?? 0) > u + 1e-9) continue;
    name = x.pose; blending = u < (x.t ?? 0) + Math.max(x.dur ?? 0.22, 0.3);
  }
  return { name, blending };
}
const accept = (plan.accept ?? []).map((x) => x.gap);
// a body held by another (carry.ts, `held` of an actor in a shot) is off the ground on purpose: its ground and float
// are the holder's business, told by the plan itself
// (and a body that flies or falls, the act `fly`: off the ground on purpose)
for (const [i, sh] of plan.shots.entries()) for (const [id, spec] of Object.entries(sh.actors ?? {})) if ((spec as { held?: unknown }).held || ((spec as { act?: { fly?: unknown }[] }).act ?? []).some((x) => Array.isArray(x.fly))) accept.push(`ground ${id}@${i + 1}`, `float ${id}@${i + 1}`);
/** a gap the plan knows of and explains: by its name everywhere, or as `<name>@<shot>` in one shot */
/** the step of the script a shot belongs to (the plan of a stager carries where each step starts) */
const stepAt = (shot: number) => { let id = ''; for (const s of plan._steps ?? []) if (s.t <= starts[shot - 1] + 1e-6) id = s.id; return id; };
// a known gap is named whole, by its shot (`slide Sister@41`), or by the step of the script (`slide Sister@step 1.14`:
// it holds when the shots of the step are cut another way)
const accepted = (gap: string, shot: number) => accept.includes(gap) || accept.includes(`${gap}@${shot}`) || accept.includes(`${gap}@step ${stepAt(shot)}`);
/** the page that draws knows a gap by its name alone: one explained for a shot is let through there, the check of
 *  the plan before the picture has already held it to its shot */
const pageAccept = [...new Set(accept.map((x) => x.replace(/@(\d+|step \S+)$/, '')))];
/** the accepted gaps in the key of a shot's segment: those a page can raise (pageGaps) and that the plan accepts
 *  everywhere or in this shot. The whole list in every key drew a whole part again for one new line of it. */
const keyAccept = (s: ShotRange): string[] => {
  const n = Number(s.id), step = stepAt(n);
  return pageGaps([...new Set(accept.filter((x) => !/@(\d+|step \S+)$/.test(x) || x.endsWith(`@${n}`) || (step !== '' && x.endsWith(`@step ${step}`))).map((x) => x.replace(/@(\d+|step \S+)$/, '')))]);
};

// ---------------------------------------------------------------- the check before any picture
/** What the frames of the plan would lack, found without a render: an actor over nothing (the same check the page
 *  makes, on the library's own ground boxes), a face a hero does not have, a prop the library does not have. One line
 *  a gap with the shots and the seconds it holds, so a build never dies in the middle of its turn in the queue. */
/** how deep a part may sit in a block before it is a pass through it, studs; how far the feet may slide over the ground
 *  in a shot (studs a foot, and a share of the body's own way); how long nothing may happen in a shot and how long a
 *  hero in the frame may stand with nothing to do, seconds */
/** how loud a finished video is, LUFS (the standard) */
const LUFS = norm('loudness').lufs;
const NCROWD = norm('crowd');
/** --check --crowd: how much of every shot's frame another body near the lens fills, a line a shot (fix.mjs chooses a lens by it) */
const crowdShares: string[] = [];
const WALL_ALLOW = norm('wall').depth, SLIDE_ALLOW = norm('slide').studs, SLIDE_SHARE = norm('slide').share, PAUSE_S = norm('pause').seconds, IDLE_S = norm('idle').seconds, BLOCKED_S = norm('blocked').seconds, BLOCKED_SHARE = norm('blocked').share, NHAND = norm('hand'), NHEAD = norm('headroom'), NFORE = norm('fore'), NVEIL = norm('veil'), NSTR = norm('stride'), NAIR = norm('air');
/** the least way of a body part and of the lens between two frames that is a motion, studs; how high over the ground
 *  a sole still stands on it */
const MOVES = 0.02, LENS_MOVES = 0.008, GROUNDED = 0.08;
/** `gaps`: what the frames lack or break (no render starts on them); `norms`: what the standard of a cartoon misses (no
 *  final render starts on them); `measured`: the rules of the standard as this plan shows them, for a report */
interface PlanCheck { gaps: string[]; norms: string[]; warns: string[]; measured: Measured[]; feet: { shot: number; actor: string; slid: number; way: number }[]; turns: string[] }
/** The film's sheet of heroes and props (sheet.ts): the file assets.json in a folder above the plan (the folder of the
 *  film: series/<film>/assets.json over series/<film>/scenes/<part>/plan.json or series/<film>/render/film.json). A plan
 *  with no sheet above it is not asked: its film has not come to this rule yet. */
function sheetGaps(): string[] {
  let dir = path.dirname(path.resolve(planFile));
  for (let i = 0; i < 4; i++) {
    const f = path.join(dir, 'assets.json');
    if (fs.existsSync(f)) {
      let sheet: FilmSheet;
      try { sheet = JSON.parse(fs.readFileSync(f, 'utf8')) as FilmSheet; } catch { return [`asset: лист фильма ${f} не читается`]; }
      return sheetLines(plan as never, sheet).filter((l) => !accepted(l.split(':')[0], Number(/план (\d+)/.exec(l)?.[1] ?? 0)));
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return [];
}
function planCheck(f0: number, f1: number): PlanCheck {
  const index = readLib<{ chunk: string }[]>('zones/index.json');
  const zones = index.map((z) => readLib<{ parts: PartRecord[] }>(`zones/${z.chunk}.json`));
  const ground = zones.flatMap((z) => groundBoxes(z.parts));
  const solids = solidsOf();
  const faces = new Map<string, Set<string>>();
  const facesOf = (c: string) => { let x = faces.get(c); if (!x) { x = new Set(Object.keys(readLib<{ faces: Record<string, string> }>(`characters/${c}.json`).faces)); faces.set(c, x); } return x; };
  const halfOf = (id: string) => rigMetricsOf(ctx.rigs, plan.cast, id).half;
  const hasProp = new Map<string, boolean>();
  const found = new Map<string, { shot: number; from: number; to: number; note?: string }[]>();
  // (the things of a place keep their own list: a body in a block and in a thing are told apart in the words)
  const foundThings = new Map<string, { shot: number; from: number; to: number; note?: string }[]>();
  const note = (gap: string, time: number, more?: (last?: string) => string, bag = found) => {
    const shot = shotIndexAt(resolved.shots, time) + 1, list = bag.get(gap) ?? [];
    let last = list[list.length - 1];
    if (last && last.shot === shot && time - last.to < 2.5 / fps) last.to = time; else { last = { shot, from: time, to: time }; list.push(last); }
    if (more) last.note = more(last.note);
    bag.set(gap, list);
  };
  /** a note of a thing: the deepest it went, and what */
  const deepest = (what: string, depth: number) => (last?: string) => { const was = /до ([\d.]+) стада/.exec(last ?? ''); return was && Number(was[1]) >= depth ? last! : `${what}, до ${depth.toFixed(2)} стада`; };
  // ---- the rules of the owner's remarks of 22 Nov 2026 (decision 53): frames flagged in a shot, held to their seconds
  // when the shot closes; the lines of a mouth across their shots; the touches of hands
  const N53 = { mouth: norm('mouth'), badge: norm('badge'), held: norm('held prop'), gaze: norm('gaze'), empty: norm('empty') };
  // a thing in a hand is held by the fist, not in a body or behind the back (`grip`), and an item of the game where the
  // game's hand holds it (`minecraft hold`): ADR 0014, the notes of 25 Nov 2026
  const NGRIP = norm('grip') as { depth: number; back: number; reach: number; along: number; seconds: number }, NMC = norm('minecraft hold');
  /** a note of the grip: every kind of miss of a run, and the deepest a thing went into a body */
  const gripNote = (g: GripIssue[]) => (last?: string) => {
    const was = /^(.*?)(?:, до ([\d.]+) стада)?$/.exec(last ?? ''), whats = new Set([...(last ? was![1].split('; ') : []), ...g.map((x) => x.what)]);
    const deep = Math.max(was?.[2] ? Number(was[2]) : 0, ...g.filter((x) => x.how === 'body' || x.how === 'head').map((x) => x.value));
    return `${[...whats].join('; ')}${deep > 0 ? `, до ${deep.toFixed(2)} стада` : ''}`;
  };
  const NDIG = norm('dig') as { above: number; seconds: number };
  /** the digs of the shot: how near the ground the end of the blade came in each stroke (the rule `dig`) */
  let digLows = new Map<string, { id: string; t: number; every: number; low: number[] }>();
  const NTOUCH = norm('touchair') as { blocks: number; seconds: number }, touchBy = new Map<string, string>();
  const NTOOL = norm('tool'), NBACK = norm('back'), NLOST = norm('lost'), NPOSE = norm('pose') as { arm: number; side: number; elbow: number; seconds: number }, NCAM = norm('camera');
  // the hero out of the frame, each kind of thing seen frame by frame (a blink), the lens's jumps (`lost`, `camera`)
  let away: boolean[] = [], kindSeen = new Map<string, boolean[]>();
  // (the creatures of the game a shot shows, by their model: frame by frame of the shot, what is drawn and where)
  let mobTracks = new Map<string, ({ sig: string; inside: boolean } | null)[]>();
  // (the bend of each knee of each body in sight, frame by frame of the shot: `knee`)
  let kneeTracks = new Map<string, (number | undefined)[]>();
  const NKNEE = norm('knee') as { deg: number };
  const NMOBSTILL = norm('mobstill') as { seconds: number }, NMOBPOP = norm('mobpop') as { edge: number };
  const NJERK = norm('jerk'), NFLOAT = norm('float'), NFLIGHT = norm('flight');
  // where each thing of the place stood the frame before (a jump over a stud in a frame, `flight`)
  /** the last measure of the grip and the float (they are measured every second frame) */
  const gripLast = new Map<string, GripIssue[]>(), floatLast = new Map<string, { on: boolean; gap: number; over: string }>();
  let flightWas = new Map<string, Vec3>(), flightJumps = new Map<string, { n: number; first: number }>();
  // per shot: the frames each body and each standing thing hangs over what carries it, and the most it hangs (`float`)
  let floats = new Map<string, { flags: boolean[]; most: number; over: string; thing: boolean }>();
  // per shot: the frames each body is on the surface of a water the plan names (`water`)
  const NWATER = norm('water') as unknown as { seconds: number; deep: number; lift: number }, waters = plan.water ?? [];
  let wet = new Map<string, { flags: boolean[]; name: string }>();
  // per shot: the frames a head stands between the lens and the hero (`shoulder`), the frames who hides is seen (`seek`)
  const NSHOULDER = norm('shoulder') as unknown as { near: number; deg: number; seconds: number }, NSEEK = norm('seek') as unknown as { far: number; deg: number; seconds: number };
  let shoulders = new Map<string, boolean[]>(), seeks = new Map<string, boolean[]>();
  const floatFlag = (id: string, k: number, on: boolean, gap: number, over: string, thing: boolean) => {
    let x = floats.get(id);
    if (!x) { if (!on) return; x = { flags: [], most: 0, over: '', thing }; floats.set(id, x); }
    x.flags[k] = on;
    if (on && gap > x.most) { x.most = gap; x.over = over; }
  };
  // per shot and actor: the point before the face in the torso's frame, the height and the facing of the body, and the
  // frames where a jerk is asked for (`jerk`)
  let jerkTracks = new Map<string, { k: number; head: (Vec3 | null)[]; height: (Vec3 | null)[]; yaw: (number | null)[]; root: (Vec3 | null)[]; snapOk: boolean[] }>();
  // the face of the hero turned away from the lens with its head in the frame (null: not in the frame), the frames of
  // each line of a speaker in the frame, and which hero shots are shot from behind (the rule `back`)
  let backs: (boolean | null)[] = [], speakerBacks = new Map<string, (boolean | null)[]>();
  const heroBacks: boolean[] = [];
  /** the turns over the game's own a plan or a library gives its items (listed by --check) */
  const holdTurns = new Set<string>();
  /** the items of the game a plan gives a `scale` in a hand (it does nothing there): told once for an item, not in
   *  every shot for every hand (the owner's films had 300 to 400 such lines) */
  const holdScales = new Map<string, { scale: unknown; shots: Set<number>; who: Set<string> }>();
  let flags53 = new Map<string, { flags: boolean[]; min: number; text: (len: number, from: number) => string }>();
  /** the step of the lens at every frame of the shot, in shares of the norm (the rule `camera`) */
  let camSteps: (number | undefined)[] = [];
  const flag53 = (key: string, k: number, on: boolean, min: number, text: (len: number, from: number) => string) => {
    let x = flags53.get(key);
    if (!x) { if (!on) return; x = { flags: [], min, text }; flags53.set(key, x); }
    x.flags[k] = on;
  };
  const norms53: string[] = [];
  const ui53 = (() => { try { return gameUi(); } catch { return null; } })();
  const plateBoxes = new Map<Caption, Box>();
  const corners = { frames: 0, left: 0, right: 0 };
  const mouthPics = new Map<number, (string | null)[]>();
  const touches = { bodies: 0, things: 0, gives: 0 };
  let touching = new Set<string>(), touchingWas = new Map<string, number>();
  const black: { shot: number; t: number; why: string }[] = [];
  let thingsWas = new Map<string, CFrame>(), thingsWasFloat = new Map<string, CFrame>();
  const lines: string[] = [];
  // per shot: the frames where nothing happens, the frames each hero in sight does nothing, how far the feet slid
  let quiet: boolean[] = [], idle = new Map<string, boolean[]>(), slid = new Map<string, { slid: number; way: number }>();
  // the frames where a body stands between the lens and the head of the hero of the shot, and whose body
  let hidden: boolean[] = [], hiddenBy = '';
  // the frames where a hand or a thing covers the hero's face (and what does), and where its head is out of the frame
  let masked: boolean[] = [], maskedBy = '', maskedMost = 0, cropped: boolean[] = [];
  // the frames where a body or a block in front of the hero fills a third of the frame (decision 63)
  let fore: boolean[] = [], foreBy = '', foreMost = 0, foreLast: { share: number; by: string } | null = null, veiled: boolean[] = [];
  // (screen: the line of the hero's eyes behind a thing of the place)
  let screened: boolean[] = [], screenedBy = '';
  const NSCREEN = norm('screen') as { seconds: number; before: number; eyes: number };
  // (crowd: another body near the lens; measured on a finer grid than fore, bodies alone)
  let crowd: boolean[] = [], crowdBy = '', crowdMost = 0, crowdLast: { bodies: number; body: string } | null = null;
  // (lens: an arm or a leg of anyone, the hero's own too, at the lens)
  const NLENS = norm('lens') as unknown as { share: number; way: number; seconds: number; nx: number; ny: number };
  let lensed: boolean[] = [], lensBy = '', lensMost = 0, lensLast: { share: number; by: string } | null = null;
  // (how tall the face of the shot's hero is in the frame, frame by frame: told with --crowd for the picker of lenses)
  let faceTall: number[] = [];
  const norms2: string[] = [];
  // who went through a cut and how fast before it: the pace is asked again a moment later (a step that starts anew)
  const strides: { id: string; shot: number; before: number; at0: Vec3; frame: number; after?: number }[] = [];
  let prevRoots = new Map<string, Vec3>(), speedWas = new Map<string, number>();
  const feet: PlanCheck['feet'] = [];
  const close = (si: number) => {
    if (si < 0) return;
    const at = (f: number) => (f / fps).toFixed(2);
    const q = longestRun(quiet);
    if (q && q.frames > PAUSE_S * fps && !accepted('pause', si + 1)) lines.push(`pause: план ${si + 1}, ${(q.frames / fps).toFixed(2)} с ничего не происходит (с ${at(q.from)} с плана)`);
    for (const [id, flags] of idle) {
      const r = longestRun(flags);
      if (r && r.frames > IDLE_S * fps && !accepted(`idle ${id}`, si + 1)) lines.push(`idle ${id}: план ${si + 1}, ${(r.frames / fps).toFixed(2)} с стоит в кадре без дела (с ${at(r.from)} с плана)`);
    }
    const hero = plan.shots[si]?.cam.on as string | undefined, h = longestRun(hidden);
    if (hero && h && h.frames > BLOCKED_S * fps && !accepted(`blocked ${hero}`, si + 1)) lines.push(`blocked ${hero}: план ${si + 1}, героя плана ${(h.frames / fps).toFixed(2)} с закрывает тело ${hiddenBy} (с ${at(h.from)} с плана): объектив за чужой спиной или в чужом теле`);
    const mk = longestRun(masked), cr = longestRun(cropped);
    if (hero && mk && mk.frames > NHAND.seconds * fps + 1e-6 && !accepted(`hand ${hero}`, si + 1)) norms2.push(`hand ${hero}: план ${si + 1}, лицо героя плана ${(mk.frames / fps).toFixed(2)} с закрыто до ${Math.round(maskedMost * 100)}% (${maskedBy}; с ${at(mk.from)} с плана), норма до ${Math.round(NHAND.share * 100)}%`);
    if (hero && cr && cr.frames > NHEAD.seconds * fps + 1e-6 && !accepted(`headroom ${hero}`, si + 1)) norms2.push(`headroom ${hero}: план ${si + 1}, глаза героя плана ${(cr.frames / fps).toFixed(2)} с за верхом кадра (с ${at(cr.from)} с плана): прыжок или поза выносят голову`);
    const vr = longestRun(veiled);
    if (hero && vr && vr.frames > NVEIL.seconds * fps + 1e-6 && !accepted(`veil ${hero}`, si + 1)) norms2.push(`veil ${hero}: план ${si + 1}, голова героя плана ${(vr.frames / fps).toFixed(2)} с за блоком (с ${at(vr.from)} с плана): объектив за столбом, стеной или деревом`);
    const lr = longestRun(lensed);
    if (hero && lr && lr.frames > NLENS.seconds * fps + 1e-6 && !accepted(`lens ${hero}`, si + 1)) norms2.push(`lens ${hero}: план ${si + 1}, ${lensBy} у объектива ${(lr.frames / fps).toFixed(2)} с закрывает до ${Math.round(lensMost * 100)}% кадра (с ${at(lr.from)} с плана), норма до ${Math.round(NLENS.share * 100)}%: руку ниже или в сторону, объектив дальше или с другой стороны`);
    const cw = longestRun(crowd);
    if (hero && cw && cw.frames > NCROWD.seconds * fps + 1e-6 && !accepted(`crowd ${hero}`, si + 1)) norms2.push(`crowd ${hero}: план ${si + 1}, тело ${crowdBy} у объектива ${(cw.frames / fps).toFixed(2)} с закрывает до ${Math.round(crowdMost * 100)}% кадра (с ${at(cw.from)} с плана), норма до ${Math.round(NCROWD.share * 100)}%: другой объектив (node series/tools/fix.mjs <сцена> --crowd подбирает его замером)`);
    if (hero) crowdShares.push(`crowd-share ${si + 1} ${hero} ${Math.round(crowdMost * 100)} ${crowdBy || '-'}`);
    if (hero) crowdShares.push(`lens-share ${si + 1} ${hero} ${Math.round(lensMost * 100)} ${lensBy || '-'}`);
    // (the middle one of the shot's frames, thousandths of the frame's height; 0: the face is never in the frame)
    if (hero) crowdShares.push(`hero-face ${si + 1} ${hero} ${faceTall.length ? Math.round([...faceTall].sort((p, q) => p - q)[Math.floor(faceTall.length / 2)] * 1000) : 0}`);
    const sc = longestRun(screened);
    if (hero && sc && sc.frames > NSCREEN.seconds * fps + 1e-6 && !accepted(`screen ${hero}`, si + 1)) norms2.push(`screen ${hero}: план ${si + 1}, глаза героя плана ${(sc.frames / fps).toFixed(2)} с за предметом места ${screenedBy} (с ${at(sc.from)} с плана): другой ракурс или предмет в сторону`);
    const fr = longestRun(fore);
    if (hero && fr && fr.frames > NFORE.seconds * fps + 1e-6 && !accepted(`fore ${hero}`, si + 1)) norms2.push(`fore ${hero}: план ${si + 1}, передний план ${(fr.frames / fps).toFixed(2)} с закрывает до ${Math.round(foreMost * 100)}% кадра (${foreBy}; с ${at(fr.from)} с плана): объектив за чужой спиной или за блоком`);
    for (const [id, x] of slid) {
      feet.push({ shot: si + 1, actor: id, slid: x.slid, way: x.way });
      if (x.slid > SLIDE_ALLOW && x.slid > SLIDE_SHARE * x.way && !accepted(`slide ${id}`, si + 1)) lines.push(`slide ${id}: план ${si + 1}, ступни проехали по земле ${x.slid.toFixed(2)} стада на ногу при пути тела ${x.way.toFixed(2)}`);
    }
    // the face from behind: the hero of the shot, the speakers in the frame (a declared shot from behind, the shoulder of
    // an over-the-shoulder shot and a hero framed by the waist or the legs do not count)
    const sh = plan.shots[si], cb = sh?.cam as { back?: boolean; over?: string } | undefined, framedOf = (id: string) => (sh?.actors[id] as { framed?: string } | undefined)?.framed;
    if (hero && sh && cb?.back !== true && !framedOf(hero)) {
      const counted = backs.filter((x): x is boolean => x !== null), nb = counted.filter(Boolean).length, run = longestRun(backs.map((x) => x === true));
      if (counted.length) {
        const fail = nb / counted.length > NBACK.share && (sh.dur < 2 * NBACK.seconds || (!!run && run.frames > NBACK.seconds * fps));
        if (!(plan.shots[si]?.cam as { action?: unknown } | undefined)?.action) heroBacks.push(fail);
        // (a piece of a run the stager cut, `cam.track`, may be from behind on purpose: the chase of the references)
        if (fail && !(plan.shots[si]?.cam as { action?: unknown } | undefined)?.action && !accepted(`back ${hero}`, si + 1)) norms2.push(`back ${hero}: план ${si + 1}, лицо героя плана не видно ${(nb / fps).toFixed(2)} с из ${(counted.length / fps).toFixed(2)} в кадре (с ${at(run?.from ?? 0)} с плана): объектив в спину`);
      }
    }
    if (sh && cb?.back !== true) for (const [key, flags] of speakerBacks) {
      const [who, li] = key.split('|'), counted = flags.filter((x): x is boolean => x !== null), nb = counted.filter(Boolean).length;
      if (who === hero || who === cb?.over || framedOf(who) || !counted.length) continue;
      if (nb / counted.length > NBACK.share && nb > NBACK.line * fps && !accepted(`back ${who}`, si + 1)) norms2.push(`back ${who}: план ${si + 1}, говорит «${(plan.lines ?? [])[Number(li)]?.text ?? ''}» в кадре и ${(nb / fps).toFixed(2)} с лица не видно`);
    }
    // the ways of the things of the shot that cannot be a throw (`flight`)
    {
      const sh2 = plan.shots[si], sat = sh2?.at ?? [0, 0, 0, 0], origin = mul([sat[0], sat[1] ?? 0, sat[2], 1, 0, 0, 0, 1, 0, 0, 0, 1] as CFrame, angles(0, rad(sat[3] ?? 0), 0));
      // (the release and the catch of a throw are not asked here: a ball of a game is hit in the air from shot to shot,
      // the ways of one throw lie in several shots)
      void origin;
      for (const why of flightIssues(((sh2?.props ?? []) as { kind: string; at: number[]; to?: number[]; tm?: number; dur?: number; arc?: number; ease?: string }[]), NFLIGHT as { air: number; hand: number; join: number }))
        if (!accepted(`flight ${why.split(':')[0]}`, si + 1)) norms2.push(`flight ${why.split(':')[0]}: план ${si + 1},${why.slice(why.indexOf(':') + 1)}`);
      for (const [kind, j] of flightJumps) if (!accepted(`flight ${kind}`, si + 1)) norms2.push(`flight ${kind}: план ${si + 1}, прыгает за кадр дальше ${NFLIGHT.jump} стада ${j.n} раз (с ${j.first.toFixed(2)} с плана)`);
    }
    // a talk up close shot over a shoulder (`shoulder`); who hides seen by another (`seek`)
    for (const [key, flags] of shoulders) {
      const [hero, by] = key.split('|'), r = longestRun(flags.map(Boolean));
      if (r && r.frames >= NSHOULDER.seconds * fps - 1e-6 && !accepted(`shoulder ${hero}`, si + 1)) norms2.push(`shoulder ${hero}: план ${si + 1}, с ${at(r.from)} по ${at(r.from + r.frames)} с голова ${by} стоит между объективом и героем плана (стоят ближе ${NSHOULDER.near} стада): объектив на другую сторону, шире или сбоку`);
    }
    for (const [key, flags] of seeks) {
      const [who, hider] = key.split('|'), r = longestRun(flags.map(Boolean));
      if (r && r.frames >= NSEEK.seconds * fps - 1e-6 && !accepted(`seek ${who}`, si + 1)) norms2.push(`seek ${who}: план ${si + 1}, с ${at(r.from)} по ${at(r.from + r.frames)} с смотрит на ${hider}, который прячется, и между ними нет преграды: прячущегося за укрытие или ищущего отвернуть`);
    }
    // a body on the surface of a water of the place (`water`)
    for (const [id, x] of wet) {
      const r = longestRun(x.flags.map(Boolean));
      if (r && r.frames >= NWATER.seconds * fps - 1e-6 && !accepted(`water ${id}`, si + 1)) norms2.push(`water ${id}: план ${si + 1}, с ${at(r.from)} по ${at(r.from + r.frames)} с на поверхности воды${x.name ? ` (${x.name})` : ''}: тело в воде ставится глубиной (четвёртое число place, от ${NWATER.deep} стада вниз), плывёт или входит в воду склейкой`);
    }
    // a body or a thing that hangs over what carries it (`float`)
    for (const [id, x] of floats) {
      const r = longestRun(x.flags.map(Boolean));
      // (a body the plan says is not on the ground in this shot, `ground <who>` with its reason, is not asked the same twice)
      if (r && r.frames >= NFLOAT.seconds * fps - 1e-6 && !accepted(`float ${id}`, si + 1) && (x.thing || !accepted(`ground ${id}`, si + 1))) lines.push(`float ${id}: план ${si + 1} с ${at(r.from)} по ${at(r.from + r.frames)} с (${x.thing ? 'ничего не касается' : `до ${x.most.toFixed(2)} стада над ${x.over}`})`);
    }
    // a head that shakes or snaps, a body that trembles or jumps (`jerk`)
    for (const [id, tr] of jerkTracks) {
      if (accepted(`jerk ${id}`, si + 1)) continue;
      const k = tr.k, base = { ratio: NJERK.ratio, eps: NJERK.eps * k, flips: NJERK.flips, window: Math.round(NJERK.window * fps) };
      const hj = jerkRuns(tr.head, { ...base, snap: NJERK.snap * k, swing: NJERK.swing * k, least: NJERK.seconds * fps });
      const rj = jerkRuns(tr.height, { ...base, snap: Infinity, swing: NJERK.rootSwing * k, least: NJERK.rootSeconds * fps, most: NJERK.hop * k }, 1);
      const mj = jerkRuns(tr.root, { ...base, snap: NJERK.move * k, swing: Infinity, least: Infinity });
      const ys = tr.yaw.map((y) => (y === null ? null : ([Math.cos((y * Math.PI) / 180), 0, Math.sin((y * Math.PI) / 180)] as Vec3)));
      const yj = jerkRuns(ys, { ...base, snap: 2 * Math.sin((NJERK.yaw * Math.PI) / 360), swing: Infinity, least: Infinity });
      const t = hj.tremors[0], r = rj.tremors[0];
      if (t) norms2.push(`jerk ${id}: план ${si + 1}, голова дрожит с ${at(t.from)} по ${at(t.from + t.frames)} с (${t.flips} разворотов за ${NJERK.window} с)`);
      if (r) norms2.push(`jerk ${id}: план ${si + 1}, тело дрожит вверх и вниз с ${at(r.from)} по ${at(r.from + r.frames)} с (${r.flips} разворотов за ${NJERK.window} с)`);
      const snap = (list: number[], what: string) => { const x = list.filter((j) => !tr.snapOk[j]); if (x.length) norms2.push(`jerk ${id}: план ${si + 1}, рывок ${what} за кадр на ${x.slice(0, 4).map((j) => at(j)).join(', ')} с${x.length > 4 ? ` (всего ${x.length})` : ''}`); };
      snap(hj.snaps, 'головы'); snap(mj.snaps, 'тела'); snap(yj.snaps, 'разворота тела');
    }
    // (the plan itself: lifts one after another, a body made to tremble)
    for (const [id, x] of Object.entries(plan.shots[si]?.actors ?? {})) {
      const lifts = ((x.act ?? []) as { t?: number; lift?: number }[]).filter((a) => a.lift && (a.t ?? 0) >= -1e-6 && (a.t ?? 0) < plan.shots[si].dur).map((a) => a.t ?? 0).sort((p, q) => p - q);
      for (let i = 0; i + NJERK.lifts - 1 < lifts.length; i++) if (lifts[i + NJERK.lifts - 1] - lifts[i] < 1 && !accepted(`jerk ${id}`, si + 1)) { norms2.push(`jerk ${id}: план ${si + 1}, ${NJERK.lifts} подъёма lift за 1 с с ${lifts[i].toFixed(2)} с плана: тело дрожит`); break; }
    }
    // the hero out of the frame, a thing that blinks (`lost`)
    const aw = longestRun(away), awn = away.filter(Boolean).length;
    if (hero && sh && cb?.back !== true && away.length && ((aw && aw.frames > NLOST.seconds * fps) || awn > NLOST.share * away.length) && !accepted(`lost ${hero}`, si + 1)) lines.push(`lost ${hero}: план ${si + 1}, герой плана вне кадра ${(awn / fps).toFixed(2)} с из ${(away.length / fps).toFixed(2)} (с ${at(aw?.from ?? 0)} с плана)`);
    for (const [kind, seen] of kindSeen) for (const b of blinks(seen, 2, Math.round(NLOST.blink * fps))) if (!accepted(`lost ${kind}`, si + 1)) lines.push(`lost ${kind}: план ${si + 1}, пропадает на ${(b.frames / fps).toFixed(2)} с и возвращается (с ${at(b.from)} с плана)`);
    {
      const byWho = new Map<string, { frame: number; by: number }[]>();
      for (const [key, track] of kneeTracks) { const who = key.split('|')[0], sp = kneeSpikes(track, NKNEE.deg); if (sp.length) byWho.set(who, [...(byWho.get(who) ?? []), ...sp]); }
      for (const [who, sp] of byWho) if (!accepted(`knee ${who}`, si + 1)) norms2.push(`knee ${who}: план ${si + 1}, колено дёргается на один кадр ${sp.length} раз, до ${Math.round(Math.max(...sp.map((x) => x.by)))}° (с ${at(Math.min(...sp.map((x) => x.frame)))} с плана), норма до ${NKNEE.deg}°`);
    }
    for (const [mob, track] of mobTracks) {
      const m = mobTrack(track);
      if (m.still && m.still.frames > NMOBSTILL.seconds * fps + 1e-6 && !accepted(`mobstill ${mob}`, si + 1)) norms2.push(`mobstill ${mob}: план ${si + 1}, существо в кадре ${(m.still.frames / fps).toFixed(2)} с без смены кадра модели и без движения (с ${at(m.still.from)} с плана), норма до ${NMOBSTILL.seconds} с: запись существа с frames и every или путь to`);
      if ((m.in.length || m.out.length) && !accepted(`mobpop ${mob}`, si + 1)) norms2.push(`mobpop ${mob}: план ${si + 1}, существо ${[...m.in.map((f) => `появляется внутри кадра на ${at(f)} с`), ...m.out.map((f) => `пропадает внутри кадра на ${at(f)} с`)].join(', ')} плана: вход и выход от края кадра, из-за блока или на склейке (запись существа до конца плана)`);
    }
    // (a miss of decision 53 the plan accepts by its name before the bar: `gaze MIKC`, `gaze MIKC@12`)
    // the lens jumps between two frames of the shot (a step over the norm and well over the steps beside it)
    {
      const jumps = lensJumps(camSteps, NCAM.ratio), on = plan.shots[si]?.cam.on;
      if (jumps.length && !accepted(`camera ${typeof on === 'string' ? on : ''}`.trim(), si + 1)) norms53.push(`camera: план ${si + 1}, объектив дёрнулся на ${jumps.slice(0, 4).map((k) => (k / fps).toFixed(2)).join(', ')} с плана${jumps.length > 4 ? ` (всего ${jumps.length})` : ''}: за кадр больше нормы (поворот ${NCAM.deg}°, сдвиг ${NCAM.move} расстояния, угол ${Math.round(NCAM.fov * 100)}%) и втрое больше соседних кадров`);
    }
    // a dig whose blade did not come to the ground in a stroke
    for (const d of digLows.values()) {
      const high = d.low.map((v, i) => ({ v, i })).filter((x) => x.v !== undefined && x.v > NDIG.above);
      if (high.length && !accepted(`dig ${d.id}`, si + 1)) norms53.push(`dig ${d.id}: план ${si + 1}, копает с ${d.t.toFixed(2)} с: в ${high.length} из ${d.low.filter((v) => v !== undefined).length} гребков лезвие не дошло до земли (гребок ${high[0].i + 1}: осталось ${high[0].v.toFixed(2)} стада): точка dig дальше, чем достаёт лопата, поставь её ближе или подойди`);
    }
    digLows = new Map();
    for (const [key, x] of flags53) { if (accepted(key.split('|')[0], si + 1)) continue; const r = longestRun(x.flags.map(Boolean)); if (r && r.frames > x.min * fps + 1e-6) norms53.push(x.text(r.frames / fps, r.from / fps)); }
    quiet = []; idle = new Map(); slid = new Map(); hidden = []; backs = []; speakerBacks = new Map(); away = []; kindSeen = new Map(); screened = []; screenedBy = ''; faceTall = []; mobTracks = new Map(); kneeTracks = new Map(); jerkTracks = new Map(); floats = new Map(); wet = new Map(); shoulders = new Map(); seeks = new Map(); flightWas = new Map(); flightJumps = new Map(); hiddenBy = ''; masked = []; maskedBy = ''; maskedMost = 0; cropped = []; flags53 = new Map(); camSteps = []; fore = []; foreBy = ''; foreMost = 0; foreLast = null; crowd = []; crowdBy = ''; crowdMost = 0; lensed = []; lensBy = ''; lensMost = 0; crowdLast = null; veiled = [];
  };
  // the standard (decision 38): how fast every body in sight goes, frame by frame of its shot; how large the hero is;
  // whether a face changes; how far a body walks
  const strideBy = new Map<string, Map<number, (StrideSample | null)[]>>();
  /** the frames of an actor in a shot where it listens or looks on (the rules idle, still and frozen do not ask it to move) */
  const calmBy = new Map<string, Map<number, boolean[]>>();
  const speeds = new Map<string, Map<number, (number | null)[]>>(), heads = new Map<number, number[]>(), faceTurns = new Set<number>(), walked = new Set<number>(), shotFrames = new Map<number, number>(), thingFrames = new Map<number, number>();
  const baseFace = (f: string) => f.replace(/\.(m[12]|blink)/g, '');
  // ---- the bodies in each other (`bodies`), a body that walks through a thing of the place (`through`), a hero gone
  // from a place the frame holds (`vanish`): the notes of the owner #309, #313, #308 and #311 of 26 Nov 2026
  const NBODIES = norm('bodies') as { seconds: number; depth: number; arm: number }, NTHROUGH = norm('through') as { seconds: number; depth: number; speed: number };
  const NVANISH = norm('vanish') as { shots: number; seconds: number; tall: number; near: number; speed: number; front: number; back: number; low: number };
  type Ghost = { id: string; body: SceneState['actors'][number]; shot: number; why: string };
  /** what the tool that puts a hero back needs of a line of `vanish` (printed with --vanish, a line `vanish-fix {json}`) */
  type VanishFix = { from: number; branch: 'stood' | 'stands'; body: SceneState['actors'][number]; tall: number };
  let meets = new Map<string, { flags: boolean[]; most: number; parts: string }>(), walksIn = new Map<string, { flags: boolean[]; most: number }>();
  let torsoWas = new Map<string, Vec3>(), thingAt = new Map<string, Vec3>(), ghosts: (Ghost & { flags: boolean[]; side?: string; tall?: number })[] = [], sampled: SceneState[] = [], sampledWas: SceneState[] = [];
  const lastSeen = new Map<string, Ghost & { still: boolean; seen: boolean }>(), vanished = new Set<string>(), inFromStart = new Set<string>();
  /** the scene of a film a shot belongs to (a film of scenes names them; a hero is not carried over their joint) */
  const sceneOf = (si: number) => ((plan as { _scenes?: { shot0: number; shot1: number }[] })._scenes ?? []).findIndex((x) => si + 1 >= x.shot0 && si + 1 <= x.shot1);
  const samePlace = (p: number, q: number) => sceneOf(p) === sceneOf(q) && JSON.stringify(plan.shots[p]?.at ?? null) === JSON.stringify(plan.shots[q]?.at ?? null) && !plan.shots.slice(p + 1, q + 1).some((x) => (x as { establish?: boolean }).establish);
  /** how far along a way a thing of the place of a state stands (the things that stop a look) */
  const thingsHit = (st: SceneState) => {
    const list = st.props.filter((q) => /^set\d/.test(q.id)).map((q) => thingOf(q)).filter((x): x is NonNullable<ReturnType<typeof thingOf>> => !!x);
    return (from: Vec3, to: Vec3): number | null => { let best: number | null = null; for (const x of list) { const d = solidOf(x.model).segment(from, to, x.at, x.k); if (d !== null && (best === null || d < best)) best = d; } return best; };
  };
  /** where in a frame the place of a body is, in the words of a line */
  const sideOf = (st: SceneState, body: SceneState['actors'][number]) => { const sp = body.parts?.Torso ? spotInFrame(st, position(body.parts.Torso), W / H) : null; return !sp ? '' : sp.x < -0.33 ? 'слева' : sp.x > 0.33 ? 'справа' : 'в середине'; };
  /** where a body stands on the ground, in the words of a line (the animator puts the hero back there) */
  const groundOf = (body: SceneState['actors'][number]) => { const p = position(body.root); return `у точки ${p[0].toFixed(1)} ${p[2].toFixed(1)}`; };
  /** are two names of the cast one hero in two costumes: the colour of their words is one and their roles differ (JJ and
   *  JJ in pyjamas; two bandits of one role and one colour are two bodies) */
  const sameHero = (p: string, q: string) => { const sp = (plan as { speakers?: Record<string, { color?: string }> }).speakers ?? {}; return p !== q && !!sp[p]?.color && sp[p]?.color === sp[q]?.color && plan.cast[p]?.role !== plan.cast[q]?.role; };
  /** does the lens of a state see a point: in the frame (a tenth over its edge counts: a part is wider than its middle), no
   *  block and no thing of the place before it */
  const meetSeen = (st: SceneState, p: Vec3) => {
    const sp = spotInFrame(st, p, W / H), eye = position(st.camera.cf), len = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
    if (!sp || Math.abs(sp.x) > 1.1 || Math.abs(sp.y) > 1.1) return false;
    const wall = solids ? solids.segment(eye, p, STOPS_SIGHT) : null, thing = thingsHit(st)(eye, p);
    return !(wall !== null && wall < len - 0.3) && !(thing !== null && thing < len - 0.3);
  };
  /** how tall a body is in a frame, a share of the frame's height */
  const tallOf = (st: SceneState, body: SceneState['actors'][number]) => { const sp = body.parts?.Torso ? spotInFrame(st, position(body.parts.Torso), W / H) : null; return sp ? 5 * body.scale * sp.tall : 0; };
  /** does the plan put a hero under the ground (under water, in a hole): hidden by the plan, nobody misses it */
  const lowBy = (si: number, id: string) => (((plan.shots[si]?.actors[id] as { place?: number[] } | undefined)?.place?.[3]) ?? 0) <= NVANISH.low;
  const vanishLine = (id: string, shot: number, text: string, fix?: VanishFix) => {
    if (vanished.has(`${id}|${shot}`) || accepted(`vanish ${id}`, shot)) return;
    vanished.add(`${id}|${shot}`);
    norms2.push(`vanish ${id}: план ${shot}, ${text}`);
    if (fix && a.includes('--vanish')) { const r = fix.body.root, p = position(r); console.log(`vanish-fix ${JSON.stringify({ id, shot, from: fix.from, branch: fix.branch, at: p.map((v) => Math.round(v * 100) / 100), yaw: Math.round((Math.atan2(r[5], r[11]) * 1800) / Math.PI) / 10, tall: Math.round(fix.tall * 100) / 100, posture: postureOf(fix.body as never), v: 2 })}`); }
  };
  const closeBodies = (si: number) => {
    if (si < 0) return;
    const at = (f: number) => (f / fps).toFixed(2);
    for (const [pair, x] of meets) {
      const r = longestRun(x.flags), ids = pair.split('|');
      if (r && r.frames > NBODIES.seconds * fps + 1e-6 && !accepted(`bodies ${ids[0]}+${ids[1]}`, si + 1) && !accepted(`bodies ${ids[1]}+${ids[0]}`, si + 1)) norms2.push(`bodies ${ids[0]}+${ids[1]}: план ${si + 1}, тела друг в друге ${at(r.frames)} с (${x.parts}, до ${x.most.toFixed(2)} стада; с ${at(r.from)} с плана): расставь героев шире`);
    }
    for (const [key, x] of walksIn) {
      const r = longestRun(x.flags), [id, kind] = key.split('|');
      if (r && r.frames > NTHROUGH.seconds * fps + 1e-6 && !accepted(`through ${id}`, si + 1)) norms2.push(`through ${id}: план ${si + 1}, идёт сквозь предмет ${kind} ${at(r.frames)} с (торс или голова в нём до ${x.most.toFixed(2)} стада; с ${at(r.from)} с плана): путь героя обходит предмет`);
    }
    for (const g of ghosts) {
      const r = longestRun(g.flags);
      if (r && r.frames * 2 > NVANISH.seconds * fps + 1e-6) vanishLine(g.id, si + 1, `героя нет в плане, а место, где он ${g.why}, в кадре ${g.side} ${at(g.flags.filter(Boolean).length * 2)} с (с ${at(r.from * 2)} с плана): поставь героя в план или смени ракурс`, { from: g.shot + 1, branch: 'stood', body: g.body, tall: g.tall ?? 0 });
    }
    meets = new Map(); walksIn = new Map(); ghosts = []; sampledWas = sampled; sampled = [];
  };
  let prevShot = -1, prevRaw: SceneState | null = null, prev: SceneState | null = null;
  const headDump: string[] | null = process.env.SANCHO_HEAD_DUMP ? [] : null;
  for (let i = f0; i < f1; i++) {
    // (the state the render draws: the arms out of the torso carry what they hold, then the palm and what is worn)
    const time = i / fps, raw = framed(lensHold(carried(grounded(evaluate(ctx, time), time), time), time), time), s = lit(worn(faced(held(carried(armsOutOfTorso(gazed(alive(raw, time), time), halfOf, heldAt(time)), time), time), time), time), time);
    const si = shotIndexAt(resolved.shots, time), shot = plan.shots[si], cut = si !== prevShot;
    // (SANCHO_HEAD_DUMP=FILE: the yaw of every head and torso a frame, to find a head that jumps between frames)
    if (headDump) for (const a of s.actors) { const H = a.parts?.Head, T = a.parts?.Torso; if (a.visible && H && T) { const lh = lookVector(H), lt = lookVector(T); headDump.push(`${si + 1}	${time.toFixed(3)}	${a.id}	${(Math.atan2(lh[0], lh[2]) * 180 / Math.PI).toFixed(1)}	${(Math.atan2(lt[0], lt[2]) * 180 / Math.PI).toFixed(1)}	${T[7].toFixed(2)}`); } }
    if (cut) {
      // two shots in a row on one hero framed nearly the same: the lens relative to the hero's head
      const on0 = plan.shots[prevShot]?.cam.on, on1 = shot.cam.on, h0 = prev?.actors.find((x) => x.id === on0)?.parts?.Head, h1 = s.actors.find((x) => x.id === on1)?.parts?.Head;
      if (prev && si === prevShot + 1 && typeof on1 === 'string' && on0 === on1 && h0 && h1) {
        const e0 = position(prev.camera.cf), e1 = position(s.camera.cf), r0 = [e0[0] - h0[0], e0[1] - h0[1], e0[2] - h0[2]], r1 = [e1[0] - h1[0], e1[1] - h1[1], e1[2] - h1[2]];
        const st = lensStep(prev.camera, s.camera, null);
        if (Math.hypot(r1[0] - r0[0], r1[1] - r0[1], r1[2] - r0[2]) < NCAM.near && st.deg < NCAM.turn && st.fov < NCAM.fovCut && !accepted(`camera ${on1}`, si + 1)) norms2.push(`camera ${on1}: план ${si + 1}, склейка с планом ${si} почти той же камерой (глаз ближе ${NCAM.near} стада, поворот ${st.deg.toFixed(0)}°): скачок на месте`);
      }
      close(prevShot); prevRaw = prev = null;
    }

    if (cut) { closeBodies(prevShot); inFromStart.clear(); }
    {
      const posed = s.actors.filter((x) => x.visible && x.parts?.Torso), here = shot.actors as unknown as Record<string, { act?: { t?: number; walk?: unknown; enter?: unknown; move?: unknown }[] }>, shotF0 = Math.round(starts[si] * fps);
      const run = <T extends { flags: boolean[] }>(bag: Map<string, T>, key: string, fresh: () => T): T => { let x = bag.get(key); if (!x) { x = fresh(); bag.set(key, x); } while (x.flags.length < i - shotF0) x.flags.push(false); return x; };
      // (a body in a body: the trunks by the rule's depth, an arm in a body by its own)
      for (let p = 0; p < posed.length; p++) for (let q = p + 1; q < posed.length; q++) {
        const hp = halfOf(posed[p].id), hq = halfOf(posed[q].id);
        if (!hp || !hq) continue;
        // (told where the lens sees the parts meet: the point in the frame, with a free way to it past the blocks, the
        // things of the place and the bodies. Arms inside a heap of sand, legs out of a close frame and arms between two
        // bodies behind one of them are in each other unseen)
        const m = bodiesMeet(posed[p] as never, posed[q] as never, hp, hq).find((x) => x.depth > (x.arm ? NBODIES.arm : NBODIES.depth) && meetSeen(s, x.at) && !hiddenByBody(s, halfOf, x.at, [{ id: posed[p].id, part: x.a }, { id: posed[q].id, part: x.b }]));
        if (!m) continue;
        const x = run(meets, `${posed[p].id}|${posed[q].id}`, () => ({ flags: [], most: 0, parts: '' }));
        x.flags.push(true);
        if (m.depth > x.most) { x.most = m.depth; x.parts = `${m.a} ${posed[p].id} в ${m.b} ${posed[q].id}`; }
      }
      // (a body that goes while its trunk is in a thing of the place: it walks through the thing)
      const torsoNow = new Map<string, Vec3>(posed.map((a) => [a.id, position(a.parts!.Torso!)])), thingNow = new Map<string, Vec3>();
      for (const q of s.props) {
        if (!/^set\d/.test(q.id)) continue;
        const th = thingOf(q);
        if (!th || 2 * Math.max(...th.box.half) < 0.6) continue;
        const c = position(th.box.cf), fresh = cut || !thingAt.has(q.id), cw = fresh ? undefined : thingAt.get(q.id), r = Math.hypot(...th.box.half);
        thingNow.set(q.id, c);
        for (const a of posed) {
          const tp = torsoNow.get(a.id)!, was = cut ? undefined : torsoWas.get(a.id), half = halfOf(a.id), key = `${a.id}|${q.id}`;
          if (!half || Math.hypot(tp[0] - c[0], tp[1] - c[1], tp[2] - c[2]) > r + 4 * a.scale) continue;
          let deep = 0;
          for (const { part, box } of bodyBoxes(a as never, half)) if (part === 'Torso' || part === 'Head') deep = Math.max(deep, solidOf(th.model).depth(box, th.at, th.k));
          // (who is in the thing from its first frame of the shot is in it by the plan: buried in sand, in a boat, in a bed;
          // it may leave it. The rule is for a body that walks into a thing)
          if (fresh || !was) { if (deep > NTHROUGH.depth) inFromStart.add(key); continue; }
          if (deep <= NTHROUGH.depth || inFromStart.has(key)) continue;
          // (the body itself goes and the thing stands: a thing that moves is carried, worn, pushed or thrown, and who
          // the plan puts at a height or lifts stands on the thing or in a hole on purpose: a heap of a digging contest)
          const rec = here[a.id] as { place?: number[]; act?: { lift?: number }[] } | undefined;
          if (Math.hypot(tp[0] - was[0], tp[2] - was[2]) * fps < NTHROUGH.speed || !cw || Math.hypot(c[0] - cw[0], c[1] - cw[1], c[2] - cw[2]) * fps > 0.1) continue;
          if ((rec?.place?.[3] ?? 0) !== 0 || (rec?.act ?? []).some((x) => x.lift)) continue;
          const x = run(walksIn, `${a.id}|${th.kind}`, () => ({ flags: [], most: 0 }));
          x.flags.push(true);
          x.most = Math.max(x.most, deep);
        }
      }
      // (a hero gone from a place the frame holds: who stood in sight at the end of a shot of this place and is in none
      // since; who stands in this shot from its start and was not in the one before, whose frames held its place)
      if (cut) {
        ghosts = [...lastSeen.values()].filter((g) => !here[g.id] && !Object.keys(here).some((x) => sameHero(x, g.id)) && !lowBy(g.shot, g.id) && g.still && g.seen && si > g.shot && si - g.shot <= NVANISH.shots && samePlace(g.shot, si)).map((g) => ({ id: g.id, body: g.body, shot: g.shot, why: `стоял в конце плана ${g.shot + 1} (${groundOf(g.body)})`, flags: [] }));
        if (prevShot >= 0 && si === prevShot + 1 && samePlace(prevShot, si) && sampledWas.length) for (const a of posed) {
          const goes = (here[a.id]?.act ?? []).some((x) => (x.walk || x.enter || x.move) && (x.t ?? 0) <= 0.3);
          // (who was last seen at another place, or never in this scene, came here between the shots: an entrance, a
          // hero out of hiding. Only who stood at this very place before the gap is missed in it)
          const before = lastSeen.get(a.id), pb = before ? position(before.body.root) : null, pn = position(a.root);
          if (!before || !pb || !samePlace(before.shot, si) || Math.hypot(pb[0] - pn[0], pb[1] - pn[1], pb[2] - pn[2]) > NVANISH.back || lowBy(si, a.id)) continue;
          if (!here[a.id] || plan.shots[prevShot].actors[a.id] || Object.keys(plan.shots[prevShot].actors).some((x) => sameHero(x, a.id)) || goes || (solids && sightOf(solids, s, a as never, W / H) !== 'seen') || !inFrame(s, a as never, W / H).length) continue;
          const onWas = plan.shots[prevShot].cam.on, held = sampledWas.filter((st) => ghostSeen(solids, st, a as never, halfOf, W / H, NVANISH, thingsHit(st), typeof onWas === 'string' ? onWas : undefined)), n = held.length;
          if (n * 2 > NVANISH.seconds * fps + 1e-6) vanishLine(a.id, si, `героя нет в плане, а в плане ${si + 1} он с первого кадра стоит на месте (${groundOf(a)}), которое было в кадре ${sideOf(held[0], a)} ${(n * 2 / fps).toFixed(2)} с: поставь героя в план или смени ракурс`, { from: si + 1, branch: 'stands', body: a, tall: tallOf(held[0], a) });
        }
      }
      if ((i - shotF0) % 2 === 0) {
        sampled.push(s);
        if (ghosts.length) { const hit = thingsHit(s); for (const g of ghosts) { const seen = ghostSeen(solids, s, g.body as never, halfOf, W / H, NVANISH, hit, typeof shot.cam.on === 'string' ? shot.cam.on : undefined); g.flags.push(seen); if (seen && !g.side) { g.side = sideOf(s, g.body); g.tall = tallOf(s, g.body); } } }
      }
      if (i + 1 >= f1 || shotIndexAt(resolved.shots, (i + 1) / fps) !== si) for (const a of posed) {
        // (a hero the tool vanish-fix put back stands in for itself: the shots after are counted from where the plan
        // itself last had it, or the stand-in would be carried down the whole scene)
        if ((here[a.id] as { auto?: unknown } | undefined)?.auto === 'vanish') continue;
        const was = cut ? undefined : torsoWas.get(a.id), tp = torsoNow.get(a.id)!;
        // (a way the plan goes on with past the cut, a climb in steps, a walk: the hero is on it, not standing)
        const onWay = ((here[a.id]?.act ?? []) as { t?: number; dur?: number; walk?: unknown; enter?: unknown; move?: unknown; lift?: number }[]).some((x) => (x.walk || x.enter || x.move || x.lift) && (x.t ?? 0) + (x.dur ?? 0) > shot.dur - 0.05);
        lastSeen.set(a.id, { id: a.id, body: a, shot: si, why: '', still: !onWay && !!was && Math.hypot(tp[0] - was[0], tp[1] - was[1], tp[2] - was[2]) * fps < NVANISH.speed, seen: inFrame(s, a as never, W / H).length > 0 && (!solids || sightOf(solids, s, a as never, W / H) === 'seen') });
      }
      torsoWas = torsoNow; thingAt = thingNow;
    }
    // The page that draws names `ground <actor>` by this very measure and stops the render. The check used to forgive
    // who lies or sits with the lowest point of the body on a block that carries; the page does not, so a plan passed
    // the check and its render stopped (26 Nov 2026, episode 1 s21b: JJ ran lying, piece 7 of the draft fell on its
    // frame 430 after six minutes; the same plan checked without the pardon names `ground JJ` in its shot 7). The page
    // lets a gap through by its name alone (pageAccept): where the plan accepts `ground <actor>` in any shot the render
    // goes on, and the pardon stays (a strict check named three such shots of the beach that draw without a stop: a
    // false alarm). Where it accepts none, the check says what the page will say: fix the pose or accept
    // `ground <actor>@<shot>`.
    for (const id of standsOnNothing(ground, s.actors as never)) {
      if (pageAccept.includes(`ground ${id}`)) {
        // who sits or lies has its limbs along the ground: the measure by the lowest part's middle (made for a standing
        // body) misses by a hair. The lowest point of the body itself on a block that carries is ground enough
        const a = s.actors.find((x) => x.id === id)!, half = a.parts ? halfOf(id) : undefined;
        let low: Vec3 | null = null;
        if (solids && half) for (const { box } of bodyBoxes(a, half)) {
          const c = box.cf, y = c[1] - Math.abs(c[6]) * box.half[0] - Math.abs(c[7]) * box.half[1] - Math.abs(c[8]) * box.half[2];
          if (!low || y < low[1]) low = [c[0], y, c[2]];
        }
        const top = low ? solids!.floor([low[0], low[1] + 0.3, low[2]], 0.6, 1.5) : null;
        if (low && top !== null && Math.abs(low[1] - top) < 0.45) continue;
      }
      note(`ground ${id}`, time);
    }
    for (const a of s.actors) {
      if (!a.visible) continue;
      const m = /^(.*?)(\.m[12])?$/.exec(a.face)!;
      const name = (a.eyes ?? 0) >= 0.5 && facesOf(a.character).has(`${m[1]}.blink${m[2] ?? ''}`) ? `${m[1]}.blink${m[2] ?? ''}` : a.face;
      if (!facesOf(a.character).has(name)) note(`face ${a.character}/${name}`, time);
    }
    for (const p of s.props) {
      if (!p.visible || !p.asset.startsWith('wh:')) continue;
      const kind = p.asset.slice(3);
      if (!hasProp.has(kind)) hasProp.set(kind, fs.existsSync(path.join(library, 'props', `${kind}.json`)));
      if (!hasProp.get(kind)) note(`prop ${p.asset}`, time);
    }
    if (solids) {
      // a body in a block: every part deeper in it than a brush
      for (const a of s.actors) {
        const half = a.visible && a.parts ? halfOf(a.id) : undefined;
        if (!half) continue;
        // (a part in the water the plan names is wading, not in a wall: the engine draws water as solid blocks; videos
        // 9 and 10, a hero waist-deep in the river, 1 Dec 2026)
        const hits = bodyHits(solids, a, half, WALL_ALLOW).filter((h) => !(plan.water ?? []).some((w) => { const [x0, z0, x1, z1] = w.area; return h.at[0] >= Math.min(x0, x1) && h.at[0] <= Math.max(x0, x1) && h.at[2] >= Math.min(z0, z1) && h.at[2] <= Math.max(z0, z1) && h.at[1] <= (w.top ?? 0) + 0.1; }));
        if (hits.length) note(`wall ${a.id}`, time, (last) => {
          // the parts, the deepest of them and where its block stands (studs of the world)
          const was = /^(.*), до ([\d.]+) стада у блока (.*)$/.exec(last ?? ''), parts = new Set([...(was ? was[1].split(', ') : []), ...hits.map((h) => h.part)]);
          const top = hits.reduce((x, h) => (h.depth > x.depth ? h : x)), deeper = !was || top.depth > Number(was[2]);
          return `${[...parts].join(', ')}, до ${(deeper ? top.depth : Number(was![2])).toFixed(2)} стада у блока ${deeper ? top.at.map((v) => v.toFixed(1)).join(' ') : was![3]}`;
        });
      }
      for (const issue of lensIssues(solids, s, W / H, shot.cam.on as string | undefined)) note(issue, time);
    }
    {
      // ---- decision 53. The things of the place: a body goes through none of them (a door, a shutter, a hatch, a
      // curtain), a thing that moves goes into no block of the world, the lens stands in none (a black frame)
      const sampled = (i - f0) % 2 === 0 || cut;
      if (cut) { gripLast.clear(); floatLast.clear(); }
      const k53 = quiet.length, eye = position(s.camera.cf), heroId = typeof shot.cam.on === 'string' ? shot.cam.on : undefined;
      const things = s.props.filter((q) => /^set\d/.test(q.id)).map((q) => ({ id: q.id, cf: q.cf, t: thingOf(q) })).filter((x): x is { id: string; cf: CFrame; t: NonNullable<ReturnType<typeof thingOf>> } => !!x.t && 2 * Math.max(...x.t.box.half) >= 0.6);
      const thingsNow = new Map<string, CFrame>();
      for (const th of things) {
        thingsNow.set(th.id, th.cf);
        const was = cut ? undefined : thingsWas.get(th.id), moves = !!was && th.cf.some((v, j) => Math.abs(v - was[j]) > 1e-3);
        const solid = solidOf(th.t.model), r = Math.hypot(...th.t.box.half), c = position(th.t.box.cf);
        if (moves && solids) { const d = solids.depth(th.t.box, STOPS_BODY); if (d > WALL_ALLOW) note(`wall ${th.t.kind}`, time, deepest(`движется сквозь блок у ${(solids.where ?? c).map((v) => v.toFixed(1)).join(' ')}`, d), foundThings); }
        if (Math.hypot(eye[0] - c[0], eye[1] - c[1], eye[2] - c[2]) < r + 0.3 && (solid.depth({ cf: at(eye), half: [0.2, 0.2, 0.2] }, th.t.at, th.t.k) > 0 || solid.inside(eye, th.t.at, th.t.k))) note('lens в предмете', time, () => th.t.kind, foundThings);
        // (a thing thrown from a hand into a hand, ADR 0018, is in those hands before and after its flight: the bodies
        // of the thrower and the catcher are not walls it went through)
        const rec = ((shot.props ?? []) as { from?: string; into?: string }[])[Number(/^set(\d+)/.exec(th.id)?.[1] ?? 0) - 1];
        const hands = new Set([rec?.from, rec?.into].filter((x): x is string => typeof x === 'string').map((x) => x.split('.')[0]));
        for (const a of s.actors) {
          const half = a.visible && a.parts ? halfOf(a.id) : undefined, tp = a.parts?.Torso;
          if (!half || !tp || hands.has(a.id) || Math.hypot(tp[0] - c[0], tp[1] - c[1], tp[2] - c[2]) > r + 4 * a.scale) continue;
          let deep = 0;
          for (const { box } of bodyBoxes(a, half)) deep = Math.max(deep, solid.depth(box, th.t.at, th.t.k));
          if (deep > WALL_ALLOW) note(`wall ${a.id}`, time, deepest(`в предмете ${th.t.kind}`, deep), foundThings);
          // a hand on a thing of the place that moves (a door pushed, a coffin moved): a touch of the interaction (a
          // hand that rests on a table is not)
          if (moves) for (const side of ['Right', 'Left'] as const) { const fist = fistBox(a, half, side); if (fist && solid.depth({ cf: fist.cf, half: [fist.half[0] + 0.12, fist.half[1] + 0.12, fist.half[2] + 0.12] }, th.t.at, th.t.k) > 0) touching.add(`${si}|${a.id}|${th.t.kind}`); }
        }
      }
      thingsWas = thingsNow;
      // ---- `shoulder`: a head between the lens and the head of the hero of the shot, the two standing close
      {
        const heads = s.actors.filter((x) => x.visible && x.parts?.Head && shot.actors[x.id]).map((x) => ({ id: x.id, head: position(x.parts!.Head!) as [number, number, number] }));
        const hero = heroId ? heads.find((x) => x.id === heroId) : undefined;
        if (hero) {
          const by = overShoulder(eye as [number, number, number], hero.head, heads.filter((x) => x !== hero), NSHOULDER);
          for (const [key, flags] of shoulders) if (flags[k53] === undefined) flags[k53] = false;
          if (by) { const key = `${hero.id}|${by}`, flags = shoulders.get(key) ?? []; flags[k53] = true; shoulders.set(key, flags); }
        }
        // ---- `seek`: who hides (its pose says so) is seen by another body that looks its way with nothing between
        const hiders = heads.filter((x) => HIDE_POSE.test(planPoseAt(shot.actors[x.id], time - starts[si]).name));
        if (hiders.length && solids) {
          for (const [key, flags] of seeks) if (flags[k53] === undefined) flags[k53] = false;
          for (const h of hiders) for (const o of s.actors) {
            if (!o.visible || !o.parts?.Head || o.id === h.id || !shot.actors[o.id] || hiders.some((x) => x.id === o.id)) continue;
            const from = position(o.parts.Head) as [number, number, number], look = lookVector(o.parts.Head) as [number, number, number];
            if (seesHead(from, look, h.head, (p, q) => solids.segment(p as Vec3, q as Vec3, STOPS_SIGHT), NSEEK)) { const key = `${o.id}|${h.id}`, flags = seeks.get(key) ?? []; flags[k53] = true; seeks.set(key, flags); }
          }
        }
      }
      // ---- `water`: a body on the surface of a water the plan names (not who is carried, not who is lifted by the plan)
      if (waters.length) {
        const held = new Set(Object.values(shot.actors).flatMap((x) => ((x as { holds?: string[] }).holds ?? [])));
        const on = new Map(onWater(waters, s.actors as never, NWATER).filter((x) => !held.has(x.id)).map((x) => [x.id, x.water.name ?? '']));
        for (const a of s.actors) {
          let x = wet.get(a.id);
          if (!x) { if (!on.has(a.id)) continue; x = { flags: [], name: on.get(a.id)! }; wet.set(a.id, x); }
          x.flags[k53] = on.has(a.id);
        }
      }
      // ---- `float`: a body over what carries it (blocks, the things of the place, the tops of other bodies), by how it
      // rests; a thing of the place that stands and touches nothing
      if (solids) {
        const bodyBoxesAll = s.actors.filter((x) => x.visible && x.parts).flatMap((x) => { const h = halfOf(x.id); return h ? bodyBoxes(x, h).map((b) => ({ id: x.id, box: b.box })) : []; });
        const carried = new Set(Object.values(shot.actors).flatMap((x) => ((x as { holds?: string[] }).holds ?? [])));
        for (const a of s.actors) {
          const spec = shot.actors[a.id], half = a.visible && a.parts ? halfOf(a.id) : undefined;
          if (!spec || !half || carried.has(a.id)) continue;
          const u = time - starts[si], k = a.scale, acts = (spec.act ?? []) as (ActSpec & { lift?: number; dur?: number; do?: string; cycle?: string; cdur?: number; walk?: unknown; run?: boolean; grow?: unknown })[];
          // (a flight the plan asks for: a lift, a knock, a pose over the floor, a grow)
          const flies = acts.some((x) => ((x.lift ?? 0) >= NFLOAT.lift && u >= (x.t ?? 0) && u <= (x.t ?? 0) + (x.dur ?? 0.22) + 0.1) || (x.do === 'knocked' && u >= (x.t ?? 0) && u <= (x.t ?? 0) + 0.75) || (x.grow !== undefined && Math.abs(u - (x.t ?? 0)) < 0.5))
            || ((poses[planPoseAt(spec, u).name] as { drop?: number } | undefined)?.drop ?? 0) < 0;
          // (a body whose pose in this shot is a hover: float_hover, fly_*, the sister over the beach)
          const hovers = [spec.pose, ...acts.map((x) => (x as { pose?: string }).pose)].some((n) => typeof n === 'string' && HOVER_POSE.test(n));
          if (flies || hovers) { floatFlag(a.id, k53, false, 0, '', false); continue; }
          // (a run: the cycle, or a walk with the gait run, as the core marks one; a small hop of the plan leaves the ground too)
          const runs = acts.some((x) => (x.cycle === 'run' && u >= (x.t ?? 0) && u < (x.t ?? 0) + (x.cdur ?? 99)) || (x.walk !== undefined && (x.run === true || (x as { gait?: string }).gait === 'run') && u >= (x.t ?? 0) - 0.05 && u <= (x.t ?? 0) + (x.dur ?? 99) + 0.1)
            || ((x.lift ?? 0) > 0 && u >= (x.t ?? 0) && u <= (x.t ?? 0) + (x.dur ?? 0.22) + 0.1));
          // (a body on its way from one pose to another, lying down or getting up, swings its legs through the air)
          if (planPoseAt(spec, u).blending) { floatFlag(a.id, k53, false, 0, '', false); continue; }
          const posture = postureOf(a as never), own = new Set([a.id]);
          // (measured every second frame, the frame between takes it: a float lasts 0.2 s at least)
          if (!sampled && floatLast.has(a.id)) { const x = floatLast.get(a.id)!; floatFlag(a.id, k53, x.on, x.gap, x.over, false); continue; }
          const g = supportGap(restPoints(a as never, half, posture), (p) => {
            let y: number | null = solids.floor([p[0], p[1] + 0.3, p[2]], 0.6, 4), what = 'блоком';
            for (const th of things) { const c = position(th.t.box.cf); if (Math.hypot(p[0] - c[0], p[2] - c[2]) > Math.hypot(...th.t.box.half) || p[1] + 0.6 < c[1] - Math.hypot(...th.t.box.half)) continue; const d = solidOf(th.t.model).segment([p[0], p[1] + 0.6, p[2]], [p[0], p[1] - 4, p[2]], th.t.at, th.t.k, STOPS_BODY); if (d !== null && (y === null || p[1] + 0.6 - d > y)) { y = p[1] + 0.6 - d; what = th.t.kind; } }
            for (const b of bodyBoxesAll) { if (own.has(b.id)) continue; const t = boxTopUnder(p, b.box); if (t !== null && (y === null || t > y)) { y = t; what = b.id; } }
            return y === null ? null : { y, what };
          });
          const limit = (posture === 'lie' ? NFLOAT.lie : runs ? NFLOAT.run : NFLOAT.gap) * k;
          floatFlag(a.id, k53, !!g && g.gap > limit, g?.gap ?? 0, g?.over ?? '', false);
          floatLast.set(a.id, { on: !!g && g.gap > limit, gap: g?.gap ?? 0, over: g?.over ?? '' });
        }
        // a thing of the place that stands still and touches nothing: no block, no other thing, no body
        const heldOrWorn = (q: { id: string }) => !/^set\d/.test(q.id);
        for (const th of things) {
          const was = cut ? undefined : thingsWasFloat.get(th.id), moves = !was || th.cf.some((v, j) => Math.abs(v - was[j]) > 1e-3);
          if (heldOrWorn(th) || moves || (ctx.whProps?.[th.t.kind] as { flies?: boolean } | undefined)?.flies || FLYERS.test(th.t.kind)) { floatFlag(th.t.kind, k53, false, 0, '', true); continue; }
          // (the room of 0.1 and a hair: a thing the stage put 0.1 over its table touches it)
          if (!sampled && floatLast.has(th.id)) { floatFlag(th.t.kind, k53, floatLast.get(th.id)!.on, 0, '', true); continue; }
          const touches = thingTouches(th.t.box, { blocks: (g) => solids.depth(g, STOPS_BODY), bodies: bodyBoxesAll.map((b) => b.box), others: things.filter((o) => o.id !== th.id).map((o) => ({ box: o.t.box, depth: (g: Obb) => solidOf(o.t.model).depth(g, o.t.at, o.t.k) })) });
          floatFlag(th.t.kind, k53, !touches, 0, '', true);
          floatLast.set(th.id, { on: !touches, gap: 0, over: '' });
        }
        thingsWasFloat = new Map(things.map((th) => [th.id, th.cf]));
        // a thing that jumps over a stud between two frames of a shot (`flight`)
        const now = new Map(s.props.filter((q) => q.visible && /^set\d/.test(q.id)).map((q) => [q.id, position(q.cf)] as const));
        if (!cut) for (const [id, p] of now) { const w = flightWas.get(id), kind = id.replace(/^set\d+/, ''); if (w && Math.hypot(p[0] - w[0], p[1] - w[1], p[2] - w[2]) > NFLIGHT.jump) { const j = flightJumps.get(kind) ?? { n: 0, first: time - starts[si] }; j.n++; flightJumps.set(kind, j); } }
        flightWas = now;
      }
      // a frame all filled by a wall or a thing pressed to the lens (a black frame, the back of a mirror at 9:16)
      const nearThings = things.filter((th) => { const c = position(th.t.box.cf); return Math.hypot(eye[0] - c[0], eye[1] - c[1], eye[2] - c[2]) < Math.hypot(...th.t.box.half) + 6; });
      // (a wall the lens stands inside is not seen from the front: its faces are drawn one way, that is the gap `lens`)
      const fill = frameFilled(s, W / H, (from, to) => {
        let best: number | null = null;
        const take = (d: number | null) => { if (d !== null && d > 0.1 && (best === null || d < best)) best = d; };
        if (solids) take(solids.segment(from, to, STOPS_SIGHT));
        for (const th of nearThings) take(solidOf(th.t.model).segment(from, to, th.t.at, th.t.k));
        return best;
      });
      if (fill >= N53.empty.share - 1e-9) black.push({ shot: si + 1, t: time, why: `кадр закрыт стеной или предметом вплотную (${Math.round(fill * 100)}% лучей)` });
      // the hands of the heroes on each other
      for (const t of handTouches(s.actors as never, halfOf)) touching.add(`${si}|${t.who}|${t.to}|body`);
      // (a touch is one when it lasts a fifth of a second: a hand that brushes past is not)
      const held53 = new Map<string, number>();
      for (const key of touching) { const n = (touchingWas.get(key) ?? 0) + 1; held53.set(key, n); if (n === Math.round(0.2 * fps)) { if (key.endsWith('|body')) touches.bodies++; else touches.things++; } }
      touchingWas = held53; touching = new Set();
      // the mouth of who speaks: the picture of its face on every frame of the line where the face is seen
      for (const [li, l] of (plan.lines ?? []).entries()) {
        const d = lineDur(l);
        if (time < l.t - 1e-6 || time >= l.t + d - 1e-6) continue;
        const a = s.actors.find((x) => x.id === l.who), list = mouthPics.get(li) ?? [], k = Math.round((time - l.t) * fps);
        list[k] = a && faceSeen(s, a as never, W / H, solids) ? facePicture(a.character, a.face.replace(/\.blink/, '')) : null;
        if (a?.visible) { const sb = speakerBacks.get(`${l.who}|${li}`) ?? []; sb.push(headInFrame(s, a as never, W / H, solids) ? !faceSeen(s, a as never, W / H, solids) : null); speakerBacks.set(`${l.who}|${li}`, sb); }
        mouthPics.set(li, list);
        // who listens does not look the other way from who speaks (decision 53, the rule `gaze`)
        const sp = a?.visible ? a.parts?.Head : undefined;
        if (sp) for (const b of s.actors) {
          // (a hero the plan's own gaze turns somewhere else is held by the rule of the gaze point below)
          const ownGaze = shot.gaze as Gaze | undefined;
          if (ownGaze && ownGaze.on !== l.who && ownGaze.who.includes(b.id)) continue;
          if (b.id === l.who || !b.visible || !b.parts || (solids && sightOf(solids, s, b as never, W / H) !== 'seen')) continue;
          const away = headAngle(b as never, position(sp), true), bh = b.parts.Head ? position(b.parts.Head) : null, spp = position(sp);
          // (a hero that stands near the speaker turns its head to it; one far off, walking or lying only does not turn its back)
          const goes = !!shot.actors[b.id] && stillness(shot.actors[b.id], time - starts[si], shot.dur) < 0.5;
          const near = !goes && !!bh && upright(b as never) && Math.hypot(bh[0] - spp[0], bh[2] - spp[2]) <= N53.gaze.near, lim = near ? N53.gaze.listen : N53.gaze.away;
          flag53(`gaze ${b.id}|${li}`, k53, away !== null && away > lim, N53.gaze.seconds, (len, from) => `gaze ${b.id}: план ${si + 1}, слушает «${l.text}» (${l.who}) и ${len.toFixed(2)} с смотрит в другую сторону (с ${from.toFixed(2)} с плана, отворот больше ${lim} градусов)`);
        }
      }
      // where the heroes of a gaze look
      const g = shot.gaze as Gaze | undefined, gp = g ? gazePoint(s, si) : null;
      if (g && gp) for (const id of g.who) {
        const a = s.actors.find((x) => x.id === id), off = a ? headAngle(a as never, gp) : null;
        flag53(`gaze ${id}|point`, k53, off !== null && off > N53.gaze.degrees, N53.gaze.held, (len, from) => `gaze ${id}: план ${si + 1}, ${len.toFixed(2)} с голова не к точке взгляда плана (с ${from.toFixed(2)} с плана, отворот больше ${N53.gaze.degrees} градусов)`);
      }
      // a thing held in a hand: of the size a hand of the game holds one, lying in the palm (a thing of cells); an item
      // of the game where the game's hand holds it (`minecraft hold`); either in the fist, in no body and not behind
      // the back (`grip`)
      for (const a of s.actors) {
        const spec = shot.actors[a.id], half = a.visible && a.parts ? halfOf(a.id) : undefined;
        if (!spec?.props?.length || !half) continue;
        const u = time - starts[si], pose = planPoseAt(spec, u), poseDef = (poses[pose.name] ?? {}) as Record<string, unknown>;
        for (const [pi, pr] of spec.props.entries()) {
          const W = ctx.whProps?.[pr.kind], q = s.props.find((x) => x.id === `${a.id}${pi + 1}${pr.kind}`), th = q && W ? thingOf(q) : null;
          if (!th || !q || !W || pr.hand === 'Head') continue;
          const side = pr.hand === 'Left' ? 'Left' : 'Right', arm = `${side} Arm` as R6Part, k = a.scale;
          if (!W.display) {
            const issues = heldIssues(a as never, half, side, th.box, N53.held.share);
            if (!accepted(`held prop ${a.id}`, si + 1)) flag53(`held ${a.id}|${pr.kind}`, k53, issues.length > 0, 0, (len, from) => `held prop ${a.id}: план ${si + 1}, ${pr.kind} в руке ${len.toFixed(2)} с (с ${from.toFixed(2)} с плана): ${issues.join(', ')}`);
          }
          // (a cake on both forearms: its grip is off the middle of the arm, the other arm and its long way are its own)
          const carry = !!W.grip && Math.abs(W.grip[0]) > 1e-6;
          // (measured every second frame, the frame between takes it: a miss lasts 0.15 s at least)
          const works = ((spec.act ?? []) as ActSpec[]).some((x) => { const every = Math.max(0.4, (x.every as number) ?? DIG_EVERY); return Array.isArray(x.dig) && (x.hand === 'Left' ? 'Left' : 'Right') === side && digAt(u, x.t ?? 0, (x.dur as number) ?? every, every).w > 0; });
          const gkey = `${a.id}${pi + 1}${pr.kind}`, grip = sampled || !gripLast.has(gkey) ? gripIssues(a as never, half, side, { kind: pr.kind, box: th.box, solid: solidOf(th.model), at: th.at, k: th.k, axis: axisOf(th.model) }, s.actors as never, halfOf, NGRIP, { back: poseDef.back === true || poseMark(pose.name).back === true, carry, works }) : gripLast.get(gkey)!;
          gripLast.set(gkey, grip);
          if (grip.length) note(`grip ${a.id}`, time, gripNote(grip));
          if (!W.display) continue;
          // an item of the game: where the game's hand holds it, the game's size, the arm raised as the game raises it
          const miss: string[] = [], c = a.parts?.[arm], ha = half[arm], turn = (pr.turn as number[] | undefined) ?? W.turn;
          // a tool that digs (the act `dig`): it is held blade down for as long as it digs, and the end of its blade
          // is measured against the ground of its point, stroke by stroke (the rule `dig`)
          let digs = 0;
          if (isTool(W.display) && ha) for (const [ai, x] of ((spec.act ?? []) as ActSpec[]).entries()) {
            const pt = x.dig as number[] | undefined;
            if (!Array.isArray(pt) || pt.length < 3 || (x.hand === 'Left' ? 'Left' : 'Right') !== side) continue;
            const every = Math.max(0.4, (x.every as number) ?? DIG_EVERY), d = digAt(u, x.t ?? 0, (x.dur as number) ?? every, every);
            if (d.w <= 0) continue;
            digs = Math.max(digs, d.w);
            const key = `${a.id}|${ai}`, rec = digLows.get(key) ?? { id: a.id, t: x.t ?? 0, every, low: [] };
            rec.low[d.stroke] = Math.min(rec.low[d.stroke] ?? Infinity, toolTip(q.cf, q.scale ?? 1, 2 * ha[1] * k, k)[1] - ((shot.at?.[1] ?? 0) + pt[1]));
            digLows.set(key, rec);
          }
          if (turn?.some((v) => v !== 0)) holdTurns.add(`${pr.kind} [${turn.join(', ')}]`);
          if (c && ha) {
            const fore = lowerHalf(c, arm, (a as { bend?: Partial<Record<R6Part, number>> }).bend?.[arm] ?? 0), want = gameHold(fore, side, W.display, 2 * ha[1] * k, k, { turn, size: ((pr.size as number | undefined) ?? 1) * (W.size ?? 1) });
            if (digs) want.cf = gripTurn(want.cf, fore, 2 * ha[1] * k, DIG_GRIP * digs);
            // (a body that lies holds its tool along its arm, on the ground: the core's LIE_GRIP, #271; asked against the
            // game's upright hold it was «в 1.32 стада от кисти игры, повёрнут на 90°», the beach x08 shot 15)
            else if (isTool(W.display) && Math.abs((a.parts?.Torso as CFrame | undefined)?.[7] ?? 1) < 0.5) want.cf = gripTurn(want.cf, fore, 2 * ha[1] * k, LIE_GRIP);
            const p = position(q.cf), w = position(want.cf), dp = Math.hypot(p[0] - w[0], p[1] - w[1], p[2] - w[2]);
            if (dp > NMC.at * k) miss.push(`стоит в ${dp.toFixed(2)} стада от кисти игры`);
            const tr = q.cf[3] * want.cf[3] + q.cf[4] * want.cf[4] + q.cf[5] * want.cf[5] + q.cf[6] * want.cf[6] + q.cf[7] * want.cf[7] + q.cf[8] * want.cf[8] + q.cf[9] * want.cf[9] + q.cf[10] * want.cf[10] + q.cf[11] * want.cf[11];
            // (a flat item a plan turns to the lens, `flat_items: lens`, is turned about its own upright on purpose: what is
            // asked of it is how it stands in the fist, its upright against the game's, not the turn about it. The rule
            // named every such item of the beach x scenes «повёрнут на 76-150°», 26 Nov 2026)
            const toLens = (plan as { flat_items?: string }).flat_items === 'lens' && W.display.kind === 'generated' && !turn?.some((v) => v !== 0);
            const upDot = q.cf[4] * want.cf[4] + q.cf[7] * want.cf[7] + q.cf[10] * want.cf[10];
            const dr = (Math.acos(Math.max(-1, Math.min(1, toLens ? upDot : (tr - 1) / 2))) * 180) / Math.PI;
            if (dr > NMC.deg) miss.push(toLens ? `стоит под ${dr.toFixed(0)}° к тому, как держит кисть игры` : `повёрнут на ${dr.toFixed(0)}° от кисти игры`);
            const size = (q.scale ?? 1) / want.scale;
            if (Math.abs(size - 1) > NMC.size) miss.push(`размер ${Math.round(size * 100)}% от размера игры`);
          }
          // (the size an item is given on purpose, `size` of the library or of the plan, is its size: not a miss)
          if (pr.scale !== undefined && !accepted(`minecraft hold ${a.id}`, si + 1)) { const x = holdScales.get(pr.kind) ?? { scale: pr.scale, shots: new Set<number>(), who: new Set<string>() }; x.shots.add(si + 1); x.who.add(a.id); holdScales.set(pr.kind, x); }
          // the arm: tested where the plan holds a free arm still (no step, cycle or blending pose, the item fully in hand)
          const sh = (poseDef[side === 'Left' ? 'lshoulder' : 'rshoulder'] as number[] | undefined) ?? [0, 0, 0], elbow = (poseDef[side === 'Left' ? 'lelbow' : 'relbow'] as number | undefined) ?? 0;
          const quiet = !digs && pr.pose !== false && !pose.blending && stillness(spec, u, shot.dur) >= 0.999 && Math.abs(sh[0]) + Math.abs(sh[1]) + Math.abs(sh[2]) + elbow <= 10
            && (pr.t0 === undefined || u >= pr.t0 + 0.25) && (pr.t1 === undefined || u <= pr.t1 - 0.25)
            && !((spec.act ?? []) as (ActSpec & { cycle?: unknown; do?: unknown; cdur?: number })[]).some((x) => (x.cycle || x.do) && u >= (x.t ?? 0) - 0.3 && u < (x.t ?? 0) + (x.cdur ?? 99));
          const got = quiet ? armPitch(a as never, side) : null, wantArm = itemArm(sh[0] ?? 0);
          if (got !== null && Math.abs(got - wantArm) > NMC.armTol) miss.push(`рука поднята на ${got.toFixed(0)}°, в игре ${wantArm.toFixed(0)}°`);
          if (!accepted(`minecraft hold ${a.id}`, si + 1)) flag53(`minecraft hold ${a.id}|${pr.kind}`, k53, miss.length > 0, NMC.seconds, (len, from) => `minecraft hold ${a.id}: план ${si + 1}, ${pr.kind} ${len.toFixed(2)} с (с ${from.toFixed(2)} с плана) держится не как в игре: ${miss.join(', ')}`);
        }
      }
      // a thing in a hand and the same in the place at once (`lost`, two balls); each kind seen frame by frame (a blink)
      const heldIds = new Set(Object.entries(shot.actors).flatMap(([id, x]) => (x.props ?? []).map((p, n) => `${id}${n + 1}${p.kind}`)));
      const inHands = new Set(s.props.filter((q) => q.visible && heldIds.has(q.id)).map((q) => q.asset)), inPlace = new Set(s.props.filter((q) => q.visible && /^set\d/.test(q.id)).map((q) => q.asset));
      for (const asset of inHands) if (inPlace.has(asset) && !accepted(`lost ${asset.slice(3)}`, si + 1)) note(`lost ${asset.slice(3)}`, time, () => 'в руке и в месте разом: двоится');
      const kinds53 = new Set([...((shot.props ?? []) as { kind: string }[]).map((p) => p.kind), ...Object.values(shot.actors).flatMap((x) => (x.props ?? []).map((p) => p.kind))]);
      // (a creature drawn by frames is a chain of kinds of one stem, chicken, chicken_peck, chicken_flap1: one of them is
      // always seen; the chain blinks, not a frame of it)
      const stem = (k: string) => k.split('_')[0], chains = new Set([...kinds53].map(stem));
      for (const chain of chains) { const seen = kindSeen.get(chain) ?? []; seen[k53] = s.props.some((q) => q.visible && q.asset.startsWith('wh:') && stem(q.asset.slice(3)) === chain); kindSeen.set(chain, seen); }
      for (const a of s.actors) {
        if (!a.visible) continue;
        for (const leg of ['Right Leg', 'Left Leg'] as const) { const key = `${a.id}|${leg}`, t = kneeTracks.get(key) ?? []; t[k53] = (a as { bend?: Partial<Record<string, number>> }).bend?.[leg] ?? 0; kneeTracks.set(key, t); }
      }
      {
        // (creatures of the game among the props of the place: what of each model is drawn and where, this frame)
        // (carried: in a hand or on a body this frame; a creature that goes from the place into a hand has not vanished)
        const now = new Map<string, { sig: string[]; inside: boolean }>(), carried = new Set<string>();
        for (const q of s.props) {
          if (!q.visible || !q.asset.startsWith('wh:')) continue;
          const mob = mobModelOf(q.asset.slice(3)) ?? creatureOf(q.asset.slice(3));
          if (!mob) continue;
          if (!/^set\d/.test(q.id)) { carried.add(mob); continue; }
          const x = now.get(mob) ?? { sig: [], inside: false }, at0 = position(q.cf), p: Vec3 = [at0[0], at0[1] + 0.6, at0[2]];   // (its middle, not its soles: the way to a point on the ground ends in the ground)
          x.sig.push(`${q.asset} ${q.cf.map((v) => v.toFixed(2)).join(' ')}`);
          x.inside ||= pointInFrame(s, p, W / H, NMOBPOP.edge) && !(solids && solids.segment(position(s.camera.cf), p, STOPS_SIGHT) !== null);
          now.set(mob, x);
        }
        for (const mob of new Set([...mobTracks.keys(), ...now.keys(), ...carried])) { const t = mobTracks.get(mob) ?? []; const x = now.get(mob); t[k53] = x ? { sig: x.sig.sort().join('|'), inside: x.inside } : carried.has(mob) ? { sig: `carried ${k53}`, inside: false } : null; mobTracks.set(mob, t); }
      }
      // the points a jerk is measured at, frame by frame of the shot (`jerk`): the head and the body of the state drawn
      for (const a of s.actors) {
        const spec = shot.actors[a.id], T = a.parts?.Torso, Hd = a.parts?.Head;
        let tr = jerkTracks.get(a.id);
        if (!spec || !a.visible || !T || !Hd) { if (tr) { tr.head[k53] = tr.height[k53] = tr.root[k53] = null; tr.yaw[k53] = null; } continue; }
        if (!tr) { tr = { k: a.scale, head: [], height: [], yaw: [], root: [], snapOk: [] }; jerkTracks.set(a.id, tr); }
        const u = time - starts[si], k = a.scale, hp = position(Hd), lv = lookVector(Hd), tip: Vec3 = [hp[0] + lv[0] * k, hp[1] + lv[1] * k, hp[2] + lv[2] * k];
        // (the speaker's head nods with the loudness of its own line; a walk and a run move the body by their steps)
        const speaking = (plan.lines ?? []).some((l) => l.who === a.id && time >= l.t - 0.05 && time < l.t + lineDur(l) + 0.3);
        const still = stillness(spec, u, shot.dur) > 0.5 && !((spec.act ?? []) as { cycle?: string; t?: number; cdur?: number }[]).some((x) => x.cycle === 'run' && u >= (x.t ?? 0) && u < (x.t ?? 0) + (x.cdur ?? 99));
        tr.head[k53] = speaking ? null : point(inv(T), tip);
        tr.height[k53] = still ? position(T) : null;
        tr.root[k53] = position(T);
        tr.yaw[k53] = (Math.atan2(-T[5], -T[11]) * 180) / Math.PI;
        // (a snap or a pop of the plan is a jerk it asks for; so is the first frame of a knock and of a grow)
        tr.snapOk[k53] = ((spec.act ?? []) as (ActSpec & { ease?: string; dur?: number; do?: string; grow?: unknown })[]).some((x) => ((x.ease === 'snap' || x.ease === 'pop') && u >= (x.t ?? 0) - 1 / fps && u <= (x.t ?? 0) + 0.4 * (x.dur ?? 0.22) + 1 / fps) || ((x.do === 'knocked' || x.grow !== undefined) && Math.abs(u - (x.t ?? 0)) < 2 / fps)) || k53 < 2;
      }
      // a body in a T-pose (`pose`)
      for (const a of s.actors) {
        const spec = shot.actors[a.id];
        if (!a.visible || !spec) continue;
        const up = time - starts[si], pn = planPoseAt(spec, up).name;
        // (the rule is of one who stands: a body the plan throws up or knocks is in its flight, and the engine spreads
        // its arms at the top of a high lift. The beach, x12 shot 13, 26 Nov 2026: Mikey 14 studs up, a T for 0.67 s)
        const inFlight = ((spec.act ?? []) as (ActSpec & { lift?: number; dur?: number; do?: string })[]).some((x) => ((x.lift ?? 0) >= NFLOAT.lift && up >= (x.t ?? 0) && up <= (x.t ?? 0) + (x.dur ?? 0.22) + 0.1) || (x.do === 'knocked' && up >= (x.t ?? 0) && up <= (x.t ?? 0) + 0.75));
        // a pose of a touch with nobody at hand (video 6 m15: three heroes hugged 8 blocks apart through a gate post): the
        // nearest body farther than NTOUCH.blocks from its torso, or a block between the two torsos
        if (TOUCH_POSES.test(pn) && a.parts?.Torso && !accepted(`touchair ${a.id}`, si + 1)) {
          const me = position(a.parts.Torso as CFrame);
          let best: { id: string; d: number; p: Vec3 } | null = null;
          for (const o of s.actors) if (o.id !== a.id && o.visible && o.parts?.Torso) { const p = position(o.parts.Torso as CFrame), d = Math.hypot(p[0] - me[0], p[1] - me[1], p[2] - me[2]); if (!best || d < best.d) best = { id: o.id, d, p }; }
          // (a push or a blow may go into a thing: a button on a wall, a door; a block before the hands or a thing of the
          // place at hand is a touch too. Video 6 m11: Mikey pushes the alarm button)
          const reach = NTOUCH.blocks * 2.5 * Math.max(1, a.scale), fw = lookVector(a.parts.Torso as CFrame), ahead: Vec3 = [me[0] + fw[0] * reach, me[1] + fw[1] * reach, me[2] + fw[2] * reach];
          const thing = /^(push|punch)/.test(pn) && ((!!solids && solids.segment(me, ahead, STOPS_SIGHT) !== null) || s.props.some((q) => q.visible && q.cf && Math.hypot(q.cf[0] - me[0], q.cf[2] - me[2]) < reach));
          const far = !thing && (!best || best.d > reach), wall = !thing && !!best && !far && !!solids && solids.segment(me, best.p, STOPS_SIGHT) !== null;
          if (far || wall) touchBy.set(a.id, best ? `ближайший ${best.id} в ${(best.d / 2.5).toFixed(1)} блока${wall ? ', между ними блок' : ''}` : 'рядом никого');
          flag53(`touchair ${a.id}`, k53, far || wall, NTOUCH.seconds, (len, from) => `touchair ${a.id}: план ${si + 1}, поза ${pn} ${len.toFixed(2)} с (с ${from.toFixed(2)} с плана), а ${touchBy.get(a.id)}: касается воздуха; сведи героев (касание touch), поставь предмет под руку или убери позу`);
        }
        flag53(`pose ${a.id}|t`, k53, !inFlight && !poseMark(pn).wide && tPose(a as never, NPOSE), NPOSE.seconds, (len, from) => `pose ${a.id}: план ${si + 1}, Т-поза ${len.toFixed(2)} с (с ${from.toFixed(2)} с плана, поза ${pn}): руки прямо в стороны`);
      }
      // the lens jumps between two frames of a shot (not a whip, a punch or a shake of the plan)
      const camSpec = shot.cam as { punch?: number; whip_deg?: number; shake?: number };
      if (prev && !camSpec.punch && !camSpec.whip_deg && !camSpec.shake) {
        const hh = heroId ? s.actors.find((x) => x.id === heroId)?.parts?.Head : undefined, st = lensStep(prev.camera, s.camera, hh ? position(hh) : null);
        camSteps[k53] = Math.max(st.deg / NCAM.deg, st.move / NCAM.move, st.fov / NCAM.fov);
      }
      // a pose that needs a thing in the hand has it there (the rule `tool`: dig a shovel, eat something)
      for (const a of s.actors) {
        const spec = shot.actors[a.id];
        if (!a.visible || !spec) continue;
        // (a dig is often two poses in turn, dig and a push: a pose that needs a tool holds the need for a second after it)
        const u = time - starts[si], recent = [planPoseAt(spec, u).name, ...((spec.act ?? []) as ActSpec[]).filter((x) => typeof x.pose === 'string' && (x.t ?? 0) <= u + 1e-9 && (x.t ?? 0) > u - 1).map((x) => x.pose as string)];
        const pose = recent.find((n) => poseMark(n).tool), need = pose ? poseMark(pose).tool : undefined;
        // a pose of a dig with the shovel in the hand and no act `dig` in the shot: the blade is in the air (the rule
        // `dig`; a dig staged as two poses in turn is one dig, the need holds for a second after its pose)
        {
          const digPose = recent.find((n) => poseMark(n).tool === 'shovel');
          const shovel = (spec.props ?? []).some((p) => (p.t0 === undefined || u >= p.t0) && (p.t1 === undefined || u < p.t1) && (/shovel|spade/.test(p.kind) || /shovel/.test(String((ctx.whProps?.[p.kind] as { item?: string } | undefined)?.item ?? ''))));
          if (!accepted(`dig ${a.id}`, si + 1)) flag53(`dig ${a.id}`, k53, !!digPose && shovel && !((spec.act ?? []) as ActSpec[]).some((x) => Array.isArray(x.dig)), NDIG.seconds, (len, from) => `dig ${a.id}: план ${si + 1}, поза ${digPose ?? 'dig'} ${len.toFixed(2)} с без действия dig (с ${from.toFixed(2)} с плана): лопата в воздухе, в землю не входит (поставь {'t': …, 'dig': [x, y, z], 'dur': …})`);
        }
        if (!pose || !need) { flag53(`tool ${a.id}`, k53, false, NTOOL.seconds, () => ''); continue; }
        const inHand = (spec.props ?? []).filter((p) => (p.t0 === undefined || u >= p.t0) && (p.t1 === undefined || u < p.t1));
        const isShovel = (kind: string) => /shovel|spade/.test(kind) || /shovel/.test(String((ctx.whProps?.[kind] as { item?: string } | undefined)?.item ?? ''));
        const has = need === 'shovel' ? inHand.some((p) => isShovel(p.kind)) : inHand.length > 0;
        const onArm = ((spec as { wear?: Worn[] }).wear ?? []).find((w) => /Arm$/.test(w.part) && (need !== 'shovel' || isShovel(w.kind)));
        const what = need === 'shovel' ? 'лопаты' : need === 'food' ? 'еды' : 'предмета';
        if (!accepted(`tool ${a.id}`, si + 1)) flag53(`tool ${a.id}`, k53, !has, NTOOL.seconds, (len, from) => `tool ${a.id}: план ${si + 1}, поза ${pose} ${len.toFixed(2)} с без ${what} в руке (с ${from.toFixed(2)} с плана)${onArm ? `: ${onArm.kind} надет на руку, а не держится` : ''}`);
      }
      // the plates at the top: not over the face of the hero of the shot; and where the faces are, corner by corner
      const hero = heroId ? s.actors.find((x) => x.id === heroId) : undefined, hb = hero && hero.parts ? faceBox(s, hero as never, halfOf(hero.id) ?? {}, W, H) : null;
      // (where the faces of the frame are: the corners a plate or two may take, a quarter of the width and a fifth of
      // the height, told by the frames a face reaches into them)
      corners.frames++;
      const cw = 0.25 * W, ch = 0.2 * H, faceBoxes = s.actors.map((x) => (x.visible && x.parts ? faceBox(s, x as never, halfOf(x.id) ?? {}, W, H) : null)).filter((x): x is ScreenBox => !!x);
      if (faceBoxes.some((f) => boxCover(f, { x0: 0, y0: 0, x1: cw, y1: ch }) > 0)) corners.left++;
      if (faceBoxes.some((f) => boxCover(f, { x0: W - cw, y0: 0, x1: W, y1: ch }) > 0)) corners.right++;
      if (ui53) for (const c of captions) {
        if (!isPlate(c) || time < c.t0 - 1e-6 || time >= c.t1 - 1e-6) continue;
        let b = plateBoxes.get(c);
        if (!b) { b = plateBox(W, H, ui53, wordsOf(c)); plateBoxes.set(c, b); }
        flag53(`badge ${c.text}`, k53, !!hb && boxCover(hb, b) > N53.badge.face && !accepted(`badge ${heroId}`, si + 1), N53.badge.seconds, (len, from) => `badge ${heroId}: план ${si + 1}, плашка «${c.text}» ${len.toFixed(2)} с закрывает лицо героя плана (с ${from.toFixed(2)} с плана)`);
      }
    }
    // the hero of the shot behind another body (a second angle the stage sets by itself may land behind a back)
    const by = typeof shot.cam.on === 'string' ? bodyBlocks(s, halfOf, shot.cam.on, BLOCKED_SHARE) : null;
    hidden.push(by !== null);
    if (by) hiddenBy = by;
    // a hand, a forearm or a thing over the hero's face; its head out of the top of the frame
    if (typeof shot.cam.on === 'string') {
      const things = s.props.filter((q) => q.visible && q.asset.startsWith('wh:') && propBox(q.asset.slice(3))).map((q) => {
        const b = propBox(q.asset.slice(3))!, k = q.scale ?? 1;
        const put = (x: { cf: CFrame; half: Vec3 }) => ({ cf: mul(q.cf, [x.cf[0] * k, x.cf[1] * k, x.cf[2] * k, ...x.cf.slice(3)] as unknown as CFrame), half: [x.half[0] * k, x.half[1] * k, x.half[2] * k] as Vec3 });
        return { name: q.asset.slice(3), box: put(b), faces: b.faces.map(put) };
      });
      const heroNow = s.actors.find((x) => x.id === shot.cam.on);
      {
        // (the first and the last half second of a hero that walks or moves are its way in and out of the frame)
        const u = time - starts[si], goes = ((shot.actors[shot.cam.on]?.act ?? []) as { walk?: unknown; enter?: unknown; move?: unknown }[]).some((x) => x.walk || x.enter || x.move);
        if (!goes || (u >= NLOST.entry && u <= shot.dur - NLOST.entry)) away.push(!heroNow?.visible || !inFrame(s, heroNow as never, W / H).length);
      }
      backs.push(heroNow && headInFrame(s, heroNow as never, W / H, solids) ? !faceSeen(s, heroNow as never, W / H, solids) : null);
      const cover = faceCovered(s, halfOf, shot.cam.on, W / H, things);
      masked.push(!!cover && cover.share > NHAND.share);
      if (cover && cover.share > maskedMost) { maskedMost = cover.share; maskedBy = cover.by; }
      // (a lens set by hand on a thing or a place frames what its author meant; the rule is for the lenses that frame the hero)
      const over = shot.cam.rig !== undefined ? headOverTop(s, halfOf, shot.cam.on) : null;
      cropped.push(over !== null && over > NHEAD.share);
      // something near in front of the hero fills the frame (every third frame measured, the frames between take it)
      if ((i - f0) % 3 === 0 || foreLast === null) foreLast = foreground(s, halfOf, shot.cam.on, W / H, (from, to) => (solids ? solids.segment(from, to, STOPS_SIGHT) : null), { share: NFORE.way });
      fore.push(!!foreLast && foreLast.share > NFORE.share);
      veiled.push(headVeiled(s, shot.cam.on, W / H, (from, to) => (solids ? solids.segment(from, to, STOPS_SIGHT | STOPS_BODY) : null)));
      {
        // (a thing of the place between the lens and the eyes: an umbrella, the bars of a tower. Things in hands and on
        // bodies are `hand`'s; a thing at the head itself, the sand a hero is buried in, is the plan's own picture)
        const placed = s.props.filter((q) => q.visible && /^set\d/.test(q.id)).map((q) => thingOf(q)).filter((t): t is NonNullable<ReturnType<typeof thingOf>> => !!t && 2 * Math.max(...t.box.half) >= 0.6);
        screened.push(placed.length > 0 && headVeiled(s, shot.cam.on, W / H, (from, to) => {
          const far = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
          let hit: number | null = null;
          for (const t of placed) { const d = solidOf(t.model).segment(from, to, t.at, t.k); if (d !== null && d < far - NSCREEN.before && (hit === null || d < hit)) { hit = d; screenedBy = t.kind; } }
          return hit;
        }, NSCREEN.eyes));
      }
      if (foreLast && foreLast.share > foreMost) { foreMost = foreLast.share; foreBy = foreLast.by; }
      if ((i - f0) % 3 === 0 || crowdLast === null) crowdLast = foreground(s, halfOf, shot.cam.on, W / H, () => null, { share: 0.97, nx: NCROWD.nx, ny: NCROWD.ny });
      crowd.push(!!crowdLast && crowdLast.bodies > NCROWD.share);
      { const fb = heroNow?.parts ? faceBox(s, heroNow as never, halfOf(heroNow.id) ?? {}, W, H) : null; if (fb) faceTall.push(Math.max(0, Math.min(H, fb.y1) - Math.max(0, fb.y0)) / H); }
      if (crowdLast && crowdLast.bodies > crowdMost) { crowdMost = crowdLast.bodies; crowdBy = crowdLast.body; }
      if ((i - f0) % 3 === 0 || lensLast === null) lensLast = limbsAtLens(s, halfOf, shot.cam.on, W / H, { share: NLENS.way, nx: NLENS.nx, ny: NLENS.ny });
      lensed.push(!!lensLast && lensLast.share > NLENS.share);
      if (lensLast && lensLast.share > lensMost) { lensMost = lensLast.share; lensBy = lensLast.by; }
    }
    // a step across a cut: who walked before the cut and stands where it stood is asked how fast it goes on
    const roots = new Map<string, Vec3>(raw.actors.filter((x) => x.visible).map((x) => [x.id, position(x.root)]));
    if (cut && i > f0) for (const [id, was] of speedWas) {
      const now = roots.get(id), old = prevRoots.get(id), fresh = ((shot.actors[id]?.act ?? []) as { t?: number; walk?: unknown }[]).some((x) => x.walk !== undefined && (x.t ?? 0) >= -1e-6 && (x.t ?? 0) <= 0.2);
      // (who was stopped by the cut on purpose, a blow, a fall, does not start a walk in the next shot)
      if (now && old && fresh && was > NSTR.speed && Math.hypot(now[0] - old[0], now[2] - old[2]) < 1.5) strides.push({ id, shot: si + 1, before: was, at0: now, frame: i });
    }
    for (const st of strides) if (st.after === undefined && i - st.frame === Math.round(0.2 * fps)) { const now = roots.get(st.id); if (now && shotIndexAt(resolved.shots, time) + 1 === st.shot) st.after = (Math.hypot(now[0] - st.at0[0], now[2] - st.at0[2]) / (i - st.frame)) * fps; }
    if (!cut) { speedWas = new Map(); for (const [id, now] of roots) { const old = prevRoots.get(id); if (old) speedWas.set(id, Math.hypot(now[0] - old[0], now[2] - old[2]) * fps); } }
    prevRoots = roots;
    // the pauses, on the states without the life of the pauses: what the plan itself makes happen
    const speaks = (plan.lines ?? []).filter((l) => time >= l.t - 1e-6 && time < l.t + lineDur(l));
    // a thing of the place that moves (a cake that shakes, a lid that flies) is an action of the shot as a body's is
    const thing = !!prevRaw && raw.props.some((p, k) => { const o = prevRaw!.props[k]; return !o || o.id !== p.id || o.visible !== p.visible || p.cf.some((v, j) => Math.abs(v - o.cf[j]) > 1e-3); });
    if (thing) thingFrames.set(si, (thingFrames.get(si) ?? 0) + 1);
    let happens = cut || speaks.length > 0 || !prevRaw || lensMotion(prevRaw, raw) > LENS_MOVES || sparksAt(time).length > 0 || thing;
    // who acts at this frame and is seen doing it (asked before the bodies are judged: a body that listens or looks
    // on is calm because of what another does)
    const actsNow = new Map<string, { acts: boolean; seen: boolean }>();
    for (const a of raw.actors) {
      const half = a.visible && a.parts ? halfOf(a.id) : undefined;
      if (!half) continue;
      const before = prevRaw?.actors.find((o) => o.id === a.id);
      actsNow.set(a.id, { acts: !before || !before.visible || bodyMotion(before, a, half) > MOVES || before.face !== a.face || speaks.some((l) => l.who === a.id), seen: !solids || sightOf(solids, raw, a, W / H) === 'seen' });
    }
    for (const a of raw.actors) {
      const half = a.visible && a.parts ? halfOf(a.id) : undefined;
      if (!half) continue;
      const before = prevRaw?.actors.find((o) => o.id === a.id);
      const { acts, seen } = actsNow.get(a.id)!;
      if (acts && seen) happens = true;
      // A body that listens or looks on is at rest, and the life of the pauses is enough for it (it breathes, blinks
      // and turns its head to who speaks): while another speaks, another body acts in sight or a thing of the place
      // moves, it is not asked to move (the owner's notes #150, #151, #169 of 25 Nov 2026: «дрожат колени», «просто
      // дёргаются»: the stagings filled this rest with hops and flips of two poses to pass idle, still and frozen)
      // The rest of the engine is life (the coordinator, 26 Nov 2026, with the standard now holding a scene's delivery:
      // still and frozen named bodies in every scene of the beach, x01 6 and 5 lines, x08 7 and 6, though each body
      // breathes, blinks, looks and shifts its weight on its own beat; more than that the owner calls a tremble, #150,
      // #258). A body that is not the hero of the shot is at rest whenever it does nothing itself. The hero of the
      // shot in its own beat is still asked to act (#284, #286: «скучный кадр»): it rests only while another speaks,
      // another body acts in sight or a thing of the place moves.
      // (not `!acts`: a body that shifts its weight by three degrees «acts» by the measure of a frame and is «still» by
      // the measure of half a second: it was asked to move and found not to. A line of the hero itself is its business
      // too: whether it gestures with it is the rule hang's to say.)
      // (2 Dec 2026: the hero of the shot too. The fixers of the films answered idle and frozen of a hero that only stood
      // and breathed with hops of 0.16 blocks, 20 of them in 14 scenes of video 9: the owner's «персонажи балуются». A
      // body at rest breathes, sways and shifts its weight by the life of the render; a shot where nothing happens at
      // all is the rule pause's to name, and the cure is an action of the scene, not a hop of one body.)
      const calm = !!life && shot.actors[a.id]?.life !== false;
      { const by = calmBy.get(a.id) ?? new Map<number, boolean[]>(), list = by.get(si) ?? []; list[shotFrames.get(si) ?? 0] = calm; by.set(si, list); calmBy.set(a.id, by); }
      const flags = idle.get(a.id) ?? [];
      flags[quiet.length] = seen && !acts && !calm;
      idle.set(a.id, flags);
      // the energy of the pose: how fast the fastest part of the body goes, studs a second, by what the plan itself
      // makes the body do (a gesture, a step, a turn, a jump). The life of the pauses (breathing, a blink, a sway) is
      // not in it: a body that only breathes stands
      const k = shotFrames.get(si) ?? 0, byShot = speeds.get(a.id) ?? new Map<number, (number | null)[]>(), list = byShot.get(si) ?? [];
      list[k] = seen && before?.visible ? bodyMotion(before, a, half) * fps : null;
      byShot.set(si, list); speeds.set(a.id, byShot);
      // the reach of its step, for the rule of a stride held (a body frozen in the pose of a run)
      { const by = strideBy.get(a.id) ?? new Map<number, (StrideSample | null)[]>(), reach = by.get(si) ?? []; reach[k] = seen ? strideSample(a, half) : null; by.set(si, reach); strideBy.set(a.id, by); }
      if (seen && before?.visible && baseFace(before.face) !== baseFace(a.face)) faceTurns.add(si);
      if (seen && before?.parts?.Torso && a.parts?.Torso && Math.hypot(a.parts.Torso[0] - before.parts.Torso[0], a.parts.Torso[2] - before.parts.Torso[2]) * fps > 2) walked.add(si);
    }
    // (the head as the plan staged it: where the lens widened itself for the rule tight, the share before that)
    { const share = heroShare(s), fov0 = stagedFov.get(time); if (share) { const h = heads.get(si) ?? []; h.push(fov0 === undefined ? share.head : share.head * Math.tan(rad(s.camera.fovY) / 2) / Math.tan(rad(fov0) / 2)); heads.set(si, h); } }
    shotFrames.set(si, (shotFrames.get(si) ?? 0) + 1);
    quiet.push(!happens);
    // the feet: a sole that stands on the ground in two frames in a row has not moved over it
    if (solids && prev) {
      for (const a of s.actors) {
        const half = a.visible && a.parts ? halfOf(a.id) : undefined, before = prev.actors.find((o) => o.id === a.id);
        if (!half || !before?.visible || !before.parts || !a.parts?.Torso || !before.parts.Torso) continue;
        const now = soles(a, half), was = soles(before, half), x = slid.get(a.id) ?? { slid: 0, way: 0 };
        const went = Math.hypot(a.parts.Torso[0] - before.parts.Torso[0], a.parts.Torso[2] - before.parts.Torso[2]);
        x.way += went;
        // a body that stays where it is and changes its pose (sits down, kicks) moves its legs, it does not slide
        const turned = Math.abs(Math.atan2(a.parts.Torso[5], a.parts.Torso[11]) - Math.atan2(before.parts.Torso[5], before.parts.Torso[11]));
        if (went < 0.004 && turned < 0.002) { slid.set(a.id, x); continue; }
        // a turn too fast for steps is made on the feet (core turnSteps): its feet swivel under the body by design
        if (swivels((plan.shots[si]?.actors[a.id]?.act ?? []) as never, time - starts[si])) { slid.set(a.id, x); continue; }
        for (const [k, q] of now.entries()) {
          const p = was[k], top = solids.floor(q.at), topWas = p ? solids.floor(p.at) : null;
          if (!p || top === null || topWas === null || q.low - top > GROUNDED || p.low - topWas > GROUNDED) continue;
          // who sits or lies (the thigh far from upright) kicks its legs, it does not walk: its soles are not counted
          const thigh = a.parts[`${q.side} Leg`], thighWas = before.parts[`${q.side} Leg`];
          if (thigh && thighWas && Math.abs(thigh[7]) < 0.6 && Math.abs(thighWas[7]) < 0.6) continue;
          x.slid += Math.hypot(q.at[0] - p.at[0], q.at[2] - p.at[2]) / Math.max(1, now.length);
        }
        slid.set(a.id, x);
      }
    }
    prevShot = si; prevRaw = raw; prev = s;
  }
  close(prevShot);
  closeBodies(prevShot);
  // two captions on the screen at once lie one over the other (a line still shown when the next one starts)
  const over: string[] = [];
  // a badge at the top and a line at the bottom do not lie on each other: each place of the frame is told apart
  // (the plates of the corner by their places, a card at the top by itself)
  for (const place of ['card', 'slot0', 'slot1', 'slot2', 0, 1] as const) {
    const shown = captions.filter((c) => (place === 'card' ? c.at === 'top' && !isPlate(c) : typeof place === 'string' ? isPlate(c) && `slot${c.slot ?? 0}` === place : c.at === undefined && !c.back && (c.row ?? 0) === place) && c.t1 > f0 / fps && c.t0 < f1 / fps).sort((p, q) => p.t0 - q.t0);
    for (let i = 1; i < shown.length; i++) {
    const p = shown[i - 1], q = shown[i];
    if (q.t0 < p.t1 - 1e-6) over.push(`caption «${q.text}» поверх «${p.text}»: план ${shotAt(q.t0) + 1}, ${(p.t1 - q.t0).toFixed(2)} с вместе`);
    }
  }
  // a word in square brackets on the screen: an audio tag of a voice printed as a word (speech.ts takes them out of the
  // lines and captions; anything else that prints them is caught here)
  for (const c of captions) if (c.t1 > f0 / fps && c.t0 < f1 / fps && hasTag(c.text)) over.push(`tag: план ${shotAt(c.t0) + 1}, в кадре тег голоса «${c.text}»: теги ([laughs]) не печатаются`);
  // (a grip that lasts less than the rule's seconds is a frame of a swing, not a thing held wrong)
  const kept = [...found, ...foundThings].map(([gap, list]) => [gap, list.filter((x) => !accepted(gap, x.shot) && (!gap.startsWith('grip ') || x.to - x.from + 1 / fps > NGRIP.seconds + 1e-6))] as const).filter(([, list]) => list.length);
  const gaps = [
    ...(solids ? [] : ['solid: у библиотеки нет твёрдых коробок мира (zones/<зона>.solid.json): пересоберите её, без них проход сквозь блоки, объектив и ступни не проверяются']),
    ...kept.map(([gap, list]) => `${gap}: ${list.map((x) => `план ${x.shot} с ${(x.from - starts[x.shot - 1]).toFixed(2)} по ${(x.to - starts[x.shot - 1]).toFixed(2)} с${x.note ? ` (${x.note})` : ''}`).join('; ')}`),
    ...over, ...lines, ...strangeSounds(), ...sheetGaps(),
  ];
  // ---------------------------------------------------------------- the standard of a cartoon
  const norms: string[] = [], measured: Measured[] = [];
  const whole = f0 === 0 && f1 >= Math.round(total * fps), inRange = [...shotFrames.keys()].sort((p, q) => p - q);
  const said: Said[] = (plan.lines ?? []).map((l) => ({ t: l.t, end: l.t + lineDur(l), who: l.who, text: l.text }));
  const NS = norm('still'), NF = norm('frozen'), NA = norm('action'), NFACE = norm('faces'), NE = norm('empty'), NH = norm('hang');
  const med = (v: number[]) => (v.length ? [...v].sort((p, q) => p - q)[Math.floor(v.length / 2)] : 0);
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const halfWin = Math.max(1, Math.round((NS.window * fps) / 2));
  const energy = new Map<string, Map<number, (number | null)[]>>([...speeds].map(([id, by]) => [id, new Map([...by].map(([si, v]) => [si, smoothed(Array.from({ length: shotFrames.get(si) ?? v.length }, (_, k) => v[k] ?? null), halfWin)]))]));
  const closeShot = new Map(inRange.map((si) => [si, med(heads.get(si) ?? []) >= NFACE.head]));
  const voiceIn = (si: number) => said.reduce((sum, l) => sum + Math.max(0, Math.min(l.end, starts[si] + plan.shots[si].dur) - Math.max(l.t, starts[si])), 0);
  const cueIn = (si: number) => (plan.audio?.cues ?? []).some((c) => c.t >= starts[si] - 1e-6 && c.t < starts[si] + plan.shots[si].dur) || (!!plan.audio?.steps && walked.has(si));
  /** the share of an actor's frames in a shot where its body goes at least so fast, and the mean of its speed there */
  const bodyIn = (id: string, si: number, least: number, a = 0, b = Infinity) => {
    const v = (energy.get(id)?.get(si) ?? []).filter((x, k) => x !== null && k / fps >= a && k / fps < b) as number[];
    return { frames: v.length, share: v.length ? v.filter((x) => x >= least).length / v.length : 0, mean: v.length ? v.reduce((p, q) => p + q, 0) / v.length : 0 };
  };
  const actorsOf = (si: number) => [...energy.keys()].filter((id) => (energy.get(id)!.get(si) ?? []).some((x) => x !== null));
  // an empty shot: no line, no voice of a reaction, no body in action with its sound; a face without a line only as a
  // short reaction with a change of the face and a sound
  const empty: number[] = [], pairs: number[] = [], acting: number[] = [];
  for (const si of inRange) {
    const dur = plan.shots[si].dur, voiced = voiceIn(si) >= NE.voice, close = closeShot.get(si)!;
    // an action: a body that gestures, or a thing of the place that moves through a third of the shot (an insert)
    const gesture = actorsOf(si).some((id) => bodyIn(id, si, NA.gesture).mean >= NA.gesture) || (thingFrames.get(si) ?? 0) >= NE.thing * (shotFrames.get(si) ?? 1);
    // (a piece of a run the stager cut, `cam.track`: the run is its action, the sound of it is in the first piece)
    const ok = voiced || (close ? dur <= NE.reaction + 1e-6 && faceTurns.has(si) && cueIn(si) : gesture && (cueIn(si) || !!(plan.shots[si]?.cam as { action?: unknown } | undefined)?.action));
    if (!ok && !accepted('empty', si + 1)) { empty.push(si + 1); norms.push(`empty: план ${si + 1} (${dur.toFixed(2)} с, ${close ? 'лицо' : 'не лицо'}): ${close ? `без реплики лицо допустимо только реакцией до ${NE.reaction} с со сменой выражения и звуком` : 'ни реплики, ни действия тела или предмета со звуком'}`); }
    if (close && closeShot.get(si - 1) && (!voiced || voiceIn(si - 1) < NE.voice) && !accepted('face pair', si + 1)) { pairs.push(si + 1); norms.push(`face pair: планы ${si} и ${si + 1}: два лица подряд, одно без реплики`); }
    if (!close && actorsOf(si).some((id) => bodyIn(id, si, NA.energy).share >= NA.share)) acting.push(si + 1);
  }
  // a long line on a face that does not move
  const hangs: string[] = [];
  for (const l of said.filter((x) => x.end - x.t > NH.line)) for (const si of inRange) {
    const a = Math.max(l.t, starts[si]), b = Math.min(l.end, starts[si] + plan.shots[si].dur);
    if (b - a <= NH.line || !closeShot.get(si)) continue;
    const body = bodyIn(l.who, si, NA.gesture, a - starts[si], b - starts[si]);
    if (body.frames > NH.line * fps * 0.5 && body.mean < NA.gesture && !accepted(`hang ${l.who}`, si + 1)) { hangs.push(`${si + 1}`); norms.push(`hang ${l.who}: план ${si + 1}, реплика «${l.text}» ${(b - a).toFixed(1)} с на лице без жеста (движение тела ${body.mean.toFixed(2)} стада в секунду, жест от ${NA.gesture})`); }
  }
  // every actor in sight: how much of its time on the screen it stands still, and how long in a row
  const stillBy: string[] = [], frozen: { id: string; shot: number; from: number; len: number }[] = [];
  let stillWorst = 0;
  for (const [id, by] of energy) {
    let seenN = 0, stillN = 0;
    for (const [si, v] of by) {
      // a body held still on purpose (hidden in a barrel, a freeze of the frame): the plan names it, it is not counted
      if (accepted(`frozen ${id}`, si + 1)) continue;
      // (the frames where the body listens or looks on are not its time to act: neither still nor seen)
      const calm = calmBy.get(id)?.get(si) ?? [];
      const flags = v.map((x, k) => x !== null && x < NS.energy && !calm[k]);
      // (the share is of all its time on the screen: with the rest of the engine counted as life, the time a body is
      // asked to act in is a few short pauses, and a share of those alone said nothing)
      seenN += v.filter((x) => x !== null).length; stillN += flags.filter(Boolean).length;
      let from = -1;
      for (let k = 0; k <= flags.length; k++) {
        if (k < flags.length && flags[k]) { if (from < 0) from = k; continue; }
        if (from >= 0 && (k - from) / fps > NF.max + 1e-6 && !accepted(`frozen ${id}`, si + 1)) frozen.push({ id, shot: si + 1, from: from / fps, len: (k - from) / fps });
        from = -1;
      }
    }
    if (seenN < fps) continue;
    const share = stillN / seenN;
    stillWorst = Math.max(stillWorst, share);
    stillBy.push(`${id} ${pct(share)}`);
    if (whole && share > NS.share && !accepted(`still ${id}`, 0)) norms.push(`still ${id}: неподвижен ${pct(share)} своего экранного времени (${(stillN / fps).toFixed(1)} с из ${(seenN / fps).toFixed(1)}), норма до ${pct(NS.share)}`);
  }
  // --energy: how the speeds of the bodies are spread (to set the thresholds of the standard by a known video)
  if (a.includes('--energy')) for (const [id, by] of energy) {
    // where the body stands: the shots with the most still time
    const worst = [...by].map(([si, v]) => ({ si, still: v.filter((x) => x !== null && x < NS.energy).length / fps, seen: v.filter((x) => x !== null).length / fps })).filter((x) => x.still > 0.3).sort((p, q) => q.still - p.still).slice(0, 8);
    console.log(`  стоит ${id}: ${worst.map((x) => `план ${x.si + 1} ${x.still.toFixed(1)} с из ${x.seen.toFixed(1)}`).join('; ')}`);
    const all = [...by.values()].flat().filter((x): x is number => x !== null).sort((p, q) => p - q), at = (q: number) => (all.length ? all[Math.floor(q * (all.length - 1))] : 0);
    console.log(`  энергия ${id.padEnd(8)} кадров ${String(all.length).padStart(5)}: 10% ${at(0.1).toFixed(2)}, 25% ${at(0.25).toFixed(2)}, 50% ${at(0.5).toFixed(2)}, 75% ${at(0.75).toFixed(2)}, 90% ${at(0.9).toFixed(2)}; ниже 0.05: ${pct(all.filter((x) => x < 0.05).length / Math.max(1, all.length))}, 0.1: ${pct(all.filter((x) => x < 0.1).length / Math.max(1, all.length))}, 0.2: ${pct(all.filter((x) => x < 0.2).length / Math.max(1, all.length))}, 0.35: ${pct(all.filter((x) => x < 0.35).length / Math.max(1, all.length))}, 0.6: ${pct(all.filter((x) => x < 0.6).length / Math.max(1, all.length))}, 1.0: ${pct(all.filter((x) => x < 1).length / Math.max(1, all.length))}, 2.0: ${pct(all.filter((x) => x < 2).length / Math.max(1, all.length))}`);
  }
  frozen.sort((p, q) => q.len - p.len);
  for (const f of frozen) norms.push(`frozen ${f.id}: план ${f.shot}, ${f.len.toFixed(2)} с подряд неподвижен (с ${f.from.toFixed(2)} с плана), норма до ${NF.max}`);
  // a fidget: a body that only flips between two poses on its spot while nothing changes around it (the staging's way
  // past the norms idle, still and frozen; the owner, 25 Nov 2026: «если персонаж что-то делает, он должен это делать»)
  const NFID = norm('fidget') as unknown as FidgetNorm;
  for (const si of inRange) {
    const sh = plan.shots[si];
    for (const [id, spec] of Object.entries(sh.actors)) {
      if (accepted(`fidget ${id}`, si + 1)) continue;
      // (the loop of a listener, its base and another pose in turn, is looked for only while the body is silent)
      const ownLines = said.filter((l) => l.who === id).map((l) => [l.t - starts[si], l.end - starts[si]] as [number, number]).filter(([a, b]) => b > 0 && a < sh.dur);
      for (const f of poseFlips(spec.act ?? [], sh.dur, NFID, ownLines)) {
        const holdsTool = (spec.props ?? []).length > 0 || ((spec as { holds?: unknown[] }).holds ?? []).length > 0;
        if (worksOnSomething(id, spec.place ?? [0, 0], f, (sh.fx ?? []) as never, ((sh as { props?: unknown[] }).props ?? []) as never, NFID.reach, holdsTool)) continue;
        norms.push(`fidget ${id}: план ${si + 1}, с ${f.from.toFixed(2)} по ${f.to.toFixed(2)} с ${f.others ? `только возвращается к позе ${f.a} между позами ${f.others.join(', ')}` : `только перебирает позы ${f.a} и ${f.b}`} (${f.flips} смен подряд), рядом ничего не меняется: герой должен делать дело (рука к предмету, предмет меняется, эффект и звук игры), а не дёргаться`);
      }
    }
  }
  // a stride held: a body that stands in the pose of a step or a run and goes nowhere (a shot grown past its walk)
  const NSH = norm('midstride') as unknown as StrideNorm;
  for (const [id, by] of strideBy) for (const [si, v] of by) {
    if (accepted(`midstride ${id}`, si + 1)) continue;
    for (const h of heldStrides(v, fps, NSH)) norms.push(`midstride ${id}: план ${si + 1}, ${h.len.toFixed(2)} с стоит в позе шага и никуда не идёт (с ${h.from.toFixed(2)} с плана, ступни врозь на ${h.apart.toFixed(2)} длины ноги), норма до ${NSH.seconds} с: путь героя должен идти до конца плана или кончаться позой остановки`);
  }
  norms.push(...norms2);
  // a step that starts anew after a cut: who walked into the cut goes on at under half its pace
  for (const st of strides) if (st.after !== undefined && st.after < st.before * NSTR.share && !accepted(`stride ${st.id}`, st.shot)) norms.push(`stride ${st.id}: план ${st.shot}, до склейки шёл ${st.before.toFixed(1)} стада в секунду, после неё ${st.after.toFixed(1)}: шаг начат заново`);
  // an action the map knows has its effect of the game; every picture of an effect is the game's own in the library
  const lost: string[] = [], noImage = new Set<string>();
  let fxCount = 0;
  for (const si of inRange) {
    const sh = plan.shots[si];
    fxCount += shotFx[si].filter((f) => (f.t ?? 0) >= 0 && (f.t ?? 0) < sh.dur).length;
    for (const m of missingEffects({ dur: sh.dur, actors: sh.actors as never, fx: shotFx[si], continued: sh.continued === true })) if (!accepted(`effect ${m.key} ${m.on}`, si + 1) && !accepted('effect', si + 1)) lost.push(`effect ${m.key} ${m.on}: план ${si + 1}, на ${(m.t ?? 0).toFixed(2)} с действие «${m.key}» без эффекта игры (${m.type})`);
    for (const image of fxImages(shotFx[si])) if (!gameImages().has(libraryKey(image))) noImage.add(image);
  }
  norms.push(...lost);
  // ---- decision 53: the mouth of who speaks, the black frames, the first shot of a place, the touches
  const mouthMiss: string[] = [];
  for (const [li, pics] of mouthPics) {
    const l = plan.lines![li], take = takeOf(l), si = shotAt(l.t);
    // (a second of a take that is mostly silent is not a second of speech)
    const voiced = take ? (a: number, b: number) => { const v = take.loud.slice(Math.floor(a / 0.05), Math.ceil(b / 0.05)); return v.length ? v.filter((x) => x > 0.12).length / v.length : 0; } : undefined;
    const bad = mouthWindows(pics, fps, N53.mouth.least, voiced).filter((w) => w.changes < w.need);
    if (bad.length && !accepted(`mouth ${l.who}`, si + 1)) mouthMiss.push(`mouth ${l.who}: план ${si + 1}, «${l.text}»: за ${bad[0].len.toFixed(1)} с речи с ${(l.t + bad[0].from).toFixed(2)} с ролика рот сменился ${bad[0].changes} раз, норма от ${bad[0].need}${bad.length > 1 ? ` (таких секунд ${bad.length})` : ''}`);
  }
  for (const [kind, x] of holdScales) if (!accepted(`minecraft hold ${kind}`, 0)) norms53.push(`minecraft hold ${kind}: scale ${x.scale} плана у предмета игры в руке не действует (размер игры; иначе size): ${x.shots.size} планов (${[...x.shots].slice(0, 8).join(', ')}${x.shots.size > 8 ? ', …' : ''}), у ${[...x.who].join(', ')}`);
  norms.push(...mouthMiss, ...norms53);
  // a frame all black: the lens in a block or in a thing (a frame filled under a title is black on purpose)
  const filled = (t: number) => captions.some((c) => c.back && t >= c.t0 - 1e-6 && t < c.t1);
  const blackBy = new Map<number, { from: number; to: number; why: string }>();
  for (const b of black) { if (filled(b.t)) continue; const x = blackBy.get(b.shot); if (x) x.to = b.t; else blackBy.set(b.shot, { from: b.t, to: b.t, why: b.why }); }
  for (const [shot, x] of blackBy) if (!accepted('empty black', shot)) norms.push(`empty black: план ${shot}, чёрный кадр с ${(x.from - starts[shot - 1]).toFixed(2)} по ${Math.min(plan.shots[shot - 1].dur, x.to - starts[shot - 1] + 1 / fps).toFixed(2)} с плана (${x.why})`);
  // the first shot of every place in the film: a wide shot of it, long enough to see it
  const NEST = norm('establishing'), zoneList = readLib<{ id: string; bounds: { min: number[]; max: number[] } }[]>('zones/index.json');
  const placeOf = (si: number) => { const sh = plan.shots[si], a0 = sh.at; return (sh.place as string | undefined) ?? zoneList.find((z) => a0[0] >= z.bounds.min[0] && a0[0] <= z.bounds.max[0] && a0[2] >= z.bounds.min[2] && a0[2] <= z.bounds.max[2])?.id ?? `${a0[0]},${a0[2]}`; };
  const seenPlaces = new Set<string>(), establishMiss: string[] = [];
  // a range of a plan (--shots) has the places of the shots before it shown already: its first shot is not a first one
  for (let si = 0; si < (inRange[0] ?? 0); si++) seenPlaces.add(placeOf(si));
  // a scene of a film made of scenes (a plan a scene: the prison, 1 Dec 2026) has the places the scenes before it showed
  // shown already: the plan names them (`shown`), else every scene asked a wide first shot of the prison the film opened in
  const shown = (plan as { shown?: unknown }).shown;
  for (const p of Array.isArray(shown) ? shown : []) if (typeof p === 'string') seenPlaces.add(p);
  for (const si of inRange) {
    const place = placeOf(si);
    if (seenPlaces.has(place)) continue;
    seenPlaces.add(place);
    const sh = plan.shots[si], cam = sh.cam as CamSpec & { eye?: number[]; look?: number[] }, main = (plan as { places?: Record<string, { main?: { at: number[]; size: number } }> }).places?.[place]?.main;
    const size = main?.size ?? NEST.size, toward = main ? main.at : cam.look;
    const far = cam.eye && toward ? Math.hypot(cam.eye[0] - toward[0], (cam.eye[1] ?? 0) - (toward[1] ?? 0), cam.eye[2] - toward[2]) : 0;
    const wide = cam.rig === 'wide' || far >= size - 1e-6;
    if ((!wide || sh.dur < NEST.seconds - 1e-6) && !accepted('establishing', si + 1)) establishMiss.push(`establishing: план ${si + 1}, первое появление места ${place}: ${!wide ? `объектив ${cam.rig ?? `точка в ${far.toFixed(1)} стада`}, нужен wide или своя точка от ${size} стад` : ''}${!wide && sh.dur < NEST.seconds ? '; ' : ''}${sh.dur < NEST.seconds - 1e-6 ? `длится ${sh.dur.toFixed(2)} с, нужно от ${NEST.seconds}` : ''}`);
  }
  norms.push(...establishMiss);
  // the things given from hand to hand: a thing leaves a hand at the moment the same thing comes into another
  for (const si of inRange) {
    const held = Object.entries(plan.shots[si].actors).flatMap(([id, a]) => (a.props ?? []).map((p) => ({ id, ...p })));
    touches.gives += held.filter((p) => p.t1 !== undefined && held.some((q) => q.id !== p.id && q.kind === p.kind && q.t0 !== undefined && Math.abs(q.t0 - p.t1!) < 0.06)).length;
  }
  // the words: the font of the series, not the pixels of the game's
  // (a thing of a hand gone for a shot or three and back: `continuity`)
  if (whole) for (const g of heldGaps(plan.shots as never, norm('continuity').shots)) if (!g.gone.some((n) => accepted(`continuity ${g.who}`, n))) norms.push(`continuity ${g.who}: ${g.kind} в руке в плане ${g.shot}, нет в ${g.gone.length > 1 ? 'планах' : 'плане'} ${g.gone.join(', ')}, снова в руке в плане ${g.back}: предмет выпал из постановки (или положи его в место, или дай в руку)`);
  if (whole && captions.length && !ui53?.words && !accepted('words', 0)) norms.push('words: в библиотеке не назван шрифт слов серии (fonts/words.json, tools/font-page.ts): надписи рисуются пиксельным шрифтом игры');
  // the library: the mouths of every hero's faces that move, a sick face green from below, the mobs the game's own (the
  // checks of packages/assets, decision 52)
  const roles = [...new Set(Object.keys(plan.cast).map(characterOf))], faceMiss: string[] = [], mobMiss: string[] = [], holdMiss: string[] = [];
  if (whole) {
    faceMiss.push(...faceArtMisses(library, roles, (gap) => accepted(gap, 0)));
    const kinds = new Set<string>();
    for (const sh of plan.shots) {
      for (const p of (sh.props ?? []) as { kind?: string }[]) if (p.kind) kinds.add(p.kind);
      for (const a of Object.values(sh.actors)) for (const p of a.props ?? []) kinds.add(p.kind);
    }
    // a film whose picture is kept (keptFilm: videos 6-10) is held to the creatures the rule knew before 4 Dec 2026: its
    // chickens of blocks stay as approved (the wolf and the chicken of the game came for video 3)
    const mobKinds = [...kinds].filter((k) => !keptFilm() || MOBS_BEFORE_WOLVES.includes(mobModelOf(k) ?? ''));
    mobMiss.push(...mobMisses(library, mobKinds, (gap) => accepted(gap, 0)));
    // the things in the hands that the game has as items but the library made of cells (ADR 0014)
    const heldKinds = plan.shots.flatMap((sh) => Object.values(sh.actors).flatMap((x) => (x.props ?? []).map((p) => p.kind)));
    holdMiss.push(...legacyHeldItems(heldKinds, ctx.whProps ?? {}, (gap) => accepted(gap, 0)));
  }
  norms.push(...faceMiss, ...mobMiss, ...holdMiss);
  // (the shots of the hero from behind over the part: the angle of the whole part, not of one shot)
  const backShare = heroBacks.length ? heroBacks.filter(Boolean).length / heroBacks.length : 0;
  if (whole && backShare > NBACK.scene && !accepted('back', 0)) norms.push(`back: со спины ${heroBacks.filter(Boolean).length} из ${heroBacks.length} планов героя (${pct(backShare)}), норма до ${pct(NBACK.scene)}: мало ракурсов на лицо`);
  // the words over the frame are in the game's own hand: its colours of chat, its font in the library
  const palette = new Set([...Object.values(GAME_COLORS), ...Object.values(plan.speakers ?? {}).map((x) => x.color.toLowerCase())]), odd = [...new Set(captions.map((c) => c.color.toLowerCase()).filter((c) => !palette.has(c)))];
  if (whole) for (const c of odd) if (!accepted('words', 0)) norms.push(`words: цвет надписи ${c} не из палитры чата игры (${Object.entries(GAME_COLORS).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  if (whole && captions.length && !ui53) norms.push(`words: в библиотеке нет картинок надписей игры (шрифта, полос, часов): собери библиотеку из архива игры`);
  for (const image of noImage) norms.push(`fx source: картинки ${image} нет среди текстур игры в библиотеке (собери библиотеку из архива игры)`);
  // the lines that start late
  const late = lateLines(said, starts, { cut: norm('late').cut, line: norm('late').line }).filter((x) => x.line.t >= f0 / fps - 1e-6 && x.line.t < f1 / fps && !accepted(`late ${x.line.who}`, shotAt(x.line.t) + 1));
  for (const x of late) norms.push(`late ${x.line.who}: план ${shotAt(x.line.t) + 1}, «${x.line.text}» начинается через ${x.late.toFixed(2)} с после ${x.after === 'cut' ? 'склейки' : 'прежней реплики'}, норма до ${x.after === 'cut' ? norm('late').cut : norm('late').line}`);
  // a take that drags its words
  const NP = norm('pace'), paced = (plan.lines ?? []).filter((l) => takeOf(l) && lettersOf(l.text) >= NP.letters), twice = (l: Line) => { try { return ((JSON.parse(fs.readFileSync(l.voice!.replace(/\.wav$/, '.json'), 'utf8')) as { takes?: number }).takes ?? 1) >= 2; } catch { return false; } },
    // a take that is already the faster of two holds the rule: the voice is never sped up, the take is not ordered a third time
    slow = paced.filter((l) => lettersOf(l.text) / takeOf(l)!.seconds < NP.min && !twice(l) && !accepted(`pace ${l.who}`, shotAt(l.t) + 1));
  // (a reference since 20 Nov 2026: these voices do not give the pace asked; a slow take is ordered once more when the
  // voices are ordered, and a plan is not refused for it)
  const count = (k: string) => gaps.filter((g) => g.startsWith(`${k} `) || g.startsWith(`${k}:`)).length;
  if (whole) {
    const sp = speechStats(said, total), NW = norm('wpm'), NM = norm('wpm minute'), NSP = norm('speech'), NSI = norm('silence'), n = plan.shots.length;
    if (sp.wpm < NW.min && !accepted('wpm', 0)) norms.push(`wpm: ${sp.wpm.toFixed(0)} слов в минуту (${sp.words} слов за ${total.toFixed(1)} с), норма от ${NW.min}`);
    for (const [m, w] of sp.minutes.entries()) if (w < NM.min && !accepted(`wpm minute ${m + 1}`, 0)) norms.push(w === 0 ? `wpm minute ${m + 1}: в минуте ${m + 1} нет речи, норма: речь в каждой минуте` : `wpm minute ${m + 1}: в минуте ${m + 1} слов ${w}, норма от ${NM.min}`);
    if (sp.share < NSP.min && !accepted('speech', 0)) norms.push(`speech: речь занимает ${pct(sp.share)} времени, норма от ${pct(NSP.min)}`);
    // a stretch without a voice may run longer when it is held by an action, not by silence (the owner, 25 Nov 2026:
    // a third less speech, more action): a body in action through it as the norm `action` counts it, or the sound
    // of an event in it (a step, a blow, water, a thing)
    const heldByAction = (t0: number, t1: number): boolean => {
      if ((plan.audio?.cues ?? []).some((c) => c.t >= t0 - 1e-6 && c.t < t1)) return true;
      let seen = 0, busy = 0;
      for (const si of inRange) {
        const s0 = starts[si], s1 = s0 + plan.shots[si].dur;
        if (s1 <= t0 || s0 >= t1) continue;
        const k0 = Math.max(0, Math.floor((t0 - s0) * fps)), k1 = Math.min(shotFrames.get(si) ?? 0, Math.ceil((t1 - s0) * fps));
        for (let k = k0; k < k1; k++) { seen++; for (const by of energy.values()) { const v = by.get(si)?.[k]; if (v !== null && v !== undefined && v >= NA.energy) { busy++; break; } } }
      }
      return seen > 0 && busy / seen >= NA.share;
    };
    const quietRuns = sp.silences.filter((x) => x.len > NSI.max + 1e-6 && !(x.len <= NSI.action + 1e-6 && heldByAction(x.from, x.from + x.len)) && !accepted('silence', shotAt(x.from) + 1));
    for (const x of quietRuns) norms.push(`silence: план ${shotAt(x.from) + 1}, ${x.len.toFixed(1)} с без голоса (с ${x.from.toFixed(1)} с ролика), норма до ${NSI.max}${x.len <= NSI.action + 1e-6 ? ` (до ${NSI.action} с действием тела или звуком события: здесь их нет)` : ` (с действием до ${NSI.action})`}`);
    const closeN = inRange.filter((si) => closeShot.get(si)).length, faceShare = closeN / n, actShare = acting.length / n;
    // (which shots are the faces is told with the miss: the author sees which ones to open)
    if (faceShare > NFACE.max && !accepted('faces', 0)) norms.push(`faces: крупных и по грудь ${closeN} из ${n} (${pct(faceShare)}), норма до ${pct(NFACE.max)}: планы ${inRange.filter((si) => closeShot.get(si)).map((si) => si + 1).join(', ')}`);
    if (actShare < NA.min && !accepted('action', 0)) norms.push(`action: средних и общих планов с телом в действии ${acting.length} из ${n} (${pct(actShare)}), норма от ${pct(NA.min)}`);
    const tracks = Array.isArray(plan.audio?.music) ? (plan.audio!.music as Track[]) : [];
    const music = musicIssues(tracks, starts, total, norm('music') as { min: number; max: number }, 1 / fps).filter((x) => !accepted('music', shotAt(x.at) + 1));
    for (const x of music) norms.push(`music: план ${shotAt(x.at) + 1}, ${x.why}`);
    // a track played round and the track's own silence inside a piece: the files of the music are measured once
    const heard = new Map<string, { seconds: number; quiet: [number, number][] } | null>();
    const soundOf = (file: string) => {
      if (!heard.has(file)) {
        const r = fs.existsSync(file) ? tryProgram('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'silencedetect=noise=-50dB:d=0.5', '-f', 'null', '-']) : null;
        const dur = r ? /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr) : null;
        if (!r || !dur) heard.set(file, null);
        else {
          const seconds = Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]), quiet: [number, number][] = [];
          const starts2 = [...r.stderr.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1]))), ends2 = [...r.stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
          starts2.forEach((a, k) => quiet.push([a, ends2[k] ?? seconds]));
          heard.set(file, { seconds, quiet });
        }
      }
      return heard.get(file) ?? null;
    };
    const gaps = musicGaps(tracks, total, soundOf, (norm('music quiet') as { max: number }).max).filter((x) => !accepted(x.kind === 'loop' ? 'music loop' : 'music quiet', shotAt(x.at) + 1));
    for (const x of gaps) norms.push(`${x.kind === 'loop' ? 'music loop' : 'music quiet'}: план ${shotAt(x.at) + 1}, ${x.why}`);
    // the music is given air: a stretch without speech at every change of the track, and at the end (the cliff of an act)
    const airless: string[] = [];
    for (const T of tracks.slice(1).map((x) => x.t).filter((t) => t > 0.5 && t < total - 0.5)) {
      const near = sp.silences.filter((x) => x.from < T + NAIR.near && x.from + x.len > T - NAIR.near).sort((p, q) => q.len - p.len)[0];
      if ((!near || near.len < NAIR.min - 1e-6) && !accepted('air', shotAt(T) + 1)) airless.push(`air: план ${shotAt(T) + 1}, смена музыки на ${T.toFixed(1)} с: рядом без речи ${near ? near.len.toFixed(1) : '0'} с, нужно от ${NAIR.min} (музыке не слышно смены)`);
    }
    const lastWord = said.reduce((m, l) => Math.max(m, l.end), 0);
    if (said.length && total - lastWord < NAIR.min - 1e-6 && !accepted('air', plan.shots.length)) airless.push(`air: план ${plan.shots.length}, конец: после последней реплики ${Math.max(0, total - lastWord).toFixed(1)} с, нужно от ${NAIR.min} (обрыв акта без речи, музыка в полный уровень)`);
    norms.push(...airless);
    const kinds2 = (k: string) => norms.filter((g) => g.startsWith(`${k} `) || g.startsWith(`${k}:`)).length;
    measured.push(
      { id: 'wall', value: `${count('wall')} случаев`, ok: count('wall') === 0 }, { id: 'slide', value: `${count('slide')} планов`, ok: count('slide') === 0 },
      { id: 'pause', value: `${count('pause')} планов`, ok: count('pause') === 0 }, { id: 'idle', value: `${count('idle')} случаев`, ok: count('idle') === 0 },
      { id: 'blocked', value: `${count('blocked')} планов`, ok: count('blocked') === 0 },
      { id: 'hand', value: `${kinds2('hand')} планов`, ok: kinds2('hand') === 0 }, { id: 'headroom', value: `${kinds2('headroom')} планов`, ok: kinds2('headroom') === 0 },
      { id: 'stride', value: `${kinds2('stride')} склеек`, ok: kinds2('stride') === 0 },
      { id: 'words', value: `${kinds2('words')} замечаний на ${captions.length} надписей`, ok: kinds2('words') === 0 },
      { id: 'effects', value: `${kinds2('effect')} действий без эффекта`, ok: kinds2('effect') === 0 }, { id: 'fx source', value: `${noImage.size} чужих или пропавших`, ok: noImage.size === 0 },
      { id: 'fx rate', value: `${(fxCount / (total / 60)).toFixed(0)} (всего ${fxCount})`, ok: null },
      { id: 'air', value: tracks.length ? `${airless.length} мест без воздуха на ${Math.max(0, tracks.length - 1)} смен и конец` : 'расписания нет', ok: tracks.length ? airless.length === 0 : null },
      { id: 'wpm', value: sp.wpm.toFixed(0), ok: sp.wpm >= NW.min },
      { id: 'wpm minute', value: sp.minutes.length ? `от ${Math.min(...sp.minutes)} до ${Math.max(...sp.minutes)}` : 'нет полной минуты', ok: sp.minutes.length ? Math.min(...sp.minutes) >= NM.min : null },
      { id: 'speech', value: pct(sp.share), ok: sp.share >= NSP.min },
      { id: 'silence', value: `${sp.silences.filter((x) => x.len > NSI.max).length} пауз дольше нормы, самая долгая ${(sp.silences[0]?.len ?? 0).toFixed(1)} с`, ok: quietRuns.length === 0 },
      { id: 'late', value: `${late.length} реплик из ${said.length}`, ok: late.length === 0 },
      { id: 'pace', value: paced.length ? `${slow.length} дублей из ${paced.length} медленнее и не перезаказаны, медиана ${med(paced.map((l) => lettersOf(l.text) / takeOf(l)!.seconds)).toFixed(1)}` : 'дублей нет', ok: null },
      { id: 'empty', value: `${empty.length} планов из ${n}`, ok: empty.length === 0 },
      { id: 'faces', value: `${pct(faceShare)} (${closeN} из ${n})`, ok: faceShare <= NFACE.max },
      { id: 'face pair', value: `${pairs.length} пар`, ok: pairs.length === 0 }, { id: 'hang', value: `${hangs.length} реплик`, ok: hangs.length === 0 },
      { id: 'still', value: stillBy.join(', ') || 'актёров нет', ok: stillWorst <= NS.share },
      { id: 'frozen', value: `${frozen.length} раз, дольше всего ${(frozen[0]?.len ?? 0).toFixed(1)} с`, ok: frozen.length === 0 },
      { id: 'action', value: `${pct(actShare)} (${acting.length} из ${n})`, ok: actShare >= NA.min },
      { id: 'sound', value: `${count('sound')} чужих`, ok: count('sound') === 0 }, { id: 'music loop', value: `${gaps.filter((x) => x.kind === 'loop').length} кусков`, ok: gaps.every((x) => x.kind !== 'loop') }, { id: 'music quiet', value: `${gaps.filter((x) => x.kind === 'quiet').length} мест`, ok: gaps.every((x) => x.kind !== 'quiet') },
      { id: 'music', value: tracks.length ? `${music.length} замечаний на ${tracks.length} кусков` : 'расписания нет', ok: tracks.length ? music.length === 0 : null },
      { id: 'mouth', value: `${mouthMiss.length} реплик из ${mouthPics.size} с лицом в кадре`, ok: mouthMiss.length === 0 },
      { id: 'badge', value: `${kinds2('badge')} случаев; лица в верхнем углу (четверть ширины, пятая часть высоты): слева ${pct(corners.left / Math.max(1, corners.frames))}, справа ${pct(corners.right / Math.max(1, corners.frames))} кадров`, ok: kinds2('badge') === 0 },
      { id: 'held prop', value: `${kinds2('held prop')} случаев`, ok: kinds2('held prop') === 0 },
      { id: 'grip', value: `${count('grip')} героев`, ok: count('grip') === 0 },
      { id: 'back', value: `${kinds2('back')} замечаний; со спины ${heroBacks.filter(Boolean).length} из ${heroBacks.length} планов героя`, ok: kinds2('back') === 0 },
      { id: 'asset', value: `${count('asset') - count('asset draft')} вне листа`, ok: count('asset') - count('asset draft') === 0 }, { id: 'asset draft', value: `${count('asset draft')} вне листа`, ok: count('asset draft') === 0 },
      { id: 'tool', value: `${kinds2('tool')} случаев`, ok: kinds2('tool') === 0 }, { id: 'dig', value: `${kinds2('dig')} случаев`, ok: kinds2('dig') === 0 },
      { id: 'lost', value: `${count('lost')} случаев`, ok: count('lost') === 0 }, { id: 'bodies', value: `${kinds2('bodies')} случаев`, ok: kinds2('bodies') === 0 }, { id: 'through', value: `${kinds2('through')} случаев`, ok: kinds2('through') === 0 }, { id: 'vanish', value: `${kinds2('vanish')} случаев`, ok: kinds2('vanish') === 0 }, { id: 'pose', value: `${kinds2('pose')} случаев`, ok: kinds2('pose') === 0 },
      { id: 'camera', value: `${kinds2('camera')} случаев`, ok: kinds2('camera') === 0 }, { id: 'jerk', value: `${kinds2('jerk')} случаев`, ok: kinds2('jerk') === 0 },
      { id: 'float', value: `${count('float')} случаев`, ok: count('float') === 0 }, { id: 'flight', value: `${kinds2('flight')} случаев`, ok: kinds2('flight') === 0 },
      { id: 'minecraft hold', value: `${kinds2('minecraft hold')} замечаний${holdTurns.size ? `; повороты сверх игры: ${[...holdTurns].join(', ')}` : ''}`, ok: kinds2('minecraft hold') === 0 },
      { id: 'establishing', value: `${establishMiss.length} мест из ${seenPlaces.size}`, ok: establishMiss.length === 0 },
      { id: 'gaze', value: `${kinds2('gaze')} случаев`, ok: kinds2('gaze') === 0 },
      { id: 'interaction', value: `${((touches.bodies + touches.things + touches.gives) / (total / 60)).toFixed(1)} (руки на героях ${touches.bodies}, на предметах ${touches.things}, передач ${touches.gives})`, ok: null },
      { id: 'face art', value: `${faceMiss.length} героев с замечаниями к лицам`, ok: faceMiss.length === 0 }, { id: 'mob', value: `${mobMiss.length} мобов не из модели игры`, ok: mobMiss.length === 0 },
    );
  }
  // a pose of an action held on (posehold.ts): a pose set once stays to the end of the scene
  if (whole) for (const h of poseHolds(plan.shots, (plan.lines ?? []) as { t: number; who?: string }[], { ...(norm('posehold') as { seconds: number; lines: number }), actions: actionPosesOf(poses as Record<string, unknown>) })) {
    if (!accepted(`posehold ${h.who}`, h.shot)) norms.push(`posehold ${h.who}: план ${h.shot}, поза ${h.pose} держится ${h.seconds.toFixed(1)} с (с ${h.from.toFixed(1)} с)${h.over.length ? `, через реплики ${h.over.join(', ')}` : ''}: действие на миг, потом поза назад`);
  }
  if (headDump) fs.writeFileSync(process.env.SANCHO_HEAD_DUMP!, headDump.join(String.fromCharCode(10)));
  // the rules on trial (standard.ts, advisory): their lines are warnings, they stop neither a draft nor a final render
  const warns = [...gaps.filter(isAdvisory), ...norms.filter(isAdvisory)];
  return { gaps: gaps.filter((g) => !isAdvisory(g)), norms: norms.filter((g) => !isAdvisory(g)), warns, measured, feet, turns: [...holdTurns] };
}
const planGaps = (f0: number, f1: number): string[] => planCheck(f0, f1).gaps;
/** the frames are the whole plan (the rules of a whole video are held to it, not to a piece) */
const whole = (f0: number, f1: number) => f0 === 0 && f1 >= Math.round(total * fps);
if (a.includes('--check')) {
  const { gaps, norms, warns, measured, feet, turns } = planCheck(0, Math.round(total * fps));
  // a lens that orbits round its hero with no reason (`cam.why`): the owner of 1 Dec 2026 on video 9, «Вот это
  // закрепление камеры мне вообще не нравится» (the hero stood in the middle and the world swam round her). The stager's
  // lens stands since (lens-hold.ts); an orbit is drawn only where a beat names it. A warning: it stops no render.
  {
    const orb = plan.shots.map((sh, i) => { const c = sh.cam as { on?: unknown; orbit?: number; why?: unknown }; return typeof c.on === 'string' && Math.abs(c.orbit ?? 0) >= 3 && !c.why && !accepted('orbit', i + 1) ? `${i + 1} (${Math.round(c.orbit!)}°)` : ''; }).filter(Boolean);
    if (orb.length) warns.push(`orbit: камера облетает героя без причины (cam.why) в ${orb.length} планах: ${orb.slice(0, 10).join(', ')}${orb.length > 10 ? ', …' : ''}; камера стоит, герой двигается в кадре (lens: 'hold' постановщика)`);
  }
  // a step in the air: a body whose place is lifted over the ground walks or enters, and the steps of its legs go on in
  // the air (the owner, 2 Dec 2026, video 10 at 8:27, b22: «идёт по воздуху»). A body in the air goes by `fly`
  // (core fly.ts): no steps, a lean into its way. A gap.
  // (a lifted place is not the air by itself: a pier, a deck, a roof carry who walks on them, the beach's plans; the
  // body's feet are asked over the ground at three moments of its walk, as the rule ground asks them)
  {
    // (the feet of a run are off the floor between its steps: the beach's runners on the pier, 0.65 over the planks)
    const AIR_GAP = 1.5;
    let solidsA: Solids | null | undefined;
    for (const [si, sh] of plan.shots.entries()) for (const [id, spec] of Object.entries(sh.actors ?? {})) {
      const place = ((spec as { place?: number[] }).place ?? []) as number[];
      const walks = ((spec as { act?: Record<string, unknown>[] }).act ?? []).filter((x) => x.walk !== undefined || x.enter !== undefined);
      if ((place[3] ?? 0) <= 0.3 || !walks.length || accepted(`airstep ${id}`, si + 1)) continue;
      solidsA ??= solidsOf();
      let air = 0, asked = 0;
      for (const x of walks) {
        const t0 = Number(x.t ?? 0), d = typeof x.dur === 'number' ? x.dur : sh.dur - t0;
        for (const k of [0.25, 0.5, 0.75]) {
          const u = Math.min(sh.dur - 0.02, t0 + d * k);
          if (u < 0) continue;
          asked++;
          const st = state(starts[si] + u), body = st.actors.find((a) => a.id === id), half = body ? rigMetricsOf(ctx.rigs, plan.cast, id).half ?? {} : {}, foot = body ? feetY(body as never, half) : null, T = body?.parts?.Torso;
          const top = foot !== null && T && solidsA ? solidsA.floor([T[0], foot + 0.3, T[2]], 0.6, 8) : null;
          // (a thing of the place carries too: the beach's pier and boats are things, not blocks)
          let onThing = false;
          if (foot !== null && T && (top === null || foot - top > AIR_GAP)) {
            const from: Vec3 = [T[0], foot + 0.3, T[2]], to: Vec3 = [T[0], foot - 0.9, T[2]];
            for (const q of st.props) { if (!/^set\d/.test(q.id)) continue; const x = thingOf(q); if (x && solidOf(x.model).segment(from, to, x.at, x.k) !== null) { onThing = true; break; } }
          }
          if (foot !== null && !onThing && (top === null || foot - top > AIR_GAP)) air++;
        }
      }
      if (asked && air * 2 > asked) gaps.push(`airstep ${id}: план ${si + 1}, герой на высоте ${place[3]} шагает по воздуху (walk/enter с t ${walks.map((x) => x.t ?? 0).join(', ')}): полёт ставь действием fly: [[x, z, высота], ...] с dur, ноги тогда не шагают`);
    }
  }
  // a block of the world before the hero on the whole way to it, a quarter of the frame and more (blockBefore), and a
  // hero's head cut by the left or right edge (edgeCut): the coordinator, 2 Dec 2026, video 10, b08 and b21, a trunk
  // of a tree over half the frame that the checks did not name. Warnings, with the side to move the lens to.
  {
    const NB = { share: 0.25, cut: 0.2, seconds: 0.4, top: 0.4 }, solidsB = groundSolids === undefined ? (groundSolids = solidsOf()) : groundSolids;
    const blocks: string[] = [], edges: string[] = [], tops: string[] = [], topsLow: string[] = [], arms: string[] = [];
    // (a hero in the air: a flight, a high lift or in another's hands; not one on a lifted place, a deck or a roof
    // carries it (x12 of the beach, Mikey on the stern at 7.5). A lens set for the ground
    // misses such a head (m01 of the test minute): a gap. On the ground the released films have such cuts the owner
    // took (10 in the beach and episode 1): a warning)
    const aloft = (si: number, id: string) => { const sp = plan.shots[si]?.actors?.[id] as { act?: { fly?: unknown; lift?: number }[] } | undefined; return !!sp && ((sp.act ?? []).some((x) => x.fly !== undefined || (x.lift ?? 0) >= 1) || !!heldSpec(si, id)); };
    // arms out to the sides held on (`arms`): a T longer than ARMS_FOR seconds out of an action of the beat (a swing of
    // a pose, a flight, a throw), a pose marked wide too (the coordinator, 3 Dec 2026, the test minute: the vampire's
    // standing float_hover a T in a close and a wide shot; the owner before: «поднятия рук»)
    const NP = norm('pose') as { arm: number; side: number; elbow: number }, ARMS_FOR = 0.6;
    const acting = (spec: { act?: Record<string, unknown>[] } | undefined, u: number) => ((spec?.act ?? []) as { t?: number; dur?: number; pose?: unknown; fly?: unknown; lift?: number; do?: string; cycle?: string; cdur?: number }[]).some((x) => {
      const t0 = x.t ?? 0, d = typeof x.dur === 'number' ? x.dur : 0.3;
      return (x.pose !== undefined && u >= t0 && u <= t0 + d + 0.4) || ((x.fly !== undefined || (x.lift ?? 0) >= 1) && u >= t0 && u <= t0 + d + 0.2) || (x.do === 'knocked' && u >= t0 && u <= t0 + 0.75) || (x.cycle !== undefined && u >= t0 && u <= t0 + (x.cdur ?? 99));
    });
    for (const [si, sh] of plan.shots.entries()) {
      const on = (sh.cam as { on?: unknown }).on;
      if (typeof on !== 'string') continue;
      const f0 = Math.round(starts[si] * fps), f1 = Math.max(f0 + 1, Math.round((starts[si] + sh.dur) * fps));
      let runB = 0, bestB = 0, sideB = 0, bodyB = false, atB = 0, runE = 0, bestE = 0, atE = 0, runT = 0, bestT = 0, atT = 0, cutT = 0;
      const runA = new Map<string, number>(), bestA = new Map<string, { n: number; at: number }>();
      for (let fr = f0; fr < f1; fr += 3) {
        // (the things of the place count too: a barrel at the lens is a block on the screen, b08 of video 10)
        const s = state(fr / fps), list = s.props.filter((q) => /^set\d/.test(q.id)).map((q) => thingOf(q)).filter((x): x is NonNullable<ReturnType<typeof thingOf>> => !!x), things = (from: Vec3, to: Vec3): number | null => { let best: number | null = null; for (const x of list) { const d = solidOf(x.model).segment(from, to, x.at, x.k); if (d !== null && (best === null || d < best)) best = d; } return best; }, hit = (from: Vec3, to: Vec3) => { const a = solidsB ? solidsB.segment(from, to, STOPS_SIGHT) : null, b2 = things(from, to); return a === null ? b2 : b2 === null ? a : Math.min(a, b2); };
        const b = blockBefore(s, on, W / H, hit, { halfOf: (id) => rigMetricsOf(ctx.rigs, plan.cast, id).half });
        // (a shot over the partner's shoulder with the speaker's face open is the reference's own: not a block)
        if (b && b.share >= NB.share && !shoulderShot(s, on, (id) => rigMetricsOf(ctx.rigs, plan.cast, id).half, W / H, b)) { runB += 3; if (runB > bestB) { bestB = runB; sideB = b.side; bodyB = b.body > b.share / 2; atB = fr / fps - starts[si] - (runB - 3) / fps; } } else runB = 0;
        if (edgeCut(s, (id) => rigMetricsOf(ctx.rigs, plan.cast, id).half, on, W, H) >= NB.cut) { runE += 3; if (runE > bestE) { bestE = runE; atE = fr / fps - starts[si] - (runE - 3) / fps; } } else runE = 0;
        const hc = headCut(s, (id) => rigMetricsOf(ctx.rigs, plan.cast, id).half, on, W, H);
        for (const a of s.actors) {
          const spec = plan.shots[si].actors?.[a.id] as { act?: Record<string, unknown>[] } | undefined, u = fr / fps - starts[si];
          if (a.visible && spec && tPose(a as never, NP) && !acting(spec, u)) {
            const n = (runA.get(a.id) ?? 0) + 3; runA.set(a.id, n);
            if (n > (bestA.get(a.id)?.n ?? 0)) bestA.set(a.id, { n, at: u - (n - 3) / fps });
          } else runA.set(a.id, 0);
        }
        if (hc.big && hc.cut >= NB.top) { runT += 3; if (runT > bestT) { bestT = runT; atT = fr / fps - starts[si] - (runT - 3) / fps; } cutT = Math.max(cutT, hc.cut); } else runT = 0;
      }
      if (bestB / fps >= NB.seconds && !accepted(`block ${on}`, si + 1)) {
        const where = sideB > 0.3 ? 'справа' : sideB < -0.3 ? 'слева' : 'посередине', move = sideB > 0.3 ? 'левее' : sideB < -0.3 ? 'правее' : 'сбоку или выше';
        blocks.push(`${si + 1} с ${atB.toFixed(2)} с, ${(bestB / fps).toFixed(1)} с, ${bodyB ? 'чужое тело' : 'блок'} ${where}: объектив ${move}`);
      }
      if (bestE / fps >= NB.seconds && !accepted(`edge ${on}`, si + 1)) edges.push(`${si + 1} с ${atE.toFixed(2)} с, ${(bestE / fps).toFixed(1)} с`);
      for (const [id, b] of bestA) if (b.n / fps >= ARMS_FOR && !accepted(`arms ${id}`, si + 1)) arms.push(`${id} план ${si + 1} с ${b.at.toFixed(2)} с, ${(b.n / fps).toFixed(1)} с (поза ${(plan.shots[si].actors?.[id] as { pose?: string } | undefined)?.pose ?? 'rest'})`);
      if (bestT / fps >= NB.seconds && !accepted(`topcut ${on}`, si + 1)) (aloft(si, on) ? tops : topsLow).push(`topcut ${on}: план ${si + 1} с ${atT.toFixed(2)} с, ${(bestT / fps).toFixed(1)} с, ${cutT >= 1 ? 'головы в кадре нет, видно тело' : `голова срезана верхним или нижним краем на ${Math.round(cutT * 100)}%`} в среднем или крупном плане: объектив на высоту головы или дальше`);
    }
    if (blocks.length) warns.push(`block: блок, предмет или чужое тело между объективом и героем закрывает четверть кадра и больше: план ${blocks.slice(0, 8).join('; план ')}`);
    // (a head cut over the top or under the bottom in a medium shot or closer is a gap: the coordinator, 3 Dec 2026)
    gaps.push(...tops);
    if (topsLow.length) warns.push(`topcut: ${topsLow.slice(0, 8).map((x) => x.replace(/^topcut /, '')).join('; ')}`);
    // moves without a purpose (`extra`, purpose.ts): the owner, 3 Dec 2026, «слишком много рандомных движений… в рефе
    // всё по существу». A change of pose, a hop, a turn that no action of the beat explains, and the moves the render
    // adds to every body. Target 0; a warning
    {
      const found: string[] = [];
      let count = 0, runs = false;
      for (const [si, sh] of plan.shots.entries()) for (const [id, spec] of Object.entries(sh.actors ?? {})) {
        const sp = spec as { act?: { gait?: string; walk?: unknown; enter?: unknown }[] };
        if ((sp.act ?? []).some((x) => x.gait === 'run' && (x.walk !== undefined || x.enter !== undefined))) runs = true;
        if (accepted(`extra ${id}`, si + 1)) continue;
        // (the events of the shot: its effects, a thing of the place that flies, comes or goes: a throw, a bouquet)
        const events = [...((sh.fx ?? []) as { t?: number }[]), ...(((sh as { props?: { tm?: number; t0?: number; t1?: number }[] }).props ?? []).flatMap((q) => [q.tm, q.t0, q.t1].filter((t): t is number => typeof t === 'number' && t > 0.05).map((t) => ({ t }))))];
        const ex = extraMoves(spec as never, events);
        count += ex.length;
        if (ex.length) found.push(`${id} план ${si + 1}: ${ex.slice(0, 3).map((e) => `${e.what} на ${e.t.toFixed(2)} с`).join(', ')}${ex.length > 3 ? ` и ещё ${ex.length - 3}` : ''}`);
      }
      const life = accepted('extra life', 1) ? [] : lifeExtras(plan as never, runs);
      if (count || life.length) warns.push(`extra: движения без действия бита ${count} (цель 0)${found.length ? `: ${found.slice(0, 8).join('; ')}${found.length > 8 ? `; ещё ${found.length - 8} планов` : ''}` : ''}${life.length ? `${found.length ? '; ' : ': '}сам рендер: ${life.join('; ')}` : ''}. Без события бита герой стоит: моргает и говорит ртом; жест только по смыслу (gesture бита) или с причиной (why)`);
    }
    if (arms.length) warns.push(`arms: руки в стороны (Т) дольше ${ARMS_FOR} с без действия бита: ${arms.slice(0, 8).join('; ')}; опусти руки в позе или дай им дело`);
    if (edges.length) warns.push(`edge: голова героя срезана краем кадра: план ${edges.slice(0, 8).join('; план ')}; отведи объектив или поверни на героя`);
  }
  // a carry: the hands of who holds on the held body, no air between (carry.ts; the owner after video 10, 2 Dec 2026:
  // «переноска с воздухом между героями»). A gap: the hands farther than CARRY_AIR studs from the held torso.
  {
    const CARRY_AIR = 0.35;
    for (const [si, sh] of plan.shots.entries()) for (const id of Object.keys(sh.actors ?? {})) {
      const h = heldSpec(si, id);
      if (!h || accepted(`carry ${id}`, si + 1)) continue;
      let worst = 0, when = 0;
      const f0 = Math.round(starts[si] * fps), f1 = Math.max(f0 + 1, Math.round((starts[si] + sh.dur) * fps));
      for (let fr = f0; fr < f1; fr += 3) {
        const s = state(fr / fps), held = s.actors.find((x) => x.id === id), by = s.actors.find((x) => x.id === h.by);
        if (!held || !by) continue;
        const g = carryGap(by as never, rigMetricsOf(ctx.rigs, plan.cast, by.id).half ?? {}, held as never, rigMetricsOf(ctx.rigs, plan.cast, id).half ?? {}, h.grip) ?? 0;
        if (g > worst) { worst = g; when = fr / fps - starts[si]; }
      }
      if (worst > CARRY_AIR) gaps.push(`carry ${id}: план ${si + 1}, ладони ${h.by} в ${worst.toFixed(2)} стада от тела ${id} (с ${when.toFixed(2)} с плана, хват ${h.grip}): поза держащего не обнимает тело, возьми carry_front, carry_box или hold_item_forward`);
    }
    // two bodies that rise together with no carry between them (b18 of video 10: «JJ несёт Майки» staged as two lifts)
    const fake: string[] = [];
    for (const [si, sh] of plan.shots.entries()) {
      const ups = Object.entries(sh.actors ?? {}).filter(([id, spec]) => !heldSpec(si, id) && ((spec as { act?: { lift?: number }[] }).act ?? []).some((x) => typeof x.lift === 'number' && x.lift >= 0.5)).map(([id]) => id);
      if (ups.length >= 2 && !Object.keys(sh.actors ?? {}).some((id) => heldSpec(si, id)) && !accepted('carry', si + 1)) fake.push(`${si + 1} (${ups.join(', ')})`);
    }
    if (fake.length) warns.push(`carry: два героя поднимаются вместе без переноски в ${fake.length} планах: ${fake.slice(0, 8).join(', ')}; если один несёт другого, у несомого held: { by, grip }, иначе между ними воздух`);
  }
  // a run without a lean (the owner after video 10: «намного хуже, чем в референсе»; the reference's runner leans a
  // quarter and swings wide): a plan that runs with the plain reference look is told. A warning.
  {
    const look = (plan as { steps?: { look?: unknown } }).steps?.look, lean = look === 'reference' ? 8 : typeof look === 'object' && look ? ((look as { run?: { lean?: number } }).run?.lean ?? 14) : 14;
    const runs = plan.shots.filter((sh) => Object.values(sh.actors ?? {}).some((a) => ((a as { act?: { walk?: unknown; gait?: unknown }[] }).act ?? []).some((x) => x.walk !== undefined && /^(run|sprint|flee|chase)$/.test(String(x.gait ?? ''))))).length;
    if (runs && lean < 15) warns.push(`run: бег в ${runs} планах без наклона (${lean}°): у референса бегущий наклонён на четверть и машет руками широко; поставь сцену заново (постановщик пишет живой бег)`);
  }
  // a creature that flies across a shot in one frame (a bat with `to` and no `frames`): the owner after video 10, 2 Dec
  // 2026, «мышь летит без анимации». The stager flaps it (stager.ts flapping); a plan staged by hand is told. A warning.
  {
    const still = plan.shots.flatMap((sh, i) => (((sh as { props?: { kind: string; to?: unknown; frames?: unknown }[] }).props ?? []).filter((p) => /^bat(_|$)/.test(p.kind) && p.to !== undefined && !p.frames).map((p) => `${p.kind} ${i + 1}`)));
    if (still.length) warns.push(`mob: летучая мышь летит одним кадром, без взмахов, в ${still.length} местах: ${[...new Set(still)].slice(0, 10).join(', ')}; frames: [<имя>_up, _mid, _down, _rise], every 0.06 (постановщик ставит их сам)`);
  }
  // a body that stands on its spot and hops: two and more small lifts in a shot with no step, run or move of its own
  // (the fixers' «wake» hops of 0.16 blocks against idle and frozen, the old manner's spring on every word): the owner
  // after video 10, 2 Dec 2026, «персонажи балуются». A body at rest breathes by the life of the render. A warning.
  {
    const bob: string[] = [];
    for (const [i, sh] of plan.shots.entries()) for (const [id, spec] of Object.entries(sh.actors ?? {})) {
      const acts = ((spec as { act?: Record<string, unknown>[] }).act ?? []);
      if (acts.some((x) => x.walk !== undefined || x.enter !== undefined || x.move !== undefined || x.run !== undefined)) continue;
      const hops = acts.filter((x) => typeof x.lift === 'number' && (x.lift as number) > 0 && (x.lift as number) <= 0.4).length;
      if (hops >= 2 && !accepted(`bob ${id}`, i + 1)) bob.push(`${id} ${i + 1} (${hops})`);
    }
    if (bob.length) warns.push(`bob: герой подпрыгивает на месте без шага и действия в ${bob.length} планах: ${bob.slice(0, 10).join(', ')}${bob.length > 10 ? ', …' : ''}; стоящий герой дышит сам (жизнь рендера), подскоки wake и пружинка на словах не нужны`);
  }
  // white clouds over a night sky (`sky`): the clouds of the library are glowing boxes the presets of light do not tint
  {
    const NSKY = norm('sky') as unknown as { bright: number };
    const night = plan.shots.map((sh, i) => (/moon|night|dark/.test(String((sh as { light?: unknown }).light ?? '')) ? i + 1 : 0)).filter(Boolean);
    if (night.length) {
      let bright = 0;
      for (const z of readLib<{ id: string }[]>('zones/index.json')) {
        const file = path.join(library, 'zones', `${z.id}.json`);
        if (!fs.existsSync(file)) continue;
        const zone = JSON.parse(fs.readFileSync(file, 'utf8')) as { parts?: { path?: string; color?: number[]; transparency?: number }[] } | { path?: string; color?: number[]; transparency?: number }[];
        for (const p of (Array.isArray(zone) ? zone : zone.parts ?? [])) if (/\.cloud\d+$/.test(p.path ?? '') && p.color) bright = Math.max(bright, Math.max(...p.color) * (1 - (p.transparency ?? 0)));
      }
      if (bright > NSKY.bright && !accepted('sky', night[0])) warns.push(`sky: облака библиотеки ${Math.round(bright)} из 255 на ночном небе в ${night.length} планах (${night.slice(0, 8).join(', ')}${night.length > 8 ? ', …' : ''}): белые коробки читаются как дыры; node series/tools/cloud-tone.mjs <библиотека>`);
    }
  }
  const slide = feet.reduce<PlanCheck['feet'][number] | null>((w, x) => (!w || x.slid > w.slid ? x : w), null);
  const kinds = new Map<string, number>();
  for (const g of gaps) { const k = g.split(/[ :]/)[0]; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  console.log(gaps.length ? `план ${plan.id}: пропуски (${gaps.length}: ${[...kinds].map(([k, n]) => `${k} ${n}`).join(', ')}):\n  ${gaps.join('\n  ')}` : `план ${plan.id}: ${plan.shots.length} планов, ${total.toFixed(1)} с, пропусков нет`);
  // --feet: the measure of every shot (how far the soles went over the ground while they stood on it)
  if (a.includes('--feet')) for (const x of feet.filter((y) => y.way > 0.05 || y.slid > 0.01)) console.log(`  план ${String(x.shot).padStart(3)}  ${x.actor.padEnd(8)} ступни по земле ${x.slid.toFixed(2).padStart(6)} стада на ногу, путь тела ${x.way.toFixed(2).padStart(6)}${x.way > 0.05 ? `  (${((100 * x.slid) / x.way).toFixed(1)}%)` : ''}`);
  if (slide) console.log(`ступни: больше всего проехали у ${slide.actor} в плане ${slide.shot}: ${slide.slid.toFixed(2)} стада на ногу при пути тела ${slide.way.toFixed(2)}`);
  // the standard of a cartoon: what the plan misses of it (a final render does not start on a miss), and with --table
  // every rule beside what the plan shows; --video adds the measure of a finished file to the table
  const kindsN = new Map<string, number>();
  for (const g of norms) { const k = g.split(/[ :]/)[0]; kindsN.set(k, (kindsN.get(k) ?? 0) + 1); }
  // (an item of the game turned in the hand beyond the game's own hold: named, so the author sees the override)
  if (turns.length) console.log(`minecraft hold: повороты сверх руки игры: ${turns.join(', ')}`);
  if (a.includes('--crowd')) for (const l of crowdShares) console.log(l);
  console.log(norms.length ? `стандарт: промахи (${norms.length}: ${[...kindsN].map(([k, n]) => `${k} ${n}`).join(', ')}):\n  ${norms.join('\n  ')}` : 'стандарт: выполнен');
  // the rules on trial: told, they stop nothing (look at each on the frame; a true one is to be mended, a false one told to the engineer)
  if (warns.length) {
    const kindsW = new Map<string, number>();
    for (const g of warns) { const k = g.split(/[ :]/)[0]; kindsW.set(k, (kindsW.get(k) ?? 0) + 1); }
    console.log(`стандарт: предупреждения (${warns.length}: ${[...kindsW].map(([k, n]) => `${k} ${n}`).join(', ')}; правила на пробе, не останавливают ни черновик, ни финал):\n  ${warns.join('\n  ')}`);
  }
  if (a.includes('--table') || opt('--measures')) {
    const video = opt('--video'), rows = [...measured];
    if (video) {
      const m = motionOf(path.resolve(video)), N = { cuts: norm('cuts'), med: norm('shot median'), p90: norm('shot p90'), ch: norm('change'), st: norm('still picture') };
      rows.push({ id: 'cuts', value: String(m.cutsPerMin), ok: (m.cutsPerMin ?? 0) >= N.cuts.min }, { id: 'shot median', value: `${m.shotLen.median} с`, ok: (m.shotLen.median ?? 0) <= N.med.max },
        { id: 'shot p90', value: `${m.shotLen.p90} с`, ok: (m.shotLen.p90 ?? 0) <= N.p90.max }, { id: 'change', value: String(m.diff.p50), ok: m.diff.p50 >= N.ch.min },
        { id: 'still picture', value: `${m.stillRuns}${m.longestStill.length ? `, до ${m.longestStill[0][1]} с` : ''}`, ok: m.stillRuns / Math.max(1, m.seconds / 60) <= N.st.perMin && (m.longestStill[0]?.[1] ?? 0) <= N.st.max });
    }
    if (a.includes('--table')) console.log(standardTable(rows, { only: video ? ['file', 'plan', 'voice'] : ['plan', 'voice'] }));
    // --measures: the same as data, for the registry of a series
    if (opt('--measures')) fs.writeFileSync(path.resolve(opt('--measures')!), JSON.stringify({ id: plan.id, plan: planHash, seconds: total, shots: plan.shots.length, gaps: gaps.length, norms: norms.length, measured: rows }, null, 1) + '\n');
  }
  checkMemo?.save(gaps.length || norms.length ? 1 : 0);
  process.exit(gaps.length || norms.length ? 1 : 0);
}

// ---------------------------------------------------------------- steps
/** The world's solid boxes, when the library has them. */
function solidsOf(): Solids | null {
  const files = readLib<{ chunk: string }[]>('zones/index.json').map((z) => `zones/${z.chunk}.solid.json`);
  return files.every((f) => fs.existsSync(path.join(library, f))) ? new Solids(files.map((f) => readLib<ZoneSolids>(f))) : null;
}
/** A sound for every moment a sole comes down onto the ground while its body goes: by the ground under it (planks in
 *  the rectangles the plan names, grass elsewhere), quieter the farther from the lens. */
function footfalls(f0: number, f1: number, steps: Steps): Cue[] {
  // (the footfalls of these frames counted before, by the print of the plan: memo.ts. Every frame of the range is
  // evaluated to hear a sole come down: 9 s for 130 shots of the film, a dozen times a run)
  const keptSteps = keysKept?.text(`steps ${f0}-${f1}`);
  if (keptSteps !== undefined) return JSON.parse(keptSteps) as Cue[];
  const out = footfallsNow(f0, f1, steps);
  keysKept?.putText(`steps ${f0}-${f1}`, JSON.stringify(out));
  return out;
}
function footfallsNow(f0: number, f1: number, steps: Steps): Cue[] {
  const solids = solidsOf(), out: Cue[] = [];
  if (!solids || !steps.grass.length) return out;
  const stands = (a: SceneState['actors'][number]) => {
    const half = a.visible && a.parts ? rigMetricsOf(ctx.rigs, plan.cast, a.id).half : undefined;
    return half ? soles(a, half).map((q) => { const top = solids.floor(q.at); return { at: q.at, down: top !== null && q.low - top <= GROUNDED }; }) : [];
  };
  let prev: SceneState | null = null, prevShot = -1, k = 0;
  for (let i = f0; i < f1; i++) {
    const time = i / fps, s = state(time), si = shotIndexAt(resolved.shots, time);
    if (si === prevShot && prev) {
      for (const a of s.actors) {
        const before = prev.actors.find((o) => o.id === a.id);
        if (!a.parts?.Torso || !before?.parts?.Torso || !before.visible) continue;
        const went = Math.hypot(a.parts.Torso[0] - before.parts.Torso[0], a.parts.Torso[2] - before.parts.Torso[2]) * fps;
        if (went < 1.5) continue;
        const now = stands(a), was = stands(before);
        for (const [j, q] of now.entries()) {
          if (!q.down || !was[j] || was[j].down) continue;
          const wood = (steps.woodIn ?? []).some(([x0, z0, x1, z1]) => q.at[0] >= x0 && q.at[0] <= x1 && q.at[2] >= z0 && q.at[2] <= z1) && steps.wood?.length;
          const files = wood ? steps.wood! : steps.grass, far = Math.hypot(q.at[0] - s.camera.cf[0], q.at[1] - s.camera.cf[1], q.at[2] - s.camera.cf[2]);
          out.push({ t: r3(time), file: files[k++ % files.length], gain: Math.round(((steps.gain ?? -10) + (went > 11 ? 2 : 0) - Math.min(14, 20 * Math.log10(Math.max(1, far / 12)))) * 10) / 10 });
        }
      }
    }
    prev = s; prevShot = si;
  }
  return out;
}
/** The sounds of the plan that come from nowhere the plan allows: not a file of a catalog of the licensed library, not
 *  the game's own sound, not a voice take. */
function strangeSounds(): string[] {
  const src = plan.audio?.sources;
  if (!src) return [];
  const known = new Set<string>();
  for (const c of src.catalogs ?? []) for (const x of (JSON.parse(fs.readFileSync(c, 'utf8')) as { assets: { path: string }[] }).assets) known.add(path.resolve(x.path));
  const inside = (dir: string | undefined, f: string) => !!dir && path.resolve(f).startsWith(path.resolve(dir) + path.sep);
  const music = plan.audio?.music, files = new Set<string>([
    ...(Array.isArray(music) ? music.map((m) => m.file) : music ? [music.file] : []).filter((f): f is string => !!f),
    ...(plan.audio?.cues ?? []).map((c) => c.file), ...(plan.audio?.steps?.grass ?? []), ...(plan.audio?.steps?.wood ?? []),
    ...(plan.lines ?? []).map((l) => l.voice).filter((f): f is string => !!f),
  ]);
  return [...files].filter((f) => !known.has(path.resolve(f)) && !inside(src.game, f) && !inside(src.voice, f)).map((f) => `sound ${path.basename(f)}: не из каталога библиотеки, не из звуков игры и не дубль голоса (${f})`);
}

// ---------------------------------------------------------------- how large the heroes are in the frame
/** How large the heroes in sight are at a moment, in shares of the frame's height: `body` is the tallest body (its
 *  boxes through the lens, as posed), `head` the largest head (by its distance, so a bow or a tilt does not change the
 *  size of the shot). A hero is in sight while the middle of its head or of its torso is inside the frame; a body that
 *  reaches behind the lens fills the frame. Nobody in sight: undefined (an insert of a thing, an empty place). */
function heroShare(s: SceneState): { body: number; head: number } | undefined {
  const cam = inv(s.camera.cf), k = 1 / Math.tan(rad(s.camera.fovY) / 2), aspect = W / H;
  const ndc = (p: Vec3): [number, number, number] | undefined => { const q = point(cam, p); return q[2] < -0.05 ? [((q[0] / -q[2]) * k) / aspect, (q[1] / -q[2]) * k, -q[2]] : undefined; };
  let best: { body: number; head: number } | undefined;
  for (const a of s.actors) {
    const half = a.visible && a.parts ? rigMetricsOf(ctx.rigs, plan.cast, a.id).half : undefined;
    if (!half || !a.parts) continue;
    const mid = (p: 'Head' | 'Torso') => (a.parts![p] ? ndc(position(a.parts![p]!)) : undefined);
    const inSight = (c?: [number, number, number]) => !!c && Math.abs(c[0]) < 1 && Math.abs(c[1]) < 1;
    const headAt = mid('Head');
    if (!inSight(headAt) && !inSight(mid('Torso'))) continue;
    let lo = Infinity, hi = -Infinity, behind = false;
    for (const [pn, c] of Object.entries(a.parts)) {
      const h = half[pn as R6Part];
      if (!h || !c) continue;
      for (let m = 0; m < 8; m++) {
        const q = ndc(point(c, [(m & 1 ? 1 : -1) * h[0] * a.scale, (m & 2 ? 1 : -1) * h[1] * a.scale, (m & 4 ? 1 : -1) * h[2] * a.scale]));
        if (!q) behind = true; else { lo = Math.min(lo, q[1]); hi = Math.max(hi, q[1]); }
      }
    }
    const head = inSight(headAt) && half.Head ? (half.Head[1] * a.scale * k) / headAt![2] : 0;
    best = { body: Math.max(best?.body ?? 0, behind ? 9 : (hi - lo) / 2), head: Math.max(best?.head ?? 0, head) };
  }
  return best;
}
/** the name of a shot's size by the share of the frame's height the largest head takes (a body is four heads tall: a
 *  frame cut at the chest holds about two heads, at the waist under three) */
const SIZES: [number, string][] = [[0.65, 'крупный'], [0.475, 'по грудь'], [0.35, 'по пояс'], [0.15, 'в рост'], [0.05, 'общий'], [0, 'дальний']];
if (a.includes('--sizes')) {
  // a wide shot where no hero takes a fifth of the frame's height is held no longer than two seconds (or the camera
  // comes closer): the note to the first episode
  const SMALL = 0.2, HOLD = 2;
  const count = new Map<string, number[]>(), long: string[] = [];
  const med = (xs: number[]) => [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)];
  const pc = (x: number) => (x >= 9 ? ' >кадра' : `${Math.round(x * 100)}%`.padStart(7));
  console.log('план  длит.  тело героя: мин / медиана / макс   голова, медиана   мельче 1/5   размер');
  for (const [i, sh] of plan.shots.entries()) {
    const f0 = Math.round(starts[i] * fps), f1 = Math.round((starts[i] + sh.dur) * fps);
    const body: number[] = [], head: number[] = [];
    let small = 0;
    for (let f = f0; f < f1; f++) { const x = heroShare(state(f / fps)); if (!x) continue; body.push(x.body); head.push(x.head); if (x.body < SMALL) small++; }
    const size = head.length ? SIZES.find(([min]) => med(head) >= min)![1] : 'без героев';
    count.set(size, [...(count.get(size) ?? []), i + 1]);
    if (small / fps > HOLD) long.push(`план ${i + 1}: ${(small / fps).toFixed(1)} с`);
    console.log(`${String(i + 1).padStart(4)}  ${sh.dur.toFixed(1).padStart(5)}  ${body.length ? `${pc(Math.min(...body))} / ${pc(med(body))} / ${pc(Math.max(...body))}        ${pc(med(head))}` : '           героев в кадре нет               '}       ${(small / fps).toFixed(1).padStart(5)} с    ${size}`);
  }
  console.log([...SIZES.map(([, n]) => n), 'без героев'].filter((n) => count.has(n)).map((n) => `${n}: ${count.get(n)!.length} (${count.get(n)!.join(', ')})`).join('\n'));
  const near = (count.get('крупный')?.length ?? 0) + (count.get('по грудь')?.length ?? 0);
  console.log(`крупных и по грудь ${near} из ${plan.shots.length}; герои мельче пятой части кадра дольше ${HOLD} с: ${long.length ? long.join('; ') : 'нет'}`);
  process.exit(0);
}

// ---------------------------------------------------------------- framing
// The owner's notes to the first video (24.11): «объекты не в центре, выглядит не очень», «они почти не в кадре»,
// «другая поза и без изменения камеры другая» (a jump cut), «в конце кадра лишнее время, где просто стоят». --frame
// tells, shot by shot, where the heroes of the shot stand in the frame (the middle of their heads, 0 the middle of the
// frame, -1 and 1 its edges), who is cut by the frame's side or top and how long, the time at the end of the shot where
// nothing happens, and two shots in a row with nearly the same lens. --fix writes the plan back with the lens turned to
// the heroes (its height kept), the angle of view opened so they fit, and the empty tails cut (the lines and sounds
// after a cut tail move up with it). A hero near the lens behind the others (a shoulder in the foreground) is not one
// the shot frames; a close shot may cut a body at its sides.
if (a.includes('--frame')) {
  const aspect = W / H, fix = a.includes('--fix');
  const OFF = 0.14, EDGE = 0.95, TAIL = 0.45, KEEP = 0.3, MIN_DUR = 1.0, CLOSE = 0.475, FOV_MAX = 70;
  const toNdc = (s: SceneState) => {
    const cam = inv(s.camera.cf), k = 1 / Math.tan(rad(s.camera.fovY) / 2);
    return { k, at: (p: Vec3): [number, number, number] | undefined => { const q = point(cam, p); return q[2] < -0.05 ? [((q[0] / -q[2]) * k) / aspect, (q[1] / -q[2]) * k, -q[2]] : undefined; } };
  };
  const halfOf = (id: string) => rigMetricsOf(ctx.rigs, plan.cast, id).half;
  type Seen = { id: string; head: Vec3; hx: number; depth: number; lo: number; hi: number; top: number; close: boolean; cut: boolean };
  const med = (xs: number[]) => [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)];
  const trims: { end: number; by: number }[] = [];
  let turned = 0, opened = 0;
  console.log('план  длит.  центр героев по x   режет край (кто, с)            пустой хвост   правка');
  for (const [i, sh] of plan.shots.entries()) {
    const f0 = Math.round(starts[i] * fps), f1 = Math.max(f0 + 1, Math.round((starts[i] + sh.dur) * fps));
    const samples: Seen[][] = [];
    let lastEvent = f0, prevRaw: SceneState | null = null;
    for (let f = f0; f < f1; f++) {
      const time = f / fps, raw = evaluate(ctx, time);
      // the last moment something happens: a body moves, a face changes, a line is spoken, a spark flies
      let happens = (plan.lines ?? []).some((l) => time >= l.t - 1e-6 && time < l.t + lineDur(l)) || sparksAt(time).length > 0;
      if (prevRaw) for (const x of raw.actors) {
        const b = prevRaw.actors.find((o) => o.id === x.id), h = x.visible && x.parts ? halfOf(x.id) : undefined;
        if (b && h && (bodyMotion(b, x, h) > MOVES || b.face !== x.face)) happens = true;
      }
      if (happens) lastEvent = f;
      prevRaw = raw;
      if ((f - f0) % 2) continue;
      const s = state(time), n = toNdc(s), seen: Seen[] = [];
      for (const x of s.actors) {
        const half = x.visible && x.parts ? halfOf(x.id) : undefined;
        if (!half || !x.parts?.Head || !half.Head) continue;
        const head = position(x.parts.Head), h = n.at(head);
        if (!h || Math.abs(h[0]) > 1 || Math.abs(h[1]) > 1) continue;
        let lo = Infinity, hi = -Infinity, top = -Infinity, behind = false;
        for (const [pn, c] of Object.entries(x.parts)) {
          const hh = half[pn as R6Part];
          if (!hh || !c) continue;
          for (let m = 0; m < 8; m++) {
            const q = n.at(point(c, [(m & 1 ? 1 : -1) * hh[0] * x.scale, (m & 2 ? 1 : -1) * hh[1] * x.scale, (m & 4 ? 1 : -1) * hh[2] * x.scale]));
            if (!q) { behind = true; continue; }
            lo = Math.min(lo, q[0]); hi = Math.max(hi, q[0]); top = Math.max(top, q[1]);
          }
        }
        const close = (half.Head[1] * x.scale * n.k) / h[2] >= CLOSE;
        seen.push({ id: x.id, head, hx: h[0], depth: h[2], lo, hi, top, close, cut: !close && (behind || lo < -1 || hi > 1 || top > 1) });
      }
      samples.push(seen);
    }
    // the heroes the shot frames: in sight a third of the time at least; the hero the lens is on and those about as far
    // from the lens as it (a near shoulder in front and a figure far behind are not framed); no hero named, the far ones
    const ids = [...new Set(samples.flat().map((x) => x.id))];
    const often = ids.filter((id) => samples.filter((sm) => sm.some((x) => x.id === id)).length >= samples.length / 3);
    const depth = new Map(often.map((id) => [id, med(samples.flat().filter((x) => x.id === id).map((x) => x.depth))]));
    const on = (sh.cam as { on?: string }).on, far = Math.max(0, ...depth.values());
    const group = on && depth.has(on) ? often.filter((id) => depth.get(id)! >= 0.6 * depth.get(on)! && depth.get(id)! <= 1.6 * depth.get(on)!) : often.filter((id) => depth.get(id)! >= 0.45 * far);
    const inGroup = samples.map((sm) => sm.filter((x) => group.includes(x.id))).filter((sm) => sm.length);
    const cx = inGroup.length ? inGroup.reduce((t, sm) => t + sm.reduce((u, x) => u + x.hx, 0) / sm.length, 0) / inGroup.length : 0;
    const cutBy = group.map((id) => [id, (samples.filter((sm) => sm.some((x) => x.id === id && x.cut)).length * 2) / fps] as const).filter(([, t]) => t >= 0.2);
    const idle = (f1 - 1 - lastEvent) / fps;
    const notes: string[] = [];
    const cam = sh.cam as CamSpec & { eye?: Vec3; look?: Vec3; fov?: number };
    const flat = !sh.at || sh.at.every((v) => v === 0);
    if (fix && flat && cam.eye && cam.look && group.length) {
      // turn the lens about the upright to the middle of the heroes' heads (its height and its distance kept)
      if (Math.abs(cx) > OFF) {
        const heads = inGroup.flat(), P: Vec3 = [heads.reduce((t, x) => t + x.head[0], 0) / heads.length, 0, heads.reduce((t, x) => t + x.head[2], 0) / heads.length];
        const v: Vec3 = [cam.look[0] - cam.eye[0], cam.look[1] - cam.eye[1], cam.look[2] - cam.eye[2]], L = Math.hypot(v[0], v[2]);
        const d = [P[0] - cam.eye[0], P[2] - cam.eye[2]], dl = Math.hypot(d[0], d[1]);
        if (dl > 0.5 && L > 0.1) { cam.look = [r3(cam.eye[0] + (d[0] / dl) * L), cam.look[1], r3(cam.eye[2] + (d[1] / dl) * L)]; turned++; notes.push(`камера на героев (было ${cx.toFixed(2)})`); }
      }
      // open the angle so the heroes fit (a close shot may cut a body at its sides)
      const wide = inGroup.flat().filter((x) => !x.close), shift = Math.abs(cx) > OFF ? cx : 0;
      const ext = wide.length ? Math.max(...wide.map((x) => Math.max(Math.abs(x.lo - shift), Math.abs(x.hi - shift), x.top))) : 0;
      if (ext > EDGE && cam.fov) {
        const fov = Math.min(FOV_MAX, (2 * Math.atan(Math.tan(rad(cam.fov) / 2) * (ext / 0.9)) * 180) / Math.PI);
        if (fov > cam.fov + 0.5) { notes.push(`угол ${cam.fov} -> ${fov.toFixed(1)}`); cam.fov = Math.round(fov * 10) / 10; opened++; }
      }
      // the empty tail goes (the shot keeps a beat after its last action)
      if (idle > TAIL && sh.dur - (idle - KEEP) >= MIN_DUR) {
        const by = Math.round((idle - KEEP) * fps) / fps;
        trims.push({ end: starts[i] + sh.dur, by }); sh.dur = r3(sh.dur - by); notes.push(`хвост -${by.toFixed(2)} с`);
      }
    }
    // a jump cut: the lens of the shot before nearly the same (place, way, angle)
    const before = i > 0 ? (plan.shots[i - 1].cam as typeof cam) : undefined;
    if (before?.eye && before.look && cam.eye && cam.look) {
      const u = [before.look[0] - before.eye[0], before.look[1] - before.eye[1], before.look[2] - before.eye[2]], w = [cam.look[0] - cam.eye[0], cam.look[1] - cam.eye[1], cam.look[2] - cam.eye[2]];
      const ang = (Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w))))) * 180) / Math.PI;
      if (Math.hypot(before.eye[0] - cam.eye[0], before.eye[1] - cam.eye[1], before.eye[2] - cam.eye[2]) < 2 && ang < 15 && Math.abs((before.fov ?? 45) - (cam.fov ?? 45)) < 8) notes.push(`СКАЧОК: камера почти как в плане ${i}`);
    }
    const where = group.length ? `${cx >= 0 ? ' ' : ''}${cx.toFixed(2)} (${group.join(', ')})` : 'героев нет';
    console.log(`${String(i + 1).padStart(4)}  ${sh.dur.toFixed(1).padStart(5)}  ${where.padEnd(20)}${(cutBy.map(([id, t]) => `${id} ${t.toFixed(1)}`).join(', ') || '-').padEnd(31)}${idle > TAIL ? `${idle.toFixed(1)} с`.padEnd(15) : '-'.padEnd(15)}${notes.join('; ')}`);
  }
  if (fix) {
    // the lines and the sounds after a cut tail come earlier by what was cut before them
    const moved = (t: number) => { let d = 0; for (const c of trims) if (t >= c.end - 1e-6) d += c.by; else if (t > c.end - c.by) d += t - (c.end - c.by); return r3(t - d); };
    for (const l of plan.lines ?? []) l.t = moved(l.t);
    for (const c of plan.audio?.cues ?? []) c.t = moved(c.t);
    if (turned || opened || trims.length) fs.writeFileSync(path.resolve(planFile), JSON.stringify(plan, null, 1));
    console.log(`поправлено: камер повёрнуто ${turned}, угол открыт ${opened}, хвостов обрезано ${trims.length} (${trims.reduce((t, c) => t + c.by, 0).toFixed(1)} с)${turned || opened || trims.length ? `; план записан: ${planFile}` : ''}`);
  }
  process.exit(0);
}

// ---------------------------------------------------------------- stills
const stillsDir = opt('--stills');
if (stillsDir) {
  const at = (opt('--at') ?? '').split(',').filter(Boolean).map((x) => { const m = /^(\d+)@([\d.]+)$/.exec(x); return m ? r3(starts[Number(m[1]) - 1] + Number(m[2])) : Number(x); });
  const moments = at.length ? at : resolved.shots.map((s) => (s.t0 + s.t1) / 2);
  fs.mkdirSync(stillsDir, { recursive: true });
  const r = await HeadlessRenderer.start({ library, width: W, height: H, fonts: {}, accept: pageAccept, tune: planTune });
  try {
    for (const m of moments) {
      const f = await r.render(state(m));
      const name = `t${m.toFixed(2).replace('.', '_')}.png`;
      // the words of the moment over the still, as the film shows them (--bare: the picture alone)
      const still = { width: f.width, height: f.height, channels: 4 as const, data: f.rgba };
      if (!a.includes('--bare')) for (const c of captions.filter((c) => c.t0 <= m + 1e-6 && m < c.t1 - 1e-6).sort(backFirst)) layOver(still, wordsImage(f.width, f.height, gameUi(), wordsOf(c)));
      fs.writeFileSync(path.join(stillsDir, name), encodePng(toRgb(still)));
      const si = shotIndexAt(resolved.shots, m);
      console.log(name, `план ${si + 1} (+${(m - starts[si]).toFixed(2)} с)`, a.includes('--timing') ? `кадр ${f.timing.totalMs.toFixed(0)} мс (GPU ${f.timing.gpuMs.toFixed(0)}, сцена ${f.timing.setupMs.toFixed(0)}, передача ${f.timing.postMs.toFixed(0)})` : '');
    }
    if (a.includes('--timing')) {
      // a run of frames of one shot, as a video draws them: the first frames carry the loading, the rest is the pace
      const t0 = moments[0], n = 40, times: number[] = [];
      for (let i = 0; i < n; i++) { const f = await r.render(state(t0 + i / fps)); times.push(f.timing.totalMs); }
      const tail = times.slice(8).sort((x, y) => x - y);
      console.log(`подряд ${n} кадров с ${t0.toFixed(2)} с: медиана ${tail[Math.floor(tail.length / 2)].toFixed(1)} мс на кадр (${(1000 / tail[Math.floor(tail.length / 2)]).toFixed(1)} к/с на одной странице), ${W}x${H}`);
    }
  } finally { await r.close(); }
  process.exit(0);
}

// ---------------------------------------------------------------- video
/** the first frame of a shot: the first frame shotIndexAt gives to it (the core decides, with whatever rounding of the
 *  shot's start it allows: 7c6c971 lets a start rounded up by 0.06 ms own the frame before it) */
const firstFrameOf = (si: number) => { let i = Math.max(0, Math.floor(resolved.shots[si].t0 * fps) - 2); while (i > 0 && shotIndexAt(resolved.shots, (i - 1) / fps) >= si) i--; while (shotIndexAt(resolved.shots, i / fps) < si) i++; return i; };
/** the state of a frame of the video with its moment and its frame counted from the start of its shot (the page pulses
 *  a sign on a head by the moment; no other pixel reads the film's clock): a shot keeps its picture and its segment's
 *  key when a shot before it is made longer or shorter (the beach redrew every later shot of a part for it) */
// A frame is computed a ten-millionth of a second after its mark (within its own shot): what begins exactly on a frame
// (a mouth's step every 0.1 s falls on every third frame) is seen from that frame, whatever the last bits of the
// seconds of the shot counted from another start of it say (a mouth one frame late changed the key of a shot moved by
// an edit before it)
const NUDGE = 1e-7;
const videoState = (frame: number): SceneState => {
  const mark = frame / fps, si = shotIndexAt(resolved.shots, mark), t0 = resolved.shots[si].t0;
  const time = shotIndexAt(resolved.shots, mark + NUDGE) === si ? mark + NUDGE : mark, s = state(time);
  return { ...s, t: Math.round((mark - t0) * 1e6) / 1e6, frame: frame - firstFrameOf(si) };
};
let from = 0, to = Math.round(total * fps);
const range = opt('--shots');
if (range) {
  const [s0, s1] = range.split('-').map(Number);
  const pick = resolved.shots.filter((_, i) => i + 1 >= s0 && i + 1 <= (s1 ?? s0));
  if (!pick.length) throw new Error(`планов ${range} нет: в плане ${resolved.shots.length}`);
  // the frames of a range are the frames the whole video gives its shots (a frame belongs to the last shot begun by
  // its moment, shotIndexAt): a shot that begins between two frames kept a frame more or less in a piece than in the
  // whole film, so its segment had another key and the film drew every shot at the seam of two pieces again
  const lastIndex = resolved.shots.indexOf(pick[pick.length - 1]);
  from = firstFrameOf(resolved.shots.indexOf(pick[0]));
  to = lastIndex + 1 < resolved.shots.length ? firstFrameOf(lastIndex + 1) : Math.round(total * fps);
}
const shots: ShotRange[] = [];
for (let i = from; i < to; i++) {
  const id = String(shotIndexAt(resolved.shots, i / fps) + 1);
  const last = shots[shots.length - 1];
  if (last && last.id === id) last.end = i + 1 - from; else shots.push({ id, start: i - from, end: i + 1 - from });
}
// the sound of a roll is kept by what makes it (.cache/sound): the moments and gains of every take, cue, footfall and
// piece of music, the bytes of their files, the master's target and ceiling, the code that mixes it and ffmpeg. A
// picture edited without a change to its sound (a lens, a pose, a prop) takes the finished sound again instead of mixing
// and mastering it anew (a film of 680 takes spent minutes on its sound every run). --stems and --no-sound-cache mix anew
const fileHashes = new Map<string, string>();
const fileHash = (f: string) => { let h = fileHashes.get(f); if (h === undefined) { h = fs.existsSync(f) ? createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16) : 'нет'; fileHashes.set(f, h); } return h; };
/** the way the sound of a roll is mixed (the code after `// sound:` below): raise it with every change of the mix, the
 *  kept sounds of the rolls are then mixed again */
const SOUND_MIX = 1;
function soundKey(au: NonNullable<BlockyPlan['audio']>, voiced: Line[], stepCues: Cue[], master: boolean, t0s: number, t1s: number): { file: string; info: string } {
  const music = au.music ? (Array.isArray(au.music) ? au.music : [au.music]).map((m) => ({ ...m, bytes: m.file ? fileHash(m.file) : null })) : null;
  // The key is of the roll's own stretch (26 Nov 2026): the moments of its cues and lines are counted from its start,
  // so a roll that only moved in the film (a shot before it grew longer) keeps its sound; music under it is laid by
  // the film's clock, so with music the roll's place in the film stays in the key. The mix is named by SOUND_MIX, not
  // by the bytes of this file: every edit of the tool (a check, a key) mixed the sound of every roll again and sent
  // every piece of the film through the queue.
  const rel = (t: number) => Number((t - t0s).toFixed(4));
  const cues = [...(au.cues ?? []), ...stepCues].filter((x) => x.t >= t0s - 1e-6 && x.t < t1s).map((c) => ({ ...c, t: rel(c.t), bytes: fileHash(c.file) }));
  const lines = voiced.map((l) => ({ t: rel(l.t), voice: l.voice, gain: l.gain, stop: l.stop, bytes: fileHash(l.voice!) }));
  const h = createHash('sha256').update(JSON.stringify({ v: 2, mix: SOUND_MIX, len: (t1s - t0s).toFixed(4), ...(music ? { t0: t0s.toFixed(4), t1: t1s.toFixed(4) } : {}), master, lufs: LUFS, peak: norm('peak').max, level: au.level, duck: au.duck, fadeOut: au.fadeOut, music, cues, lines, ffmpeg: ffmpegVersion() }));
  const key = h.digest('hex').slice(0, 20), dir = path.join(path.dirname(segmentsDir()), 'sound');
  return { file: path.join(dir, `${key}.m4a`), info: path.join(dir, `${key}.json`) };
}
lap('загрузка');
if (a.includes('--cache-plan')) {
  // what a run of this plan would draw and what it would take from the cache, without drawing anything: the segments'
  // keys as the video makes them (the states of every shot, the library, the renderer, the size, the encoder, the words)
  const t0c = from / fps, t1c = to / fps, wantQuality = a.includes('--master') || a.includes('--final') ? 'final' : 'draft';
  const wordsOver: { file: string; from: number; to: number }[] = [];
  const tmpWords = fs.mkdtempSync(path.join(path.dirname(path.resolve(out)), '.blocky-plan-'));
  try {
    for (const [i, c] of captions.filter((c) => c.t1 > t0c && c.t0 < t1c).sort(backFirst).entries()) {
      const file = path.join(tmpWords, `caption-${i + 1}.png`);
      fs.writeFileSync(file, encodePng(wordsImage(W, H, gameUi(), wordsOf(c)), 3));
      const f0 = Math.max(0, Math.ceil((c.t0 - t0c) * fps - 1e-6)), f1 = Math.min(to - from, Math.ceil((c.t1 - t0c) * fps - 1e-6));
      if (f1 > f0) wordsOver.push({ file, from: f0, to: f1 });
    }
    const laid = await segmentPlan({
      library, frames: to - from, fps, state: (i) => videoState(i + from), shots, out: path.resolve(out), cacheDir: segmentsDir(), quality: wantQuality, width: W, height: H, fonts: {}, accept: pageAccept, keyAccept, keyLibrary: true, keysKept, tune: planTune,
      ...(a.includes('--master') ? { x264: { crf: 18, preset: 'slow' } } : {}), overlays: wordsOver,
    });
    lap('ключи');
    if (opt('--dump-states')) { const d = path.resolve(opt('--dump-states')!); fs.mkdirSync(d, { recursive: true }); for (const p of laid) fs.writeFileSync(path.join(d, `shot-${p.shot.id}.jsonl`), [...p.states()].map((x) => JSON.stringify(x)).join('\n') + '\n'); }
    const todo = laid.filter((p) => !p.cached);
    // the sound the run would mix or take from .cache/sound: its key (a piece made of the same segments and the same
    // sound is the same video, render-film.py skips it)
    const auC = a.includes('--no-audio') ? undefined : plan.audio;
    const voicedC = auC ? (plan.lines ?? []).filter((l) => l.voice && l.t >= t0c - 1e-6 && l.t < t1c) : [];
    const stepC = auC?.steps ? footfalls(from, to, auC.steps) : [];
    const soundC = auC && (auC.music || auC.cues?.length || voicedC.length || stepC.length) ? path.basename(soundKey(auC, voicedC, stepC, a.includes('--master'), t0c, t1c).file, '.m4a') : null;
    console.log(JSON.stringify({
      id: plan.id, plan: planHash, size: `${W}x${H}`, fps, quality: wantQuality, frames: to - from, shots: laid.length,
      cached: laid.length - todo.length, todo: todo.length, todoFrames: todo.reduce((s, p) => s + p.count, 0),
      todoShots: todo.map((p) => Number(p.shot.id)), sound: soundC, from, to, phases,
      ...(a.includes('--keys') ? { keys: laid.map((p) => `${p.shot.id}:${p.count}:${p.key}`), legacy: laid.filter((p) => p.legacy).map((p) => `${p.shot.id}:${p.count}:${p.legacy}`) } : {}),
    }, null, 1));
  } finally { fs.rmSync(tmpWords, { recursive: true, force: true }); }
  process.exit(0);
}
const checked = planCheck(from, to), early = checked.gaps;
if (early.length) { console.error(`план ${plan.id}: рендер не начат, пропуски (${early.length}):\n  ${early.join('\n  ')}`); process.exit(1); }
// the standard of a cartoon: a draft is drawn with its misses told, a final video is not (the way round a rule is the
// plan's `accept` with the reason, never a switch)
const finalRun = a.includes('--final') || a.includes('--master');
if (checked.norms.length) {
  if (finalRun) { console.error(`план ${plan.id}: чистовой рендер не начат, стандарт не выполнен (${checked.norms.length}):\n  ${checked.norms.join('\n  ')}\n  обход только записью в accept плана с причиной`); process.exit(1); }
  console.error(`план ${plan.id}: стандарт не выполнен (${checked.norms.length} промахов, список: --check), рисуется черновик; чистовой рендер на таком плане не начнётся`);
}
lap('проверка');
const outAbs = path.resolve(out), t0s = from / fps, t1s = to / fps;
const shown = captions.filter((c) => c.t1 > t0s && c.t0 < t1s).sort(backFirst);
const audio = a.includes('--no-audio') ? undefined : plan.audio;
/** where the sound of this run came from: mixed anew, the sound cache, or none */
let soundFrom = 'нет';
const work = fs.mkdtempSync(path.join(path.dirname(outAbs), '.blocky-'));
process.on('exit', () => fs.rmSync(work, { recursive: true, force: true }));
const clean = path.join(work, 'picture.mp4');
const master = a.includes('--master');
const quality = master || a.includes('--final') ? 'final' : 'draft';
// every piece of words is a transparent picture of the frame's size in the game's own hand (game-text.ts: its font, a
// line of chat, a title, the bar of a boss); the run that encodes a shot lays them over its frames, so the picture is
// compressed once. A piece stands on the frames of [t0, t1): the frame of its last moment already belongs to what
// comes next (a cut, the next line)
const overlays: { file: string; from: number; to: number }[] = [];
for (const [i, c] of shown.entries()) {
  const file = path.join(work, `caption-${i + 1}.png`);
  fs.writeFileSync(file, encodePng(wordsImage(W, H, gameUi(), wordsOf(c)), 3));
  const f0 = Math.max(0, Math.ceil((c.t0 - t0s) * fps - 1e-6)), f1 = Math.min(to - from, Math.ceil((c.t1 - t0s) * fps - 1e-6));
  if (f1 > f0) overlays.push({ file, from: f0, to: f1 });
}
let last = 0;
// --picture FILE: the picture of a film already made is kept as it is (its stream is copied, nothing is drawn or
// compressed again) and only the sound is mixed anew; the words over the frames are the ones that film has
const picture = opt('--picture') ? path.resolve(opt('--picture')!) : null;
if (picture && (!fs.existsSync(picture) || picture === outAbs)) throw new Error(`--picture: готового файла ${picture} нет или он же назван выходным`);
const res = picture
  ? { frames: to - from, codec: 'copy', workers: 0, seconds: 0, msPerFrame: 0, shots: shots.map(() => ({ cached: true })) }
  : await renderVideo({
    library, frames: to - from, fps, state: (i) => videoState(i + from), shots, out: clean, cacheDir: segmentsDir(), quality, width: W, height: H, fonts: {}, accept: pageAccept, keyAccept, keyLibrary: true, keysKept, tune: planTune,
    ...(master ? { x264: { crf: 18, preset: 'slow' } } : {}), overlays,
    workers: opt('--workers') ? Number(opt('--workers')) : undefined,
    onProgress: (p) => { if (p.done - last >= 30 || p.done === p.total) { last = p.done; process.stderr.write(`\r${p.done}/${p.total} кадров`); } },
  });
if (!picture) process.stderr.write('\n');
lap('картинка');

let loudness: { before: number; after: number; peak: number; gain: number; ceiling: number; music?: number } | null = null;
// the colour the frames are made in is named in the stream itself and in the container (BT.709 primaries, transfer and
// matrix, video range), without touching the picture: a player that finds no name guesses
const COLOUR = ['-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
try {
  const titled = picture ?? clean;
  if (countFrames(titled) !== to - from) throw new Error(`после титров в ролике ${countFrames(titled)} кадров вместо ${to - from}`);

  // sound: the music under everything, every cue at its moment, one static gain to about -14 LUFS, a ceiling on peaks.
  // The true peak is measured on the finished file, after the codec (AAC adds peaks of its own): over -1 dB the ceiling
  // goes down by the excess and the master is made again
  const voiced = audio ? (plan.lines ?? []).filter((l) => l.voice && l.t >= t0s - 1e-6 && l.t < t1s) : [];
  const stepCues = audio?.steps ? footfalls(from, to, audio.steps) : [];
  const sounded = !!audio && !!(audio.music || audio.cues?.length || voiced.length || stepCues.length);
  const kept = sounded && !opt('--stems') && !a.includes('--no-sound-cache') ? soundKey(audio!, voiced, stepCues, master, t0s, t1s) : null;
  const hit = kept && fs.existsSync(kept.file) && fs.existsSync(kept.info) ? JSON.parse(fs.readFileSync(kept.info, 'utf8')) as NonNullable<typeof loudness> : null;
  if (hit && kept) {
    runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', titled, '-i', kept.file, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', ...COLOUR, '-c:a', 'copy', '-movflags', '+faststart', outAbs]);
    loudness = hit;
    soundFrom = 'кэш';
  } else if (audio && sounded) {
    const len = t1s - t0s, inputs: string[] = [], chain: string[] = [], mix: string[] = [];
    const stereo = 'aresample=48000,aformat=channel_layouts=stereo';
    let n = 0;
    // --stems DIR: the tracks of the roll before the mix, for a montage that cuts the picture and lays the sound anew
    // (the editor, 25 Nov 2026): <roll>.voices.wav, <roll>.cues.wav (the cues with the footfalls the engine counts
    // itself), <roll>.music.wav (the pieces of music before they give way under a voice), each 48 kHz stereo float and
    // exactly the roll's length, and <roll>.stems.json with the master's gain and ceiling
    const stemsDir = opt('--stems') ? path.resolve(opt('--stems')!) : null, stemName = path.basename(outAbs, path.extname(outAbs));
    const stemFiles: { voices: string | null; cues: string | null; music: string | null } = { voices: null, cues: null, music: null };
    const keepStem = (kind: 'voices' | 'cues' | 'music', file: string | null) => {
      if (!stemsDir || !file) return;
      fs.mkdirSync(stemsDir, { recursive: true });
      const to = path.join(stemsDir, `${stemName}.${kind}.wav`), tmp = `${to}.${process.pid}.tmp`;
      fs.copyFileSync(file, tmp); fs.renameSync(tmp, to);
      stemFiles[kind] = to;
    };
    // the music: one track under everything, or the pieces of a schedule, each from its second to the next one's,
    // crossed over a third of a second (a change of track stands on a cut)
    const pieces: string[] = [];
    if (audio.music) {
      const one = Array.isArray(audio.music) ? null : audio.music, xf = 0.3;
      const list: Track[] = one ? [{ t: 0, file: one.file, gain: one.gain }] : [...(audio.music as Track[])].sort((p, q) => p.t - q.t);
      for (const [i, tr] of list.entries()) {
        const a0 = Math.max(tr.t, t0s), b0 = Math.min(list[i + 1]?.t ?? Infinity, t1s);
        if (!tr.file || b0 <= a0) continue;
        if (!fs.existsSync(tr.file)) throw new Error(`музыка: нет файла ${tr.file}`);
        const first = a0 <= t0s + 1e-6, last = b0 >= t1s - 1e-6;
        const start = (tr.from ?? 0) + (a0 - tr.t), dur = b0 - a0 + (last ? 0 : xf);
        let gain = tr.gain ?? -14;
        if (audio.level !== undefined) {
          // every piece is brought to one loudness: tracks of one author still differ by many decibels
          const r = tryProgram('ffmpeg', ['-hide_banner', '-nostats', '-ss', start.toFixed(3), '-t', dur.toFixed(3), '-i', tr.file, '-vn', '-af', 'loudnorm=print_format=json', '-f', 'null', '-']);
          const m = /"input_i"\s*:\s*"(-?[\d.]+|-inf)"/.exec(r.stderr);
          if (m && m[1] !== '-inf') gain = audio.level - Number(m[1]) + (tr.gain ?? 0);
        }
        const fi = first ? (one?.fadeIn ?? 0.8) : xf, fo = last ? (one?.fadeOut ?? audio.fadeOut ?? 2.5) : xf, ms = Math.round((a0 - t0s) * 1000);
        inputs.push('-stream_loop', '-1', '-i', tr.file);
        chain.push(`[${n}:a]${stereo},atrim=${start.toFixed(3)}:${(start + dur).toFixed(3)},asetpts=PTS-STARTPTS,volume=${gain.toFixed(2)}dB,afade=t=in:d=${fi},afade=t=out:st=${Math.max(0, dur - fo).toFixed(3)}:d=${fo},adelay=${ms}|${ms}[mp${n}]`);
        pieces.push(`[mp${n}]`); n++;
      }
    }
    if (stemsDir && pieces.length) {
      // the music alone, as it goes into the mix before the voices press it down
      const musicStem = path.join(work, 'music-stem.wav');
      runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-filter_complex', `${chain.join(';')};${pieces.join('')}amix=inputs=${pieces.length}:normalize=0:duration=longest,atrim=0:${len.toFixed(3)},apad=whole_dur=${len.toFixed(3)}[a]`, '-map', '[a]', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_f32le', musicStem]);
      keepStem('music', musicStem);
    }
    // a film has hundreds of takes and sounds: named all at once they do not fit one command of the system (Windows
    // takes 32 thousand characters), so they are mixed in batches into stems of the roll's length (float samples: a sum
    // over full scale is kept, not cut), and the last mix takes the stems
    const BATCH = 40;
    const stemOf = (name: string, items: { file: string; filter: (i: number) => string }[]): string | null => {
      if (!items.length) return null;
      const parts: string[] = [];
      for (let b = 0; b < items.length; b += BATCH) {
        const batch = items.slice(b, b + BATCH), out = path.join(work, `${name}-${parts.length + 1}.wav`);
        const fc = batch.map((it, i) => `[${i}:a]${it.filter(i)}[s${i}]`).join(';') + `;${batch.map((_, i) => `[s${i}]`).join('')}amix=inputs=${batch.length}:normalize=0:duration=longest,atrim=0:${len.toFixed(3)},apad=whole_dur=${len.toFixed(3)}[a]`;
        runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...batch.flatMap((it) => ['-i', it.file]), '-filter_complex', fc, '-map', '[a]', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_f32le', out]);
        parts.push(out);
      }
      if (parts.length === 1) return parts[0];
      const out = path.join(work, `${name}.wav`);
      runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...parts.flatMap((f) => ['-i', f]), '-filter_complex', `${parts.map((_, i) => `[${i}:a]`).join('')}amix=inputs=${parts.length}:normalize=0:duration=longest[a]`, '-map', '[a]', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_f32le', out]);
      return out;
    };
    // the voices: every line's take at its moment
    const voices: string[] = [];
    const voiceStem = stemOf('voices', voiced.map((l) => {
      const ms = Math.round((l.t - t0s) * 1000);
      // a line broken off (`stop`) ends there with a fade of a twentieth of a second, not with a click
      const broken = l.stop !== undefined ? `atrim=0:${l.stop.toFixed(3)},afade=t=out:st=${Math.max(0, l.stop - 0.05).toFixed(3)}:d=0.05,` : '';
      return { file: l.voice!, filter: () => `${broken}${stereo},volume=${l.gain ?? 0}dB,adelay=${ms}|${ms}` };
    }));
    keepStem('voices', voiceStem);
    if (voiceStem) { inputs.push('-i', voiceStem); chain.push(`[${n}:a]${stereo}[v${n}]`); voices.push(`[v${n}]`); n++; }
    if (pieces.length) {
      chain.push(pieces.length > 1 ? `${pieces.join('')}amix=inputs=${pieces.length}:normalize=0:duration=longest[mraw]` : `${pieces[0]}anull[mraw]`);
      const duck = audio.duck ?? 8;
      if (voices.length && duck > 0) {
        // the music gives way under a voice: the voices together are the key of a compressor on the music
        const ratio = Math.min(20, Math.max(1.2, 1 / (1 - Math.min(0.95, duck / 22))));
        chain.push(`${voices.join('')}amix=inputs=${voices.length}:normalize=0:duration=longest,apad=whole_dur=${len.toFixed(3)},asplit=2[vmix][vkey]`);
        chain.push(`[mraw][vkey]sidechaincompress=threshold=0.02:ratio=${ratio.toFixed(2)}:attack=40:release=450[m]`);
        mix.push('[m]', '[vmix]');
      } else { chain.push('[mraw]anull[m]'); mix.push('[m]', ...voices); }
    } else mix.push(...voices);
    const cueStem = stemOf('cues', [...(audio.cues ?? []), ...stepCues].filter((x) => x.t >= t0s - 1e-6 && x.t < t1s).map((c) => {
      if (!fs.existsSync(c.file)) throw new Error(`звук: нет файла ${c.file}`);
      const ms = Math.round((c.t - t0s) * 1000);
      const cut = c.from !== undefined || c.dur !== undefined ? `atrim=${(c.from ?? 0).toFixed(3)}${c.dur !== undefined ? `:${((c.from ?? 0) + c.dur).toFixed(3)}` : ''},asetpts=PTS-STARTPTS,${c.dur !== undefined ? `afade=t=out:st=${Math.max(0, c.dur - 0.08).toFixed(3)}:d=0.08,` : ''}` : '';
      return { file: c.file, filter: () => `${stereo},${cut}volume=${c.gain ?? 0}dB,adelay=${ms}|${ms}` };
    }));
    keepStem('cues', cueStem);
    if (cueStem) { inputs.push('-i', cueStem); chain.push(`[${n}:a]${stereo}[c${n}]`); mix.push(`[c${n}]`); n++; }
    const raw = path.join(work, 'mix.wav');
    chain.push(`${mix.join('')}amix=inputs=${mix.length}:normalize=0:duration=longest,atrim=0:${len.toFixed(3)},apad=whole_dur=${len.toFixed(3)}[a]`);
    runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-filter_complex', chain.join(';'), '-map', '[a]', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s24le', raw]);
    const measure = (file: string) => {
      const r = tryProgram('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', `loudnorm=I=${LUFS}:TP=-1.5:LRA=11:print_format=json`, '-f', 'null', '-']);
      const m = /\{[^{}]*"input_i"[^{}]*\}/.exec(r.stderr);
      if (!m) throw new Error(`громкость не измерена: ${r.stderr.slice(-300)}`);
      const j = JSON.parse(m[0]) as { input_i: string; input_tp: string };
      return { i: Number(j.input_i), tp: Number(j.input_tp) };
    };
    const before = measure(raw);
    const mastered = path.join(work, 'master.wav');
    // the ceiling takes a little loudness back from the loud moments: the gain is corrected by what was measured, twice at
    // most. The limiter works on a signal four times denser, so it sees the peaks between the samples too
    const TP_MAX = norm('peak').max;
    let gain = Number.isFinite(before.i) ? LUFS - before.i : 0, after = before, ceiling = -2;
    for (let attempt = 0; attempt < 4; attempt++) {
      for (let pass = 0; pass < 3; pass++) {
        runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-af', `volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${(10 ** (ceiling / 20)).toFixed(4)}:level=false:attack=4:release=60,aresample=48000`, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s24le', mastered]);
        after = measure(mastered);
        if (!Number.isFinite(after.i) || Math.abs(LUFS - after.i) <= 0.3) break;
        gain += LUFS - after.i;
      }
      runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', titled, '-i', mastered, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', ...COLOUR, '-c:a', 'aac', '-b:a', master ? '320k' : '192k', '-movflags', '+faststart', outAbs]);
      after = measure(outAbs);
      if (!Number.isFinite(after.tp) || after.tp <= TP_MAX) break;
      ceiling -= after.tp - TP_MAX + 0.3;
    }
    if (Number.isFinite(after.tp) && after.tp > TP_MAX) throw new Error(`истинный пик готового ролика ${after.tp.toFixed(1)} дБ, выше ${TP_MAX} дБ и после четырёх попыток`);
    loudness = { before: before.i, after: after.i, peak: after.tp, gain, ceiling };
    if (stemsDir) {
      const rel = (f: string | null) => (f ? path.basename(f) : null);
      const info = {
        id: plan.id, plan: planHash, roll: path.basename(outAbs), t0: Number(t0s.toFixed(3)), t1: Number(t1s.toFixed(3)), seconds: Number(len.toFixed(3)), fps, rate: 48000, channels: 2, format: 'pcm_f32le',
        voices: rel(stemFiles.voices), cues: rel(stemFiles.cues), music: rel(stemFiles.music),
        lines: voiced.length, sounds: (audio.cues ?? []).filter((x) => x.t >= t0s - 1e-6 && x.t < t1s).length, footfalls: stepCues.filter((x) => x.t >= t0s - 1e-6 && x.t < t1s).length, musicPieces: pieces.length,
        duck: audio.duck ?? 8,
        master: { gain: Number(gain.toFixed(2)), ceiling: Number(ceiling.toFixed(2)), lufsBeforeGain: Number(before.i.toFixed(2)), lufs: Number(after.i.toFixed(2)), truePeak: Number(after.tp.toFixed(2)), target: LUFS },
      };
      const to = path.join(stemsDir, `${stemName}.stems.json`), tmp = `${to}.${process.pid}.tmp`;
      fs.mkdirSync(stemsDir, { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(info, null, 1) + '\n'); fs.renameSync(tmp, to);
    }
    if (audio.music && !Array.isArray(audio.music)) {
      // how loud the music alone sits in the finished mix (the stem's own loudness plus the master gain)
      const stem = path.join(work, 'music.wav');
      runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-stream_loop', '-1', '-i', audio.music.file, '-af', `atrim=${t0s.toFixed(3)}:${t1s.toFixed(3)},volume=${audio.music.gain ?? -14}dB`, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s24le', stem]);
      loudness.music = measure(stem).i + gain;
    } else if (audio.music && audio.level !== undefined) loudness.music = audio.level + gain;
    if (kept) {
      // the finished sound, its stream as it is, and then its measures (the measures last: a kept measure means a whole file)
      fs.mkdirSync(path.dirname(kept.file), { recursive: true });
      const tmp = kept.file.replace(/\.m4a$/, `.${process.pid}.tmp.m4a`);
      runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', outAbs, '-map', '0:a', '-c:a', 'copy', tmp]);
      fs.renameSync(tmp, kept.file);
      fs.writeFileSync(`${kept.info}.${process.pid}.tmp`, JSON.stringify(loudness) + '\n'); fs.renameSync(`${kept.info}.${process.pid}.tmp`, kept.info);
    }
    soundFrom = 'сведён';
  } else fs.copyFileSync(titled, outAbs);
  if (countFrames(outAbs) !== to - from) throw new Error(`в готовом ролике ${countFrames(outAbs)} кадров вместо ${to - from}`);
} finally { fs.rmSync(work, { recursive: true, force: true }); }
lap('звук');

const sheet = opt('--sheet');
if (sheet) {
  // a frame every `step` seconds (the middle of each), ten in a row
  const step = Number(opt('--sheet-step', '1')), every = Math.round(fps * step);
  const n = Math.max(1, Math.floor((to - from) / every)), cols = Math.min(step > 1 ? 10 : 8, n);
  runProgram('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', outAbs, '-an', '-vf', `select='not(mod(n-${Math.floor(every / 2)},${every}))',scale=${step > 1 ? 384 : 480}:-2,tile=${cols}x${Math.ceil(n / cols)}:padding=4:margin=4:color=white`, '-frames:v', '1', '-q:v', '3', path.resolve(sheet)]);
}
if (sheet) lap('лист');
const drawn = res.shots.filter((s) => !s.cached);
// how much moves in the finished picture, by the measure the reference cartoons were taken with, and what of the
// goals it misses
const motion = motionOf(outAbs), motionMiss = accepted('motion', 0) ? [] : motionMisses(motion);
lap('движение');
console.log(JSON.stringify({
  id: plan.id, plan: planHash, out: outAbs, size: `${W}x${H}`, fps, frames: res.frames, seconds: Number((t1s - t0s).toFixed(2)), shots: shots.length, codec: res.codec, quality, workers: res.workers,
  wallSeconds: Number(res.seconds.toFixed(1)), msPerDrawnFrame: Number(res.msPerFrame.toFixed(1)), framesPerSecond: res.msPerFrame ? Number((1000 / res.msPerFrame).toFixed(1)) : null,
  cached: res.shots.filter((s) => s.cached).length, drawn: drawn.length, lines: shown.length,
  ...(loudness ? { lufs: Number(loudness.after.toFixed(1)), lufsBeforeGain: Number(loudness.before.toFixed(1)), masterGain: Number(loudness.gain.toFixed(1)), truePeak: Number(loudness.peak.toFixed(1)), ceiling: Number(loudness.ceiling.toFixed(1)), ...(loudness.music !== undefined ? { musicLufs: Number(loudness.music.toFixed(1)) } : {}) } : { audio: 'нет' }),
  ...(sheet ? { sheet: path.resolve(sheet) } : {}),
  phases, sound: soundFrom,
  motion: { cutsPerMin: motion.cutsPerMin, shotMedian: motion.shotLen.median, shotP90: motion.shotLen.p90, diffP50: motion.diff.p50, stillRuns: motion.stillRuns, longestStill: motion.longestStill[0] ?? null, misses: motionMiss },
}, null, 1));
// a final video that misses the standard's measure of motion is told so and the run fails: the file stays for a look,
// it is not a finished video (the way round: `motion` in the plan's accept, with the reason)
if (finalRun && whole(from, to) && motionMiss.length) { console.error(`план ${plan.id}: готовый файл не держит стандарт: ${motionMiss.join('; ')}`); process.exitCode = 1; }
