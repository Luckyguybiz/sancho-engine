// Staging solver (requirement 4.6, with 5.1, 5.4 and 5.5 kept): nobody stands inside a wall, a shelf, a rug or another
// actor. Before bake and gates every shot is checked on SceneState at the gate sample times.
//   1. Ground: an actor whose feet sink into a low solid part under them (a rug, a curb, a sidewalk; not a table) is
//      raised onto it.
//   2. Room: the body parts of each actor (arms included) against the solid parts of the map and against the actors placed
//      before it, with a minimum gap between actors; the parts under a sitting actor's hips are its seat. An actor that
//      intersects is moved a little on the ground (rings up to 4.5 rig units around its mark): the move with the least
//      intersection wins, and a move that takes a partner's head out of the safe zone or in front of the subject costs
//      as much as touching. Order: the camera subject first, then the others by distance to it (a crowd is laid out
//      around the subject).
//   3. Check: the shot is evaluated again with the real camera; a partner that left the safe zone is placed again.
// Every move is written into the shot's place, so the camera, the bake and the gates all see it.
import type { CFrame, Vec3, ResolvedShot } from '@sancho/schema';
import { evaluate, type EvalContext } from '@sancho/core';
import { actorBoxes, rigFor, aabbOf, queryBox, boxPenetration, sampleTimes, seatLevel, type World } from '@sancho/gates';

export interface StagingRules { gap: number; maxShift: number; rings: number; dirs: number; floorGap: number; tolerance: number; maxStep: number }
export const STAGING_RULES: StagingRules = { gap: 0.15, maxShift: 7.5, rings: 20, dirs: 16, floorGap: 0.35, tolerance: 0.05, maxStep: 0.7 };

export interface StagingMove { shot: number; actor: string; dx: number; dz: number; dy: number; before: number; after: number }

type Box = { cf: CFrame; size: Vec3; lo: Vec3; hi: Vec3 };
type Cam = { eye: Vec3; fwd: Vec3; right: Vec3; up: Vec3; ty: number };
const shift = (b: Box, d: Vec3): Box => ({ cf: [b.cf[0] + d[0], b.cf[1] + d[1], b.cf[2] + d[2], ...b.cf.slice(3)] as unknown as CFrame, size: b.size,
  lo: [b.lo[0] + d[0], b.lo[1] + d[1], b.lo[2] + d[2]], hi: [b.hi[0] + d[0], b.hi[1] + d[1], b.hi[2] + d[2]] });
const overlap = (a: Box, b: Box, pad = 0) => !(a.lo[0] > b.hi[0] + pad || a.hi[0] < b.lo[0] - pad || a.lo[1] > b.hi[1] + pad || a.hi[1] < b.lo[1] - pad || a.lo[2] > b.hi[2] + pad || a.hi[2] < b.lo[2] - pad);
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

interface Snapshot { boxes: Record<string, Box[][]>; feet: Record<string, number>; seat: Record<string, number>; cams: Cam[]; heads: Record<string, Vec3[]> }

function snapshot(ctx: EvalContext, names: string[], times: number[]): Snapshot {
  const ep = ctx.episode;
  const S: Snapshot = { boxes: {}, feet: {}, seat: {}, cams: [], heads: {} };
  for (const t of times) {
    const st = evaluate(ctx, t);
    const c = st.camera.cf;
    S.cams.push({ eye: [c[0], c[1], c[2]], right: [c[3], c[6], c[9]], up: [c[4], c[7], c[10]], fwd: [-c[5], -c[8], -c[11]], ty: Math.tan((st.camera.fovY * Math.PI) / 360) });
    for (const n of names) {
      const a = st.actors.find((x) => x.id === n && x.visible && x.parts);
      if (!a) continue;
      const rig = rigFor(ep.cast, ctx.rigs, n);
      const bs = actorBoxes(a, rig).map((b) => { const [lo, hi] = aabbOf(b.cf, b.size); return { cf: b.cf, size: b.size, lo, hi }; });
      (S.boxes[n] ??= []).push(bs);
      (S.heads[n] ??= []).push([a.parts!.Head![0], a.parts!.Head![1], a.parts!.Head![2]]);
      S.feet[n] = Math.min(S.feet[n] ?? Infinity, ...bs.filter((_, i) => i >= 4).map((b) => b.lo[1]));
      const sl = seatLevel(a, rig.k);
      if (sl !== null) S.seat[n] = Math.max(S.seat[n] ?? -Infinity, sl);
    }
  }
  return S;
}

