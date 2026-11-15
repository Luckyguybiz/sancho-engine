// B5 before the render (coordinator, 14 Nov): the camera of a plan against the corridors of the reference, computed from
// the camera path of SceneState, so a plan with a dead camera never reaches the renderer. The same quantities media
// measures on the finished video (refkit camJumps and frozen stretches, requirement 1.2), estimated from the states:
//   smooth camera, % of the frame width a second: the net shift of the picture between frames of one shot, as phase
//     correlation sees it on the video: a grid of points at the depth of the camera's target, projected in one frame and
//     the next, their mean shift (a dolly or a zoom moves them apart and nets out, an orbit around the target moves the
//     target plane little, a sweep or a pan moves everything); one-frame jumps left out;
//   jumps a minute: one-frame jumps inside a shot (a punch cut, a whip); a cut is not a jump (refkit zeroes cuts);
//   frozen share: media's refkit counts a frame frozen when, after the whole-pixel shift of phase correlation at 108 px
//     wide and 60 fps, less than 0.35% of the brightness changes, in runs of 10 frames (1/6 s) and more; calibrated on
//     the frames of v9 (15 Nov, frame by frame F1 0.79 at 8.3% and 4.4%, then the share matched to the video's 23%): the
//     picture under 7% of the width a second (the grid's own motion, a turn, a dolly and a zoom alike) and the actors'
//     own motion, weighted by the share of the frame they cover, under 2%;
//   hook: shots that start in the first 10 s (A26).
import type { CFrame, SceneState, GateFinding, Vec3 } from '@sancho/schema';
import { evaluate, shotIndexAt, shotLabel, type EvalContext } from '@sancho/core';
import { referenceNumbers, type ReferenceCorridors } from '@sancho/schema';

export interface PathMeasure { seconds: number; fps: number; smooth: number; jumpsPerMin: number; cutsPerMin: number; frozen: number; hookShots: number | null; shots: number; start: number;
  /** every shot's own smooth camera (a fast orbit on a quiet phrase averages away over the whole span) */
  perShot?: { shot: number; label: string; t0: number; smooth: number }[] }

export interface PathRef { name: string; smooth: number; jumpsPerMin: number; cutsPerMin: number; frozen: number; hookShots: number; zoom?: number }
/**
 * The reference of a span from the table of the reference (packages/schema/data/reference-corridors.json, written by
 * media's measurer; audit K-1 and K-2: the gates keep no numbers of the reference of their own): a span from the start
 * of the video against the reference of the same length from its start, any other against the whole reference.
 */
export function pathRefFrom(rc: ReferenceCorridors, m: Pick<PathMeasure, 'start' | 'seconds'>): PathRef {
  const fromStart = m.start <= 1e-6;
  const n = fromStart ? referenceNumbers(rc, m.seconds) : rc.spans.whole.numbers;
  const sec = (x: number) => x.toFixed(1).replace('.', ',');
  const name = !fromStart || m.seconds >= rc.spans.whole.dur - 0.05 ? `${rc.reference.id} целиком` : Math.abs(m.seconds - rc.spans.hook.dur) <= 0.05 ? `начало ${rc.reference.id} (0-${sec(rc.spans.hook.dur)} с)` : `${rc.reference.id}, первые ${sec(m.seconds)} с`;
  return { name, smooth: n.camera_smooth, jumpsPerMin: n.jumps_per_min, cutsPerMin: n.cuts_per_min, frozen: n.frozen_share, hookShots: n.hook_cuts_10s, zoom: n.camera_zoom };
}

