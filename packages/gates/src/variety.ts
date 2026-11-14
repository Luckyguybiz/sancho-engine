// Variety of the plan (coordinator, 14 Nov: 27 shots in a row were one person full length in the middle of the same
// street): the class of a shot is its size, the number of people in the picture and the angle, measured on the middle
// frame of the shot; no more than two shots in a row of one class, and the shares of the sizes over the video stay in a
// corridor around the references (research/ref-mining: 242 shots of 18 competitor videos marked by preset).
import type { GateFinding, SceneState } from '@sancho/schema';
import type { FrameMeasure } from './frame.ts';

export type Size = 'ECU' | 'CU' | 'MCU' | 'MS' | 'WS';
export interface ShotClass { shot: number; size: Size; people: 1 | 2 | 3; angle: 'low' | 'eye' | 'high' }

/**
 * Shares of the sizes in the references (cameras.json presets by their scale, frequencies over the marked shots; an
 * insert without a face is left out and the rest scaled to one): ECU ecu_face; CU cu_face_34, cu_low_power, dutch_cu;
 * MCU mcu_center_front, mcu_edge_look, ots_close; MS two_shot_facing, two_shot_depth_corridor, ms_action_low,
 * giant_low_up; WS ws_establish_ground, ws_high_down, top_down, fs_doorframe_sym.
 */
export const REF_SIZES: Record<Size, number> = { ECU: 0.049, CU: 0.152, MCU: 0.347, MS: 0.250, WS: 0.202 };
export interface VarietyRules { run_max: number; share_low: number; share_high: number; share_pad: number }
/** a share is in the corridor from half to 1.6 times the reference's, give or take 5 points */
export const VARIETY_RULES: VarietyRules = { run_max: 2, share_low: 0.5, share_high: 1.6, share_pad: 0.05 };

/** the size of a shot by the hero's head height in the frame */
export function sizeOf(headH: number): Size {
  return headH >= 0.26 ? 'ECU' : headH >= 0.18 ? 'CU' : headH >= 0.12 ? 'MCU' : headH >= 0.07 ? 'MS' : 'WS';
}

/** the class of a shot from its middle frame: the hero's measure and the actors in the picture */
export function classOf(state: SceneState, m: FrameMeasure, seen: string[]): ShotClass {
  const fy = -state.camera.cf[8]; // the lens' forward vector, its height part
  const pitch = (Math.asin(Math.max(-1, Math.min(1, fy))) * 180) / Math.PI;
  const n = Math.max(1, seen.length);
  return { shot: m.shot, size: sizeOf(m.headH), people: (n >= 3 ? 3 : n) as 1 | 2 | 3, angle: pitch > 10 ? 'low' : pitch < -15 ? 'high' : 'eye' };
}

const SIZE_RU: Record<Size, string> = { ECU: 'деталь лица', CU: 'крупный', MCU: 'средний крупный', MS: 'средний', WS: 'общий' };
const ANGLE_RU = { low: 'снизу', eye: 'на уровне глаз', high: 'сверху' };
const key = (c: ShotClass) => `${c.size}/${c.people}/${c.angle}`;
const name = (c: ShotClass) => `${SIZE_RU[c.size]}, ${c.people === 3 ? 'трое и больше' : c.people === 2 ? 'двое' : 'один'}, ${ANGLE_RU[c.angle]}`;

/** findings: a run of more than run_max shots of one class (an error on the shot that makes it), shares out of the corridor */
export function varietyFindings(classes: ShotClass[], R: VarietyRules = VARIETY_RULES, ref: Record<Size, number> = REF_SIZES): GateFinding[] {
  const out: GateFinding[] = [];
  let run = 1;
  for (let i = 1; i < classes.length; i++) {
    run = key(classes[i]) === key(classes[i - 1]) ? run + 1 : 1;
    if (run > R.run_max) out.push({ gate: 'variety', requirement: '5.3', severity: 'error', shot: classes[i].shot, text: `${run} плана подряд одного класса (${name(classes[i])})` });
  }
  const n = classes.length;
  if (n >= 10) for (const s of Object.keys(ref) as Size[]) {
    const share = classes.filter((c) => c.size === s).length / n;
    const lo = Math.max(0, ref[s] * R.share_low - R.share_pad), hi = ref[s] * R.share_high + R.share_pad;
    if (share < lo || share > hi) out.push({ gate: 'variety', requirement: '5.3', severity: 'warning',
      text: `доля планов «${SIZE_RU[s]}» ${Math.round(share * 100)}%, у референсов ${Math.round(ref[s] * 100)}% (коридор от ${Math.round(lo * 100)} до ${Math.round(hi * 100)}%)` });
  }
  return out;
}
