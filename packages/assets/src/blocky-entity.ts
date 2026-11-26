// Creatures of the game as the game itself models them (ADR 0012, decision 52): parts made of cubes in the game's own
// numbers, every cube unwrapped on the creature's texture exactly as the game unwraps it, the parts posed by the game's
// keyframe animations. A creature becomes a prop of a library: one mesh per frame of its motion, its picture the
// texture of the user's own copy of the game (textures/entity). Pure: numbers in, vertices out.
//
// The numbers of a model are those of the game's code (a model's layer definition and its animations are compiled into
// the game's archive, there is no data file for them): here they are written down from the classes of the game 1.21.10
// (BatModel.createBodyLayer, BatAnimation), read with javap from the game's own runtime. In the game's model space
// a pixel is a unit, y points down, the creature looks to -z and y = 24 is the ground under it; the game draws it
// turned over x and y (scale -1, -1, 1), so in the engine's axes (x to the creature's right... seen from its front the
// viewer's left, y up, the front to -z) a point (x, y, z) of the model is (-x, -y, z).

import type { Vec3 } from './contract.ts';

/** A cube of a part: its corner and size in pixels in the part's frame (the game's addBox), and the corner of its
 *  island on the texture (texOffs). A size of 0 on an axis is a plane (a wing, an ear): only its two wide faces. */
export interface EntityCube {
  tex: [number, number]; from: Vec3; size: Vec3;
  /** the game's CubeDeformation: the cube grown by so many pixels on every side, its island on the texture the same */
  inflate?: number;
  /** the game's mirror(): the picture of every face turned over left to right, the two sides change places */
  mirror?: boolean;
}
/** A part: its cubes, where its pivot stands in its parent's frame (PartPose.offset) and the parts that hang on it. */
export interface EntityPart {
  name: string; cubes: EntityCube[]; offset: Vec3; children?: EntityPart[];
  /** the part's own turn in degrees (PartPose.offsetAndRotation, there in radians): a pose turns it further */
  rot?: Vec3;
}
/** A model: the stem of its texture under textures/entity, the texture's size, the parts on the root. */
export interface EntityModel {
  id: string; texture: string; size: [number, number]; parts: EntityPart[];
  /** pictures of the game laid over the texture in this order (the clothes of a villager's biome and profession) */
  layers?: string[];
  /** what the engine paints over them: a thing the game does not have (a hat of a seller), drawn by code into a free
   *  part of the texture its own cubes take; rows of an island of `at` by the letters of `palette` */
  paint?: { at: [number, number]; rows: string[]; palette: Record<string, [number, number, number]> };
}

/** The bat of the game 1.21.10 (BatModel.createBodyLayer, 32x32 texture): a body 3x5x2 and a head 4x3x2 on the same
 *  pivot, two ears (planes) on the head, on each side of the body a wing of two planes (2x7 at the body, a tip 6x8 on
 *  it), feet (a plane 3x2) under the body. */
export const BAT_MODEL: EntityModel = {
  id: 'bat', texture: 'bat', size: [32, 32],
  parts: [
    { name: 'body', offset: [0, 17, 0], cubes: [{ tex: [0, 0], from: [-1.5, 0, -1], size: [3, 5, 2] }], children: [
      { name: 'right_wing', offset: [-1.5, 0, 0], cubes: [{ tex: [12, 0], from: [-2, -2, 0], size: [2, 7, 0] }], children: [
        { name: 'right_wing_tip', offset: [-2, 0, 0], cubes: [{ tex: [16, 0], from: [-6, -2, 0], size: [6, 8, 0] }] },
      ] },
      { name: 'left_wing', offset: [1.5, 0, 0], cubes: [{ tex: [12, 7], from: [0, -2, 0], size: [2, 7, 0] }], children: [
        { name: 'left_wing_tip', offset: [2, 0, 0], cubes: [{ tex: [16, 8], from: [0, -2, 0], size: [6, 8, 0] }] },
      ] },
      { name: 'feet', offset: [0, 5, 0], cubes: [{ tex: [16, 16], from: [-1.5, 0, 0], size: [3, 2, 0] }] },
    ] },
    { name: 'head', offset: [0, 17, 0], cubes: [{ tex: [0, 7], from: [-2, -3, -1], size: [4, 3, 2] }], children: [
      { name: 'right_ear', offset: [-1.5, -2, 0], cubes: [{ tex: [1, 15], from: [-2.5, -4, 0], size: [3, 5, 0] }] },
      { name: 'left_ear', offset: [1.1, -3, 0], cubes: [{ tex: [8, 15], from: [-0.1, -3, 0], size: [3, 5, 0] }] },
    ] },
  ],
};