/** the corridors of 1.2 */
export const PATH_RULES = {
  smooth: [0.8, 1.3] as [number, number],
  jumps: [0.8, 1.3] as [number, number],
  cuts: 0.2,
  frozenPlus: 0.05,
  /** the first ten seconds: at least hookMin cuts, at most hookRelMax of the reference's */
  hookMin: 5, hookRelMax: 1.2,
  hookSeconds: 10,
  /** one shot faster than this many times the reference: a flicker of its own (the probe of granny-loud 1-12 orbited fast
   *  through a quiet phrase while the span as a whole stayed inside the corridor) */
  shotMax: 1.8,
  /** far outside the corridors: a dead camera, which never goes to the renderer */
  dead: { smooth: 0.4, frozen: 0.3 },
  /** a one-frame jump: at least this share of the width in one frame, its neighbours under half of it (camjumps.py) */
  jump: 4 / 108,
  /** frozen: the picture moving under stillChange of the width a second and the actors' own motion, weighted by the
   *  share of the frame each covers, under stillActor, for stillRun seconds and more (refkit: 0.35% at 108 px, 10 frames
   *  at 60 fps; until 15 Nov 1%/s, 3%/s and any part still, which read v9 as 2% frozen where the video had 23%) */
  stillChange: 0.07, stillActor: 0.02, stillRun: 1 / 6,
};
/** the corridors of 1.2 from the table of the reference; the gates' own lines (a dead camera, one shot's flicker) stay */
export function pathRulesFrom(rc: ReferenceCorridors): typeof PATH_RULES {
  const c = rc.corridors;
  return { ...PATH_RULES, smooth: c.camera_smooth.rel, jumps: c.jumps_per_min.rel, cuts: c.cuts_per_min.rel_tol, frozenPlus: c.frozen_share.plus, hookMin: c.hook_cuts_10s.min, hookRelMax: c.hook_cuts_10s.rel_max };
}

const ASPECT = 1080 / 1920;
/** the grid over the picture, in frame widths from its middle (heights scaled by the aspect) */
const GRID = [-0.35, 0, 0.35];
const BODY = ['Head', 'Torso', 'Right Arm', 'Left Arm', 'Right Leg', 'Left Leg'] as const;

type View = { p: Vec3; right: Vec3; up: Vec3; look: Vec3; tanW: number };
const view = (st: SceneState): View => {
  const c = st.camera.cf as unknown as number[];
  const tanH = Math.tan(((st.camera.fovY ?? 70) * Math.PI) / 360);
  return { p: [c[0], c[1], c[2]], right: [c[3], c[6], c[9]], up: [c[4], c[7], c[10]], look: [-c[5], -c[8], -c[11]], tanW: tanH * ASPECT };
};
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** a world point on the screen, in frame widths (both axes in the same unit, as pixels are) */
const screen = (v: View, q: Vec3): [number, number] | null => {
  const r = sub(q, v.p), z = dot(r, v.look);
  if (z < 0.05) return null;
  return [dot(r, v.right) / z / (2 * v.tanW), dot(r, v.up) / z / (2 * v.tanW)];
};
const moved = (a: [number, number] | null, b: [number, number] | null) => (a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0);
const partsOf = (st: SceneState) => new Map(st.actors.filter((a) => a.visible && a.parts).flatMap((a) => BODY.map((b) => [`${a.id}/${b}`, (a.parts as Record<string, CFrame>)[b]] as const).filter(([, c]) => !!c)));
const pos = (c: CFrame): Vec3 => [c[0], c[1], c[2]];

