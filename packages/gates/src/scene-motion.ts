// The heroes' motion before the render (coordinator and media, 15 Nov): the director's v3 draft never held a pose (heroes
// moving all the time, median 2.09 against a corridor of 0.65-1.25 on the video), the probe before it never moved. Media
// measures it on the video (sceneMotion: the motion in the picture with the camera taken out, the zone 14-62% of the
// height); here the same from the states: for a frame t, the centres of every visible body part, at t and one frame
// before, seen by the camera of frame t (so the camera's own motion is out), their shift on the screen in % of the width
// a second, the mean weighted by each part's area on the screen, only parts in the zone. Per shot the median; per span
// the median, the 90th percentile (the events), the share of frames that stand and the longest stand.
import type { CFrame, SceneState, Vec3 } from '@sancho/schema';
import { evaluate, shotIndexAt, point, inv, type EvalContext } from '@sancho/core';
import { raycast, rayBox, actorBoxes, rigFor, type World } from './world.ts';

/**
 * The picture's own motion with the camera's shift taken out, as the video measure sees it (refkit on a picture: the
 * global shift by phase correlation removed, the rest is motion): rays of the previous frame through a grid over the zone
 * hit the map or a body part; each hit point is followed to this frame (a body part carries its point along), seen by
 * this frame's camera; the mean shift of the grid is the camera's, what is left over (parallax of a dolly or an orbit, a
 * moving hero) is the picture's motion, in % of the width a second.
 */
export function pictureMotion(ctx: EvalContext, w: World, t0: number, t1: number, fps = 30, R = SCENE_MOTION_RULES): SceneMotionMeasure {
  const shots = ctx.resolved.shots;
  const n = Math.max(0, Math.round((t1 - t0) * fps));
  const values: number[] = [];
  const per = new Map<number, number[]>();
  const stand: boolean[] = [];
  const GX = 9, GY = 8;
  let prev: { si: number; st: SceneState } | null = null;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / fps;
    const st = evaluate(ctx, t);
    const si = shotIndexAt(shots, t);
    if (prev && prev.si === si) {
      const v0 = view(prev.st), v1 = view(st);
      const boxes0 = prev.st.actors.filter((a) => a.visible && a.parts).map((a) => ({ a, bx: actorBoxes(a, rigFor(ctx.episode.cast, ctx.rigs, a.id, a.scale)) }));
      const shifts: [number, number][] = [];
      for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
        const xs = (gx + 0.5) / GX - 0.5, ys = R.zone[0] + ((gy + 0.5) / GY) * (R.zone[1] - R.zone[0]);
        const dc: Vec3 = [xs * 2 * v0.tanW, (0.5 - ys) * 2 * v0.tanH, 1];
        const d: Vec3 = [0, 1, 2].map((k) => v0.right[k] * dc[0] + v0.up[k] * dc[1] + v0.look[k] * dc[2]) as unknown as Vec3;
        const L = Math.hypot(d[0], d[1], d[2]); const u: Vec3 = [d[0] / L, d[1] / L, d[2] / L];
        let best = 400, hit: Vec3 | null = null, carry: { actor: string; part: string; local: Vec3 } | null = null;
        const hw = raycast(w, v0.p, u, best);
        if (hw) { best = hw.t; hit = [v0.p[0] + u[0] * best, v0.p[1] + u[1] * best, v0.p[2] + u[2] * best]; }
        for (const { a, bx } of boxes0) for (const b of bx) {
          const tt = rayBox(b.cf, b.size, v0.p, u, best);
          if (tt !== null && tt < best) { best = tt; hit = [v0.p[0] + u[0] * tt, v0.p[1] + u[1] * tt, v0.p[2] + u[2] * tt]; carry = { actor: a.id, part: b.part, local: point(inv((a.parts as Record<string, CFrame>)[b.part]), hit) }; }
        }
        if (!hit) continue;
        let q = hit;
        if (carry) { const now = st.actors.find((x) => x.id === carry!.actor)?.parts as Record<string, CFrame> | undefined; if (now?.[carry.part]) q = point(now[carry.part], carry.local); }
        const s0 = onScreen(v0, hit), s1 = onScreen(v1, q);
        if (s0 && s1) shifts.push([s1[0] - s0[0], (s1[1] - s0[1]) / ASPECT]);
      }
      let val = 0;
      if (shifts.length >= 4) {
        const mx = median(shifts.map((x) => x[0])), my = median(shifts.map((x) => x[1]));
        val = (shifts.reduce((m, x) => m + Math.hypot(x[0] - mx, x[1] - my), 0) / shifts.length) * fps * 100;
      }
      values.push(val);
      (per.get(si) ?? per.set(si, []).get(si)!).push(val);
      stand.push(val < R.stand);
    } else stand.push(false);
    prev = { si, st };
  }
  let longest = 0, run = 0;
  for (const s of stand) { run = s ? run + 1 : 0; longest = Math.max(longest, run); }
  return {
    fps, seconds: +(n / fps).toFixed(3),
    median: +median(values).toFixed(2), p90: +pct(values, 0.9).toFixed(2),
    standShare: +(stand.filter(Boolean).length / Math.max(1, values.length)).toFixed(3), longestStand: +(longest / fps).toFixed(2),
    perShot: [...per].map(([si2, vs]) => ({ shot: shots[si2].n ?? si2 + 1, label: `${shots[si2].n ?? si2 + 1}${shots[si2].part ?? ''}`, t0: +shots[si2].t0.toFixed(2), median: +median(vs).toFixed(2) })),
  };
}

