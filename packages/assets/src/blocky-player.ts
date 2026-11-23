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

/** The two bodies of the game: arms four pixels wide ("wide", the classic player) or three ("slim"). A skin drawn for
 *  slim arms has the arms' pictures three pixels wide at the same corners of the skin; on a wide body its sleeves are
 *  shifted and the columns it leaves clear show as black bars. */
export type BodyModel = 'wide' | 'slim';

/** Box sizes of a body in skin pixels. */
export function playerPx(model: BodyModel = 'wide'): Record<R6Part, Vec3> {
  if (model === 'wide') return PLAYER_PX;
  return { ...PLAYER_PX, 'Left Arm': [3, 12, 4], 'Right Arm': [3, 12, 4] };
}
/** Part sizes of a body in studs at scale 1. */
export function playerSize(model: BodyModel = 'wide'): Record<R6Part, Vec3> {
  if (model === 'wide') return PLAYER_SIZE;
  return Object.fromEntries(Object.entries(playerPx(model)).map(([p, s]) => [p, s.map((v) => v * SKIN_PX)])) as unknown as Record<R6Part, Vec3>;
}
/** Where the limbs of a body rest. A slim arm keeps its inner side at the torso and hangs half a pixel lower, as in the
 *  game (its shoulder turns 2.5 pixels under the top of the body, a wide one 2). */
export function playerRest(model: BodyModel = 'wide'): Record<R6Part, Vec3> {
  if (model === 'wide') return PLAYER_REST;
  return { ...PLAYER_REST, 'Right Arm': [5.5 * SKIN_PX, -0.5 * SKIN_PX, 0], 'Left Arm': [-5.5 * SKIN_PX, -0.5 * SKIN_PX, 0] };
}
/** The points the limbs of a body turn about. */
export function playerPivot(model: BodyModel = 'wide'): Record<Exclude<R6Part, 'Torso'>, Vec3> {
  if (model === 'wide') return PLAYER_PIVOT;
  return { ...PLAYER_PIVOT, 'Right Arm': [5.5 * SKIN_PX, 3.5 * SKIN_PX, 0], 'Left Arm': [-5.5 * SKIN_PX, 3.5 * SKIN_PX, 0] };
}

/** The torso centre over the ground point under the body. */
export const PLAYER_TORSO_Y = 18 * SKIN_PX;

const ROT_ROOT = [-1, 0, 0, 0, 0, 1, 0, 1, 0];
const ROT_R = [0, 0, 1, 0, 1, 0, -1, 0, 0];
const ROT_L = [0, 0, -1, 0, 1, 0, 1, 0, 0];
const at = (p: Vec3, r: number[]): CFrame => [p[0], p[1], p[2], r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]] as CFrame;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Motor6D offsets of the body (C0 in the torso, C1 in the limb), for a renderer or a Studio rig that poses by joints. */
export function playerMotors(model: BodyModel = 'wide'): Record<R6Joint, { c0: CFrame; c1: CFrame }> {
  const pivot = playerPivot(model), rest = playerRest(model);
  const m = (p: Exclude<R6Part, 'Torso'>, r: number[]) => ({ c0: at(pivot[p], r), c1: at(sub(pivot[p], rest[p]), r) });
  return {
    Root: { c0: at([0, 0, 0], ROT_ROOT), c1: at([0, 0, 0], ROT_ROOT) },
    Neck: m('Head', ROT_ROOT),
    'Right Shoulder': m('Right Arm', ROT_R), 'Left Shoulder': m('Left Arm', ROT_L),
    'Right Hip': m('Right Leg', ROT_R), 'Left Hip': m('Left Leg', ROT_L),
  };
}

