// Arms that do not pass through the body (the owner, 24.11: «руки сквозь тело проходит фикси везде»). A pose of the
// library and the life of the pauses turn an arm at the shoulder freely; on a body of blocks an arm turned in, or a
// forearm bent across the chest, sinks into the torso. Every frame each arm whose box (or the box of its bent forearm)
// is deeper in the torso than a brush is turned at its shoulder, out to the side or forward, by the least angle that
// brings it out: steps of 3 degrees up to 60. What the hand of a turned arm holds goes with it (`heldBy`: the props of
// an actor and the hand each is in), so a thing never stays where the arm was (ADR 0014). Pure: the state in, a state out.
import { mul, inv, point, fromAxisAngle, rad } from '@sancho/core';
import type { CFrame, R6Part, SceneState, Vec3 } from '@sancho/schema';
import { bodyBoxes } from './plan-checks.ts';

type Half = Partial<Record<R6Part, Vec3>>;
type Actor = SceneState['actors'][number] & { parts?: Partial<Record<R6Part, CFrame>>; bend?: Partial<Record<R6Part, number>> };
const ARMS: readonly R6Part[] = ['Right Arm', 'Left Arm'];
/** how deep an arm may sit in the torso before it is turned out (a sleeve against the side is no pass through it) */
export const ARM_BRUSH = 0.06;
const STEP = 3, MOST = 60;

/** how deep the arm `part` of an actor sits in its torso, studs (0: not in it). The arm is asked along its length
 *  (its corners at five heights), without its shoulder: the cube at its top about the pivot is the joint. An arm
 *  raised to the side turns about its shoulder, and its upper inner corner goes into the torso by up to 0.4 of its
 *  half width (0.13 studs at 45 degrees), as in the game. Counted as a pass through the body, that corner turned
 *  every arm raised to the side out to a T-pose (`hands_hips` from 47 degrees to 87: the coordinator's review of
 *  25 Nov 2026, 50 shots of the film of episode 1). What sinks is the arm below the shoulder and the bent forearm. */
export function armDepth(a: Actor, half: Half, part: R6Part): number {
  const torso = a.parts?.Torso, ht = half.Torso, arm = a.parts?.[part], ha = half[part];
  if (!torso || !ht) return 0;
  const k = a.scale ?? 1, hx = ht[0] * k, hy = ht[1] * k, hz = ht[2] * k, toLocal = inv(torso);
  // the shoulder: the pivot on the arm's own axis, as far below its top as the arm is half wide
  const up: Vec3 | null = arm ? [arm[4], arm[7], arm[10]] : null, w = (ha?.[0] ?? 0) * k, down = ((ha?.[1] ?? 0) - (ha?.[0] ?? 0)) * k;
  const pivot: Vec3 | null = arm && up ? [arm[0] + up[0] * down, arm[1] + up[1] * down, arm[2] + up[2] * down] : null;
  let worst = 0, first = true;
  for (const { part: pn, box } of bodyBoxes(a as never, half)) {
    if (pn !== part) continue;
    const [bx, by, bz] = box.half, upper = first;
    first = false;
    for (const sx of [-1, 1]) for (const sy of [-1, -0.5, 0, 0.5, 1]) for (const sz of [-1, 1]) {
      const p = point(box.cf, [sx * bx, sy * by, sz * bz]);
      // (the first box of an arm is the whole arm or, of a bent one, its upper half: the joint is in it)
      if (upper && pivot && up && (p[0] - pivot[0]) * up[0] + (p[1] - pivot[1]) * up[1] + (p[2] - pivot[2]) * up[2] > -w + 1e-9) continue;
      const q = point(toLocal, p);
      const d = Math.min(hx - Math.abs(q[0]), hy - Math.abs(q[1]), hz - Math.abs(q[2]));
      if (d > worst) worst = d;
    }
  }
  return worst;
}

/** the arm turned by `deg` about the axis `axis` (world) through its shoulder */
function turnArm(arm: CFrame, shoulder: Vec3, axis: Vec3, deg: number): CFrame {
  const r = fromAxisAngle(axis, rad(deg));
  const moved = mul(r, [arm[0] - shoulder[0], arm[1] - shoulder[1], arm[2] - shoulder[2], arm[3], arm[4], arm[5], arm[6], arm[7], arm[8], arm[9], arm[10], arm[11]]);
  return [moved[0] + shoulder[0], moved[1] + shoulder[1], moved[2] + shoulder[2], ...moved.slice(3)] as unknown as CFrame;
}

export function armsOutOfTorso(s: SceneState, halfOf: (id: string) => Half | undefined, heldBy?: (id: string) => readonly { id: string; side: 'Right' | 'Left' }[]): SceneState {
  let changed = false;
  /** the turn of the world each held prop takes with its arm */
  const carried = new Map<string, CFrame>();
  const actors = s.actors.map((a0) => {
    const a = a0 as Actor, half = a.visible && a.parts?.Torso ? halfOf(a.id) : undefined;
    if (!half) return a0;
    let parts = a.parts!;
    for (const part of ARMS) {
      const arm = parts[part], ha = half[part];
      if (!arm || !ha || armDepth({ ...a, parts }, half, part) <= ARM_BRUSH) continue;
      const k = a.scale ?? 1, torso = parts.Torso!;
      // the shoulder: on the arm's own axis, as far below its top as the arm is half wide (the game's pivot)
      const up: Vec3 = [arm[4], arm[7], arm[10]], down = (ha[1] - ha[0]) * k;
      const shoulder: Vec3 = [arm[0] + up[0] * down, arm[1] + up[1] * down, arm[2] + up[2] * down];
      const fwdAxis: Vec3 = [torso[5], torso[8], torso[11]], sideAxis: Vec3 = [torso[3], torso[6], torso[9]];
      const toLocal = inv(torso), out = Math.sign(point(toLocal, [arm[0], arm[1], arm[2]])[0]) || 1;
      let best: CFrame | null = null;
      for (let deg = STEP; deg <= MOST && !best; deg += STEP) {
        // out to the side (its middle goes away from the torso's), then forward (its middle goes to the torso's front)
        for (const [axis, sign] of [[fwdAxis, 1], [fwdAxis, -1], [sideAxis, 1], [sideAxis, -1]] as [Vec3, number][]) {
          const c = turnArm(arm, shoulder, axis, sign * deg), m = point(toLocal, [c[0], c[1], c[2]]), m0 = point(toLocal, [arm[0], arm[1], arm[2]]);
          const outward = axis === fwdAxis ? Math.abs(m[0]) > Math.abs(m0[0]) && Math.sign(m[0]) === out : m[2] < m0[2];
          if (!outward) continue;
          if (armDepth({ ...a, parts: { ...parts, [part]: c } }, half, part) <= ARM_BRUSH) { best = c; break; }
        }
      }
      if (best) {
        parts = { ...parts, [part]: best }; changed = true;
        const M = mul(best, inv(arm));
        for (const h of heldBy?.(a.id) ?? []) if (`${h.side} Arm` === part) carried.set(h.id, M);
      }
    }
    return parts === a.parts ? a0 : ({ ...a, parts } as never);
  });
  if (!changed) return s;
  const props = carried.size ? s.props.map((p) => { const M = carried.get(p.id); return M ? { ...p, cf: mul(M, p.cf), ...(p.part ? { part: { ...p.part, cf: mul(M, p.part.cf) } } : {}) } : p; }) : s.props;
  return { ...s, actors, props };
}
