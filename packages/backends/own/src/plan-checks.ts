// The checks of a plan of a block world that need no picture (ADR 0012, decisions 26-28): pure functions of the frame
// states and the solid boxes of the library. A body that goes through a wall, a lens inside a block or behind one, a
// foot that slides over the ground, a shot where nothing happens, a hero who stands with nothing to do. The tool
// (render-blocky --check) runs them over every frame and stops a render on what they find.
import { angles, inv, mul, point, position, rad } from '@sancho/core';
import type { ActorState, CFrame, R6Part, SceneState, Vec3 } from '@sancho/schema';
import { STOPS_BODY, STOPS_SIGHT, Solids, type Obb } from '@sancho/assets/blocky-solid';

type Half = Partial<Record<R6Part, Vec3>>;
type Posed = ActorState & { parts?: Partial<Record<R6Part, CFrame>>; bend?: Partial<Record<R6Part, number>> };
const ARMS: readonly R6Part[] = ['Right Arm', 'Left Arm'], LEGS: readonly R6Part[] = ['Right Leg', 'Left Leg'];

/** the frame of the lower half of a limb: the limb's own, turned at its middle by the bend (an elbow closes forward,
 *  a knee backward) */
export function lowerHalf(cf: CFrame, part: R6Part, bend: number): CFrame {
  return bend ? mul(cf, angles(rad(LEGS.includes(part) ? -bend : bend), 0, 0)) : cf;
}

/** The boxes of a posed body in the world: its parts; an arm or a leg that is bent is two halves. */
export function bodyBoxes(a: Posed, half: Half): { part: string; box: Obb }[] {
  const out: { part: string; box: Obb }[] = [], k = a.scale;
  for (const [pn, c] of Object.entries(a.parts ?? {}) as [R6Part, CFrame][]) {
    const h = half[pn];
    if (!h || !c) continue;
    const hs: Vec3 = [h[0] * k, h[1] * k, h[2] * k], bend = a.bend?.[pn] ?? 0;
    if (!bend || !(ARMS.includes(pn) || LEGS.includes(pn))) { out.push({ part: pn, box: { cf: c, half: hs } }); continue; }
    const low = lowerHalf(c, pn, bend), q: Vec3 = [hs[0], hs[1] / 2, hs[2]];
    out.push({ part: pn, box: { cf: mul(c, [0, hs[1] / 2, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), half: q } });
    out.push({ part: pn, box: { cf: mul(low, [0, -hs[1] / 2, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), half: q } });
  }
  return out;
}

/** The parts of a body that sit in the solid blocks deeper than `allow` studs (a brush against a wall and the feet on
 *  the ground are not a pass through it), each with its depth. */
export function bodyHits(solids: Solids, a: Posed, half: Half, allow = 0.25): { part: string; depth: number; at: Vec3 }[] {
  const worst = new Map<string, { depth: number; at: Vec3 }>();
  for (const { part, box } of bodyBoxes(a, half)) {
    const d = solids.depth(box, STOPS_BODY);
    if (d > allow && d > (worst.get(part)?.depth ?? 0)) worst.set(part, { depth: d, at: solids.where! });
  }
  return [...worst].map(([part, x]) => ({ part, ...x }));
}

/** The middles of a hero's parts that lie in the frame, in front of the lens (an insert of the legs holds no head). */
export function inFrame(s: SceneState, a: Posed, aspect: number): Vec3[] {
  const cam = inv(s.camera.cf), k = 1 / Math.tan(rad(s.camera.fovY) / 2), out: Vec3[] = [];
  for (const c of Object.values(a.parts ?? {})) {
    if (!c) continue;
    const q = point(cam, position(c));
    if (q[2] < -0.05 && Math.abs(((q[0] / -q[2]) * k) / aspect) < 1 && Math.abs((q[1] / -q[2]) * k) < 1) out.push(position(c));
  }
  return out;
}

/** Is a hero in the frame and not behind blocks: the middle of one of its parts inside the frame with a free way from
 *  the lens. `behind` tells a hero the frame holds but blocks hide whole. */
export function sightOf(solids: Solids, s: SceneState, a: Posed, aspect: number): 'seen' | 'behind' | 'out' {
  if (!a.visible || !a.parts) return 'out';
  const eye = position(s.camera.cf), pts = inFrame(s, a, aspect);
  if (!pts.length) return 'out';
  for (const p of pts) {
    const hit = solids.segment(eye, p, STOPS_SIGHT), len = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
    if (hit === null || hit > len - 0.4) return 'seen';
  }
  return 'behind';
}

/** What is wrong with the lens of a frame: it stands inside a block (or closer to one than its near plane lets it), or
 *  its subject (or everyone the frame holds) is behind blocks. */
export function lensIssues(solids: Solids, s: SceneState, aspect: number, subject?: string): string[] {
  const out: string[] = [], eye = position(s.camera.cf), r = 0.2;
  const tight: Obb = { cf: [eye[0], eye[1], eye[2], 1, 0, 0, 0, 1, 0, 0, 0, 1], half: [r, r, r] };
  if (solids.depth(tight, STOPS_BODY | STOPS_SIGHT) > 0) out.push('lens в блоке');
  const held = (s.actors as Posed[]).filter((a) => a.visible && a.parts).map((a) => ({ id: a.id, sight: sightOf(solids, s, a, aspect) })).filter((x) => x.sight !== 'out');
  const on = held.find((x) => x.id === subject);
  if (on?.sight === 'behind') out.push(`sight ${on.id}`);
  else if (!on && held.length && held.every((x) => x.sight === 'behind')) out.push(`sight ${held.map((x) => x.id).join('+')}`);
  return out;
}

/** Where a segment from `a` to `b` enters a box, as a share of its length (0 at `a`); null when it misses the box. */
function segmentBox(a: Vec3, b: Vec3, box: Obb): number | null {
  const m = inv(box.cf), p = point(m, a), q = point(m, b);
  let lo = 0, hi = 1;
  for (let i = 0; i < 3; i++) {
    const d = q[i] - p[i], h = box.half[i];
    if (Math.abs(d) < 1e-9) { if (Math.abs(p[i]) > h) return null; continue; }
    const t0 = (-h - p[i]) / d, t1 = (h - p[i]) / d;
    lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
    if (lo > hi) return null;
  }
  return lo;
}

/** Whose body stands between the lens and the head of the hero of a frame: another actor whose body the straight way
 *  from the lens to the middle of the hero's head goes through before `share` of that way (a lens set behind a back,
 *  or inside a body). A body right at the hero (a hug, hands on its cheeks) is past that share and does not count.
 *  Null: the way is free, or the hero has no head in the frame. */
export function bodyBlocks(s: SceneState, halfOf: (id: string) => Half | undefined, subject: string, share = 0.75): string | null {
  const hero = (s.actors as Posed[]).find((a) => a.id === subject), head = hero?.visible ? hero.parts?.Head : undefined;
  if (!head) return null;
  const eye = position(s.camera.cf), to = position(head);
  for (const a of s.actors as Posed[]) {
    if (a.id === subject || !a.visible || !a.parts) continue;
    const half = halfOf(a.id);
    if (!half) continue;
    for (const { box } of bodyBoxes(a, half)) { const t = segmentBox(eye, to, box); if (t !== null && t < share) return a.id; }
  }
  return null;
}

/** The forearms of a body with their hands: the lower half of each arm (of a bent arm its lower piece). */
export function forearmBoxes(a: Posed, half: Half): { part: string; box: Obb }[] {
  const out: { part: string; box: Obb }[] = [], k = a.scale;
  for (const pn of ARMS) {
    const c = a.parts?.[pn], h = half[pn];
    if (!c || !h) continue;
    const low = lowerHalf(c, pn, a.bend?.[pn] ?? 0);
    out.push({ part: pn, box: { cf: mul(low, [0, (-h[1] * k) / 2, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), half: [h[0] * k, (h[1] * k) / 2, h[2] * k] } });
  }
  return out;
}

/** How much of the face of the hero of a frame the lens does not see behind a hand, a forearm (its own or another's)
 *  or a thing: the share of the points of the front of its head whose way to the lens goes through one of them, and
 *  what covers the most. Null when the face is turned away from the lens or is not in the frame. `things` are the
 *  boxes of the things of the frame (what is held, what stands before the lens), each with the plates of its faces when
 *  it has them: then a way covers only where it meets one (an umbrella over a head, not the box round it). */
export function faceCovered(s: SceneState, halfOf: (id: string) => Half | undefined, subject: string, aspect: number, things: readonly { name: string; box: Obb; faces?: readonly Obb[] }[] = []): { share: number; by: string } | null {
  const hero = (s.actors as Posed[]).find((a) => a.id === subject), head = hero?.visible ? hero.parts?.Head : undefined, hh = hero ? halfOf(hero.id)?.Head : undefined;
  if (!hero || !head || !hh) return null;
  const eye = position(s.camera.cf), hp = position(head), look: Vec3 = [-head[5], -head[8], -head[11]], to: Vec3 = [eye[0] - hp[0], eye[1] - hp[1], eye[2] - hp[2]], far = Math.hypot(to[0], to[1], to[2]);
  if (far < 1e-6 || (look[0] * to[0] + look[1] * to[1] + look[2] * to[2]) / far < 0.25) return null;
  const cam = inv(s.camera.cf), q = point(cam, hp), kf = 1 / Math.tan(rad(s.camera.fovY) / 2);
  if (q[2] > -0.05 || Math.abs(((q[0] / -q[2]) * kf) / aspect) > 1 || Math.abs((q[1] / -q[2]) * kf) > 1) return null;
  const blockers: { name: string; box: Obb; faces?: readonly Obb[] }[] = [...things];
  for (const a of s.actors as Posed[]) { const half = a.visible && a.parts ? halfOf(a.id) : undefined; if (half) for (const f of forearmBoxes(a, half)) blockers.push({ name: `${a.id} ${f.part}`, box: f.box }); }
  const hits = new Map<string, number>(), n = 8, k = hero.scale;
  let covered = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const pt = point(head, [((i + 0.5) / n * 2 - 1) * hh[0] * k * 0.92, ((j + 0.5) / n * 2 - 1) * hh[1] * k * 0.92, -(hh[2] * k + 0.02)]);
    // a thing with its faces covers where the way meets one of them (its box first: most ways miss it whole)
    const hit = (box: Obb) => { const t = segmentBox(eye, pt, box); return t !== null && t < 0.995; };
    const by = blockers.find((b) => hit(b.box) && (!b.faces || b.faces.some(hit)));
    if (by) { covered++; hits.set(by.name, (hits.get(by.name) ?? 0) + 1); }
  }
  return { share: covered / (n * n), by: [...hits].sort((p, r) => r[1] - p[1])[0]?.[0] ?? '' };
}

/** How far the eyes of the hero of a frame are over the top of the frame, in shares of its head's height on the
 *  screen (0: the eyes are in; a close shot may cut the crown of a head, never the eyes). Null when the head is not
 *  before the lens or the face is turned away. */
export function headOverTop(s: SceneState, halfOf: (id: string) => Half | undefined, subject: string): number | null {
  const hero = (s.actors as Posed[]).find((a) => a.id === subject), head = hero?.visible ? hero.parts?.Head : undefined, hh = hero ? halfOf(hero.id)?.Head : undefined;
  if (!hero || !head || !hh) return null;
  const cam = inv(s.camera.cf), kf = 1 / Math.tan(rad(s.camera.fovY) / 2), k = hero.scale;
  const y = (p: Vec3) => { const q = point(cam, point(head, p)); return q[2] > -0.05 ? null : (q[1] / -q[2]) * kf; };
  const top = y([0, hh[1] * k, 0]), low = y([0, -hh[1] * k, 0]), eyes = y([0, hh[1] * k * 0.3, -hh[2] * k]);
  if (top === null || low === null || eyes === null || Math.abs(top - low) < 1e-6) return null;
  return Math.max(0, eyes - 1) / Math.abs(top - low);
}

/** The soles of a body: the middle of the bottom of each leg (of its lower half when the knee is bent) and the lowest
 *  point of that bottom, in the world. */
export function soles(a: Posed, half: Half): { side: 'Right' | 'Left'; at: Vec3; low: number }[] {
  const out: { side: 'Right' | 'Left'; at: Vec3; low: number }[] = [];
  for (const side of ['Right', 'Left'] as const) {
    const pn = `${side} Leg` as R6Part, c = a.parts?.[pn], h = half[pn];
    if (!c || !h) continue;
    const f = lowerHalf(c, pn, a.bend?.[pn] ?? 0), k = a.scale;
    const at = point(f, [0, -h[1] * k, 0]);
    // the bottom is a rectangle: its lowest corner lies under its middle by the tilt of its two sides
    out.push({ side, at, low: at[1] - Math.abs(f[6]) * h[0] * k - Math.abs(f[8]) * h[2] * k });
  }
  return out;
}

/** How much a body moved between two frames: the farthest any of its parts went, studs (a turn of a part counts by
 *  the way of its far corner). The life of the pauses is not in these states: a body at rest gives 0. */
export function bodyMotion(a: Posed, b: Posed, half: Half): number {
  let far = 0;
  for (const [pn, c] of Object.entries(a.parts ?? {}) as [R6Part, CFrame][]) {
    const d = b.parts?.[pn], h = half[pn];
    if (!c || !d || !h) continue;
    for (const m of [[1, 1, 1], [-1, -1, -1], [1, -1, 1], [-1, 1, -1]]) {
      const p: Vec3 = [m[0] * h[0] * a.scale, m[1] * h[1] * a.scale, m[2] * h[2] * a.scale], u = point(c, p), v = point(d, p);
      far = Math.max(far, Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]));
    }
    const ba = a.bend?.[pn] ?? 0, bb = b.bend?.[pn] ?? 0;
    if (ba !== bb) far = Math.max(far, Math.abs(rad(ba - bb)) * h[1] * a.scale);
  }
  return far;
}

