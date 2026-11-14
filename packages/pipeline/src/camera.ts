// Camera solver (requirements 5.1 to 5.7 on SceneState, before any render): a shot that fails the frame or world gates
// tries other cameras around its subject (azimuth, distance and, for a giant, the low or the worm rig) and keeps the one
// with the fewest findings; on a tie the one nearest the plan's own camera. Runs after the staging solver.
import type { ResolvedShot, GateFinding } from '@sancho/schema';
import { evaluate, type EvalContext } from '@sancho/core';
import { measure, judge, worldMeasure, judgeWorld, sampleTimes, type World, type FrameRules } from '@sancho/gates';

export interface CameraChoice { shot: number; az: number; dist: number; rig: string; up?: number; orbit?: number; before: number; after: number }

const AZ = [0, 20, -20, 40, -40, 60, -60];
const DIST = [1, 1.25, 0.85, 1.5, 0.7];
/** other rigs a shot may fall back to, in order: a giant reads from below (4.5), a top view of one actor on the floor
 *  becomes a wide shot with the place in it (5.6), a face too big becomes a medium (5.2) */
const FALLBACK: Record<string, string[]> = { high: ['wide', 'medium'], top: ['high', 'wide'], face: ['close', 'medium'], close: ['medium'] };
/** the lens raised by this many rig units, tried only when azimuth, distance and rig found no clean camera */
const UP = [0, 0.6, 1.2];
/** the orbit kept (a long orbit at ground level ran the lens along a wall), tried last */
const ORBIT = [1, 0.5, 0];

/** error findings of one shot (frame and world gates, without 4.6 which the staging solver owns) */
export function shotFindings(ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules): GateFinding[] {
  const out: GateFinding[] = [];
  for (const t of sampleTimes(s)) {
    const st = evaluate(ctx, t);
    out.push(...judge(measure(st, s, ctx.rigs, ctx.episode.cast), s, F), ...judgeWorld(worldMeasure(st, s, world, ctx.rigs, ctx.episode.cast), s));
  }
  return out.filter((f) => f.severity === 'error' && f.requirement !== '4.6');
}

export function solveCameras(ctx: EvalContext, world: World, F: FrameRules): CameraChoice[] {
  const out: CameraChoice[] = [];
  ctx.resolved.shots.forEach((s, si) => {
    if (s.cam.eye) {
      // a camera placed by hand keeps its angle: only a dolly along its own line of sight towards the aim point
      const base = shotFindings(ctx, s, world, F).length;
      if (!base) return;
      const cam0 = { ...s.cam };
      const e = cam0.eye as number[], l = cam0.look as number[];
      let best = { f: 1, n: base };
      for (const f of [0.9, 0.8, 0.7, 0.6, 0.5]) {
        s.cam = { ...cam0, eye: e.map((x, i) => +(l[i] + (x - l[i]) * f).toFixed(3)) } as ResolvedShot['cam'];
        const n = shotFindings(ctx, s, world, F).length;
        if (n < best.n) best = { f, n };
        if (n === 0) break;
      }
      s.cam = best.f === 1 ? cam0 : ({ ...cam0, eye: e.map((x, i) => +(l[i] + (x - l[i]) * best.f).toFixed(3)) } as ResolvedShot['cam']);
      if (best.f !== 1) out.push({ shot: si + 1, az: 0, dist: best.f, rig: 'hand', before: base, after: best.n });
      return;
    }
    if (s.cam.rig_locked) return; // a rig the plan locked stays
    const base = shotFindings(ctx, s, world, F).length;
    if (!base) return;
    const cam0 = { ...s.cam };
    const scale = ctx.episode.cast[s.cam.on]?.scale ?? 1;
    const own = cam0.rig as string;
    const rigs = [own, ...(scale > 1.5 ? ['low', 'worm'] : FALLBACK[own] ?? [])].filter((r, i, a) => a.indexOf(r) === i);
    let best = { az: (cam0.az as number) ?? 0, dist: (cam0.dist as number) ?? 1, rig: cam0.rig as string, n: base, rank: 0 };
    let rank = 0, bestUp = (cam0.up as number) ?? 0;
    let bestOrbit = cam0.orbit as number | undefined;
    search: for (const ok of ORBIT) for (const up of UP) for (const rig of rigs) for (const dist of DIST) for (const daz of AZ) {
      rank++;
      if (rank === 1) continue; // the plan's own camera, measured above
      const orbit = cam0.orbit === undefined ? undefined : (cam0.orbit as number) * ok;
      if (ok !== 1 && !cam0.orbit) continue;
      s.cam = { ...cam0, rig, az: ((cam0.az as number) ?? 0) + daz, dist: ((cam0.dist as number) ?? 1) * dist, up: ((cam0.up as number) ?? 0) + up, orbit } as ResolvedShot['cam'];
      const n = shotFindings(ctx, s, world, F).length;
      if (n < best.n) { best = { az: s.cam.az as number, dist: s.cam.dist as number, rig, n, rank }; bestUp = s.cam.up as number; bestOrbit = orbit; }
      if (best.n === 0) break search;
    }
    s.cam = best.rank === 0 ? cam0 : ({ ...cam0, rig: best.rig, az: best.az, dist: best.dist, up: bestUp, orbit: bestOrbit } as ResolvedShot['cam']);
    if (best.rank !== 0) out.push({ shot: si + 1, az: best.az, dist: +best.dist.toFixed(2), rig: best.rig, up: bestUp, orbit: bestOrbit, before: base, after: best.n });
  });
  return out;
}
