// A body frozen in its stride. A shot is made longer after its walk was staged (a line needed room, the music needed
// air), the way the hero walked or ran ends where the shot used to end, and for the added tail the body stands in the
// pose of a step or of a run, feet apart, going nowhere: a still frame in the middle of a run (the owner, 25.11.2026,
// note 142: «странный стоп кадр»; the beach's ep2lib.pace() grew a shot by 0.44 s and JJ froze running on the pier).
// The rule is geometry alone, so it holds for every staging tool of every video: an upright body whose feet stay apart
// along its facing, that does not travel and does not swing its legs, for longer than the norm.
import type { ActorState, CFrame, R6Part, Vec3 } from '@sancho/schema';
import { soles } from './plan-checks.ts';

type Half = Partial<Record<R6Part, Vec3>>;
type Posed = ActorState & { parts?: Partial<Record<R6Part, CFrame>>; bend?: Partial<Record<R6Part, number>> };

/** how far before and behind the body the feet of a stride are at least, lengths of its leg */
const STRIDE_BEHIND = 0.1;
/** one moment of a body: how far apart its feet are along its facing (lengths of its leg) and where it stands */
export interface StrideSample { apart: number; at: [number, number] }

/** The feet of an upright body along its facing, in lengths of its leg (0: together; a walk's step about 0.75, a
 *  run's stride about 1.3). null: the body is not upright on its legs (it lies, sits, swims flat) or has no legs. */
export function strideSample(a: Posed, half: Half): StrideSample | null {
  const T = a.parts?.Torso, leg = half['Right Leg'] ?? half['Left Leg'];
  if (!a.visible || !T || !leg) return null;
  // the torso stands (its up looks up); a run leans it by a dozen degrees, a lying body turns it over
  if (T[7] < 0.8) return null;
  // who sits has its thighs far from upright: its feet are both in front of it, it does not step
  for (const pn of ['Right Leg', 'Left Leg'] as const) { const c = a.parts?.[pn]; if (!c) return null; }
  const thighs = (['Right Leg', 'Left Leg'] as const).map((pn) => Math.abs(a.parts![pn]![7]));
  if (Math.max(...thighs) < 0.6) return null;
  const s = soles(a, half);
  if (s.length < 2) return null;
  // the facing of the body on the ground: its look is the frame's -Z
  const fx = -T[5], fz = -T[11], fl = Math.hypot(fx, fz);
  if (fl < 1e-6) return null;
  const dx = s[0].at[0] - s[1].at[0], dz = s[0].at[2] - s[1].at[2];
  const len = 2 * leg[1] * a.scale;
  // a stride has one foot before the body and one behind it. A kick held (kick_front: one leg up before the body, the
  // other under it) has its feet as far apart and is no step: the film of episode 1, shots 247 and 248
  const ahead = s.map((x) => ((x.at[0] - T[0]) * fx + (x.at[2] - T[2]) * fz) / fl / Math.max(len, 1e-6));
  if (Math.min(...ahead) > -STRIDE_BEHIND || Math.max(...ahead) < STRIDE_BEHIND) return { apart: 0, at: [T[0], T[2]] };
  return { apart: Math.abs((dx * fx + dz * fz) / fl) / Math.max(len, 1e-6), at: [T[0], T[2]] };
}

export interface StrideNorm { apart: number; seconds: number; speed: number; swing: number }
export interface HeldStride { from: number; len: number; apart: number }

/** The runs of a held stride in the frames of one shot: the feet apart by `apart` of the leg or more, the body going
 *  slower than `speed` studs a second, the legs changing their reach slower than `swing` lengths a second, for longer
 *  than `seconds`. Times in seconds of the shot. */
export function heldStrides(samples: readonly (StrideSample | null)[], fps: number, n: StrideNorm): HeldStride[] {
  const held = samples.map((s, k) => {
    const p = k > 0 ? samples[k - 1] : null;
    if (!s || s.apart < n.apart) return false;
    if (!p) return k === 0;   // the first frame of a shot has nothing before it: it is held if what follows is
    const speed = Math.hypot(s.at[0] - p.at[0], s.at[1] - p.at[1]) * fps, swing = Math.abs(s.apart - p.apart) * fps;
    return speed < n.speed && swing < n.swing;
  });
  const out: HeldStride[] = [];
  let from = -1, sum = 0;
  for (let k = 0; k <= held.length; k++) {
    if (k < held.length && held[k]) { if (from < 0) { from = k; sum = 0; } sum += samples[k]!.apart; continue; }
    if (from >= 0 && (k - from) / fps > n.seconds + 1e-6) out.push({ from: from / fps, len: (k - from) / fps, apart: sum / (k - from) });
    from = -1;
  }
  return out;
}