/** How much the lens moved between two frames: its way in studs plus its turn and the change of its angle of view as
 *  the way of a point ten studs ahead. */
export function lensMotion(a: SceneState, b: SceneState): number {
  const p = position(a.camera.cf), q = position(b.camera.cf), ahead: Vec3 = [0, 0, -10];
  const u = point(a.camera.cf, ahead), v = point(b.camera.cf, ahead);
  return Math.max(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2])) + Math.abs(rad(a.camera.fovY - b.camera.fovY)) * 10;
}

/** The longest run of `true` in a row of frames: its first frame and its length; null when there is none. */
/** The frames at which the bend of a knee is thrown for one frame: up and down, or down and up, within two frames, each
 *  step over `deg` degrees, the knee calm before and after (each neighbouring step under a third of the throw). The
 *  owner, 26 Nov 2026: «все дёргаются», #258, #264: a step of a turn on the spot threw the knee for one frame. The top
 *  of a run's cycle goes up and down in two frames as well, but out of a rise and into a fall: that is the gait, not a
 *  throw. The first frames after a cut are not asked: a body may start its shot in a step. */
export function kneeSpikes(bend: readonly (number | undefined)[], deg: number): { frame: number; by: number }[] {
  const out: { frame: number; by: number }[] = [];
  for (let k = 2; k < bend.length - 1; k++) {
    const a = bend[k - 1], b = bend[k], c = bend[k + 1];
    if (a === undefined || b === undefined || c === undefined) continue;
    const d0 = b - a, d1 = c - b, before = bend[k - 2], after = bend[k + 2];
    if (!(Math.abs(d0) > deg && Math.abs(d1) > deg && d0 * d1 < 0)) continue;
    const by = Math.min(Math.abs(d0), Math.abs(d1));
    if (before !== undefined && Math.abs(a - before) > by / 3) continue;
    if (after !== undefined && Math.abs(after - c) > by / 3) continue;
    out.push({ frame: k, by });
  }
  return out;
}

/** Is a point of the world in the frame, in front of the lens, no nearer to an edge than `edge` of the half frame. */
export function pointInFrame(s: SceneState, p: Vec3, aspect: number, edge = 1): boolean {
  const q = point(inv(s.camera.cf), p), k = 1 / Math.tan(rad(s.camera.fovY) / 2);
  return q[2] < -0.05 && Math.abs(((q[0] / -q[2]) * k) / aspect) < edge && Math.abs((q[1] / -q[2]) * k) < edge;
}

/** The creatures a series builds of boxes and names by their kind (`crab_step1`, `chicken_peck`, `shark_fin`): the game's
 *  models (blocky-entity.ts) are found by their own names, these by the first word of the kind. */
const CREATURE = /^(crab|chicken|gull|seagull|bird|parrot|dolphin|shark|fish|cod|salmon|turtle|squid|axolotl|frog|cow|pig|sheep|goat|horse|llama|rabbit|wolf|dog|cat|fox|panda|bear|bee|butterfly|spider|zombie|skeleton|creeper|enderman|slime|golem)(?=_|$)/;
export const creatureOf = (kind: string): string | undefined => CREATURE.exec(kind)?.[1];

/** What a creature of the game does in a shot, by its track frame by frame of the shot (null or a hole: no prop of it
 *  is shown; `sig`: the frame of its model and where it stands; `inside`: in the frame, away from its edges, not behind
 *  blocks). `still`: the longest run it is in sight and neither the frame of its model nor its place changes (a crab
 *  that stands as a figure, the owner, 26 Nov 2026, #276). `in`, `out`: the frames at which it comes to be, or ceases to
 *  be, inside the frame between two frames of one shot: no way in from an edge, from behind a block, no cut (#273, #277:
 *  the crab was gone in the middle of a shot). */
export function mobTrack(track: readonly ({ sig: string; inside: boolean } | null | undefined)[]): { still: { from: number; frames: number } | null; in: number[]; out: number[] } {
  const same: boolean[] = [], ins: number[] = [], outs: number[] = [];
  for (let i = 0; i < track.length; i++) {
    const a = i > 0 ? track[i - 1] : undefined, b = track[i];
    same.push(!!a && !!b && b.inside && a.sig === b.sig);
    if (i > 0 && !a && b && b.inside) ins.push(i);
    if (a && a.inside && !b) outs.push(i);
  }
  return { still: longestRun(same), in: ins, out: outs };
}

export function longestRun(flags: readonly boolean[]): { from: number; frames: number } | null {
  let best: { from: number; frames: number } | null = null, start = -1;
  for (let i = 0; i <= flags.length; i++) {
    if (i < flags.length && flags[i]) { if (start < 0) start = i; continue; }
    if (start >= 0 && (!best || i - start > best.frames)) best = { from: start, frames: i - start };
    start = -1;
  }
  return best;
}