/** The villager of the game (VillagerModel.createBodyModel, 64x64 texture): a head 8x10x8 with a nose 2x4x2 and a hat
 *  layer over it (the clothes of a biome on the head), a body 8x12x6 under a robe 8x20x6 grown by half a pixel, the arms
 *  crossed in front (two 4x8x4 and a bar 8x4x4 between them, turned 0.75 radians down from a pivot over the chest),
 *  legs 4x12x4. The game paints it with villager.png and lays the biome's clothes over it (type/plains.png). */
const VILLAGER_PARTS: EntityPart[] = [
  { name: 'head', offset: [0, 0, 0], cubes: [{ tex: [0, 0], from: [-4, -10, -4], size: [8, 10, 8] }], children: [
    { name: 'hat', offset: [0, 0, 0], cubes: [{ tex: [32, 0], from: [-4, -10, -4], size: [8, 10, 8], inflate: 0.51 }] },
    { name: 'nose', offset: [0, -2, 0], cubes: [{ tex: [24, 0], from: [-1, -1, -6], size: [2, 4, 2] }] },
  ] },
  { name: 'body', offset: [0, 0, 0], cubes: [{ tex: [16, 20], from: [-4, 0, -3], size: [8, 12, 6] }], children: [
    { name: 'jacket', offset: [0, 0, 0], cubes: [{ tex: [0, 38], from: [-4, 0, -3], size: [8, 20, 6], inflate: 0.5 }] },
  ] },
  { name: 'arms', offset: [0, 3, -1], rot: [(-0.75 * 180) / Math.PI, 0, 0], cubes: [
    { tex: [44, 22], from: [-8, -2, -2], size: [4, 8, 4] }, { tex: [44, 22], from: [4, -2, -2], size: [4, 8, 4], mirror: true }, { tex: [40, 38], from: [-4, 2, -2], size: [8, 4, 4] },
  ] },
  { name: 'right_leg', offset: [-2, 12, 0], cubes: [{ tex: [0, 22], from: [-2, 0, -2], size: [4, 12, 4] }] },
  { name: 'left_leg', offset: [2, 12, 0], cubes: [{ tex: [0, 22], from: [-2, 0, -2], size: [4, 12, 4], mirror: true }] },
];
export const VILLAGER_MODEL: EntityModel = { id: 'villager', texture: 'villager/villager', size: [64, 64], layers: ['villager/type/plains'], parts: VILLAGER_PARTS };

/** The ice-cream seller of the reference (3:04-3:22): the villager with a cap of red, yellow and blue panels over a
 *  green brim, a cone on its front. The game has no such cap: its picture is painted into the free island of the
 *  hat's rim (texOffs 30, 47: the rim of the professions with a wide hat, which this model does not have). */
const CAP = { at: [30, 47] as [number, number], size: [8, 6, 8] as Vec3 };
export const SELLER_MODEL: EntityModel = {
  ...VILLAGER_MODEL, id: 'villager_seller',
  parts: VILLAGER_PARTS.map((p) => (p.name !== 'head' ? p : { ...p, children: [...(p.children ?? []), { name: 'cap', offset: [0, 0, 0], cubes: [{ tex: CAP.at, from: [-4, -15, -4], size: CAP.size, inflate: 0.6 }] }] })),
  paint: {
    at: CAP.at,
    // the island of a cube 8x6x8: the top and the bottom (8x8 each) in a row over the four sides (8 wide, 6 tall): a
    // front of orange with a cone of cream on it, sides of red and blue stripes, a green band at the bottom (3:08)
    rows: [
      '........RRBBRRBB........', '........RRBBRRBB........', '........RRBBRRBB........', '........RRBBRRBB........',
      '........RRBBRRBB........', '........RRBBRRBB........', '........RRBBRRBB........', '........RRBBRRBB........',
      'RRBBRRBBYYYWWYYYRRBBRRBBRRBBRRBB', 'RRBBRRBBYYWWWWYYRRBBRRBBRRBBRRBB', 'RRBBRRBBYYYCCYYYRRBBRRBBRRBBRRBB',
      'RRBBRRBBYYYCCYYYRRBBRRBBRRBBRRBB', 'RRBBRRBBYYYYCYYYRRBBRRBBRRBBRRBB', 'GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG',
    ],
    palette: { R: [216, 32, 32], Y: [246, 186, 40], B: [47, 127, 216], W: [250, 250, 240], C: [200, 140, 60], G: [60, 154, 44] },
  },
};

