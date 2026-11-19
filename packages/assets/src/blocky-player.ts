// The blocky "player" body: six boxes in the proportions of the block game's player model (head 8x8x8, body 8x12x4,
// arms and legs 4x12x4 skin pixels) on the joints of the R6 rig, and where each face of each box lies on a 64x64 skin
// (the layout with a second layer over every part). Pure and browser-safe: the render page builds its geometry from
// this, the library builder writes the body metrics the core poses it with (ADR 0012).
//
// A skin pixel is 5/32 of a stud: the body is 32 px = 5 studs tall, as tall as an R6 character, so the poses, the walk
// and the camera rigs of the core keep their sense. A block of the world is 16 px = 2.5 studs: the player is two
// blocks tall and its skin has the texel size of the blocks.

import type { CFrame, R6Joint, R6Part, Vec3 } from './contract.ts';

/** studs per skin pixel */
export const SKIN_PX = 5 / 32;
/** studs per block of the world (16 px) */
export const BLOCK = 16 * SKIN_PX;
export const SKIN_SIZE = 64;

/** Box sizes in skin pixels: width (x), height (y), depth (z). */
export const PLAYER_PX: Record<R6Part, Vec3> = {
  Head: [8, 8, 8], Torso: [8, 12, 4], 'Left Arm': [4, 12, 4], 'Right Arm': [4, 12, 4], 'Left Leg': [4, 12, 4], 'Right Leg': [4, 12, 4],
};

/** Part sizes in studs at scale 1. */
export const PLAYER_SIZE = Object.fromEntries(Object.entries(PLAYER_PX).map(([p, s]) => [p, s.map((v) => v * SKIN_PX)])) as unknown as Record<R6Part, Vec3>;

/** Where the limbs rest relative to the torso centre, studs at scale 1 (x to the actor's right, the actor looks to -Z). */
export const PLAYER_REST: Record<R6Part, Vec3> = {
  Torso: [0, 0, 0],
  Head: [0, 10 * SKIN_PX, 0],
  'Right Arm': [6 * SKIN_PX, 0, 0], 'Left Arm': [-6 * SKIN_PX, 0, 0],
  'Right Leg': [2 * SKIN_PX, -12 * SKIN_PX, 0], 'Left Leg': [-2 * SKIN_PX, -12 * SKIN_PX, 0],
};

/** The points the limbs turn about, relative to the torso centre, studs at scale 1: the neck at the top of the body,
 *  the shoulders two pixels under it in the middle of the arm, the hips at the top of the legs. */
export const PLAYER_PIVOT: Record<Exclude<R6Part, 'Torso'>, Vec3> = {
  Head: [0, 6 * SKIN_PX, 0],
  'Right Arm': [6 * SKIN_PX, 4 * SKIN_PX, 0], 'Left Arm': [-6 * SKIN_PX, 4 * SKIN_PX, 0],
  'Right Leg': [2 * SKIN_PX, -6 * SKIN_PX, 0], 'Left Leg': [-2 * SKIN_PX, -6 * SKIN_PX, 0],
};

/** The torso centre over the ground point under the body. */
export const PLAYER_TORSO_Y = 18 * SKIN_PX;

const ROT_ROOT = [-1, 0, 0, 0, 0, 1, 0, 1, 0];
const ROT_R = [0, 0, 1, 0, 1, 0, -1, 0, 0];
const ROT_L = [0, 0, -1, 0, 1, 0, 1, 0, 0];
const at = (p: Vec3, r: number[]): CFrame => [p[0], p[1], p[2], r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]] as CFrame;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Motor6D offsets of the body (C0 in the torso, C1 in the limb), for a renderer or a Studio rig that poses by joints. */
export function playerMotors(): Record<R6Joint, { c0: CFrame; c1: CFrame }> {
  const m = (p: Exclude<R6Part, 'Torso'>, r: number[]) => ({ c0: at(PLAYER_PIVOT[p], r), c1: at(sub(PLAYER_PIVOT[p], PLAYER_REST[p]), r) });
  return {
    Root: { c0: at([0, 0, 0], ROT_ROOT), c1: at([0, 0, 0], ROT_ROOT) },
    Neck: m('Head', ROT_ROOT),
    'Right Shoulder': m('Right Arm', ROT_R), 'Left Shoulder': m('Left Arm', ROT_L),
    'Right Hip': m('Right Leg', ROT_R), 'Left Hip': m('Left Leg', ROT_L),
  };
}