// ---------------------------------------------------------------- the standard: speech, lines, music (decision 38)
/** the words of a line, as the measure of the reference counts them (letters and apostrophes) */
export const wordsOf = (text: string): number => (text.match(/[A-Za-z']+/g) ?? []).length;
/** the letters of a line: what a voice has to say */
export const lettersOf = (text: string): number => (text.match(/[A-Za-z]/g) ?? []).length;
/** a line as it sounds: from its moment to the end of its take */
export interface Said { t: number; end: number; who: string; text: string }
export interface SpeechStats {
  words: number; wpm: number;
  /** the words of every full minute (a line belongs to the minute it starts in) */
  minutes: number[];
  /** the share of the time a voice sounds */
  share: number;
  /** the stretches without a voice, the longest first */
  silences: { from: number; len: number }[];
}
/** How dense the speech of a plan is: the words a minute, the share of the time under a voice, the stretches without one. */
export function speechStats(lines: readonly Said[], total: number): SpeechStats {
  const iv: [number, number][] = [];
  for (const [a, b] of lines.map((l) => [l.t, Math.min(total, l.end)] as [number, number]).sort((p, q) => p[0] - q[0])) {
    const last = iv[iv.length - 1];
    if (last && a <= last[1] + 0.05) last[1] = Math.max(last[1], b); else iv.push([a, b]);
  }
  const words = lines.reduce((s, l) => s + wordsOf(l.text), 0), covered = iv.reduce((s, [a, b]) => s + Math.max(0, b - a), 0);
  const minutes = Array.from({ length: Math.floor(total / 60) }, (_, m) => lines.filter((l) => l.t >= m * 60 && l.t < (m + 1) * 60).reduce((s, l) => s + wordsOf(l.text), 0));
  const silences: SpeechStats['silences'] = [];
  let prev = 0;
  for (const [a, b] of [...iv, [total, total] as [number, number]]) { if (a - prev > 1e-6) silences.push({ from: prev, len: a - prev }); prev = Math.max(prev, b); }
  silences.sort((p, q) => q.len - p.len);
  return { words, wpm: total > 0 ? (words / total) * 60 : 0, minutes, share: total > 0 ? covered / total : 0, silences };
}
/** The lines that start late: longer after the cut of their shot, or after the line before them, than a dialogue waits.
 *  A line that starts while another still sounds is never late (a chase talks over itself). */
export function lateLines(lines: readonly Said[], starts: readonly number[], wait: { cut: number; line: number }): { line: Said; late: number; after: 'cut' | 'line' }[] {
  const out: { line: Said; late: number; after: 'cut' | 'line' }[] = [], sorted = [...lines].sort((p, q) => p.t - q.t);
  let heard = -Infinity;
  for (const l of sorted) {
    let cut = 0;
    for (const s of starts) { if (s <= l.t + 1e-6) cut = s; else break; }
    const after = heard > cut ? 'line' : 'cut', late = l.t - Math.max(cut, heard), limit = after === 'line' ? wait.line : wait.cut;
    if (late > limit + 1e-6) out.push({ line: l, late, after });
    heard = Math.max(heard, l.end);
  }
  return out;
}
/** The words of a line at the bottom of the frame */
export interface LineCaption { t0: number; t1: number; text: string; color: string; row?: number }
/** The words of the lines at the bottom of the frame. A line that starts while another is still spoken (a chase talks
 *  over itself) goes a row higher; a line that starts after the one before it has been said takes its place at once (a
 *  dialogue without pauses leaves no time to hold the old words). A line that starts on the last breath of the one
 *  before it (up to `answer` seconds) is a quick answer, not a line over a line: the old words give way. A title of a
 *  shot at the bottom (`titles`) takes the place of the words of the line before it. `hold`: how long the words stay
 *  after the line when nothing takes their place. */
export function lineCaptions(lines: readonly { t: number; dur: number; text: string; color: string }[], titles: readonly { t0: number }[] = [], o: { answer?: number; hold?: number } = {}): LineCaption[] {
  const answer = o.answer ?? 0.4, hold = o.hold ?? 0.3, rows: (LineCaption & { said: number })[] = [];
  for (const l of [...lines].sort((p, q) => p.t - q.t)) {
    const busy = (r: number) => rows.some((c) => (c.row ?? 0) === r && c.said > l.t + answer), row = busy(0) && !busy(1) ? 1 : 0;
    for (const c of rows) if ((c.row ?? 0) === row && c.t1 > l.t && c.said <= l.t + answer) c.t1 = l.t;
    rows.push({ t0: l.t, t1: Math.round((l.t + l.dur + hold) * 1000) / 1000, text: l.text, color: l.color, ...(row ? { row } : {}), said: l.t + l.dur });
  }
  for (const c of rows) for (const p of titles) if (p.t0 > c.t0 && p.t0 < c.t1) c.t1 = p.t0;
  return rows.filter((c) => c.t1 > c.t0 + 1e-6).map(({ said: _said, ...c }) => c);
}
/** What the schedule of the music misses: a piece shorter or longer than the standard lets it be (the first and the
 *  last of a plan may be short: an act is a part of a film), a change that does not stand on a cut. */
export function musicIssues(tracks: readonly { t: number; file: string | null }[], starts: readonly number[], total: number, n: { min: number; max: number }, frame: number): { at: number; why: string }[] {
  const out: { at: number; why: string }[] = [], list = [...tracks].sort((p, q) => p.t - q.t);
  for (const [i, tr] of list.entries()) {
    const end = Math.min(total, list[i + 1]?.t ?? total), len = end - tr.t;
    if (tr.t > 1e-6 && !starts.some((s) => Math.abs(s - tr.t) <= frame + 1e-6)) out.push({ at: tr.t, why: `смена на ${tr.t.toFixed(2)} с не на склейке` });
    if (!tr.file) continue; // a silence is named by the script
    if (len > n.max + 1e-6) out.push({ at: tr.t, why: `кусок с ${tr.t.toFixed(1)} с длится ${len.toFixed(1)} с, дольше ${n.max}` });
    else if (len < n.min - 1e-6 && i > 0 && i < list.length - 1) out.push({ at: tr.t, why: `кусок с ${tr.t.toFixed(1)} с длится ${len.toFixed(1)} с, короче ${n.min}` });
  }
  return out;
}
/** What the music of a plan plays that its tracks do not hold (the coordinator's measure of 20 Nov 2026: a piece ran
 *  past the end of its track, the music fell silent for 3.6 s and the track started again). `loop`: a piece asks for
 *  more of its track than the file has from the point it starts at, so the track would be played round. `quiet`: the
 *  track's own silence (its tail, a pause inside) lies in the piece for longer than `gap` seconds, so the music is
 *  silent in the film where the script names no silence. `sound(file)` gives the length of a file and its silent
 *  stretches, in the track's own seconds. */
export function musicGaps(tracks: readonly { t: number; file: string | null; from?: number }[], total: number, sound: (file: string) => { seconds: number; quiet: readonly (readonly [number, number])[] } | null, gap = 1): { at: number; kind: 'loop' | 'quiet'; why: string }[] {
  const out: { at: number; kind: 'loop' | 'quiet'; why: string }[] = [], list = [...tracks].sort((p, q) => p.t - q.t);
  for (const [i, tr] of list.entries()) {
    if (!tr.file) continue; // a silence is named by the script
    const end = Math.min(total, list[i + 1]?.t ?? total), len = end - tr.t, from = tr.from ?? 0, s = sound(tr.file);
    if (!s) continue;
    if (from + len > s.seconds + 0.05) out.push({ at: tr.t + Math.max(0, s.seconds - from), kind: 'loop', why: `кусок с ${tr.t.toFixed(1)} с просит ${(from + len).toFixed(1)} с трека, в файле ${s.seconds.toFixed(1)} с: трек пошёл бы по кругу` });
    for (const [a, b] of s.quiet) {
      const a0 = Math.max(a, from), b0 = Math.min(b, from + len, s.seconds);
      if (b0 - a0 > gap + 1e-6) out.push({ at: tr.t + a0 - from, kind: 'quiet', why: `музыка молчит ${(b0 - a0).toFixed(1)} с (с ${(tr.t + a0 - from).toFixed(1)} с): тишина самого трека` });
    }
  }
  return out;
}
/** A measure over half a second round every frame: the mean of the values that are there (null: the actor is not in
 *  sight, or the frame is the first of its shot). */
export function smoothed(values: readonly (number | null)[], half: number): (number | null)[] {
  return values.map((v, i) => {
    if (v === null) return null;
    let s = 0, n = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(values.length - 1, i + half); k++) { const x = values[k]; if (x !== null) { s += x; n++; } }
    return n ? s / n : null;
  });
}

// ---------------------------------------------------------------- the owner's remarks of 22 Nov 2026 (decision 53)
/** a box on the screen, pixels of the frame */
export interface ScreenBox { x0: number; y0: number; x1: number; y1: number }
/** The box a turned box of the world takes on the screen; null when a corner of it is behind the lens. */
export function screenBox(s: SceneState, box: Obb, width: number, height: number): ScreenBox | null {
  const cam = inv(s.camera.cf), k = 1 / Math.tan(rad(s.camera.fovY) / 2), aspect = width / height;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let m = 0; m < 8; m++) {
    const q = point(cam, point(box.cf, [(m & 1 ? 1 : -1) * box.half[0], (m & 2 ? 1 : -1) * box.half[1], (m & 4 ? 1 : -1) * box.half[2]]));
    if (q[2] > -0.05) return null;
    const x = (((q[0] / -q[2]) * k) / aspect + 1) / 2 * width, y = (1 - (q[1] / -q[2]) * k) / 2 * height;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}
/** the share of the first box the second one covers */
export function boxCover(a: ScreenBox, b: ScreenBox): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0), area = (a.x1 - a.x0) * (a.y1 - a.y0);
  return w > 0 && h > 0 && area > 0 ? (w * h) / area : 0;
}
/** Is the face of a hero seen: the middle of its head in the frame, its front turned to the lens (more than to the
 *  side), and, with the world's boxes, a free way from the lens to it. */
export function faceSeen(s: SceneState, a: Posed, aspect: number, solids?: Solids | null): boolean {
  const head = a.visible ? a.parts?.Head : undefined;
  if (!head) return false;
  const eye = position(s.camera.cf), hp = position(head), look: Vec3 = [-head[5], -head[8], -head[11]], to: Vec3 = [eye[0] - hp[0], eye[1] - hp[1], eye[2] - hp[2]], far = Math.hypot(to[0], to[1], to[2]);
  if (far < 1e-6 || (look[0] * to[0] + look[1] * to[1] + look[2] * to[2]) / far < 0.25) return false;
  return headInFrame(s, a, aspect, solids);
}
/** Is the head of a hero in the frame: its middle in front of the lens and inside the frame, the way to it free of
 *  blocks (turned to the lens or not: the rule `back` tells a head turned away from one out of the frame). */
export function headInFrame(s: SceneState, a: Posed, aspect: number, solids?: Solids | null): boolean {
  const head = a.visible ? a.parts?.Head : undefined;
  if (!head) return false;
  const eye = position(s.camera.cf), hp = position(head), far = Math.hypot(eye[0] - hp[0], eye[1] - hp[1], eye[2] - hp[2]);
  const q = point(inv(s.camera.cf), hp), k = 1 / Math.tan(rad(s.camera.fovY) / 2);
  if (q[2] > -0.05 || Math.abs(((q[0] / -q[2]) * k) / aspect) > 1 || Math.abs((q[1] / -q[2]) * k) > 1) return false;
  if (solids) { const hit = solids.segment(eye, hp, STOPS_SIGHT); if (hit !== null && hit < far - 0.6) return false; }
  return true;
}
/** The box of the face of a hero on the screen (its head), when the face is turned to the lens; null otherwise. */
export function faceBox(s: SceneState, a: Posed, half: Half, width: number, height: number): ScreenBox | null {
  const head = a.visible ? a.parts?.Head : undefined, hh = half.Head;
  if (!head || !hh || !faceSeen(s, a, width / height)) return null;
  return screenBox(s, { cf: head, half: [hh[0] * a.scale, hh[1] * a.scale, hh[2] * a.scale] }, width, height);
}

