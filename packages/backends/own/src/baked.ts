// A frame the Studio backend baked (packages/backends/studio/src/bake.ts packFrame) back into a SceneState for the own
// renderer: exactly what Studio was given for that frame (camera, body parts and faces, price tags, props, effect
// parts), so a Studio recording of the baked frames is a reference for the own render frame by frame. Cast (role,
// outfit, scale) comes from the episode; the light is the place's (the warehouse preset of the header).

import type { ActorState, CFrame, LabelState, PartRecord, PropState, SceneState } from '@sancho/schema';
import { DEFAULT_LIGHT } from '@sancho/core';

export interface BakedHeader { fps: number; frames: number; actors: string[]; hide?: string[]; whLight?: string; warehouse?: boolean }
export interface BakedFrame { c: number[]; a: (0 | (string | number)[])[]; l: (string | number)[][]; p: (string | number)[][] }
export type BakedCast = Record<string, { role: string; outfit: number | string; scale?: number }>;

const BODY = ['Torso', 'Head', 'Right Arm', 'Left Arm', 'Right Leg', 'Left Leg'] as const;
const SHAPES: Record<number, PartRecord['shape']> = { 0: 'ball', 1: 'box', 2: 'cylinder' };
const cf = (row: (string | number)[], at: number) => row.slice(at, at + 12).map(Number) as unknown as CFrame;

/** Frame n of a baked clip as the state the own renderer draws. */
export function bakedState(h: BakedHeader, f: BakedFrame, n: number, cast: BakedCast): SceneState {
  const actors: ActorState[] = [];
  h.actors.forEach((name, i) => {
    const row = f.a[i];
    if (!row) return;
    const c = cast[name];
    if (!c) throw new Error(`4.2: актёра ${name} нет в составе эпизода`);
    const parts = Object.fromEntries(BODY.map((b, k) => [b, cf(row, 1 + 12 * k)])) as ActorState['parts'];
    actors.push({ id: name, character: c.role, outfit: String(c.outfit), face: String(row[0]), scale: c.scale ?? 1, visible: true, joints: {}, root: parts!.Torso, parts } as ActorState);
  });
  const labels: LabelState[] = f.l.map((r) => ({
    id: String(r[0]), text: String(r[1]), cf: cf(r, 2), size: [Number(r[14]), Number(r[15]), Number(r[16])],
    style: { font: 'GothamBlack', fg: [Number(r[17]), Number(r[18]), Number(r[19])], bg: [Number(r[20]), Number(r[21]), Number(r[22])], stroke: { px: 9, color: [40, 32, 26] }, pixelsPerStud: Number(r[23]), lit: false },
    faces: ['Front', 'Back'], visible: true,
  }) as LabelState);
  const props: PropState[] = [];
  const fx = new Map<string, PartRecord[]>();
  for (const r of f.p) {
    const key = String(r[0]);
    const part = (): PartRecord => ({ shape: SHAPES[Number(r[1])], cf: cf(r, 2), size: [Number(r[14]), Number(r[15]), Number(r[16])], color: [Number(r[17]), Number(r[18]), Number(r[19])], material: String(r[20]), transparency: Number(r[21]), reflectance: 0, castShadow: true } as PartRecord);
    if (key.startsWith('fx:')) {
      const id = key.split(':')[1];
      fx.set(id, [...(fx.get(id) ?? []), part()]);
    } else if (typeof r[1] === 'string') {
      props.push({ id: key.slice(5), asset: r[1], cf: cf(r, 2), scale: Number(r[14]), visible: true } as PropState);
    } else {
      props.push({ id: key.slice(5), asset: 'part', cf: cf(r, 2), visible: true, part: part() } as PropState);
    }
  }
  return {
    version: 1, t: n / h.fps, frame: n, fps: h.fps, shot: `baked-${n}`, zone: `at:${f.c.slice(0, 3).map((v) => Math.round(v)).join(',')}`,
    camera: { cf: f.c.slice(0, 12) as unknown as CFrame, fovY: f.c[12], target: [f.c[13], f.c[14], f.c[15]] },
    actors, props, labels,
    fx: [...fx].map(([id, instances]) => ({ id, kind: 'baked', cf: instances[0].cf, age: 0, seed: 0, params: {}, instances })) as unknown as SceneState['fx'],
    light: DEFAULT_LIGHT,
  } as SceneState;
}