/** The body metrics the core poses an actor with (core RigMetrics, with the pivots of this body). */
export function playerRigMetrics(): {
  torso_size: Vec3; head_size: Vec3; arm_size: Vec3; torso_rel: CFrame; rest: Partial<Record<R6Part, CFrame>>;
  pivots: Partial<Record<R6Part, Vec3>>; half: Partial<Record<R6Part, Vec3>>; head_zone: { center: Vec3; size: Vec3 };
} {
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const rest: Partial<Record<R6Part, CFrame>> = {};
  for (const p of Object.keys(PLAYER_REST) as R6Part[]) if (p !== 'Torso') rest[p] = at(PLAYER_REST[p], I);
  const half = Object.fromEntries(Object.entries(PLAYER_SIZE).map(([p, s]) => [p, s.map((v) => v / 2)])) as unknown as Record<R6Part, Vec3>;
  // the head with its second layer (hair, a hood): half a pixel out on every side
  const hz = 9 * SKIN_PX;
  return {
    torso_size: PLAYER_SIZE.Torso, head_size: PLAYER_SIZE.Head, arm_size: PLAYER_SIZE['Right Arm'],
    torso_rel: at([0, PLAYER_TORSO_Y, 0], I), rest, pivots: { ...PLAYER_PIVOT }, half, head_zone: { center: [0, 0, 0], size: [hz, hz, hz] },
  };
}

// ---------------------------------------------------------------- the skin

export type BoxFace = 'top' | 'bottom' | 'right' | 'front' | 'left' | 'back';
export const BOX_FACES: readonly BoxFace[] = ['top', 'bottom', 'right', 'front', 'left', 'back'];

/** Top left corner of each part's island on the skin: the base layer and the second layer over it. */
export const SKIN_ORIGIN: Record<R6Part, { base: [number, number]; over: [number, number] }> = {
  Head: { base: [0, 0], over: [32, 0] },
  Torso: { base: [16, 16], over: [16, 32] },
  'Right Arm': { base: [40, 16], over: [40, 32] },
  'Left Arm': { base: [32, 48], over: [48, 48] },
  'Right Leg': { base: [0, 16], over: [0, 32] },
  'Left Leg': { base: [16, 48], over: [0, 48] },
};

/** Rectangle [x, y, w, h] in pixels of one face of a box of `size` (width, height, depth) unwrapped from the corner
 *  `origin` of a picture, as the game unwraps a body part: the top and the bottom in a row above the four sides
 *  ("right" is the actor's right side). The whole island is 2 * (depth + width) wide and depth + height tall. */
export function boxRect(size: readonly number[], origin: readonly number[], face: BoxFace): [number, number, number, number] {
  const [w, h, d] = size, [u, v] = origin;
  switch (face) {
    case 'top': return [u + d, v, w, d];
    case 'bottom': return [u + d + w, v, w, d];
    case 'right': return [u, v + d, d, h];
    case 'front': return [u + d, v + d, w, h];
    case 'left': return [u + d + w, v + d, d, h];
    default: return [u + d + w + d, v + d, w, h];
  }
}

/** Rectangle [x, y, w, h] in skin pixels of one face of a part. */
export function skinRect(part: R6Part, face: BoxFace, layer: 'base' | 'over' = 'base'): [number, number, number, number] {
  return boxRect(PLAYER_PX[part], SKIN_ORIGIN[part][layer], face);
}

export interface BoxMesh { positions: number[]; normals: number[]; uvs: number[]; indices: number[] }

/** A box of a part in studs, centred, grown by `inflate` pixels on every side, with the skin's rectangles on its
 *  faces. UVs have v down (0 the top row of the skin), as the skin is drawn. The actor looks to -Z, its right is +X. */
export function skinBox(part: R6Part, layer: 'base' | 'over' = 'base', inflate = 0): BoxMesh {
  return uvBox(PLAYER_PX[part], SKIN_ORIGIN[part][layer], [SKIN_SIZE, SKIN_SIZE], inflate);
}

/** One half of an arm or a leg of a body with elbows and knees (ADR 0012): the part of the limb's box above ("upper")
 *  or below ("lower") its middle, in the limb's own frame (the elbow or the knee is its origin), with the same pixels
 *  of the skin on its sides as the whole box has there. The cut end carries the picture of the limb's top (a sleeve
 *  stays a sleeve at the elbow); the second layer has no cut end. Two halves with a straight joint are the limb's box. */