/** The fist of a hand: the end of the forearm, a cube of the arm's width (in the world). */
export function fistBox(a: Posed, half: Half, side: 'Right' | 'Left'): Obb | null {
  const pn = `${side} Arm` as R6Part, c = a.parts?.[pn], h = half[pn];
  if (!c || !h) return null;
  const k = a.scale, low = lowerHalf(c, pn, a.bend?.[pn] ?? 0);
  return { cf: mul(low, [0, (-h[1] + h[0]) * k, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), half: [h[0] * k, h[0] * k, h[2] * k] };
}
/** is a point inside a turned box */
export function insideBox(p: Vec3, box: Obb): boolean {
  const q = point(inv(box.cf), p);
  return Math.abs(q[0]) <= box.half[0] && Math.abs(q[1]) <= box.half[1] && Math.abs(q[2]) <= box.half[2];
}
/** the size of a thing held in the hand of a hero of the game (in the third person): a generated item of the game is
 *  0.55 of a block (its model `item/generated`, `thirdperson_righthand`), a block is 2.5 studs, a hero 5 studs tall */
export const GAME_HELD = 0.55 * 2.5;
/** What is wrong with a thing a hand holds (the owner's words of 22 Nov 2026: «гарлик… на 24 секунде он просто внутри
 *  руки»): it is smaller than `share` of the size a hand of the game holds a thing at (for a body of its scale), or its
 *  middle is inside the fist. `box` is the thing's model box in the world. */
export function heldIssues(a: Posed, half: Half, side: 'Right' | 'Left', box: Obb, share: number): string[] {
  const out: string[] = [], size = 2 * Math.max(...box.half), least = share * GAME_HELD * a.scale, fist = fistBox(a, half, side);
  if (size < least - 1e-9) out.push(`размер ${size.toFixed(2)} стада, в руке игры от ${least.toFixed(2)}`);
  if (fist && insideBox(position(box.cf), fist)) out.push('серединой в кулаке');
  return out;
}
/** Where a thing held in a hand goes so that it lies in the palm, as a hand of the game holds one: its middle in front
 *  of the palm by the half thickness of the arm and most of its own half size along that way, a little above the end
 *  of the arm. Null when it is not sunk in the fist (a thing held by its end, an umbrella, stays as the pose put it). */
export function palmShift(a: Posed, half: Half, side: 'Right' | 'Left', box: Obb): Vec3 | null {
  const fist = fistBox(a, half, side), pn = `${side} Arm` as R6Part, h = half[pn], c = a.parts?.[pn];
  if (!fist || !h || !c || !insideBox(position(box.cf), fist)) return null;
  const low = lowerHalf(c, pn, a.bend?.[pn] ?? 0), fwd: Vec3 = [-low[5], -low[8], -low[11]], k = a.scale;
  // the thing's half size along the way out of the palm
  const along = Math.abs(box.cf[3] * fwd[0] + box.cf[6] * fwd[1] + box.cf[9] * fwd[2]) * box.half[0] + Math.abs(box.cf[4] * fwd[0] + box.cf[7] * fwd[1] + box.cf[10] * fwd[2]) * box.half[1] + Math.abs(box.cf[5] * fwd[0] + box.cf[8] * fwd[1] + box.cf[11] * fwd[2]) * box.half[2];
  const target = point(low, [0, (-h[1] + 0.16) * k, -(h[2] * k + along * 0.8)]), now = position(box.cf);
  return [target[0] - now[0], target[1] - now[1], target[2] - now[2]];
}

/** The two points of a thing's model that are farthest apart (the middles of its faces, its own space): the long way of
 *  a shovel is its diagonal from the handle to the blade, not a side of the box round it. */
export function longAxis(plates: readonly (readonly [Vec3, Vec3, boolean?])[]): [Vec3, Vec3] | null {
  const mid = plates.map(([lo, hi]) => [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2] as Vec3);
  let best: [Vec3, Vec3] | null = null, d2 = -1;
  for (let i = 0; i < mid.length; i++) for (let j = i + 1; j < mid.length; j++) {
    const p = mid[i], q = mid[j], d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
    if (d > d2) { d2 = d; best = [p, q]; }
  }
  return best;
}
/** A thing in a hand as the rule `grip` asks it: its model box in the world, its solid, the frame and scale of its
 *  model, and the ends of its long way in the model's space (longAxis). */
/** a miss of the grip: in words, how much (studs, or the cosine along the arm), which test */
export interface GripIssue { what: string; value: number; how: 'body' | 'head' | 'back' | 'hand' | 'along' }
export interface GripThing { kind: string; box: Obb; solid: ThingSolid; at: CFrame; k: number; axis: [Vec3, Vec3] | null }
/** What is wrong with how a hand holds a thing (the rule `grip`; the owner's notes of 25 Nov 2026 #133-#135, #137:
 *  «лопаты не в руках, они в спинах у людей», «у персонажа в голове предмет»). A hand of the game holds a thing 4 px
 *  in front of the arm, across it, and the thing touches no other part of the body. Each miss with how much:
 *  (a) the thing in the holder's own head, torso, legs or other arm deeper than `depth` of its scale; (b) in another
 *  hero's head; (c) its far end behind the back plane of the torso and over the shoulders' level; (d) no face of it
 *  near the fist (`reach`); (e) its long way along the forearm (|cos| over `along`) and longer than half the forearm.
 *  `o.back`: a pose that puts the hand behind the back on purpose (c); `o.carry`: a thing carried on both forearms (a
 *  cake: the other arm and the long way are its own). */
export function gripIssues(a: Posed, half: Half, side: 'Right' | 'Left', th: GripThing, others: readonly Posed[], halfOf: (id: string) => Half | undefined, n: { depth: number; back: number; reach: number; along: number }, o: { back?: boolean; carry?: boolean; works?: boolean } = {}): GripIssue[] {
  const out: GripIssue[] = [], k = a.scale, arm = `${side} Arm` as R6Part, fist = fistBox(a, half, side);
  const c = position(th.box.cf), r = Math.hypot(...th.box.half);
  const near = (b: Obb) => { const p = position(b.cf); return Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) < r + Math.hypot(...b.half); };
  // (a) the holder's own body
  let deep = 0, where = '';
  for (const { part, box } of bodyBoxes(a, half)) {
    if (part === arm || (o.carry && ARMS.includes(part as R6Part)) || !near(box)) continue;
    const d = th.solid.depth(box, th.at, th.k);
    if (d > deep) { deep = d; where = part; }
  }
  if (deep > n.depth * k) out.push({ what: `${th.kind} в ${PART_RU[where] ?? where}`, value: deep, how: 'body' });
  // (b) another hero's head
  for (const b of others) {
    const hb = b.id !== a.id && b.visible ? b.parts?.Head : undefined, h = hb ? halfOf(b.id)?.Head : undefined;
    if (!hb || !h) continue;
    const box: Obb = { cf: hb, half: [h[0] * b.scale, h[1] * b.scale, h[2] * b.scale] };
    if (!near(box)) continue;
    const d = th.solid.depth(box, th.at, th.k);
    if (d > n.depth * k) out.push({ what: `${th.kind} в голове ${b.id}`, value: d, how: 'head' });
  }
  // (c) behind the back: the corner of the thing farthest from the fist, in the torso's frame (z to the back)
  const T = a.parts?.Torso, ht = half.Torso;
  if (!o.back && T && ht && fist) {
    const f = position(fist.cf), toT = inv(T);
    let far: Vec3 | null = null, fd = -1;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const p = point(th.box.cf, [sx * th.box.half[0], sy * th.box.half[1], sz * th.box.half[2]]), d = Math.hypot(p[0] - f[0], p[1] - f[1], p[2] - f[2]);
      if (d > fd) { fd = d; far = p; }
    }
    const q = point(toT, far!), behind = q[2] - ht[2] * k;
    if (behind > n.back * k && q[1] > (ht[1] - n.back) * k) out.push({ what: `${th.kind} за спиной`, value: behind, how: 'back' });
  }
  // (d) not in the hand: no face of the thing near the fist
  if (fist) {
    const g = n.reach * k, grown: Obb = { cf: fist.cf, half: [fist.half[0] + g, fist.half[1] + g, fist.half[2] + g] };
    if (th.solid.depth(grown, th.at, th.k) <= 0) {
      const p = position(fist.cf);
      out.push({ what: `${th.kind} не в руке`, value: Math.max(0, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r), how: 'hand' });
    }
  }
  // (e) along the forearm
  const ac = a.parts?.[arm], ha = half[arm];
  if (!o.carry && th.axis && ac && ha) {
    const p0 = point(th.at, [th.axis[0][0] * th.k, th.axis[0][1] * th.k, th.axis[0][2] * th.k]), p1 = point(th.at, [th.axis[1][0] * th.k, th.axis[1][1] * th.k, th.axis[1][2] * th.k]);
    const v: Vec3 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], len = Math.hypot(...v), low = lowerHalf(ac, arm, a.bend?.[arm] ?? 0);
    const cos = len > 1e-6 ? Math.abs((v[0] * low[4] + v[1] * low[7] + v[2] * low[10]) / len) : 0;
    // (a tool at work, the act `dig`, is held blade down along the arm: that is its work, not a miss)
    if (!o.works && cos > n.along && len > ha[1] * k) out.push({ what: `${th.kind} вдоль руки`, value: cos, how: 'along' });
  }
  return out;
}
const PART_RU: Record<string, string> = { Head: 'голове', Torso: 'теле', 'Right Arm': 'правой руке', 'Left Arm': 'левой руке', 'Right Leg': 'правой ноге', 'Left Leg': 'левой ноге' };
/** Is a body in a T-pose (the rule `pose`): it stands upright, both upper arms at least `arm` degrees off the torso's
 *  down and not raised over the level as much (an arm up over the head is no T), out to the sides (|the arm's down
 *  along the torso's right| over `side`), the elbows straighter than `elbow`. */
export function tPose(a: Posed, n: { arm: number; side: number; elbow: number }): boolean {
  const T = a.parts?.Torso;
  if (!T || T[7] < 0.9) return false;
  for (const side of ['Right', 'Left'] as const) {
    const pn = `${side} Arm` as R6Part, c = a.parts?.[pn];
    if (!c || (a.bend?.[pn] ?? 0) >= n.elbow) return false;
    const dn: Vec3 = [-c[4], -c[7], -c[10]], tdn: Vec3 = [-T[4], -T[7], -T[10]], right: Vec3 = [T[3], T[6], T[9]];
    const off = (Math.acos(Math.max(-1, Math.min(1, dn[0] * tdn[0] + dn[1] * tdn[1] + dn[2] * tdn[2]))) * 180) / Math.PI;
    if (off < n.arm || off > 180 - n.arm || Math.abs(dn[0] * right[0] + dn[1] * right[1] + dn[2] * right[2]) <= n.side) return false;
  }
  return true;
}
/** How much a lens moved between two frames (the rule `camera`): the turn of its view (degrees), the way of its eye
 *  over its distance to `subject` (a point), the change of its angle of view (a share). */
export function lensStep(was: SceneState['camera'], now: SceneState['camera'], subject: Vec3 | null): { deg: number; move: number; fov: number } {
  const a: Vec3 = [-was.cf[5], -was.cf[8], -was.cf[11]], b: Vec3 = [-now.cf[5], -now.cf[8], -now.cf[11]];
  const deg = (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;
  const e = position(now.cf), d = subject ? Math.max(0.5, Math.hypot(subject[0] - e[0], subject[1] - e[1], subject[2] - e[2])) : 10;
  return { deg, move: Math.hypot(e[0] - was.cf[0], e[1] - was.cf[1], e[2] - was.cf[2]) / d, fov: Math.abs(now.fovY / was.fovY - 1) };
}
/** The frames of a shot where its lens jumps (the rule `camera`): the step of the frame, in shares of the norm, is over
 *  1 and `ratio` times the steps beside it. A lens that follows a runner or sweeps fast over many frames moves, it
 *  does not jump (the film of episode 1: 105 lines, most of them moves of 4 to 37 frames). */
export function lensJumps(steps: readonly (number | undefined)[], ratio: number): number[] {
  const out: number[] = [];
  for (let j = 0; j < steps.length; j++) {
    const m = steps[j];
    if (m !== undefined && m > 1 && m > ratio * Math.max(steps[j - 1] ?? 0, steps[j + 1] ?? 0, 0.05)) out.push(j);
  }
  return out;
}
/** Runs where a thing vanishes for a moment and comes back in one shot (the rule `lost`, a blink): frames seen, then
 *  `least` to `most` frames not, then seen again. */
export function blinks(seen: readonly boolean[], least: number, most: number): { from: number; frames: number }[] {
  const out: { from: number; frames: number }[] = [];
  let was = false, gap = -1;
  for (let i = 0; i < seen.length; i++) {
    if (seen[i]) { if (was && gap >= 0 && i - gap >= least && i - gap <= most) out.push({ from: gap, frames: i - gap }); was = true; gap = -1; }
    else if (was && gap < 0) gap = i;
  }
  return out;
}
/** The jerks of one point of a body over the frames of a shot (the rule `jerk`; the motion gate's own measure of a
 *  lens, motion.ts, on a head or a body): a snap, a one-frame move over `snap` and `ratio` times both moves beside it;
 *  a tremor, `flips` reversals of the move within `window` frames, each after a swing of at least `swing` and with
 *  moves over `eps` on both sides, held longer than `least` frames. A null frame (out of sight, exempt) breaks a track.
 *  `axis`: measure along one axis only (1: the height of a body). */
export function jerkRuns(track: readonly (Vec3 | null)[], n: { snap: number; ratio: number; eps: number; swing: number; flips: number; window: number; least: number; most?: number }, axis?: number): { snaps: number[]; tremors: { from: number; frames: number; flips: number }[] } {
  const P = track.map((p) => (p && axis !== undefined ? ([0, p[axis], 0] as Vec3) : p));
  const v = P.map((p, j) => (p && j > 0 && P[j - 1] ? ([p[0] - P[j - 1]![0], p[1] - P[j - 1]![1], p[2] - P[j - 1]![2]] as Vec3) : null));
  const L = (x: Vec3 | null | undefined) => (x ? Math.hypot(x[0], x[1], x[2]) : 0);
  const snaps: number[] = [];
  for (let j = 1; j < v.length; j++) if (v[j] && L(v[j]) > n.snap && L(v[j]) > n.ratio * Math.max(L(v[j - 1]), L(v[j + 1]), n.eps)) snaps.push(j);
  const tremors: { from: number; frames: number; flips: number }[] = [];
  let flips: number[] = [], last: Vec3 | null = null, run: { from: number; to: number; flips: number } | null = null;
  const end = () => { if (run && run.to - run.from > n.least) tremors.push({ from: run.from, frames: run.to - run.from, flips: run.flips }); run = null; };
  for (let j = 1; j < v.length; j++) {
    const a = v[j], b = v[j - 1];
    if (!a || !b) { flips = []; last = null; end(); continue; }
    if (L(a) > n.eps && L(b) > n.eps && a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < 0) {
      const p = P[j - 1]!, way = last ? Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) : 0, swung = !last || way >= n.swing;
      // (a swing over `most` is a move on purpose, a hop or a jump, not a tremor: the count starts anew)
      if (last && n.most !== undefined && way >= n.most) { flips = []; last = p; end(); continue; }
      if (swung) {
        last = p; flips.push(j);
        while (flips.length && flips[0] < j - n.window) flips.shift();
        if (flips.length >= n.flips) {
          const r = run as { from: number; to: number; flips: number } | null;
          if (r && r.to >= j - n.window) { r.to = j; r.flips = Math.max(r.flips, flips.length); } else { end(); run = { from: flips[0], to: j, flips: flips.length }; }
        }
      }
    }
  }
  end();
  return { snaps, tremors };
}
/** How a body rests (the rule `float`): it lies (the torso's up under 0.5 of the world's up), sits (both thighs that
 *  far off upright) or stands. */