/** The body metrics the core poses an actor with (core RigMetrics, with the pivots of this body). */
export function playerRigMetrics(model: BodyModel = 'wide'): {
  torso_size: Vec3; head_size: Vec3; arm_size: Vec3; torso_rel: CFrame; rest: Partial<Record<R6Part, CFrame>>;
  pivots: Partial<Record<R6Part, Vec3>>; half: Partial<Record<R6Part, Vec3>>; head_zone: { center: Vec3; size: Vec3 };
} {
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const size = playerSize(model), restAt = playerRest(model);
  const rest: Partial<Record<R6Part, CFrame>> = {};
  for (const p of Object.keys(restAt) as R6Part[]) if (p !== 'Torso') rest[p] = at(restAt[p], I);
  const half = Object.fromEntries(Object.entries(size).map(([p, s]) => [p, s.map((v) => v / 2)])) as unknown as Record<R6Part, Vec3>;
  // the head with its second layer (hair, a hood): half a pixel out on every side
  const hz = 9 * SKIN_PX;
  return {
    torso_size: size.Torso, head_size: size.Head, arm_size: size['Right Arm'],
    torso_rel: at([0, PLAYER_TORSO_Y, 0], I), rest, pivots: { ...playerPivot(model) }, half, head_zone: { center: [0, 0, 0], size: [hz, hz, hz] },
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
export function skinRect(part: R6Part, face: BoxFace, layer: 'base' | 'over' = 'base', model: BodyModel = 'wide'): [number, number, number, number] {
  return boxRect(playerPx(model)[part], SKIN_ORIGIN[part][layer], face);
}

/** The body a skin is drawn for. A skin for slim arms leaves clear the two columns a wide arm's island takes to the
 *  right of a slim one (x 54-55 beside the right arm's back, rows 20-31); a skin for wide arms has the arm's back
 *  there. A skin with nothing drawn on the front of that arm says nothing: wide. */
export function skinModel(skin: { width: number; height: number; data: Uint8Array }): BodyModel {
  if (skin.width !== SKIN_SIZE || skin.height !== SKIN_SIZE) return 'wide';
  const alpha = (x: number, y: number) => skin.data[(y * skin.width + x) * 4 + 3];
  let drawn = 0;
  for (let y = 20; y < 32; y++) for (let x = 44; x < 47; x++) if (alpha(x, y) > 127) drawn++;
  if (!drawn) return 'wide';
  for (let y = 20; y < 32; y++) for (let x = 54; x < 56; x++) if (alpha(x, y) > 127) return 'wide';
  return 'slim';
}

export interface BoxMesh { positions: number[]; normals: number[]; uvs: number[]; indices: number[] }

/** A box of a part in studs, centred, grown by `inflate` pixels on every side, with the skin's rectangles on its
 *  faces. UVs have v down (0 the top row of the skin), as the skin is drawn. The actor looks to -Z, its right is +X. */
export function skinBox(part: R6Part, layer: 'base' | 'over' = 'base', inflate = 0, model: BodyModel = 'wide'): BoxMesh {
  return uvBox(playerPx(model)[part], SKIN_ORIGIN[part][layer], [SKIN_SIZE, SKIN_SIZE], inflate);
}

/** One half of an arm or a leg of a body with elbows and knees (ADR 0012): the part of the limb's box above ("upper")
 *  or below ("lower") its middle, in the limb's own frame (the elbow or the knee is its origin), with the same pixels
 *  of the skin on its sides as the whole box has there. The cut end carries the picture of the limb's top (a sleeve
 *  stays a sleeve at the elbow); the second layer has no cut end. Two halves with a straight joint are the limb's box. */
export function skinHalfBox(part: 'Right Arm' | 'Left Arm' | 'Right Leg' | 'Left Leg', half: 'upper' | 'lower', layer: 'base' | 'over' = 'base', inflate = 0, model: BodyModel = 'wide'): BoxMesh {
  const size = playerPx(model)[part], origin = SKIN_ORIGIN[part][layer];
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
// ---------------------------------------------------------------- a second layer with thickness

/** The second layer of a part as blocks (the reference cartoons made from skins draw a hood and a fringe so: each
 *  drawn pixel of the layer stands on the part as a block, a hood has a rim and casts a shade on the face). A cell of
 *  the shell round a part: its place in the lattice of the part's pixels (x from the actor's left to its right, y up,
 *  z from its front to its back; -1 and the part's size are the shell's layers) and the pixel of the skin it takes. */
export interface ShellCell { x: number; y: number; z: number; u: number; v: number }

/** The cells of a part's second layer on a skin: a cell on a face for each pixel drawn there, a cell on an edge where
 *  both faces beside it are drawn (so a hood over the top and the sides is one shell, not three plates), a cell on a
 *  corner where its three edges are. An edge takes the pixel of its side face, a top or a bottom only between them. */
export function skinShellCells(skin: { width: number; height: number; data: Uint8Array }, part: R6Part, model: BodyModel = 'wide'): ShellCell[] {
  const [w, h, d] = playerPx(model)[part];
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const cells = new Map<string, ShellCell>();
  const drawn = (u: number, v: number) => u >= 0 && v >= 0 && u < skin.width && v < skin.height && skin.data[(v * skin.width + u) * 4 + 3] > 127;
  // the faces in the order an edge takes its pixel by: the sides first
  const faces: [BoxFace, (i: number, j: number) => [number, number, number]][] = [
    ['right', (i, j) => [w, h - 1 - j, d - 1 - i]], ['left', (i, j) => [-1, h - 1 - j, i]],
    ['front', (i, j) => [w - 1 - i, h - 1 - j, -1]], ['back', (i, j) => [i, h - 1 - j, d]],
    ['top', (i, j) => [w - 1 - i, h, d - 1 - j]], ['bottom', (i, j) => [w - 1 - i, -1, j]],
  ];
  for (const [face, at] of faces) {
    const [x0, y0, fw, fh] = skinRect(part, face, 'over', model);
    for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) if (drawn(x0 + i, y0 + j)) { const [x, y, z] = at(i, j); cells.set(key(x, y, z), { x, y, z, u: x0 + i, v: y0 + j }); }
  }
  const lim = [w, h, d], outer = (c: number[]) => c.filter((v, a) => v === -1 || v === lim[a]).length;
  // edges, then corners: a cell with two (three) coordinates in the shell, filled when every cell one step inward is
  for (const rank of [2, 3]) {
    const add: ShellCell[] = [];
    for (let x = -1; x <= w; x++) for (let y = -1; y <= h; y++) for (let z = -1; z <= d; z++) {
      const c = [x, y, z];
      if (outer(c) !== rank) continue;
      const axes = [0, 1, 2].filter((a) => c[a] === -1 || c[a] === lim[a]);
      const inward = axes.map((a) => { const n = [...c]; n[a] += c[a] === -1 ? 1 : -1; return cells.get(key(n[0], n[1], n[2])); });
      if (!inward.every(Boolean)) continue;
      // an edge between a side and the top takes the side's pixel, one between two sides the right or the left one's (a
      // step inward along an axis lands on the face of the other axis); a corner takes its upright edge's
      const src = inward[rank === 3 ? 1 : axes[0] === 0 ? 1 : 0]!;
      add.push({ x, y, z, u: src.u, v: src.v });
    }
    for (const c of add) cells.set(key(c.x, c.y, c.z), c);
  }
  return [...cells.values()].sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z);
}

/** The mesh of a shell: every cell a block `thick` pixels deep on the part's surface, the faces between two cells and
 *  the faces against the part itself left out, each face the cell's own pixel of the skin (UVs with v down). */
export function shellMesh(cells: readonly ShellCell[], part: R6Part, thick = 1, model: BodyModel = 'wide'): BoxMesh {
  const [w, h, d] = playerPx(model)[part], lim = [w, h, d];
  const has = new Set(cells.map((c) => `${c.x},${c.y},${c.z}`));
  // the planes of the lattice along an axis of `n` pixels: the shell's outer side, the part's pixels, the other outer side
  const plane = (k: number, n: number) => (k <= -1 ? -n / 2 - thick : k >= n + 1 ? n / 2 + thick : -n / 2 + k) * SKIN_PX;
  const out: BoxMesh = { positions: [], normals: [], uvs: [], indices: [] };
  const inside = (c: number[]) => c.every((v, a) => v >= 0 && v < lim[a]);
  const e = 0.1;
  for (const c of cells) {
    const x0 = plane(c.x, w), x1 = plane(c.x + 1, w), y0 = plane(c.y, h), y1 = plane(c.y + 1, h), z0 = plane(c.z, d), z1 = plane(c.z + 1, d);
    const sides: [number[], Vec3, Vec3[]][] = [
      [[0, 0, -1], [0, 0, -1], [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]]],
      [[0, 0, 1], [0, 0, 1], [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]]],
      [[1, 0, 0], [1, 0, 0], [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]]],
      [[-1, 0, 0], [-1, 0, 0], [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]]],
      [[0, 1, 0], [0, 1, 0], [[x1, y1, z1], [x0, y1, z1], [x0, y1, z0], [x1, y1, z0]]],
      [[0, -1, 0], [0, -1, 0], [[x1, y0, z0], [x0, y0, z0], [x0, y0, z1], [x1, y0, z1]]],
    ];
    for (const [step, n, quad] of sides) {
      const nb = [c.x + step[0], c.y + step[1], c.z + step[2]];
      if (inside(nb) || has.has(`${nb[0]},${nb[1]},${nb[2]}`)) continue;
      const base = out.positions.length / 3;
      for (const q of quad) { out.positions.push(q[0], q[1], q[2]); out.normals.push(n[0], n[1], n[2]); }
      const u0 = (c.u + e) / SKIN_SIZE, v0 = (c.v + e) / SKIN_SIZE, u1 = (c.u + 1 - e) / SKIN_SIZE, v1 = (c.v + 1 - e) / SKIN_SIZE;
      out.uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
      out.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  return out;
}