/** how far a point stands outside the safe zone of the picture (0 inside, and 0 when it is out of the picture altogether) */
function outside(p: Vec3, cm: Cam, camShift: Vec3 = [0, 0, 0]): number {
  const q = sub(sub(p, cm.eye), camShift);
  const z = dot(q, cm.fwd);
  if (z <= 0.1) return 0;
  const x = 0.5 + dot(q, cm.right) / (z * cm.ty * (9 / 16)) / 2;
  const y = 0.5 - dot(q, cm.up) / (z * cm.ty) / 2;
  if (x < -0.15 || x > 1.15 || y < -0.15 || y > 1.15) return 0;
  return Math.max(0, 0.12 - x, x - 0.78, 0.22 - y); // the head's centre, so the lines sit half a head inside the zone
}

function writeMove(s: ResolvedShot, n: string, d: Vec3) {
  // world step -> the shot's local place: origin = at * Angles(0, yaw, 0), place [x, z, yaw, dy]
  const yaw = ((s.at[3] ?? 0) * Math.PI) / 180, cs = Math.cos(yaw), sn = Math.sin(yaw);
  const lx = d[0] * cs - d[2] * sn, lz = d[0] * sn + d[2] * cs;
  const pl = s.actors[n].place ?? [0, 0, 0];
  s.actors[n].place = [+(pl[0] + lx).toFixed(3), +((pl[1] ?? 0) + lz).toFixed(3), pl[2] ?? 0, +((pl[3] ?? 0) + d[1]).toFixed(3)];
}

/** the fuse of a shot (performance.now() ms): the ring search stops at it with the best step so far and says so (fused:
 *  the layout then depends on the machine, and the solve is not written) */
export interface StagingClock { end: number; fused?: boolean }