export function postureOf(a: Posed): 'stand' | 'lie' | 'sit' {
  const T = a.parts?.Torso, r = a.parts?.['Right Leg'], l = a.parts?.['Left Leg'];
  if (T && Math.abs(T[7]) < 0.5) return 'lie';
  if (r && l && Math.abs(r[7]) < 0.6 && Math.abs(l[7]) < 0.6) return 'sit';
  return 'stand';
}
/** the four lowest corners of a turned box */
function lowCorners(b: Obb): Vec3[] {
  const out: Vec3[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push(point(b.cf, [sx * b.half[0], sy * b.half[1], sz * b.half[2]]));
  return out.sort((p, q) => p[1] - q[1]).slice(0, 4);
}
/** The points a body rests on (the rule `float`): standing, the four lowest corners of the lowest box of each leg; lying,
 *  the four lowest corners of the torso; sitting, the bottom middle of each thigh and of the torso. */
export function restPoints(a: Posed, half: Half, posture = postureOf(a)): Vec3[] {
  const boxes = bodyBoxes(a, half);
  if (posture === 'lie') { const t = boxes.find((b) => b.part === 'Torso'); return t ? lowCorners(t.box) : []; }
  if (posture === 'sit') {
    const out: Vec3[] = [];
    for (const pn of ['Right Leg', 'Left Leg', 'Torso']) {
      const b = boxes.find((x) => x.part === pn)?.box; // (a bent leg's first box is its thigh)
      if (!b) continue;
      const c = b.cf, reach = Math.abs(c[6]) * b.half[0] + Math.abs(c[7]) * b.half[1] + Math.abs(c[8]) * b.half[2];
      out.push([c[0], c[1] - reach, c[2]]);
    }
    // who squats (the act `dig`: the thighs lie almost flat as a sitter's, the feet are under the hips and carry the
    // body) rests on its feet as well: the lowest corners of each shin whose sole is under its hip, not out before it
    // as a sitter's on a chair
    for (const pn of ['Right Leg', 'Left Leg']) {
      const legs = boxes.filter((x) => x.part === pn);
      if (legs.length < 2) continue;
      const thigh = legs[0].box, shin = legs[legs.length - 1].box, hip = point(thigh.cf, [0, thigh.half[1], 0]), sole = point(shin.cf, [0, -shin.half[1], 0]);
      if (Math.hypot(sole[0] - hip[0], sole[2] - hip[2]) < 0.6 * (thigh.half[1] + shin.half[1])) out.push(...lowCorners(shin));
    }
    return out;
  }
  const out: Vec3[] = [];
  for (const pn of ['Right Leg', 'Left Leg']) {
    const legs = boxes.filter((x) => x.part === pn);
    if (!legs.length) continue;
    const low = legs.reduce((p, q) => (lowCorners(q.box)[0][1] < lowCorners(p.box)[0][1] ? q : p));
    out.push(...lowCorners(low.box));
  }
  return out.length ? out : boxes.length ? [boxes.flatMap((b) => lowCorners(b.box)).sort((p, q) => p[1] - q[1])[0]] : [];
}
/** How high a body is over what carries it (the rule `float`): the least height of its rest points over the top
 *  under each (`top(p)`: the highest thing that carries under a point, or null over nothing), and what is under the
 *  point that rests lowest. Null: nothing under any point (the rule `ground`). */
export function supportGap(points: readonly Vec3[], top: (p: Vec3) => { y: number; what: string } | null): { gap: number; over: string } | null {
  let best: { gap: number; over: string } | null = null;
  for (const p of points) { const t = top(p); if (t && (!best || p[1] - t.y < best.gap)) best = { gap: p[1] - t.y, over: t.what }; }
  return best;
}
/** the top of a turned box under a point: where the way down from over it meets the box (studs), or null */
export function boxTopUnder(p: Vec3, box: Obb, up = 0.6, down = 4): number | null {
  const t = segmentBox([p[0], p[1] + up, p[2]], [p[0], p[1] - down, p[2]], box);
  return t === null ? null : p[1] + up - t * (up + down);
}
/** The flights of the things of a shot that cannot be a throw (the rule `flight`): a way with an arc or a rise over
 *  `air` studs whose ease is not linear (it stops in the air: a hanging ball), and a way that starts or ends in the
 *  air away from any hand, without a way of the same kind joining it (`fists`: where the hands are at a moment of the
 *  shot; `ground`: the height of what carries a point, null over nothing). */
export function flightIssues(props: readonly { kind: string; at: number[]; to?: number[]; tm?: number; dur?: number; arc?: number; ease?: string }[], n: { air: number; hand: number; join: number }, fists?: (u: number) => Vec3[], ground?: (p: Vec3) => number | null, place?: (p: number[]) => Vec3): string[] {
  const out: string[] = [];
  for (const p of props) {
    if (!p.to || !p.at) continue;
    const rise = Math.abs((p.to[1] ?? 0) - (p.at[1] ?? 0)), flies = (p.arc ?? 0) !== 0 || rise > n.air;
    // (a thing that only rises or sinks on its spot, a heap that grows out of the sand, is not thrown)
    const across = Math.hypot((p.to[0] ?? 0) - (p.at[0] ?? 0), (p.to[2] ?? 0) - (p.at[2] ?? 0));
    if (flies && (p.ease ?? 'linear') !== 'linear' && ((p.arc ?? 0) !== 0 || across > n.air)) out.push(`${p.kind}: полёт с ease ${p.ease} не дуга броска, висит в воздухе`);
    if (!flies || !fists || !ground || !place) continue;
    for (const [end, u, pt] of [['начинается', p.tm ?? 0, p.at], ['кончается', (p.tm ?? 0) + (p.dur ?? 0.4), p.to]] as const) {
      const w = place(pt), g = ground(w);
      if (g !== null && w[1] - g <= n.air) continue;
      const joined = props.some((q) => q !== p && q.kind === p.kind && q.to && Math.hypot(...[0, 1, 2].map((i) => ((end === 'начинается' ? q.to! : q.at)[i] ?? 0) - (pt[i] ?? 0))) < n.join);
      const hand = fists(u).some((f) => Math.hypot(f[0] - w[0], f[1] - w[1], f[2] - w[2]) < n.hand);
      if (!joined && !hand) out.push(`${p.kind}: полёт ${end} в воздухе, не из руки и не в руке (${u.toFixed(2)} с плана)`);
    }
  }
  return out;
}
/** How far forward an arm is raised off the torso's down, degrees (in the torso's plane of up and front): 0 hanging, 90
 *  straight forward, negative back. */
export function armPitch(a: Posed, side: 'Right' | 'Left'): number | null {
  const T = a.parts?.Torso, c = a.parts?.[`${side} Arm` as R6Part];
  if (!T || !c) return null;
  // the arm's down in the torso's own axes: y up, z back
  const dn: Vec3 = [-c[4], -c[7], -c[10]], y = dn[0] * T[4] + dn[1] * T[7] + dn[2] * T[10], z = dn[0] * T[5] + dn[1] * T[8] + dn[2] * T[11];
  return (Math.atan2(-z, -y) * 180) / Math.PI;
}

/** How far a head turns away from a point: the angle between where the face looks and the way to the point, degrees
 *  (in the plane of the ground when `flat`). */
export function headAngle(a: Posed, to: Vec3, flat = false): number | null {
  const head = a.visible ? a.parts?.Head : undefined;
  if (!head) return null;
  const hp = position(head), look: Vec3 = [-head[5], flat ? 0 : -head[8], -head[11]], d: Vec3 = [to[0] - hp[0], flat ? 0 : to[1] - hp[1], to[2] - hp[2]];
  const n = Math.hypot(look[0], look[1], look[2]) * Math.hypot(d[0], d[1], d[2]);
  return n < 1e-9 ? null : (Math.acos(Math.max(-1, Math.min(1, (look[0] * d[0] + look[1] * d[1] + look[2] * d[2]) / n))) * 180) / Math.PI;
}

/** Who a hand touches: the other bodies whose head, body or hand a fist reaches into (or is nearer to than `near`
 *  studs). */
export function handTouches(actors: readonly Posed[], halfOf: (id: string) => Half | undefined, near = 0.15): { who: string; side: 'Right' | 'Left'; to: string }[] {
  const out: { who: string; side: 'Right' | 'Left'; to: string }[] = [];
  for (const a of actors) {
    const ha = a.visible && a.parts ? halfOf(a.id) : undefined;
    if (!ha) continue;
    for (const side of ['Right', 'Left'] as const) {
      const fist = fistBox(a, ha, side);
      if (!fist) continue;
      const grown: Obb = { cf: fist.cf, half: [fist.half[0] + near, fist.half[1] + near, fist.half[2] + near] };
      for (const b of actors) {
        const hb = b !== a && b.visible && b.parts ? halfOf(b.id) : undefined;
        if (!hb) continue;
        const pf = position(fist.cf), pb = position(b.parts!.Torso ?? b.root);
        if (Math.hypot(pf[0] - pb[0], pf[1] - pb[1], pf[2] - pb[2]) > 6 * b.scale) continue;
        // (a touch is a hand on the head, the body or the hand of another; two hands meet only when one is raised:
        // arms that hang side by side only brush)
        const raised = (x: Obb) => Math.abs(x.cf[7]) < 0.8, mine = raised(fist);
        const targets = [...bodyBoxes(b, hb).filter((x) => x.part === 'Torso' || x.part === 'Head').map((x) => x.box), ...(['Right', 'Left'] as const).map((sd) => fistBox(b, hb, sd)).filter((x): x is Obb => !!x && (mine || raised(x)))];
        if (targets.some((box) => obbOverlap(grown, box))) { out.push({ who: a.id, side, to: b.id }); break; }
      }
    }
  }
  return out;
}
/** Does a thing of the place that stands still touch anything: a block, a body, another thing (the rule `float`; the
 *  owner's #302 «арбуз висит в воздухе»: a slice set beside a hand that then moved away, and left at the end of its
 *  flight). `box`: the thing's own box; it is asked a little larger (`room`: a thing the stage put a tenth of a stud
 *  over its table touches it). `blocks`: how deep a box is in the blocks of the place; `bodies`: the boxes of the bodies
 *  of the shot; `others`: the other things, each with how deep a box is in its model. */
export function thingTouches(box: Obb, o: { blocks: (g: Obb) => number; bodies: readonly Obb[]; others: readonly { box: Obb; depth: (g: Obb) => number }[]; room?: number }): boolean {
  const room = o.room ?? 0.11, g: Obb = { cf: box.cf, half: [box.half[0] + room, box.half[1] + room, box.half[2] + room] };
  const gc = position(g.cf), gr = Math.hypot(...g.half), near = (b: Obb) => { const c = position(b.cf); return Math.hypot(c[0] - gc[0], c[1] - gc[1], c[2] - gc[2]) < gr + Math.hypot(...b.half); };
  return o.blocks(g) > 0 || o.bodies.some((b) => near(b) && obbOverlap(g, b)) || o.others.some((x) => near(x.box) && x.depth(g) > 0);
}
/** do two turned boxes meet (the separating axes of both and their crossings) */
export function obbOverlap(p: Obb, q: Obb): boolean {
  const A: Vec3[] = [[p.cf[3], p.cf[6], p.cf[9]], [p.cf[4], p.cf[7], p.cf[10]], [p.cf[5], p.cf[8], p.cf[11]]], B: Vec3[] = [[q.cf[3], q.cf[6], q.cf[9]], [q.cf[4], q.cf[7], q.cf[10]], [q.cf[5], q.cf[8], q.cf[11]]];
  const t: Vec3 = [q.cf[0] - p.cf[0], q.cf[1] - p.cf[1], q.cf[2] - p.cf[2]];
  const parts = (L: Vec3) => {
    const n = Math.hypot(L[0], L[1], L[2]);
    if (n < 1e-6) return true;
    let ra = 0, rb = 0;
    for (let i = 0; i < 3; i++) { ra += Math.abs(A[i][0] * L[0] + A[i][1] * L[1] + A[i][2] * L[2]) * p.half[i]; rb += Math.abs(B[i][0] * L[0] + B[i][1] * L[1] + B[i][2] * L[2]) * q.half[i]; }
    return Math.abs(t[0] * L[0] + t[1] * L[1] + t[2] * L[2]) <= ra + rb;
  };
  for (const u of [...A, ...B]) if (!parts(u)) return false;
  for (const u of A) for (const v of B) if (!parts([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]])) return false;
  return true;
}