export interface SceneMotionMeasure {
  fps: number; seconds: number;
  median: number; p90: number; standShare: number; longestStand: number;
  perShot: { shot: number; label: string; t0: number; median: number }[];
}

/** the zone of the picture media measures (above the captions, below the top band) and the still threshold */
export const SCENE_MOTION_RULES = { zone: [0.14, 0.62] as [number, number], stand: 0.25 };

const ASPECT = 1080 / 1920;
const BODY = ['Head', 'Torso', 'Right Arm', 'Left Arm', 'Right Leg', 'Left Leg'] as const;
/** the face of each part a camera mostly sees (R6 sizes in studs at scale 1) */
const AREA: Record<string, number> = { Head: 1.2 * 1.2, Torso: 2 * 2, 'Right Arm': 1 * 2, 'Left Arm': 1 * 2, 'Right Leg': 1 * 2, 'Left Leg': 1 * 2 };

type View = { p: Vec3; right: Vec3; up: Vec3; look: Vec3; tanH: number; tanW: number };
const view = (st: SceneState): View => {
  const c = st.camera.cf as unknown as number[];
  const tanH = Math.tan(((st.camera.fovY ?? 70) * Math.PI) / 360);
  return { p: [c[0], c[1], c[2]], right: [c[3], c[6], c[9]], up: [c[4], c[7], c[10]], look: [-c[5], -c[8], -c[11]], tanH, tanW: tanH * ASPECT };
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** x in frame widths, y as the share of the height from the top, and the depth */
const onScreen = (v: View, q: Vec3): [number, number, number] | null => {
  const r: Vec3 = [q[0] - v.p[0], q[1] - v.p[1], q[2] - v.p[2]];
  const z = dot(r, v.look);
  if (z < 0.05) return null;
  return [dot(r, v.right) / z / (2 * v.tanW), 0.5 - dot(r, v.up) / z / (2 * v.tanH), z];
};
const median = (a: number[]) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (a: number[], p: number) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

/** the heroes' motion of clip seconds [t0, t1), sampled at fps */
export function sceneMotion(ctx: EvalContext, t0: number, t1: number, fps = 30, R = SCENE_MOTION_RULES): SceneMotionMeasure {
  const shots = ctx.resolved.shots;
  const n = Math.max(0, Math.round((t1 - t0) * fps));
  const values: number[] = [];
  const per = new Map<number, number[]>();
  const stand: boolean[] = [];
  let prev: { si: number; st: SceneState } | null = null;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / fps;
    const st = evaluate(ctx, t);
    const si = shotIndexAt(shots, t);
    if (prev && prev.si === si) {
      const v = view(st);
      let sw = 0, sd = 0;
      for (const a of st.actors) {
        if (!a.visible || !a.parts) continue;
        const b = prev.st.actors.find((x) => x.id === a.id);
        if (!b?.parts) continue;
        const k = a.scale ?? 1;
        for (const part of BODY) {
          const c1 = (a.parts as Record<string, CFrame>)[part], c0 = (b.parts as Record<string, CFrame>)[part];
          if (!c1 || !c0) continue;
          const s1 = onScreen(v, [c1[0], c1[1], c1[2]]), s0 = onScreen(v, [c0[0], c0[1], c0[2]]);
          if (!s1 || !s0 || s1[0] < -0.5 || s1[0] > 0.5 || s1[1] < R.zone[0] || s1[1] > R.zone[1]) continue;
          const w = (AREA[part] * k * k) / (s1[2] * s1[2]);
          sw += w;
          sd += w * Math.hypot(s1[0] - s0[0], (s1[1] - s0[1]) * (1 / ASPECT));
        }
      }
      const val = sw > 0 ? (sd / sw) * fps * 100 : 0;
      values.push(val);
      (per.get(si) ?? per.set(si, []).get(si)!).push(val);
      stand.push(val < R.stand);
    } else stand.push(false);
    prev = { si, st };
  }
  let longest = 0, run = 0;
  for (const s of stand) { run = s ? run + 1 : 0; longest = Math.max(longest, run); }
  return {
    fps, seconds: +(n / fps).toFixed(3),
    median: +median(values).toFixed(2), p90: +pct(values, 0.9).toFixed(2),
    standShare: +(stand.filter(Boolean).length / Math.max(1, values.length)).toFixed(3), longestStand: +(longest / fps).toFixed(2),
    perShot: [...per].map(([si, vs]) => ({ shot: shots[si].n ?? si + 1, label: `${shots[si].n ?? si + 1}${shots[si].part ?? ''}`, t0: +shots[si].t0.toFixed(2), median: +median(vs).toFixed(2) })),
  };
}