/** the camera path of clip seconds [t0, t1) of the episode, sampled at fps */
export function cameraPath(ctx: EvalContext, t0: number, t1: number, fps = 30, R = PATH_RULES): PathMeasure {
  const shots = ctx.resolved.shots;
  const n = Math.max(0, Math.round((t1 - t0) * fps));
  const disp: number[] = [];      // background motion a frame, frame widths (0 at a cut)
  const still: boolean[] = [];
  let prev: { st: SceneState; si: number; v: View; parts: Map<string, CFrame> } | null = null;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / fps;
    const st = evaluate(ctx, t);
    const si = shotIndexAt(shots, t);
    const v = view(st);
    const parts = partsOf(st);
    if (!prev) { disp.push(0); still.push(false); }
    else if (prev.si !== si) {
      // a cut is not camera motion
      disp.push(0); still.push(false);
    } else {
      const target = (prev.st.camera.target as Vec3 | undefined) ?? [prev.v.p[0] + prev.v.look[0] * 10, prev.v.p[1] + prev.v.look[1] * 10, prev.v.p[2] + prev.v.look[2] * 10];
      const D = Math.max(1, dot(sub(target, prev.v.p), prev.v.look));
      // the grid over the picture at the target's depth, in the previous frame, and where the next frame sees it
      let sx = 0, sy = 0, spread = 0, k = 0;
      for (const gx of GRID) for (const gy of GRID) {
        const q = [0, 1, 2].map((a) => prev!.v.p[a] + D * (prev!.v.look[a] + gx * 2 * prev!.v.tanW * prev!.v.right[a] + gy * 2 * prev!.v.tanW * prev!.v.up[a] * (1 / ASPECT))) as unknown as Vec3;
        const a0 = screen(prev.v, q), a1 = screen(v, q);
        if (a0 && a1) { sx += a1[0] - a0[0]; sy += a1[1] - a0[1]; spread += Math.hypot(a1[0] - a0[0], a1[1] - a0[1]); k++; }
      }
      const d = k ? Math.hypot(sx / k, sy / k) : 0;
      // a dolly or a zoom shifts nothing on the whole but changes every pixel: the picture is not frozen
      const change = k ? spread / k : 0;
      disp.push(d);
      // actors seen by the same camera: their own motion in the picture, each weighted by the share of the frame it covers
      // (a hand that moves changes a few pixels of the frame, a hero that walks many)
      let act = 0;
      const by = new Map<string, { m: number; k: number; y0: number; y1: number }>();
      for (const [k, c] of parts) {
        const c0 = prev.parts.get(k); if (!c0) continue;
        const a0 = screen(v, pos(c0)), a1 = screen(v, pos(c)); if (!a0 || !a1) continue;
        const id = k.slice(0, k.lastIndexOf('/')), e = by.get(id) ?? { m: 0, k: 0, y0: Infinity, y1: -Infinity };
        e.m += moved(a0, a1); e.k++; e.y0 = Math.min(e.y0, a1[1]); e.y1 = Math.max(e.y1, a1[1]); by.set(id, e);
      }
      for (const e of by.values()) {
        if (e.k < 2) continue;
        const h = Math.min(2, (e.y1 - e.y0) * 1.6); // head to feet from the parts' centres, in frame widths
        act += Math.min(1, h * h * 0.3 * ASPECT) * (e.m / e.k);
      }
      still.push(change * fps < R.stillChange && act * fps < R.stillActor);
    }
    prev = { st, si, v, parts };
  }
  const jump = disp.map((d, i) => {
    if (i === 0 || d < R.jump) return false;
    const nb = [i - 1, i + 1].filter((j) => j > 0 && j < n).map((j) => disp[j]);
    return nb.length > 0 && Math.max(...nb) < d / 2;
  });
  const seconds = n / fps;
  // per shot: the smooth camera of its own frames
  const per = new Map<number, { sum: number; k: number }>();
  for (let i = 1; i < n; i++) {
    const si = shotIndexAt(shots, t0 + i / fps);
    const e = per.get(si) ?? { sum: 0, k: 0 };
    e.sum += jump[i] ? 0 : disp[i]; e.k++; per.set(si, e);
  }
  const perShot = [...per].filter(([, e]) => e.k >= fps * 0.3).map(([si, e]) => ({ shot: shots[si].n ?? si + 1, label: `${shots[si].n ?? si + 1}${shots[si].part ?? ''}`, t0: +shots[si].t0.toFixed(2), smooth: +((e.sum / e.k) * fps * 100).toFixed(1) }));
  const smooth = n > 1 ? (disp.slice(1).reduce((s, d, k) => s + (jump[k + 1] ? 0 : d), 0) / (n - 1)) * fps * 100 : 0;
  let frozen = 0, run = 0;
  const runMin = Math.max(1, Math.round(R.stillRun * fps));
  for (const s of still) { run = s ? run + 1 : 0; if (run >= runMin) frozen += run > runMin ? 1 : runMin; }
  const starts = shots.map((s) => s.t0).filter((x) => x >= t0 - 1e-6 && x < t1);
  const cuts = new Set(starts.filter((x) => x > t0 + 1e-6)).size;
  return {
    seconds: +seconds.toFixed(3), fps, start: t0, smooth: +smooth.toFixed(2),
    jumpsPerMin: +((jump.filter(Boolean).length / Math.max(seconds, 1e-6)) * 60).toFixed(1),
    cutsPerMin: +((cuts / Math.max(seconds, 1e-6)) * 60).toFixed(1),
    frozen: +(frozen / Math.max(1, n)).toFixed(3),
    hookShots: t0 <= 1e-6 && t1 >= R.hookSeconds ? starts.filter((x) => x < R.hookSeconds).length : null,
    shots: new Set(starts).size,
    perShot,
  };
}