/** A key of an animation channel: its time in seconds and its value (degrees for a turn, pixels for a shift, both as
 *  the game's code writes them: degreeVec and posVec, a shift's y up). The game's bat uses linear keys only. */
export interface EntityKey { t: number; v: Vec3 }
export interface EntityAnimation { length: number; channels: { part: string; target: 'rot' | 'pos'; keys: EntityKey[] }[] }
const k = (t: number, x: number, y: number, z: number): EntityKey => ({ t, v: [x, y, z] });

/** The bat in flight (BatAnimation, the looping animation of half a second): the body leans forward 40 to 52.5
 *  degrees and bobs, the wings beat about the body's long axis (down fast in an eighth of a second, up slowly), the tips
 *  lag behind the wings, the feet swing. */
export const BAT_FLYING: EntityAnimation = {
  length: 0.5,
  channels: [
    { part: 'head', target: 'rot', keys: [k(0, 0, 0, 0), k(0.125, 20, 0, 0), k(0.5, 0, 0, 0)] },
    { part: 'head', target: 'pos', keys: [k(0, 0, 0, 0), k(0.125, 0, 2, 0), k(0.25, 0, 1, 0), k(0.375, 0, 0, 0), k(0.4583, 0, -1, 0), k(0.5, 0, 0, 0)] },
    { part: 'body', target: 'rot', keys: [k(0, 40, 0, 0), k(0.25, 52.5, 0, 0), k(0.5, 40, 0, 0)] },
    { part: 'body', target: 'pos', keys: [k(0, 0, 0, 0), k(0.125, 0, 2, 0), k(0.25, 0, 1, 0), k(0.375, 0, 0, 0), k(0.4583, 0, -1, 0), k(0.5, 0, 0, 0)] },
    { part: 'feet', target: 'rot', keys: [k(0, 10, 0, 0), k(0.125, -21.25, 0, 0), k(0.25, -12.5, 0, 0), k(0.5, 10, 0, 0)] },
    { part: 'right_wing', target: 'rot', keys: [k(0, 0, 85, 0), k(0.125, 0, -55, 0), k(0.25, 0, 50, 0), k(0.375, 0, 70, 0), k(0.5, 0, 85, 0)] },
    { part: 'right_wing_tip', target: 'rot', keys: [k(0, 0, 10.5, 0), k(0.0417, 0, 65.5, 0), k(0.2083, 0, -135, 0), k(0.5, 0, 10.5, 0)] },
    { part: 'left_wing', target: 'rot', keys: [k(0, 0, -85, 0), k(0.125, 0, 55, 0), k(0.25, 0, -50, 0), k(0.375, 0, -70, 0), k(0.5, 0, -85, 0)] },
    { part: 'left_wing_tip', target: 'rot', keys: [k(0, 0, -10.5, 0), k(0.0417, 0, -65.5, 0), k(0.2083, 0, 135, 0), k(0.5, 0, -10.5, 0)] },
  ],
};

/** The bat at rest (BatAnimation): it hangs upside down from a block over it, the wings wrapped round the body. */
export const BAT_RESTING: EntityAnimation = {
  length: 0.5,
  channels: [
    { part: 'head', target: 'rot', keys: [k(0, 180, 0, 0)] }, { part: 'head', target: 'pos', keys: [k(0, 0, 0.5, 0)] },
    { part: 'body', target: 'rot', keys: [k(0, 180, 0, 0)] }, { part: 'body', target: 'pos', keys: [k(0, 0, 0.5, 0)] },
    { part: 'feet', target: 'rot', keys: [k(0, 0, 0, 0)] },
    { part: 'right_wing', target: 'rot', keys: [k(0, 0, -10, 0)] }, { part: 'right_wing', target: 'pos', keys: [k(0, 0, 0, 1)] },
    { part: 'right_wing_tip', target: 'rot', keys: [k(0, 0, -120, 0)] },
    { part: 'left_wing', target: 'rot', keys: [k(0, 0, 10, 0)] }, { part: 'left_wing', target: 'pos', keys: [k(0, 0, 0, 1)] },
    { part: 'left_wing_tip', target: 'rot', keys: [k(0, 0, 120, 0)] },
  ],
};

