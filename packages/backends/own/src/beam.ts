// A beam of sun through a window (ADR 0012, decision 51): the field `beam` of a shot of a plan, made into the beam of
// the light of a state at a moment of the shot. The render draws it as a spot with its own shadow map from where it
// comes from to the point of the floor it falls on, a soft warm patch that lights the bodies standing in it. The patch
// creeps as a thing of the place moves (`to`, `tm`, `dur`, `ease`). Pure: no files, no clock.

import { angles, at, chain, ease, point, rad } from '@sancho/core';
import type { Vec3 } from '@sancho/schema';

/** `from` where the beam comes from, `at` the point of the floor it falls on (studs of the place, [x, y, z]); `to`,
 *  `tm`, `dur`, `ease`: it creeps there as a thing of the place does; `t0`, `t1`: seconds of the shot it shows in;
 *  `size` the radius of its patch in studs, `power` its strength, `color` sRGB 0-255 */
export interface Beam { from: number[]; at: number[]; to?: number[]; tm?: number; dur?: number; ease?: string; t0?: number; t1?: number; size?: number; power?: number; color?: number[] }
/** the beam of the light of a state (world studs; the render's BeamState) */
export interface BeamLight { from: Vec3; to: Vec3; size: number; power: number; color: [number, number, number] }

export const BEAM_SIZE = 3;
export const BEAM_COLOR: [number, number, number] = [255, 214, 150];
const EASES = new Set(['linear', 'smooth', 'out', 'snap', 'pop']);

/** What is wrong with the beam of a shot, in words for the author (empty: nothing). */
export function beamErrors(b: unknown): string[] {
  if (!b || typeof b !== 'object') return ['beam: ожидался объект { from, at, ... }'];
  const o = b as Record<string, unknown>, out: string[] = [];
  const v3 = (k: string, need: boolean) => {
    const x = o[k];
    if (x === undefined) { if (need) out.push(`beam.${k}: нужна точка [x, y, z]`); return; }
    if (!Array.isArray(x) || x.length !== 3 || !x.every((n) => typeof n === 'number' && Number.isFinite(n))) out.push(`beam.${k}: точка [x, y, z] из трёх чисел, а не ${JSON.stringify(x)}`);
  };
  v3('from', true); v3('at', true); v3('to', false);
  for (const k of ['tm', 't0', 't1']) if (o[k] !== undefined && !(typeof o[k] === 'number' && Number.isFinite(o[k]))) out.push(`beam.${k}: секунды плана числом`);
  for (const k of ['dur', 'size', 'power']) if (o[k] !== undefined && !(typeof o[k] === 'number' && (o[k] as number) > 0)) out.push(`beam.${k}: число больше нуля`);
  if (o.ease !== undefined && !EASES.has(o.ease as string)) out.push(`beam.ease: ${[...EASES].join(', ')}`);
  if (o.color !== undefined && !(Array.isArray(o.color) && o.color.length === 3 && o.color.every((n) => typeof n === 'number' && n >= 0 && n <= 255))) out.push('beam.color: [r, g, b] от 0 до 255');
  const known = new Set(['from', 'at', 'to', 'tm', 'dur', 'ease', 't0', 't1', 'size', 'power', 'color']);
  for (const k of Object.keys(o)) if (!known.has(k)) out.push(`beam.${k}: такого поля нет (${[...known].join(', ')})`);
  return out;
}

/** The beam of a shot at `u` seconds into it, in the world: the place of the shot is `place` ([x, y, z, yaw] as a
 *  shot's `at`); null when its time is not now. */
export function beamAt(b: Beam, place: readonly number[], u: number): BeamLight | null {
  if ((b.t0 !== undefined && u < b.t0) || (b.t1 !== undefined && u >= b.t1)) return null;
  const v3 = (v: readonly number[]): Vec3 => [v[0], v[1], v[2]];
  let p = v3(b.at);
  if (b.to && u >= (b.tm ?? 0)) {
    const w = ease((u - (b.tm ?? 0)) / Math.max(b.dur ?? 0.4, 0.01), b.ease ?? 'linear'), to = b.to;
    p = [p[0] + (to[0] - p[0]) * w, p[1] + (to[1] - p[1]) * w, p[2] + (to[2] - p[2]) * w];
  }
  const P = chain(at([place[0], place[1] ?? 0, place[2]]), angles(0, rad(place[3] ?? 0), 0));
  const r = (v: Vec3): Vec3 => [Math.round(v[0] * 1e4) / 1e4, Math.round(v[1] * 1e4) / 1e4, Math.round(v[2] * 1e4) / 1e4];
  const c = b.color ?? BEAM_COLOR;
  return { from: r(point(P, v3(b.from))), to: r(point(P, p)), size: b.size ?? BEAM_SIZE, power: b.power ?? 1, color: [c[0], c[1], c[2]] };
}