/** The solid of a thing of a place: the faces of its model as thin plates (its own space, at the scale 1), asked by a
 *  turned box of the world through the frame and the scale the thing stands at. */
export class ThingSolid {
  private readonly s: Solids;
  /** `plates`: the faces as boxes of the model's space; a face that is seen through (glass) stops a body, not a look */
  constructor(plates: readonly (readonly [Vec3, Vec3, boolean?])[], thick = 0.02) {
    const pad = (lo: number, hi: number) => (hi - lo < thick ? thick : 0);
    this.s = new Solids([{ block: 1, origin: [0, 0, 0], boxes: plates.map(([lo, hi, clear]) => [lo[0] - pad(lo[0], hi[0]), lo[1] - pad(lo[1], hi[1]), lo[2] - pad(lo[2], hi[2]), hi[0] + pad(lo[0], hi[0]), hi[1] + pad(lo[1], hi[1]), hi[2] + pad(lo[2], hi[2]), clear ? STOPS_BODY : STOPS_BODY | STOPS_SIGHT]) }]);
  }
  /** a box of the world in the thing's own space (the thing at frame `at` and scale `k`) */
  private local(box: Obb, at: CFrame, k: number): Obb {
    const m = mul(inv(at), box.cf);
    return { cf: [m[0] / k, m[1] / k, m[2] / k, ...m.slice(3)] as unknown as CFrame, half: [box.half[0] / k, box.half[1] / k, box.half[2] / k] };
  }
  /** How deep a box of the world sits in the thing, studs: through a face of it, or, when its middle is shut inside a
   *  thing that is closed (a door leaf, a coffin's wall), the least way out of it. */
  depth(box: Obb, at: CFrame, k: number): number {
    const l = this.local(box, at, k), through = this.s.depth(l, STOPS_BODY), c: Vec3 = [l.cf[0], l.cf[1], l.cf[2]];
    let out = Infinity;
    for (let i = 0; i < 3; i++) for (const sign of [1, -1]) {
      const d: Vec3 = [i === 0 ? sign : 0, i === 1 ? sign : 0, i === 2 ? sign : 0], hit = this.s.segment(c, [c[0] + d[0] * 1e4, c[1] + d[1] * 1e4, c[2] + d[2] * 1e4], STOPS_BODY);
      if (hit === null) return through * k; // a way out: the middle is not shut inside
      // the box goes out when its far side passes the face: its reach along the way
      const r = Math.abs(l.cf[3 + 3 * i]) * l.half[0] + Math.abs(l.cf[4 + 3 * i]) * l.half[1] + Math.abs(l.cf[5 + 3 * i]) * l.half[2];
      out = Math.min(out, hit + r);
    }
    return Math.max(through, out) * k;
  }
  /** how far along the way from a to b (points of the world) a face of the thing stands, studs; null when the way is free */
  segment(a: Vec3, b: Vec3, at: CFrame, k: number, flag = STOPS_SIGHT): number | null {
    const m = inv(at), p = point(m, a), q = point(m, b), d = this.s.segment([p[0] / k, p[1] / k, p[2] / k], [q[0] / k, q[1] / k, q[2] / k], flag);
    return d === null ? null : d * k;
  }
  /** is a point of the world shut inside the thing: a face of it on all six ways out */
  inside(p: Vec3, at: CFrame, k: number, reach = 1e4): boolean {
    const q = point(inv(at), p), l: Vec3 = [q[0] / k, q[1] / k, q[2] / k];
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) if (this.s.segment(l, [l[0] + d[0] * reach, l[1] + d[1] * reach, l[2] + d[2] * reach], STOPS_BODY) === null) return false;
    return true;
  }
}

/** The share of the frame a near wall fills: rays through a grid of points of the frame, each asking how far the first
 *  thing it meets stands (`hit(from, to)`: studs, or null); a ray that meets one nearer than `near` is filled. A frame
 *  all filled is a wall or a thing pressed to the lens: a black or a flat frame (decision 53, the black frame of 9:16). */
export function frameFilled(s: SceneState, aspect: number, hit: (from: Vec3, to: Vec3) => number | null, near = 4, n = 5): number {
  const eye = position(s.camera.cf), k = Math.tan(rad(s.camera.fovY) / 2);
  let filled = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = ((i + 0.5) / n * 2 - 1) * k * aspect, y = ((j + 0.5) / n * 2 - 1) * k, far = point(s.camera.cf, [x * near, y * near, -near]);
    const d = hit(eye, far);
    if (d !== null && d < near * Math.hypot(x, y, 1)) filled++;
  }
  return filled / (n * n);
}

/** How much of the frame something near fills in front of the hero of the shot (ADR 0012, decision 63; the owner's
 *  «камеры в спину что-то закрывает»): rays through an nx by ny grid of the frame, each stopped at `share` of the way
 *  to the hero's head; a ray that meets another actor's body, or a block (`solidHit`: studs to the first block, or null)
 *  above the ground the hero stands on, before that is filled. The floor under the lens does not count; neither does
 *  the hero's own body. Null: the hero is not in the frame. */
export function foreground(s: SceneState, halfOf: (id: string) => Half | undefined, subject: string, aspect: number, solidHit: (from: Vec3, to: Vec3) => number | null, o: { share?: number; nx?: number; ny?: number } = {}): { share: number; by: string; bodies: number; body: string } | null {
  const hero = (s.actors as Posed[]).find((a) => a.id === subject);
  if (!hero || !hero.visible || !hero.parts?.Head) return null;
  const eye = position(s.camera.cf), head = position(hero.parts.Head), floor = position(hero.root)[1] + 0.6;
  const dist = Math.hypot(head[0] - eye[0], head[1] - eye[1], head[2] - eye[2]);
  if (dist < 0.5) return null;
  const near = dist * (o.share ?? 0.8), k = Math.tan(rad(s.camera.fovY) / 2), nx = o.nx ?? 7, ny = o.ny ?? 5;
  const bodies = (s.actors as Posed[]).filter((a) => a.id !== subject && a.visible && a.parts).flatMap((a) => {
    const h = halfOf(a.id);
    return h ? bodyBoxes(a, h).map((b) => ({ id: a.id, box: b.box })) : [];
  });
  const by = new Map<string, number>();
  let filled = 0;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = ((i + 0.5) / nx * 2 - 1) * k * aspect, y = ((j + 0.5) / ny * 2 - 1) * k, len = near * Math.hypot(x, y, 1);
    const far = point(s.camera.cf, [x * near, y * near, -near]);
    let who: string | null = null, best = Infinity;
    for (const b of bodies) { const t = segmentBox(eye, far, b.box); if (t !== null && t < best) { best = t; who = b.id; } }
    if (!who) {
      const d = solidHit(eye, far);
      if (d !== null && d < len - 1e-6) {
        const at = d / len, y0 = eye[1] + (far[1] - eye[1]) * at;
        if (y0 > floor) who = 'блок';
      }
    }
    if (who) { filled++; by.set(who, (by.get(who) ?? 0) + 1); }
  }
  const top = [...by.entries()].sort((p, q) => q[1] - p[1])[0];
  // (bodies: the part of it other actors' bodies fill, and the one that fills the most of that)
  const men = [...by.entries()].filter(([k]) => k !== 'блок').sort((p, q) => q[1] - p[1]);
  return { share: filled / (nx * ny), by: top ? top[0] : '', bodies: men.reduce((t, [, n]) => t + n, 0) / (nx * ny), body: men[0]?.[0] ?? '' };
}

/** Is the head of the hero of a frame in the frame but behind a block (ADR 0012, decision 63): the way from the lens to
 *  the middle of its head meets a block (`solidHit`: studs to the first block, or null) before the head. A head out of
 *  the frame is not this (that is the headroom and the sight). */