/** 1.2 before the render: a corridor missed is a warning; a dead camera (far below) is an error, the render waits for it */
export function pathGates(m: PathMeasure, ref: PathRef, R: typeof PATH_RULES = PATH_RULES): GateFinding[] {
  const out: GateFinding[] = [];
  const add = (severity: GateFinding['severity'], text: string) => out.push({ gate: 'camera-path', requirement: '1.2', severity, text });
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const [s0, s1] = R.smooth.map((k) => k * ref.smooth);
  if (m.smooth < R.dead.smooth * ref.smooth) add('error', `мёртвая камера: плавная камера ${m.smooth} %/с при ${ref.smooth} (${ref.name}), ниже ${pct(R.dead.smooth)}`);
  else if (m.smooth < s0 || m.smooth > s1) add('warning', `плавная камера ${m.smooth} %/с вне коридора от ${s0.toFixed(1)} до ${s1.toFixed(1)} (${ref.name} ${ref.smooth})`);
  if (m.frozen > R.dead.frozen) add('error', `мёртвая камера: замерло ${pct(m.frozen)} кадров (${ref.name} ${pct(ref.frozen)})`);
  else if (m.frozen > ref.frozen + R.frozenPlus) add('warning', `замерло ${pct(m.frozen)} кадров, больше ${pct(ref.frozen + R.frozenPlus)}`);
  const [j0, j1] = R.jumps.map((k) => k * ref.jumpsPerMin);
  if (m.jumpsPerMin < j0 || m.jumpsPerMin > j1) add('warning', `рывков ${m.jumpsPerMin} в минуту вне коридора от ${j0.toFixed(1)} до ${j1.toFixed(1)} (${ref.name} ${ref.jumpsPerMin})`);
  if (Math.abs(m.cutsPerMin - ref.cutsPerMin) > R.cuts * ref.cutsPerMin) add('warning', `склеек ${m.cutsPerMin} в минуту, коридор ${ref.cutsPerMin} ±${pct(R.cuts)} (${ref.name})`);
  for (const p of m.perShot ?? []) if (p.smooth > R.shotMax * ref.smooth) out.push({ gate: 'camera-path', requirement: '1.2', severity: 'warning', shot: undefined, plan: p.label, t: p.t0, text: `план ${p.label}: камера ${p.smooth} %/с, больше ${R.shotMax} раза образца (${(R.shotMax * ref.smooth).toFixed(1)}): мельтешение` });
  if (m.hookShots !== null) {
    const h0 = R.hookMin, h1 = R.hookRelMax * ref.hookShots;
    if (m.hookShots < h0 || m.hookShots > h1) add('warning', `хук: ${m.hookShots} планов за первые ${R.hookSeconds} с, коридор от ${Math.ceil(h0)} до ${Math.floor(h1)} (${ref.name} ${ref.hookShots})`);
  }
  return out;
}

// ---------------------------------------------------------------- the video's measures, modelled from the states

/**
 * What media's measures will read on the finished video, modelled frame by frame from the states (coordinator, 15 Nov:
 * every check of the camera cost a render and each fix moved one number and broke the next; the layer is now chosen on
 * this model over all corridors, a render checks the chosen set). The picture as refkit sees it at 108 x 192:
 *   camera and jumps (camJumps, 30 fps): the net shift between frames as phase correlation finds it, a whole pixel
 *     (a slow turn of half a pixel a frame reads as a pixel: 28% of the width a second); a jump is 4 px and more with
 *     both neighbours under half of it; a jump of cutPx and more changes the brightness distribution: a cut;
 *   frozen (60 fps): the picture under stillChange of the width a second and the actors' own motion under stillActor,
 *     runs of 1/6 s;
 *   heroes standing (sceneMotion, 30 fps, the camera's shift and zoom taken out to a fraction of a pixel): the actors'
 *     own motion under sceneActor and the camera under scenePx a frame (a turn leaves more than the still threshold
 *     after it is taken out over the sharp ground: v10).
 * Thresholds marked "v11" are fitted on the frames of the drafts; the model is checked against each new draft
 * (tools/estimate-vs-video.ts), a measure off by more than 15% is a defect of the model.
 */