/** A pose: per part a turn (degrees about x, y, z) and a shift (pixels, y up), as the animation adds them to the part. */
export type EntityPose = Record<string, { rot?: Vec3; pos?: Vec3 }>;

/** The pose of an animation at a time (looping over its length), linear between keys as the game's linear keys are. */
export function sampleAnimation(a: EntityAnimation, time: number): EntityPose {
  const t = ((time % a.length) + a.length) % a.length, out: EntityPose = {};
  for (const ch of a.channels) {
    const ks = ch.keys;
    let i = 0;
    while (i + 1 < ks.length && ks[i + 1].t <= t) i++;
    const j = Math.min(ks.length - 1, i + 1), f = j === i || ks[j].t === ks[i].t ? 0 : Math.max(0, Math.min(1, (t - ks[i].t) / (ks[j].t - ks[i].t)));
    const at = (n: number) => ks[i].v[n] + (ks[j].v[n] - ks[i].v[n]) * f, v: Vec3 = [at(0), at(1), at(2)];
    out[ch.part] = { ...out[ch.part], [ch.target]: v };
  }
  return out;
}

/** A frame of a creature as a prop: its pose, the point of the model that stands at the prop's place ('ground': the
 *  point under the creature the game moves, y = 24 of the model; 'top': the highest point over the creature's axis, a
 *  bat hangs from it) and what it is for. */
export interface EntityFrame { pose: EntityPose; origin: 'ground' | 'top'; use: string }
const fly = (t: number) => sampleAnimation(BAT_FLYING, t);
const flat: Vec3 = [0, 0, 0];

/** The frames of the bat. A beat of its wings in the game is half a second: up, going down, down (an eighth of a second
 *  after up), coming up again: up, mid, down, rise and back to up. `spread` is the bat with its wings open flat (the
 *  model's own wings in the lean of its flight), `hang` the bat asleep upside down. */
export const BAT_FRAMES: Record<string, EntityFrame> = {
  spread: { pose: { ...fly(0), right_wing: { rot: flat }, right_wing_tip: { rot: flat }, left_wing: { rot: flat }, left_wing_tip: { rot: flat } }, origin: 'ground', use: 'летит, крылья раскрыты' },
  up: { pose: fly(0), origin: 'ground', use: 'взмах: крылья вверху' },
  mid: { pose: fly(0.0625), origin: 'ground', use: 'взмах: крылья идут вниз' },
  down: { pose: fly(0.125), origin: 'ground', use: 'взмах: крылья внизу' },
  rise: { pose: fly(0.3125), origin: 'ground', use: 'взмах: крылья поднимаются' },
  hang: { pose: sampleAnimation(BAT_RESTING, 0), origin: 'top', use: 'спит вниз головой, висит на точке предмета' },
};

/** The frames of a villager: standing with its arms crossed, its head turned to a side or down (it looks at someone,
 *  it nods), a step of its walk (the game swings its legs 1.4 x 0.5 radians at most; a step a quarter of that). */
export const VILLAGER_FRAMES: Record<string, EntityFrame> = {
  stand: { pose: {}, origin: 'ground', use: 'стоит, руки скрещены' },
  look_left: { pose: { head: { rot: [0, 30, 0] } }, origin: 'ground', use: 'повернул голову влево' },
  look_right: { pose: { head: { rot: [0, -30, 0] } }, origin: 'ground', use: 'повернул голову вправо' },
  nod: { pose: { head: { rot: [18, 0, 0] } }, origin: 'ground', use: 'кивает, голова вниз' },
  step_a: { pose: { right_leg: { rot: [24, 0, 0] }, left_leg: { rot: [-24, 0, 0] } }, origin: 'ground', use: 'шаг: правая нога назад' },
  step_b: { pose: { right_leg: { rot: [-24, 0, 0] }, left_leg: { rot: [24, 0, 0] } }, origin: 'ground', use: 'шаг: правая нога вперёд' },
};

