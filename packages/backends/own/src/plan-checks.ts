// The checks of a plan of a block world that need no picture (ADR 0012, decisions 26-28): pure functions of the frame
// states and the solid boxes of the library. A body that goes through a wall, a lens inside a block or behind one, a
// foot that slides over the ground, a shot where nothing happens, a hero who stands with nothing to do. The tool
// (render-blocky --check) runs them over every frame and stops a render on what they find.
import { angles, inv, mul, point, position, rad } from '@sancho/core';
import type { ActorState, CFrame, R6Part, SceneState, Vec3 } from '@sancho/schema';
import { STOPS_BODY, STOPS_SIGHT, type Obb, type Solids } from '@sancho/assets/blocky-solid';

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
function inFrame(s: SceneState, a: Posed, aspect: number): Vec3[] {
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