export function headVeiled(s: SceneState, subject: string, aspect: number, solidHit: (from: Vec3, to: Vec3) => number | null, up = 0): boolean {
  const a = (s.actors as Posed[]).find((x) => x.id === subject), head = a && a.visible ? a.parts?.Head : undefined;
  if (!head) return false;
  // (`up`: asked that far over the middle of the head along the head's own up, studs at the actor's size 1: the line of the eyes)
  const eye = position(s.camera.cf), mid = position(head), lift = up * (a!.scale ?? 1), hp: Vec3 = [mid[0] + head[4] * lift, mid[1] + head[7] * lift, mid[2] + head[10] * lift];
  const far = Math.hypot(hp[0] - eye[0], hp[1] - eye[1], hp[2] - eye[2]);
  const q = point(inv(s.camera.cf), hp), k = 1 / Math.tan(rad(s.camera.fovY) / 2);
  if (q[2] > -0.05 || Math.abs(((q[0] / -q[2]) * k) / aspect) > 1 || Math.abs((q[1] / -q[2]) * k) > 1) return false;
  const hit = solidHit(eye, hp);
  return hit !== null && hit < far - 0.6;
}

/** A thing in a hand that is gone and back: a hero holds a thing at the end of a shot, is in the next one to three shots
 *  of the same place without it, and holds it again at the start of the shot after them (the owner's notes of the class
 *  «пропал предмет», ten of them: each shot is staged by itself, and the thing of the hand was left out of one). Not a
 *  miss when the thing is somewhere meanwhile: among the props of the place (put down, thrown) or in another hero's
 *  hand (given). `shot`, `back`, `gone`: numbers of shots from 1. */
export function heldGaps(shots: readonly { dur: number; at?: unknown; props?: readonly { kind: string }[]; actors: Record<string, { props?: readonly { kind: string; t0?: number; t1?: number }[] }> }[], most = 3): { who: string; kind: string; shot: number; gone: number[]; back: number }[] {
  const out: { who: string; kind: string; shot: number; gone: number[]; back: number }[] = [];
  const place = (i: number) => JSON.stringify(shots[i].at ?? null), stem = (k: string) => k.split('_')[0];
  const holds = (i: number, who: string, kind: string) => (shots[i].actors[who]?.props ?? []).filter((q) => q.kind === kind);
  for (let i = 0; i < shots.length; i++) for (const [who, a] of Object.entries(shots[i].actors)) for (const kind of new Set((a.props ?? []).map((q) => q.kind))) {
    if (!holds(i, who, kind).some((q) => q.t1 === undefined || q.t1 >= shots[i].dur - 0.15)) continue;
    let m = i + 1;
    while (m < shots.length && m - i <= most && place(m) === place(i) && shots[m].actors[who] && !holds(m, who, kind).length) m++;
    if (m === i + 1 || m >= shots.length || m - i > most + 1 || place(m) !== place(i) || !holds(m, who, kind).some((q) => q.t0 === undefined || q.t0 <= 0.15)) continue;
    const between = shots.slice(i + 1, m);
    if (between.some((s) => (s.props ?? []).some((z) => stem(z.kind) === stem(kind)) || Object.entries(s.actors).some(([o, z]) => o !== who && (z.props ?? []).some((w) => w.kind === kind)))) continue;
    out.push({ who, kind, shot: i + 1, gone: between.map((_, d) => i + 2 + d), back: m + 1 });
  }
  return out;
}

/** How deep two turned boxes sit in each other, studs: the least overlap over the separating axes of both and their
 *  crossings (the shortest way that takes them apart); 0 when they do not meet. */
export function obbDepth(p: Obb, q: Obb): number {
  const A: Vec3[] = [[p.cf[3], p.cf[6], p.cf[9]], [p.cf[4], p.cf[7], p.cf[10]], [p.cf[5], p.cf[8], p.cf[11]]], B: Vec3[] = [[q.cf[3], q.cf[6], q.cf[9]], [q.cf[4], q.cf[7], q.cf[10]], [q.cf[5], q.cf[8], q.cf[11]]];
  const t: Vec3 = [q.cf[0] - p.cf[0], q.cf[1] - p.cf[1], q.cf[2] - p.cf[2]];
  let least = Infinity;
  const ask = (L: Vec3): boolean => {
    const n = Math.hypot(L[0], L[1], L[2]);
    if (n < 1e-6) return true;
    let ra = 0, rb = 0;
    for (let i = 0; i < 3; i++) { ra += Math.abs(A[i][0] * L[0] + A[i][1] * L[1] + A[i][2] * L[2]) * p.half[i]; rb += Math.abs(B[i][0] * L[0] + B[i][1] * L[1] + B[i][2] * L[2]) * q.half[i]; }
    const over = (ra + rb - Math.abs(t[0] * L[0] + t[1] * L[1] + t[2] * L[2])) / n;
    if (over <= 0) return false;
    if (over < least) least = over;
    return true;
  };
  for (const u of [...A, ...B]) if (!ask(u)) return 0;
  for (const u of A) for (const v of B) if (!ask([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]])) return 0;
  return least === Infinity ? 0 : least;
}

/** The parts of two bodies that sit in each other, the deepest pair first. An arm that lies along its own torso hangs
 *  at the side: it is the body's width, as its trunk is. An arm turned away from the torso reaches (`arm`): a touch, a
 *  hug and a blow are made by such arms, so two of them that meet are hands that meet and are not told. `at` is where
 *  the two parts meet (between their middles): the rule asks whether the lens sees that point. */
export function bodiesMeet(a: Posed, b: Posed, halfA: Half, halfB: Half): { a: string; b: string; depth: number; arm: boolean; at: Vec3 }[] {
  const ta = a.parts?.Torso, tb = b.parts?.Torso;
  if (!ta || !tb || Math.hypot(ta[0] - tb[0], ta[1] - tb[1], ta[2] - tb[2]) > 3.5 * (a.scale + b.scale)) return [];
  const reaches = (part: string, box: Obb, torso: CFrame) => (ARMS as readonly string[]).includes(part) && Math.abs(box.cf[4] * torso[4] + box.cf[7] * torso[7] + box.cf[10] * torso[10]) < 0.9;
  const out: { a: string; b: string; depth: number; arm: boolean; at: Vec3 }[] = [], bb = bodyBoxes(b, halfB).map((y) => ({ ...y, reach: reaches(y.part, y.box, tb) }));
  for (const x of bodyBoxes(a, halfA)) {
    const rx = reaches(x.part, x.box, ta);
    for (const y of bb) {
      if (rx && y.reach) continue;
      const d = obbDepth(x.box, y.box);
      if (d > 0) out.push({ a: x.part, b: y.part, depth: d, arm: rx || y.reach, at: [(x.box.cf[0] + y.box.cf[0]) / 2, (x.box.cf[1] + y.box.cf[1]) / 2, (x.box.cf[2] + y.box.cf[2]) / 2] });
    }
  }
  return out.sort((p, q) => q.depth - p.depth);
}

/** Where a point of the world stands in a frame: -1..1 across (left to right) and up (bottom to top), and `tall`: how
 *  much of the frame's height a stud takes there; null behind the lens. */
export function spotInFrame(s: SceneState, p: Vec3, aspect: number): { x: number; y: number; tall: number } | null {
  const k = 1 / Math.tan(rad(s.camera.fovY) / 2), q = point(inv(s.camera.cf), p);
  return q[2] > -0.05 ? null : { x: ((q[0] / -q[2]) * k) / aspect, y: (q[1] / -q[2]) * k, tall: k / (2 * -q[2]) };
}

/** Is the place where a body stood seen in a frame the body is not in (the rule `vanish`): the middle of its torso in
 *  the frame with the middle of its head, the body tall enough in it to be missed (`tall`: a share of the frame's height), nobody standing in the
 *  place (`near` studs: the hero in another costume, or who took the place), and a free way from the lens to the torso
 *  or the head past the blocks, the things of the place (`hit`) and the other bodies. A place much nearer the lens than
 *  the hero of the shot (`front`: a share of the way to `subject`) is where the lens itself stands: the shot looks from
 *  the place, nobody is missed in it. */
export function ghostSeen(solids: Solids | null, s: SceneState, ghost: Posed, halfOf: (id: string) => Half | undefined, aspect: number, n: { tall: number; near: number; front?: number }, hit?: (from: Vec3, to: Vec3) => number | null, subject?: string): boolean {
  const torso = ghost.parts?.Torso;
  if (!torso) return false;
  const at = position(torso), eye = position(s.camera.cf), k = 1 / Math.tan(rad(s.camera.fovY) / 2), q = point(inv(s.camera.cf), at);
  if (q[2] > -0.05 || Math.abs(((q[0] / -q[2]) * k) / aspect) >= 1 || Math.abs((q[1] / -q[2]) * k) >= 1) return false;
  if ((5 * ghost.scale * k) / (2 * -q[2]) < n.tall) return false;
  // (the head as well as the torso: a piece of a torso beside somebody's head is not a hero plain to miss)
  const pts = [at, ...(ghost.parts?.Head ? [position(ghost.parts.Head)] : [])];
  for (const p of pts.slice(1)) { const h = point(inv(s.camera.cf), p); if (h[2] > -0.05 || Math.abs(((h[0] / -h[2]) * k) / aspect) >= 1 || Math.abs((h[1] / -h[2]) * k) >= 1) return false; }
  const others = (s.actors as Posed[]).filter((a) => a.id !== ghost.id && a.visible && a.parts?.Torso);
  const on = n.front && subject ? others.find((a) => a.id === subject)?.parts?.Torso : undefined;
  if (on && Math.hypot(at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]) < n.front! * Math.hypot(on[0] - eye[0], on[1] - eye[1], on[2] - eye[2])) return false;
  for (const a of others) { const t = a.parts!.Torso!; if (Math.hypot(t[0] - at[0], t[2] - at[2]) < n.near) return false; }
  const boxes = others.flatMap((a) => { const half = halfOf(a.id); return half ? bodyBoxes(a, half) : []; });
  for (const p of pts) {
    const len = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
    const wall = solids ? solids.segment(eye, p, STOPS_SIGHT) : null, thing = hit ? hit(eye, p) : null;
    if ((wall !== null && wall < len - 0.4) || (thing !== null && thing < len - 0.4)) return false;
    if (boxes.some(({ box }) => segmentBox(eye, p, box) !== null)) return false;
  }
  return true;
}

/** Is a point hidden from the lens by a body: the way from the lens to it goes through a part of somebody before it
 *  gets there. `skip` names the parts the point belongs to (the two that meet at it). */
export function hiddenByBody(s: SceneState, halfOf: (id: string) => Half | undefined, p: Vec3, skip: readonly { id: string; part: string }[] = []): boolean {
  const eye = position(s.camera.cf);
  for (const a of s.actors as Posed[]) {
    const half = a.visible && a.parts ? halfOf(a.id) : undefined;
    if (!half) continue;
    for (const { part, box } of bodyBoxes(a, half)) {
      if (skip.some((x) => x.id === a.id && x.part === part)) continue;
      const t = segmentBox(eye, p, box);
      if (t !== null && t < 0.98) return true;
    }
  }
  return false;
}

/** Whom a line is said to among the heroes near its speaker (`d`: how far each is, studs; `near`: the reach): the
 *  nearest one. A hero the plan marks `aside` (a bystander: the tool that puts back a hero a shot lost writes it) is
 *  chosen only when nobody else is near, so a bystander never takes the talk from whom the plan staged it with (the
 *  beach, x05 shot 34: V1 waved to V2 put back next to it instead of to the sister it spoke to). */