/** The creatures a library can make props of, with their frames. */
export const ENTITY_MODELS: Record<string, { model: EntityModel; frames: Record<string, EntityFrame> }> = {
  bat: { model: BAT_MODEL, frames: BAT_FRAMES },
  villager: { model: VILLAGER_MODEL, frames: VILLAGER_FRAMES },
  villager_seller: { model: SELLER_MODEL, frames: VILLAGER_FRAMES },
};

/** Is a prop of this name a creature of the game (its name is a model's or begins with it and "_")? The rule "mob" of
 *  the standard asks such props to be the game's model, not blocks. */
export const isMobKind = (kind: string): boolean => Object.keys(ENTITY_MODELS).some((m) => kind === m || kind.startsWith(`${m}_`));
/** the model of the game a kind of prop is drawn from (`crab_walk1` of `crab`; the longest name that fits), or none */
export const mobModelOf = (kind: string): string | undefined => Object.keys(ENTITY_MODELS).filter((m) => kind === m || kind.startsWith(`${m}_`)).sort((p, q) => q.length - p.length)[0];

/** The mesh of a posed model, in the format of a library mesh (v of the uvs down), with one quad per face: positions in
 *  studs (`scale` studs a pixel of the model) around the frame's origin, the game's faces wound to the outside. */
export interface EntityMesh { positions: number[]; normals: number[]; uvs: number[]; colors: number[]; indices: number[]; quads: number }

type M = number[]; // a 3x4 matrix, rows: [r00 r01 r02 tx, r10 r11 r12 ty, r20 r21 r22 tz]
const mul = (a: M, b: M): M => {
  const o: M = new Array(12).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c];
    o[r * 4 + 3] = a[r * 4] * b[3] + a[r * 4 + 1] * b[7] + a[r * 4 + 2] * b[11] + a[r * 4 + 3];
  }
  return o;
};
/** the part's frame as the game builds it: translate to the pivot, then rotationZYX (z of y of x) */
function partMatrix(offset: Vec3, rot: Vec3): M {
  const [x, y, z] = rot.map((d) => (d * Math.PI) / 180);
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  const Rx: M = [1, 0, 0, 0, 0, cx, -sx, 0, 0, sx, cx, 0], Ry: M = [cy, 0, sy, 0, 0, 1, 0, 0, -sy, 0, cy, 0], Rz: M = [cz, -sz, 0, 0, sz, cz, 0, 0, 0, 0, 1, 0];
  return mul([1, 0, 0, offset[0], 0, 1, 0, offset[1], 0, 0, 1, offset[2]], mul(Rz, mul(Ry, Rx)));
}
const apply = (m: M, p: Vec3): Vec3 => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]];
const turn = (m: M, p: Vec3): Vec3 => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[4] * p[0] + m[5] * p[1] + m[6] * p[2], m[8] * p[0] + m[9] * p[1] + m[10] * p[2]];

/** The six faces of a cube as the game's ModelPart.Cube makes them: the corners (by number: bit 0 x, bit 1 y, bit 2 z
 *  of the far side) in the game's order, the normal in the model, and the texture's rectangle [u1, v1, u2, v2] from the
 *  island's corner (w, h, d the cube's size). The game maps the corners to (u2, v1), (u1, v1), (u1, v2), (u2, v2). */
const CUBE_FACES: { corners: number[]; n: Vec3; uv: (w: number, h: number, d: number) => [number, number, number, number] }[] = [
  { corners: [0b101, 0b100, 0b000, 0b001], n: [0, -1, 0], uv: (w, h, d) => [d, 0, d + w, d] }, // DOWN of the model: the top
  { corners: [0b011, 0b010, 0b110, 0b111], n: [0, 1, 0], uv: (w, h, d) => [d + w, d, d + 2 * w, 0] }, // UP: the bottom
  { corners: [0b000, 0b100, 0b110, 0b010], n: [-1, 0, 0], uv: (w, h, d) => [0, d, d, d + h] }, // WEST
  { corners: [0b001, 0b000, 0b010, 0b011], n: [0, 0, -1], uv: (w, h, d) => [d, d, d + w, d + h] }, // NORTH: the front
  { corners: [0b101, 0b001, 0b011, 0b111], n: [1, 0, 0], uv: (w, h, d) => [d + w, d, 2 * d + w, d + h] }, // EAST
  { corners: [0b100, 0b101, 0b111, 0b110], n: [0, 0, 1], uv: (w, h, d) => [2 * d + w, d, 2 * d + 2 * w, d + h] }, // SOUTH: the back
];