export interface VideoModel { perShot: { shot: number; label: string; t0: number; smooth: number }[]; seconds: number; smooth: number; pan: number; zoom: number; jumpsPerMin: number; cutsPerMin: number; frozen: number; stillShare: number; longestStill: number; hookCuts: number | null }
export const VIDEO_MODEL = {
  jumpPx: 4, window: 10, zoomGain: 1, zoomDepth: 40, panDepth: 0, stillChange: 0.07, stillActor: 0.02, stillRun: 1 / 6, actorPull: 0.8, actorWeight: 2, partReach: 1,
  /** heroes standing (v10, v11 frame by frame): the camera under 0.15 px a frame at 30 fps, its uneven part (a dolly,
   *  a zoom, a roll) under 0.2 px, the actors' own weighted motion under 0.02 px */
  scenePx: 0.15, sceneSpread: 0.2, sceneActor: 0.0056, sceneCamera: false, sceneResid: 0.1, hookSeconds: 10,
};

/** per frame of the model (30 fps): the shift as found (px), a jump, a cut, a standing hero; for the check against a video */
export interface VideoModelTrace { px: number[]; jump: boolean[]; cut: boolean[]; still: boolean[]; dx: number[]; dy: number[] }
export function videoModel(ctx: EvalContext, t0: number, t1: number, R = VIDEO_MODEL, trace?: VideoModelTrace): VideoModel {
  const shots = ctx.resolved.shots;
  const F = 60, n = Math.max(0, Math.round((t1 - t0) * F));
  // per 60 fps frame: the net shift and the mean shift of the grid (px of 108), the actors' own weighted motion (px), a cut
  type Step = { dx: number; dy: number; spread: number; act: number; cut: boolean; si: number; adx: number; ady: number; area: number; cand?: [number, number, number][]; fx?: boolean; lnz: number; resid: number };
  const fr: Step[] = [];
  let prev: { st: SceneState; si: number; v: View; parts: Map<string, CFrame> } | null = null;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / F;
    const st = evaluate(ctx, t), si = shotIndexAt(shots, t), v = view(st), parts = partsOf(st);
    if (!prev || prev.si !== si) fr.push({ dx: 0, dy: 0, spread: 0, act: 0, cut: !!prev, si, adx: 0, ady: 0, area: 0, lnz: 0, resid: 0 });
    else {
      const target = (prev.st.camera.target as Vec3 | undefined) ?? [prev.v.p[0] + prev.v.look[0] * 10, prev.v.p[1] + prev.v.look[1] * 10, prev.v.p[2] + prev.v.look[2] * 10];
      const D = Math.max(1, dot(sub(target, prev.v.p), prev.v.look));
      let sx = 0, sy = 0, spread = 0, k = 0;
      const g0: [number, number][] = [], g1: [number, number][] = [];
      for (const gx of GRID) for (const gy of GRID) {
        const q = [0, 1, 2].map((a) => prev!.v.p[a] + D * (prev!.v.look[a] + gx * 2 * prev!.v.tanW * prev!.v.right[a] + gy * 2 * prev!.v.tanW * prev!.v.up[a] * (1 / ASPECT))) as unknown as Vec3;
        const a0 = screen(prev.v, q), a1 = screen(v, q);
        if (a0 && a1) { sx += a1[0] - a0[0]; sy += a1[1] - a0[1]; spread += Math.hypot(a1[0] - a0[0], a1[1] - a0[1]); k++; g0.push(a0); g1.push(a1); }
      }
      // the zoom between the frames as media finds it (refkit cameraBetween: the scale of the picture about its middle):
      // the grid's size about its centre in this frame over the last (a push-in, a dolly, a change of the lens)
      const size = (g: [number, number][]) => { const cx = g.reduce((m, p) => m + p[0], 0) / g.length, cy = g.reduce((m, p) => m + p[1], 0) / g.length; return g.reduce((m, p) => m + Math.hypot(p[0] - cx, p[1] - cy), 0); };
      // the zoom of the picture is the background's: the grid at least zoomDepth studs deep (a tiny hero's target right at
      // the lens scales fast, the room behind it hardly at all)
      const deep = (Dd: number): [[number, number][], [number, number][]] => {
        if (Dd <= D) return [g0, g1];
        const z0: [number, number][] = [], z1: [number, number][] = [];
        for (const gx of GRID) for (const gy of GRID) {
          const q = [0, 1, 2].map((a) => prev!.v.p[a] + Dd * (prev!.v.look[a] + gx * 2 * prev!.v.tanW * prev!.v.right[a] + gy * 2 * prev!.v.tanW * prev!.v.up[a] * (1 / ASPECT))) as unknown as Vec3;
          const a0 = screen(prev!.v, q), a1 = screen(v, q);
          if (a0 && a1) { z0.push(a0); z1.push(a1); }
        }
        return [z0, z1];
      };
      // what the camera leaves after its shift and zoom are taken out (the parallax of an orbit over a deep place): the
      // measurer sees it as motion in the picture, the heroes do not stand in it
      let resid = 0;
      if (g0.length >= 4) {
        const c0x = g0.reduce((m, p) => m + p[0], 0) / g0.length, c0y = g0.reduce((m, p) => m + p[1], 0) / g0.length;
        const c1x = g1.reduce((m, p) => m + p[0], 0) / g1.length, c1y = g1.reduce((m, p) => m + p[1], 0) / g1.length;
        const sc = size(g0) > 1e-9 ? size(g1) / size(g0) : 1;
        resid = (g0.reduce((m, p, j) => m + Math.hypot(g1[j][0] - c1x - sc * (p[0] - c0x), g1[j][1] - c1y - sc * (p[1] - c0y)), 0) / g0.length) * 108;
      }
      const [y0, y1] = deep(R.zoomDepth);
      const lnz = y0.length >= 4 && size(y0) > 1e-9 ? Math.log(size(y1) / size(y0)) : 0;
      // the pan of the background likewise: the grid at least panDepth deep (the parallax of a target at the lens)
      if (R.panDepth > D) { const [p0, p1] = deep(R.panDepth); if (p0.length) { sx = p0.reduce((m, p, j) => m + p1[j][0] - p[0], 0) * (k / p0.length); sy = p0.reduce((m, p, j) => m + p1[j][1] - p[1], 0) * (k / p0.length); } }
      // each actor's own motion in the picture (a part's place in this frame seen by the previous camera and this one: the
      // camera's share is in the grid), and its motion as the picture shows it (camera and its own), with its share of
      // the frame: a big actor that moves pulls phase correlation with it (v10: the growing giant of 2b, the knocked
      // jogger of 4b read 1-3 px where the camera moved under half a pixel)
      const by = new Map<string, { m: number; k: number; y0: number; y1: number; vx: number; vy: number }>();
      // parts near the picture in both frames (a foot at the lens throws its screen place far out; a giant's parts just
      // past the edge still pull the picture)
      const inside = (q: [number, number] | null) => !!q && Math.abs(q[0]) <= R.partReach && Math.abs(q[1]) <= R.partReach / ASPECT;
      for (const [key, c] of parts) {
        const c0 = prev.parts.get(key); if (!c0) continue;
        const a0 = screen(v, pos(c0)), a1 = screen(v, pos(c)), p0 = screen(prev.v, pos(c0)); if (!a0 || !a1 || !p0 || !inside(a0) || !inside(a1) || !inside(p0)) continue;
        const id = key.slice(0, key.lastIndexOf('/')), e = by.get(id) ?? { m: 0, k: 0, y0: Infinity, y1: -Infinity, vx: 0, vy: 0 };
        e.m += moved(a0, a1); e.k++; e.y0 = Math.min(e.y0, a1[1]); e.y1 = Math.max(e.y1, a1[1]); e.vx += a1[0] - p0[0]; e.vy += a1[1] - p0[1]; by.set(id, e);
      }
      let act = 0, adx = 0, ady = 0, area = 0;
      const cand: [number, number, number][] = [];
      for (const e of by.values()) {
        if (e.k < 2) continue;
        const h = Math.min(2, (e.y1 - e.y0) * 1.6), sh = Math.min(1, h * h * 0.3 * ASPECT);
        act += sh * (e.m / e.k); adx += sh * (e.vx / e.k); ady += sh * (e.vy / e.k); area += sh;
        cand.push([sh, (e.vx / e.k) * 108, (e.vy / e.k) * 108]);
      }
      // screen y grows up, the picture's rows down: the sign does not matter to a size
      // an effect in the picture (smoke, stars, the Z of a snore, cash) changes it: neither frozen nor a hero standing
      const fxOn = (st.fx ?? []).some((e) => (e as { instances?: { cf: number[] }[] }).instances?.some((q) => { const sp = screen(v, [q.cf[0], q.cf[1], q.cf[2]]); return !!sp && Math.abs(sp[0]) <= 0.5 && Math.abs(sp[1]) <= 0.5 / ASPECT; }));
      fr.push({ dx: (k ? sx / k : 0) * 108, dy: (k ? sy / k : 0) * 108, spread: (k ? spread / k : 0) * 108, act: act * 108, cut: false, si, adx: adx * 108, ady: ady * 108, area: Math.min(R.actorPull, area), cand, fx: fxOn, lnz, resid });
    }
    prev = { st, si, v, parts };
  }
  const seconds = n / F;
  // frozen at 60 fps (px a frame against the rates of the rules)
  const pxs = (w: number) => (w * 108) / F; // frame widths a second to px a 60 fps frame
  let frozen = 0, run = 0;
  const runMin = Math.max(1, Math.round(R.stillRun * F));
  for (const f of fr) { const s = !f.cut && f.spread < pxs(R.stillChange) && f.act < pxs(R.stillActor); run = s ? run + 1 : 0; if (run >= runMin) frozen += run > runMin ? 1 : runMin; }
  // 30 fps: pairs of 60 fps frames
  const h: Step[] = [];
  // the video's 30 fps frames are the even ones of 60: a step of the measure is the 60 fps steps 2k-1 and 2k
  h.push({ dx: 0, dy: 0, spread: 0, act: 0, cut: false, si: fr[0]?.si ?? 0, adx: 0, ady: 0, area: 0, cand: [], lnz: 0, resid: 0 });
  for (let i = 1; i + 1 < fr.length; i += 2) {
    const a = fr[i], b = fr[i + 1];
    // each actor over both steps (the same actors in the same order inside a shot)
    const cand = (b.cand ?? []).map((c, j) => [c[0], c[1] + (a.cand?.[j]?.[1] ?? 0), c[2] + (a.cand?.[j]?.[2] ?? 0)] as [number, number, number]);
    h.push({ dx: a.dx + b.dx, dy: a.dy + b.dy, spread: a.spread + b.spread, act: a.act + b.act, cut: a.cut || b.cut, si: b.si, adx: a.adx + b.adx, ady: a.ady + b.ady, area: Math.max(a.area, b.area), cand, fx: a.fx || b.fx, lnz: a.lnz + b.lnz, resid: a.resid + b.resid });
  }
  // the shift phase correlation finds is its strongest peak: the background's (the frame the actors leave) or one big
  // actor's own way across the picture when its share, twice weighted (a figure has more edges than sky and ground),
  // is larger (v11, frame by frame: the camera 38.9 against 40.7 on the video, 19 jumps against 19; the background
  // alone gave 35.0, a weighted mean of both 35.4)
  const found = (f: (typeof h)[number]): [number, number] => {
    const tot = (f.cand ?? []).reduce((x, c) => x + c[0], 0);
    let best: [number, number, number] = [Math.max(0, 1 - tot), f.dx, f.dy];
    for (const c of f.cand ?? []) if (c[0] * R.actorWeight > best[0]) best = [c[0] * R.actorWeight, c[1], c[2]];
    return [best[1], best[2]];
  };
  // the measurer of 15 Nov (media refkit, sub-pixel shift and zoom): a jump is a run of one to three frames each moved
  // jumpPx and more with the frames around it under half of the run's largest step (a shake on a word is one jump); the
  // camera is the pan and the zoom over a window of a third of a second (10 frames at 30 fps) without the jump frames,
  // their hypotenuse, zero on a window that crosses a cut; jumps and shakes are no cuts
  const sh = h.map((f, i) => (i === 0 || f.cut ? [0, 0] as [number, number] : found(f)));
  const px = sh.map(([x, y], i) => (i === 0 || h[i].cut ? 0 : Math.hypot(x, y)));
  const big: boolean[] = new Array(h.length).fill(false);
  let jumps = 0;
  for (let s0 = 1; s0 < h.length; ) {
    if (!(px[s0] >= R.jumpPx)) { s0++; continue; }
    let e = s0;
    while (e + 1 < h.length && px[e + 1] >= R.jumpPx) e++;
    const top = Math.max(...px.slice(s0, e + 1)), out = [s0 - 1, e + 1].filter((j) => j > 0 && j < h.length).map((j) => px[j]);
    if (e - s0 < 3 && out.length > 0 && Math.max(...out) < top / 2) { for (let j = s0; j <= e; j++) big[j] = true; jumps++; }
    s0 = e + 1;
  }
  const K = R.window;
  const pan: number[] = new Array(h.length).fill(0), zoom: number[] = new Array(h.length).fill(0), cam: number[] = new Array(h.length).fill(0);
  for (let i = 1; i < h.length; i++) {
    const e = Math.max(i, Math.min(h.length - 1, K));
    if (e - K + 1 < 1) continue;
    let crosses = false, bx = 0, by = 0, lz = 0, nj = 0;
    for (let j = e - K + 1; j <= e; j++) { if (h[j].cut) crosses = true; if (big[j]) nj++; else { bx += sh[j][0]; by += sh[j][1]; } lz += h[j].lnz; }
    if (crosses) continue;
    pan[i] = (Math.hypot(bx, by) / Math.max(1, K - nj) / 108) * 100 * 30;
    zoom[i] = nj ? 0 : (Math.exp((Math.abs(lz) * R.zoomGain * 30) / K) - 1) * 100;
    cam[i] = Math.hypot(pan[i], zoom[i]);
  }
  const mean = (xs: number[]) => (xs.length > 1 ? xs.slice(1).reduce((a, b) => a + b, 0) / (xs.length - 1) : 0);
  const smooth = mean(cam);
  // every shot's own camera (a fast orbit on a quiet phrase averages away over the whole span)
  const per = new Map<number, { s: number; n: number }>();
  for (let i = 1; i < h.length; i++) { const e = per.get(h[i].si) ?? { s: 0, n: 0 }; e.s += cam[i]; e.n++; per.set(h[i].si, e); }
  const perShot = [...per].filter(([, e]) => e.n >= 5).map(([si, e]) => ({ shot: si + 1, label: shotLabel(shots[si], si), t0: +shots[si].t0.toFixed(2), smooth: +(e.s / e.n).toFixed(1) }));
  const starts = shots.map((s) => s.t0).filter((x) => x > t0 + 1e-6 && x < t1);
  const cuts = new Set(starts).size;
  // heroes standing as sceneMotion sees them (the measurer of 15 Nov takes the camera's shift and zoom out to a fraction
  // of a pixel: what is left is the heroes' own motion), per shot runs at 30 fps
  const standing = (f: Step) => !f.fx && f.act < (R.sceneActor * 108) / 30 && f.resid < R.sceneResid && (!R.sceneCamera || (Math.hypot(f.dx, f.dy) < R.scenePx && f.spread - Math.hypot(f.dx, f.dy) < R.sceneSpread));
  // heroes standing as sceneMotion sees them, per shot runs at 30 fps
  let still = 0, longest = 0, cur = 0;
  for (let i = 0; i < h.length; i++) {
    const f = h[i];
    if (f.cut) { cur = 0; continue; }
    const s = standing(f);
    cur = s ? cur + 1 : 0; if (s) still++; longest = Math.max(longest, cur);
  }
  if (trace) {
    const stillAt = h.map((f) => !f.cut && standing(f));
    Object.assign(trace, { px, jump: big, cut: h.map((f) => f.cut), still: stillAt, dx: h.map((f) => found(f)[0]), dy: h.map((f) => found(f)[1]), area: h.map((f) => f.area),
      cam: h.map((f) => [+f.dx.toFixed(2), +f.dy.toFixed(2)]), spread60: fr.map((f) => +f.spread.toFixed(2)), net60: fr.map((f) => +Math.hypot(f.dx, f.dy).toFixed(2)), cut60: fr.map((f) => f.cut),
      cand30: h.map((f) => (f.cand ?? []).map((c) => c.map((x) => +x.toFixed(3)))),
      act30: h.map((f) => +f.act.toFixed(3)), net30: h.map((f) => +Math.hypot(f.dx, f.dy).toFixed(3)), spread30: h.map((f) => +f.spread.toFixed(3)) });
  }
  const hook = t0 <= 1e-6 && t1 >= R.hookSeconds ? shots.filter((s) => s.t0 < R.hookSeconds).length : null;
  return {
    perShot, seconds: +seconds.toFixed(3), smooth: +smooth.toFixed(2), pan: +mean(pan).toFixed(2), zoom: +mean(zoom).toFixed(2),
    jumpsPerMin: +((jumps / Math.max(seconds, 1e-6)) * 60).toFixed(1), cutsPerMin: +((cuts / Math.max(seconds, 1e-6)) * 60).toFixed(1),
    frozen: +(frozen / Math.max(1, fr.length)).toFixed(3), stillShare: +(still / Math.max(1, h.length)).toFixed(3), longestStill: +(longest / 30).toFixed(2), hookCuts: hook,
  };
}