export function pickAddressee(cands: readonly { id: string; d: number; aside?: boolean }[], near: number): string | null {
  let best: string | null = null, bd = near, side: string | null = null, sd = near;
  for (const c of cands) {
    if (c.aside) { if (c.d <= sd) { sd = c.d; side = c.id; } } else if (c.d <= bd) { bd = c.d; best = c.id; }
  }
  return best ?? side;
}

type P3 = readonly [number, number, number];
/** Two who talk close are not shot over a shoulder: whose head stands between the lens and the head of the hero of
 *  the shot. `near`: how close on the ground the other stands to the hero (the beach's staging, ext_lib.py
 *  NEAR_LISTENER: a listener nearer than 12.5 studs is nearer to a lens 7.6 studs off than the speaker, and the back of
 *  his head is in the frame); `deg`: how far from the line of the lens to the hero his head may be seen and still
 *  count. The owner's notes of the beach: «лица не видно», «чужая голова у объектива». Returns who, or null. */
export function overShoulder(eye: P3, hero: P3, others: readonly { id: string; head: P3 }[], n: { near: number; deg: number }): string | null {
  const hx = hero[0] - eye[0], hy = hero[1] - eye[1], hz = hero[2] - eye[2], far = Math.hypot(hx, hy, hz);
  if (far < 1e-6) return null;
  for (const o of others) {
    const ox = o.head[0] - eye[0], oy = o.head[1] - eye[1], oz = o.head[2] - eye[2], d = Math.hypot(ox, oy, oz);
    if (d < 0.2 || d > far - 1 || Math.hypot(o.head[0] - hero[0], o.head[2] - hero[2]) > n.near) continue;
    const cos = (hx * ox + hy * oy + hz * oz) / (far * d);
    if (cos >= Math.cos((n.deg * Math.PI) / 180)) return o.id;
  }
  return null;
}

/** Who hides is not seen by who looks for it: a head `from` that looks along `look` (a unit vector) sees the head `to`
 *  when it is within `far` studs, within `deg` degrees of where the head looks, and nothing of the place stands on
 *  the line (`hit`: how far along the line a block or a thing stops the sight, null when nothing does). */
export function seesHead(from: P3, look: P3, to: P3, hit: (from: P3, to: P3) => number | null, n: { far: number; deg: number }): boolean {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2], d = Math.hypot(dx, dy, dz);
  if (d < 0.5 || d > n.far) return false;
  if ((dx * look[0] + dy * look[1] + dz * look[2]) / d < Math.cos((n.deg * Math.PI) / 180)) return false;
  return hit(from, to) === null;
}

/** An arm or a leg at the lens: the share of the frame filled by a limb of any body, the hero's own too, nearer to the
 *  lens than `share` of the way to the hero's head (a hand raised to the camera in a close shot, a leg in the front of a
 *  low shot: the coordinator, 1 Dec 2026, the vampires v01 and the prison m07, m10). `fore` and `crowd` count the other
 *  bodies only; the hero's own arm before the lens was counted by nothing. */
export function limbsAtLens(s: SceneState, halfOf: (id: string) => Half | undefined, subject: string, aspect: number, o: { share: number; nx: number; ny: number }): { share: number; by: string } | null {
  const hero = (s.actors as Posed[]).find((a) => a.id === subject);
  if (!hero || !hero.visible || !hero.parts?.Head) return null;
  const eye = position(s.camera.cf), head = position(hero.parts.Head), dist = Math.hypot(head[0] - eye[0], head[1] - eye[1], head[2] - eye[2]);
  if (dist < 0.5) return null;
  const near = dist * o.share, k = Math.tan(rad(s.camera.fovY) / 2);
  const limbs = (s.actors as Posed[]).filter((a) => a.visible && a.parts).flatMap((a) => {
    const h = halfOf(a.id);
    return h ? bodyBoxes(a, h).filter((b) => ARMS.includes(b.part as R6Part) || LEGS.includes(b.part as R6Part)).map((b) => ({ who: `${a.id} ${b.part}`, box: b.box })) : [];
  });
  if (!limbs.length) return null;
  const by = new Map<string, number>();
  let filled = 0;
  for (let i = 0; i < o.nx; i++) for (let j = 0; j < o.ny; j++) {
    const x = ((i + 0.5) / o.nx * 2 - 1) * k * aspect, y = ((j + 0.5) / o.ny * 2 - 1) * k, len = Math.hypot(x, y, 1);
    const far = point(s.camera.cf, [x * near / len, y * near / len, -near / len]);
    let who = '', best = Infinity;
    for (const b of limbs) { const t = segmentBox(eye, far, b.box); if (t !== null && t < best) { best = t; who = b.who; } }
    if (who) { filled++; by.set(who, (by.get(who) ?? 0) + 1); }
  }
  const top = [...by.entries()].sort((p, q) => q[1] - p[1])[0];
  return { share: filled / (o.nx * o.ny), by: top ? top[0] : '' };
}

/** A block of the world between the lens and the hero of the frame, on the whole way to the hero (the rule fore asks
 *  only the near 0.8 of it): the coordinator, 2 Dec 2026, video 10, b08 and b21: the trunk of a tree beside the heroine
 *  covered half the frame and the checks said nothing. The share of a grid of rays (nx by ny over the frame) that meet a
 *  block before 0.97 of the way to the hero's head, not the floor under its feet, and where they are: `side` by the
 *  middle of the hits, -1 left .. 1 right (the frame's own axes). */
export function blockBefore(s: SceneState, subject: string, aspect: number, solidHit: (from: Vec3, to: Vec3) => number | null, o: { nx?: number; ny?: number; way?: number; halfOf?: (id: string) => Half | undefined } = {}): { share: number; side: number; up: number; body: number } | null {
  const hero = (s.actors as Posed[]).find((a) => a.id === subject);
  if (!hero || !hero.visible || !hero.parts?.Head) return null;
  const eye = position(s.camera.cf), head = position(hero.parts.Head), floor = position(hero.root)[1] + 0.6;
  const dist = Math.hypot(head[0] - eye[0], head[1] - eye[1], head[2] - eye[2]);
  if (dist < 0.5) return null;
  const near = dist * (o.way ?? 0.97), k = Math.tan(rad(s.camera.fovY) / 2), nx = o.nx ?? 9, ny = o.ny ?? 5;
  // (another hero's body at the lens is a screen too: b08 of video 10, a villager's robe over the right half)
  const bodies = o.halfOf ? (s.actors as Posed[]).filter((a) => a.id !== subject && a.visible && a.parts).flatMap((a) => { const h = o.halfOf!(a.id); return h ? bodyBoxes(a, h).map((b) => b.box) : []; }) : [];
  let hits = 0, sx = 0, sy = 0, byBody = 0;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const u = (i + 0.5) / nx * 2 - 1, v = (j + 0.5) / ny * 2 - 1, x = u * k * aspect, y = v * k, len = near * Math.hypot(x, y, 1);
    const far = point(s.camera.cf, [x * near, y * near, -near]);
    const onBody = bodies.some((b) => segmentBox(eye, far, b) !== null);
    if (!onBody) {
      const d = solidHit(eye, far);
      if (d === null || d >= len - 1e-6) continue;
      const at = d / len, y0 = eye[1] + (far[1] - eye[1]) * at;
      if (y0 <= floor) continue;
    } else byBody++;
    hits++; sx += u; sy += v;
  }
  return { share: hits / (nx * ny), side: hits ? sx / hits : 0, up: hits ? sy / hits : 0, body: byBody / (nx * ny) };
}

/** A shot over the shoulder (the owner, 3 Dec 2026, after compare.mp4: half the talks of the reference are filmed so,
 *  a dark shoulder or back of the partner before the lens and the speaker's face open): the screen `blockBefore` found
 *  is mostly another body, it stands at a side of the frame, and the hero's face looks to the lens with no body over it.
 *  Such a shot is not a `block`. */
export function shoulderShot(s: SceneState, subject: string, halfOf: (id: string) => Half | undefined, aspect: number, b: { share: number; side: number; body: number } | null): boolean {
  if (!b || b.body <= b.share / 2 || Math.abs(b.side) < 0.3) return false;
  const hero = (s.actors as Posed[]).find((a) => a.id === subject);
  if (!hero?.visible || !hero.parts?.Head || !faceSeen(s, hero, aspect)) return false;
  return !hiddenByBody(s, halfOf, position(hero.parts.Head), [{ id: subject, part: 'Head' }]);
}

/** How much of the hero's head the left or right edge of the frame cuts off (a share of the head's width on the screen,
 *  0 when it is whole or wholly out): a hero «cut by the edge at close range», the coordinator, 2 Dec 2026. */
/** The head of the hero cut by the top or the bottom of the frame (the coordinator, 3 Dec 2026, the test minute m01:
 *  JJ's crown cut off in a close shot, and shots of legs and bodies with no heads while the lens stood under a flying
 *  hero; `edge` looked at the left and the right only). `cut`: the share of the head's height out of the frame over the
 *  top or under the bottom (1: all of it, while the body is in the frame); `big`: a medium shot or closer (the torso a
 *  sixth of the frame's height and more on the screen, or the head a twelfth). Nothing of a hero out of the frame. */
export function headCut(s: SceneState, halfOf: (id: string) => Half | undefined, subject: string, width: number, height: number): { cut: number; big: boolean } {
  const none = { cut: 0, big: false }, hero = (s.actors as Posed[]).find((a) => a.id === subject), h = hero ? halfOf(hero.id) : undefined;
  if (!hero || !hero.visible || !hero.parts?.Head || !hero.parts.Torso || !h?.Head || !h.Torso) return none;
  const k = hero.scale ?? 1, head = screenBox(s, { cf: hero.parts.Head, half: [h.Head[0] * k, h.Head[1] * k, h.Head[2] * k] }, width, height);
  const torso = screenBox(s, { cf: hero.parts.Torso, half: [h.Torso[0] * k, h.Torso[1] * k, h.Torso[2] * k] }, width, height);
  if (!head || !torso) return none;
  const seen = (b: ScreenBox) => b.x1 > 0 && b.x0 < width && b.y1 > 0 && b.y0 < height;
  if (!seen(torso) && !seen(head)) return none;
  if (head.x1 <= 0 || head.x0 >= width) return none;
  const hh = head.y1 - head.y0;
  if (hh <= 0) return none;
  const cut = Math.min(1, (Math.max(0, -head.y0) + Math.max(0, head.y1 - height)) / hh);
  return { cut, big: torso.y1 - torso.y0 >= height / 6 || hh >= height / 12 };
}
export function edgeCut(s: SceneState, halfOf: (id: string) => Half | undefined, subject: string, width: number, height: number): number {
  const hero = (s.actors as Posed[]).find((a) => a.id === subject), h = hero ? halfOf(hero.id) : undefined;
  if (!hero || !hero.visible || !hero.parts?.Head || !h?.Head) return 0;
  const k = hero.scale ?? 1, box = screenBox(s, { cf: hero.parts.Head, half: [h.Head[0] * k, h.Head[1] * k, h.Head[2] * k] }, width, height);
  if (!box) return 0;
  const w = box.x1 - box.x0;
  if (w <= 0 || box.x1 <= 0 || box.x0 >= width) return 0;
  return (Math.max(0, -box.x0) + Math.max(0, box.x1 - width)) / w;
}