/** The mesh of a model in a pose. `scale`: studs per pixel of the model; `origin`: the frame's point at the mesh's zero
 *  ('ground' the model's y = 24 under its axis, 'top' the highest point of the posed model over its axis). */
export function entityMesh(model: EntityModel, pose: EntityPose, o: { scale: number; origin: 'ground' | 'top' }): EntityMesh {
  // every face of every cube in the model's space
  const quads: { c: Vec3[]; n: Vec3; uv: [number, number, number, number] }[] = [];
  const walk = (parts: EntityPart[], parent: M) => {
    for (const p of parts) {
      const a = pose[p.name] ?? {}, pos = a.pos ?? [0, 0, 0];
      // a shift is the game's posVec: its y is up, the model's y down
      const own = p.rot ?? [0, 0, 0], more = a.rot ?? [0, 0, 0];
      const m = mul(parent, partMatrix([p.offset[0] + pos[0], p.offset[1] - pos[1], p.offset[2] + pos[2]], [own[0] + more[0], own[1] + more[1], own[2] + more[2]]));
      for (const cube of p.cubes) {
        const [w, h, d] = cube.size, g = cube.inflate ?? 0;
        const [x0, y0, z0] = [cube.from[0] - g, cube.from[1] - g, cube.from[2] - g], [W, H, D] = [w + 2 * g, h + 2 * g, d + 2 * g];
        for (const f0 of CUBE_FACES) {
          // a mirrored cube: the sides change their pictures and every picture is turned over left to right
          const f = !cube.mirror ? f0 : f0.n[0] ? { ...f0, uv: CUBE_FACES[f0.n[0] < 0 ? 4 : 2].uv } : f0;
          const flipU = !!cube.mirror;
          // a plane has no faces along its zero side (the game makes them with no area)
          if ((f.n[0] && (h === 0 || d === 0)) || (f.n[1] && (w === 0 || d === 0)) || (f.n[2] && (w === 0 || h === 0))) continue;
          const c = f.corners.map((b) => apply(m, [x0 + (b & 1 ? W : 0), y0 + (b & 2 ? H : 0), z0 + (b & 4 ? D : 0)]));
          const [u1, v1, u2, v2] = f.uv(w, h, d);
          quads.push({ c, n: turn(m, f.n), uv: flipU ? [cube.tex[0] + u2, cube.tex[1] + v1, cube.tex[0] + u1, cube.tex[1] + v2] : [cube.tex[0] + u1, cube.tex[1] + v1, cube.tex[0] + u2, cube.tex[1] + v2] });
        }
      }
      if (p.children) walk(p.children, m);
    }
  };
  walk(model.parts, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  // the origin in the model's space: under the axis on the ground, or at the highest point over the axis
  let oy = 24;
  if (o.origin === 'top') oy = Math.min(...quads.flatMap((q) => q.c.map((p) => p[1])));
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
  const out: EntityMesh = { positions: [], normals: [], uvs: [], colors: [], indices: [], quads: 0 };
  const [tw, th] = model.size;
  for (const q of quads) {
    const base = out.positions.length / 3;
    // the game's corners take (u2, v1), (u1, v1), (u1, v2), (u2, v2) of the face's rectangle
    const [u1, v1, u2, v2] = q.uv, uv = [[u2, v1], [u1, v1], [u1, v2], [u2, v2]];
    q.c.forEach((p, i) => {
      out.positions.push(r6(-p[0] * o.scale), r6(-(p[1] - oy) * o.scale), r6(p[2] * o.scale));
      out.normals.push(r6(-q.n[0]), r6(-q.n[1]), r6(q.n[2]));
      out.uvs.push(uv[i][0] / tw, uv[i][1] / th);
      out.colors.push(1, 1, 1);
    });
    // the game's corners go round counter-clockwise seen from outside; turning x and y over keeps that
    out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    out.quads++;
  }
  return out;
}