/**
 * The corridors of the heroes' motion in the units of pictureMotion, from the calibration against media's measure on
 * the video (15 Nov, granny-loud 1-12, 24 shots of the frozen v1 and the restless v3, each with the rules of its build:
 * video = 0.071 x states + 0.34, Spearman 0.88): media's median corridor 0.65-1.25 is 4.4-12.9 here, its events (90th
 * percentile) 2-8 are 23-108. A hero's pause is a frame of sceneMotion (the heroes alone) under `stand`.
 */
export const PICTURE_MOTION_RULES = {
  median: [4.4, 12.9] as [number, number],
  p90: [23, 108] as [number, number],
  /** heroes standing: share of the span and the longest stand (media: 0.05-0.35 and 0.3-2.5 s) */
  standShare: [0.05, 0.35] as [number, number],
  longestStand: 0.3,
  /** far outside: never drawn (twice the top of the corridor: the restless v3 at 32.8; half its floor: frozen) */
  deadHigh: 2, deadLow: 0.5,
  /** a shorter span (a draft of a few shots) is the median of those shots, not of the picture: far outside is a note
   *  (desktop 15 Nov: the hook 1-2 alone, 2.9 s, at 55.5; the whole 1-12 at 8.7) */
  minSpan: 10,
};

/** 1.2 before the render: the heroes' motion against the corridors; restless or frozen far outside is an error */
export function sceneGates(picture: SceneMotionMeasure, heroes: SceneMotionMeasure, R = PICTURE_MOTION_RULES): { requirement: string; severity: 'error' | 'warning'; gate: string; text: string }[] {
  const out: { requirement: string; severity: 'error' | 'warning'; gate: string; text: string }[] = [];
  const add = (severity: 'error' | 'warning', text: string) => out.push({ gate: 'scene-motion', requirement: '1.2', severity, text });
  const top = [...picture.perShot].sort((a, b) => b.median - a.median).slice(0, 3).map((p) => `${p.label} ${p.median}`).join(', ');
  const [m0, m1] = R.median;
  const short = picture.seconds < R.minSpan;
  if (short && (picture.median < m0 || picture.median > m1)) add('warning', `движение картинки ${picture.median} вне коридора от ${m0} до ${m1}, отрезок ${picture.seconds.toFixed(1).replace('.', ',')} с короче ${R.minSpan} с: коридор целой картинки здесь только замечание (планы ${top})`);
  else if (picture.median > R.deadHigh * m1) add('error', `мельтешение: движение картинки ${picture.median} при коридоре от ${m0} до ${m1} (больше ${R.deadHigh} раз), сильнее всего планы ${top}`);
  else if (picture.median < R.deadLow * m0) add('error', `герои и камера застыли: движение картинки ${picture.median} при коридоре от ${m0} до ${m1}`);
  else if (picture.median < m0 || picture.median > m1) add('warning', `движение картинки ${picture.median} вне коридора от ${m0} до ${m1} (планы ${top})`);
  if (picture.p90 < R.p90[0] || picture.p90 > R.p90[1]) add('warning', `события движения ${picture.p90} вне коридора от ${R.p90[0]} до ${R.p90[1]}`);
  if (heroes.seconds >= 3 && heroes.standShare === 0) add('error', 'герои ни разу не держат позу: действие без пауз (всплеск на слове, между словами поза)');
  else if (heroes.standShare < R.standShare[0] || heroes.standShare > R.standShare[1]) add('warning', `герои стоят ${Math.round(heroes.standShare * 100)}% времени, коридор от ${Math.round(R.standShare[0] * 100)} до ${Math.round(R.standShare[1] * 100)}%`);
  else if (heroes.longestStand < R.longestStand) add('warning', `самая долгая пауза героев ${heroes.longestStand} с, меньше ${R.longestStand} с`);
  return out;
}