export function skinHalfBox(part: 'Right Arm' | 'Left Arm' | 'Right Leg' | 'Left Leg', half: 'upper' | 'lower', layer: 'base' | 'over' = 'base', inflate = 0): BoxMesh {
  const size = PLAYER_PX[part], origin = SKIN_ORIGIN[part][layer];
  const [w, h, d] = size;
  const hx = (w / 2 + inflate) * SKIN_PX, hz = (d / 2 + inflate) * SKIN_PX;
  const y1 = half === 'upper' ? (h / 2 + inflate) * SKIN_PX : 0, y0 = half === 'upper' ? 0 : -(h / 2 + inflate) * SKIN_PX;
  const out: BoxMesh = { positions: [], normals: [], uvs: [], indices: [] };
  const faces: Record<BoxFace, { n: Vec3; c: Vec3[] }> = {
    front: { n: [0, 0, -1], c: [[hx, y1, -hz], [-hx, y1, -hz], [-hx, y0, -hz], [hx, y0, -hz]] },
    back: { n: [0, 0, 1], c: [[-hx, y1, hz], [hx, y1, hz], [hx, y0, hz], [-hx, y0, hz]] },
    right: { n: [1, 0, 0], c: [[hx, y1, hz], [hx, y1, -hz], [hx, y0, -hz], [hx, y0, hz]] },
    left: { n: [-1, 0, 0], c: [[-hx, y1, -hz], [-hx, y1, hz], [-hx, y0, hz], [-hx, y0, -hz]] },
    top: { n: [0, 1, 0], c: [[hx, y1, hz], [-hx, y1, hz], [-hx, y1, -hz], [hx, y1, -hz]] },
    bottom: { n: [0, -1, 0], c: [[hx, y0, -hz], [-hx, y0, -hz], [-hx, y0, hz], [hx, y0, hz]] },
  };
  for (const f of BOX_FACES) {
    const cut = (half === 'upper' && f === 'bottom') || (half === 'lower' && f === 'top');
    if (cut && layer === 'over') continue;
    let [x, y, rw, rh] = boxRect(size, origin, cut ? 'top' : f);
    if (f !== 'top' && f !== 'bottom') { rh /= 2; if (half === 'lower') y += rh; }
    const u0 = x / SKIN_SIZE, v0 = y / SKIN_SIZE, u1 = (x + rw) / SKIN_SIZE, v1 = (y + rh) / SKIN_SIZE;
    const base = out.positions.length / 3;
    const { n, c } = faces[f];
    for (const q of c) { out.positions.push(q[0], q[1], q[2]); out.normals.push(n[0], n[1], n[2]); }
    out.uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    out.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  return out;
}

/** A box a body wears beside its six parts, with its own picture (the island of boxRect from the corner). */
export function extraBox(size: readonly number[]): BoxMesh {
  return uvBox(size, [0, 0], [2 * (size[2] + size[0]), size[2] + size[1]], 0);
}

/** A centred box of `size` pixels in studs with the island at `origin` of a picture of `tex` pixels on its faces. */
export function uvBox(size: readonly number[], origin: readonly number[], tex: readonly number[], inflate = 0): BoxMesh {
  const [w, h, d] = size;
  const hx = (w / 2 + inflate) * SKIN_PX, hy = (h / 2 + inflate) * SKIN_PX, hz = (d / 2 + inflate) * SKIN_PX;
  const out: BoxMesh = { positions: [], normals: [], uvs: [], indices: [] };
  // each face: its four corners (top left, top right, bottom right, bottom left as the viewer in front of it sees them)
  const faces: Record<BoxFace, { n: Vec3; c: Vec3[] }> = {
    front: { n: [0, 0, -1], c: [[hx, hy, -hz], [-hx, hy, -hz], [-hx, -hy, -hz], [hx, -hy, -hz]] },
    back: { n: [0, 0, 1], c: [[-hx, hy, hz], [hx, hy, hz], [hx, -hy, hz], [-hx, -hy, hz]] },
    right: { n: [1, 0, 0], c: [[hx, hy, hz], [hx, hy, -hz], [hx, -hy, -hz], [hx, -hy, hz]] },
    left: { n: [-1, 0, 0], c: [[-hx, hy, -hz], [-hx, hy, hz], [-hx, -hy, hz], [-hx, -hy, -hz]] },
    top: { n: [0, 1, 0], c: [[hx, hy, hz], [-hx, hy, hz], [-hx, hy, -hz], [hx, hy, -hz]] },
    bottom: { n: [0, -1, 0], c: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, -hy, hz], [hx, -hy, hz]] },
  };
  for (const f of BOX_FACES) {
    const [x, y, rw, rh] = boxRect(size, origin, f);
    const u0 = x / tex[0], v0 = y / tex[1], u1 = (x + rw) / tex[0], v1 = (y + rh) / tex[1];
    const base = out.positions.length / 3;
    const { n, c } = faces[f];
    for (const p of c) { out.positions.push(p[0], p[1], p[2]); out.normals.push(n[0], n[1], n[2]); }
    out.uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    out.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  return out;
}

/** The face of the head: a plane just in front of the head's front, the whole face picture on it (v down). */
export function facePlane(lift = 0.012): BoxMesh {
  const h = 4 * SKIN_PX, z = -(4 * SKIN_PX + lift);
  return {
    positions: [h, h, z, -h, h, z, -h, -h, z, h, -h, z], normals: [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1], indices: [0, 2, 1, 0, 3, 2],
  };
}