export function solveStaging(ctx: EvalContext, world: World, R: StagingRules = STAGING_RULES, only?: Set<ResolvedShot>, clock: StagingClock = { end: Infinity }): StagingMove[] {
  const late = () => { if (performance.now() > clock.end) { clock.fused = true; return true; } return false; };
  const ep = ctx.episode;
  const moves: StagingMove[] = [];
  const solidNear = (lo: Vec3, hi: Vec3, ground: number): Box[] => queryBox(world, lo, hi).map((i) => world.parts[i])
    .filter((p) => p.kind === 'block' && p.collide && p.tr < 0.5 && p.hi[1] > ground).map((p) => ({ cf: p.cf, size: p.size, lo: p.lo, hi: p.hi }));
  ctx.resolved.shots.forEach((s, si0) => {
    if (only && !only.has(s)) return;
    const si = (s.n ?? si0 + 1) - 1; // moves name the plan's shot number
    const names = Object.keys(s.actors);
    const times = sampleTimes(s);
    if (!times.length) return;
    const subj = s.cam.on;
    const kOf = (n: string) => rigFor(ep.cast, ctx.rigs, n).k;
    let S = snapshot(ctx, names, times);

    // 1. ground: raise an actor standing in a low solid part onto it
    let lifted = false;
    for (const n of names) {
      if (!S.boxes[n]) continue;
      const k = kOf(n);
      // feet as the actor stands at the start of the shot (later it may sit or kneel on purpose)
      const legs = S.boxes[n][0].filter((_, i) => i >= 4);
      if (!legs.length) continue;
      const cx = legs.reduce((m, b) => m + b.cf[0], 0) / legs.length, cz = legs.reduce((m, b) => m + b.cf[2], 0) / legs.length;
      const f = Math.min(...legs.map((b) => b.lo[1]));
      let top = -Infinity;
      for (const i of queryBox(world, [cx - 0.3 * k, f - 0.05, cz - 0.3 * k], [cx + 0.3 * k, f + R.maxStep * k, cz + 0.3 * k])) {
        const p = world.parts[i];
        if (p.kind !== 'block' || !p.collide || p.tr >= 0.5 || p.hi[1] > f + R.maxStep * k || p.lo[1] > f + 0.05) continue;
        top = Math.max(top, p.hi[1]);
      }
      if (top > f + 0.05 * k) {
        writeMove(s, n, [0, top - f, 0]);
        moves.push({ shot: si + 1, actor: n, dx: 0, dz: 0, dy: +(top - f).toFixed(2), before: 0, after: 0 });
        lifted = true;
      }
    }
    if (lifted) S = snapshot(ctx, names, times);
    const heads0 = S.heads, cams0 = S.cams;

    // 2. room: the subject, then the others by distance to it
    const centre = (n: string): Vec3 => { const b = S.boxes[n]?.[0]?.[0]; return b ? [b.cf[0], b.cf[1], b.cf[2]] : [0, 0, 0]; };
    const dist = (n: string) => Math.hypot(centre(n)[0] - centre(subj)[0], centre(n)[2] - centre(subj)[2]);
    const order = names.filter((n) => S.boxes[n]).sort((a, b) => (a === subj ? -1 : b === subj ? 1 : dist(a) - dist(b)));
    const solve = (n: string, placed: Box[][][], subjMove: Vec3, cams: Cam[]): Vec3 => {
      const k = kOf(n);
      const all = S.boxes[n].flat();
      const lo: Vec3 = [Math.min(...all.map((b) => b.lo[0])) - R.maxShift * k, Math.min(...all.map((b) => b.lo[1])), Math.min(...all.map((b) => b.lo[2])) - R.maxShift * k];
      const hi: Vec3 = [Math.max(...all.map((b) => b.hi[0])) + R.maxShift * k, Math.max(...all.map((b) => b.hi[1])), Math.max(...all.map((b) => b.hi[2])) + R.maxShift * k];
      const solid = solidNear(lo, hi, Math.max(S.feet[n] + R.floorGap * k, S.seat[n] ?? -Infinity));
      const cost = (d: Vec3) => {
        let c = 0;
        S.boxes[n].forEach((frame, ti) => {
          for (const b0 of frame) {
            const b = shift(b0, d);
            for (const p of solid) if (overlap(b, p)) c += Math.max(0, boxPenetration(b.cf, b.size, p.cf, p.size));
            for (const other of placed) for (const o of other[ti] ?? []) if (overlap(b, o, R.gap * k)) c += Math.max(0, boxPenetration(b.cf, b.size, o.cf, o.size) + R.gap * k);
          }
          const cm = cams[ti];
          if (n !== subj && S.heads[n]?.[ti]) {
            const h = S.heads[n][ti];
            const hd: Vec3 = [h[0] + d[0], h[1], h[2] + d[2]];
            // a partner pushed out of the safe zone, towards the lens or in front of the subject costs as much as touching
            const worse = outside(hd, cm, subjMove) - outside(heads0[n][ti], cams0[ti]);
            if (worse > 0.001) c += (5 + 20 * worse) * k;
            c += Math.max(0, -(d[0] * cm.fwd[0] + d[2] * cm.fwd[2]));
            const sh = S.heads[subj]?.[ti];
            if (sh) {
              const sp: Vec3 = [sh[0] + subjMove[0], sh[1], sh[2] + subjMove[2]];
              const depth = (p: Vec3, cs: Vec3) => dot(sub(sub(p, cm.eye), cs), cm.fwd);
              const across = (p: Vec3, cs: Vec3) => dot(sub(sub(p, cm.eye), cs), cm.right) / Math.max(depth(p, cs), 0.1);
              const front = (p: Vec3, q: Vec3, cs: Vec3) => depth(p, cs) < depth(q, cs) - 1 && Math.abs(across(p, cs) - across(q, cs)) < 0.35;
              if (front(hd, sp, subjMove) && !front(h, sh, [0, 0, 0])) c += 3 * k;
            }
          }
          if (n === subj) for (const o of names) {
            // the camera follows the subject: its step must not push the partners out of the safe zone
            if (o === subj || !S.heads[o]?.[ti]) continue;
            const worse = outside(S.heads[o][ti], cm, d) - outside(heads0[o][ti], cams0[ti]);
            if (worse > 0.001) c += (5 + 20 * worse) * k;
          }
        });
        return c;
      };
      const c0 = cost([0, 0, 0]);
      let best: Vec3 = [0, 0, 0], bestScore = c0;
      if (c0 > R.tolerance * k) {
        rings: for (let r = 1; r <= R.rings; r++) for (let j = 0; j < R.dirs; j++) {
          if (j === 0 && late()) break rings;
          const a = (2 * Math.PI * j) / R.dirs, step = (R.maxShift * k * r) / R.rings;
          const d: Vec3 = [Math.cos(a) * step, 0, Math.sin(a) * step];
          const score = cost(d) + 0.02 * step; // the shortest step that clears it
          if (score < bestScore - 1e-6) { bestScore = score; best = d; }
        }
      }
      if (best[0] !== 0 || best[2] !== 0) {
        writeMove(s, n, best);
        moves.push({ shot: si + 1, actor: n, dx: +best[0].toFixed(2), dz: +best[2].toFixed(2), dy: 0, before: +c0.toFixed(2), after: +cost(best).toFixed(2) });
      }
      return best;
    };
    const placed: Box[][][] = [];
    let subjMove: Vec3 = [0, 0, 0];
    for (const n of order) {
      const d = solve(n, placed, subjMove, S.cams);
      if (n === subj) subjMove = d;
      placed.push(S.boxes[n].map((frame) => frame.map((b) => shift(b, d))));
    }
    // 3. check with the real camera: a partner that left the safe zone it stood in is placed again
    if (late()) return;
    S = snapshot(ctx, names, times);
    for (const n of order) {
      if (n === subj || !S.heads[n]?.some((h, ti) => outside(h, S.cams[ti]) - outside(heads0[n][ti], cams0[ti]) > 0.001)) continue;
      solve(n, order.filter((o) => o !== n && S.boxes[o]).map((o) => S.boxes[o]), [0, 0, 0], S.cams);
    }
  });
  return moves;
}
