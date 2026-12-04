// Creatures of the game as the game itself models them (ADR 0012, decision 52): parts made of cubes in the game's own
// numbers, every cube unwrapped on the creature's texture exactly as the game unwraps it, the parts posed by the game's
// keyframe animations. A creature becomes a prop of a library: one mesh per frame of its motion, its picture the
// texture of the user's own copy of the game (textures/entity). Pure: numbers in, vertices out.
//
// The numbers of a model are those of the game's code (a model's layer definition and its animations are compiled into
// the game's archive, there is no data file for them): here they are written down from the classes of the game 1.21.10
// (BatModel.createBodyLayer, BatAnimation) and 26.3 (the wolf, the chicken: their layer definitions built by the
// game's own code and printed part by part, their setupAnim read with javap), from the game's own runtime. In the game's model space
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
export interface EntityFrame {
  pose: EntityPose; origin: 'ground' | 'top'; use: string;
  /** the picture of this frame in place of the model's (the game's own other texture of the creature: a wolf's angry
   *  eyes); a model with layers or paint keeps its own */
  texture?: string;
  /** what the game's renderer does to the whole creature before its model (setupRotations: a panda sits up, lies on its
   *  back, rolls), in the renderer's space (blocks, y up, the point on the ground under the creature at zero), in the
   *  order the game calls them: `move` a translate, `rotX` a turn about x in degrees */
  root?: ({ move: Vec3 } | { rotX: number })[];
  /** the lowest point of the posed creature put on the ground (a roll, a panda up on its hind legs) */
  settle?: boolean;
}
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

const deg = (r: number) => (r * 180) / Math.PI;

/** The wolf of the game 26.3 (AdultWolfModel.createBodyLayer, 64x32 texture): a head 6x6x4 with two ears 2x2x1 and a
 *  snout 3x3x4 (on a pivot `real_head` the game rolls when the wolf begs), a body 6x9x6 and a mane 8x6x7 both lying
 *  (turned a quarter about x), four legs 2x8x2 (the right ones mirrored), a tail 2x8x2 hanging back at 0.628 radians
 *  from a pivot `tail` (its `real_tail` the game rolls when the wolf shakes). */
const WOLF_PARTS: EntityPart[] = [
  { name: 'head', offset: [-1, 13.5, -7], cubes: [], children: [
    { name: 'real_head', offset: [0, 0, 0], cubes: [
      { tex: [0, 0], from: [-2, -3, -2], size: [6, 6, 4] }, { tex: [16, 14], from: [-2, -5, 0], size: [2, 2, 1] },
      { tex: [16, 14], from: [2, -5, 0], size: [2, 2, 1] }, { tex: [0, 10], from: [-0.5, -0.001, -5], size: [3, 3, 4] },
    ] },
  ] },
  { name: 'body', offset: [0, 14, 2], rot: [90, 0, 0], cubes: [{ tex: [18, 14], from: [-3, -2, -3], size: [6, 9, 6] }] },
  { name: 'upper_body', offset: [-1, 14, -3], rot: [90, 0, 0], cubes: [{ tex: [21, 0], from: [-3, -3, -3], size: [8, 6, 7] }] },
  { name: 'right_hind_leg', offset: [-2.5, 16, 7], cubes: [{ tex: [0, 18], from: [0, 0, -1], size: [2, 8, 2], mirror: true }] },
  { name: 'left_hind_leg', offset: [0.5, 16, 7], cubes: [{ tex: [0, 18], from: [0, 0, -1], size: [2, 8, 2] }] },
  { name: 'right_front_leg', offset: [-2.5, 16, -4], cubes: [{ tex: [0, 18], from: [0, 0, -1], size: [2, 8, 2], mirror: true }] },
  { name: 'left_front_leg', offset: [0.5, 16, -4], cubes: [{ tex: [0, 18], from: [0, 0, -1], size: [2, 8, 2] }] },
  { name: 'tail', offset: [-1, 12, 8], rot: [deg(0.62831855), 0, 0], cubes: [], children: [
    { name: 'real_tail', offset: [0, 0, 0], cubes: [{ tex: [9, 18], from: [0, 0, -1], size: [2, 8, 2] }] },
  ] },
];
/** the wolves of the game by their coats (textures/entity/wolf, 26.3): the pale one is the game's plain wolf.png */
export const WOLF_COATS: Record<string, string> = { wolf: 'wolf/wolf', wolf_black: 'wolf/wolf_black', wolf_ashen: 'wolf/wolf_ashen' };
const wolfModel = (id: string): EntityModel => ({ id, texture: WOLF_COATS[id], size: [64, 32], parts: WOLF_PARTS });

/** The poses of the wolf's code (WolfModel.setupAnim, setSittingPose; AdultWolfModel.setSittingPose), in the terms of
 *  a pose (turns added to a part's own, shifts in pixels with y up). A step: the legs swing cos(walk) x 1.4 x speed
 *  radians, the hind right and the front left together, the tail sideways with them; at the speed of a walk about
 *  0.4 (32 degrees). Sitting: the body drops 4 and turns to 45 degrees, the mane up 2 at 72 degrees, the hind legs fold
 *  forward under it (270 degrees, down 6.7 and forward 5), the front legs lean back 27 degrees, the tail drops 9. */
const WOLF_STEP = deg(1.4 * 0.4);
const wolfStep = (s: 1 | -1): EntityPose => ({
  right_hind_leg: { rot: [s * WOLF_STEP, 0, 0] }, left_front_leg: { rot: [s * WOLF_STEP, 0, 0] },
  left_hind_leg: { rot: [-s * WOLF_STEP, 0, 0] }, right_front_leg: { rot: [-s * WOLF_STEP, 0, 0] },
  tail: { rot: [0, s * WOLF_STEP, 0] },
});
const WOLF_SIT: EntityPose = {
  body: { pos: [0, -4, -2], rot: [deg(0.7853982) - 90, 0, 0] },
  upper_body: { pos: [0, -2, 0], rot: [deg(1.2566371) - 90, 0, 0] },
  // only a tamed wolf sits: its tail at 0.55 pi (WolfRenderState.tailAngle of a tame wolf of full health), back, level
  tail: { pos: [0, -9, -2], rot: [deg(0.55 * Math.PI) - deg(0.62831855), 0, 0] },
  right_hind_leg: { pos: [0, -6.7, -5], rot: [deg(4.712389) - 360, 0, 0] }, left_hind_leg: { pos: [0, -6.7, -5], rot: [deg(4.712389) - 360, 0, 0] },
  right_front_leg: { pos: [0.01, -1, 0], rot: [deg(5.811947) - 360, 0, 0] }, left_front_leg: { pos: [-0.01, -1, 0], rot: [deg(5.811947) - 360, 0, 0] },
};
/** Lying: the game's wolf has no such pose (only its cat and fox lie down). The closest of its own parts: the whole wolf
 *  down 7 pixels (the body on the ground), the front legs stretched forward flat under the head, the hind legs folded
 *  under the body as in sitting, the tail low on the ground behind. */
const WOLF_LIE: EntityPose = {
  head: { pos: [0, -7, 0] }, body: { pos: [0, -7, 0] }, upper_body: { pos: [0, -7, 0] },
  tail: { pos: [0, -10, 0], rot: [50, 0, 0] },
  right_front_leg: { pos: [0, -7, 0], rot: [-90, 0, 0] }, left_front_leg: { pos: [0, -7, 0], rot: [-90, 0, 0] },
  right_hind_leg: { pos: [0, -7, 0], rot: [-90, 0, 0] }, left_hind_leg: { pos: [0, -7, 0], rot: [-90, 0, 0] },
};
/** a pose with the head turned further (degrees about x, z): the game's wolf has no jaw, its head moves */
const withHead = (p: EntityPose, x: number, z = 0): EntityPose => ({ ...p, head: { ...p.head, rot: [x, 0, 0] }, ...(z ? { real_head: { rot: [0, 0, z] } } : {}) });
/** The frames of a wolf. What the game's wolf cannot do (it has no jaw: no open mouth, no howl) is the nearest its code
 *  allows: `_open` lifts the chin 12 degrees (a word, a bark: frames by turns nod the head), a howl is sitting with the
 *  head up 55 degrees, a snarl the game's angry wolf (its angry texture, the tail up at 1.539 radians as the game
 *  holds an angry wolf's tail) with the head down 12, begging the game's own roll of the head (0.15 pi: 27 degrees). */
function wolfFrames(id: string): Record<string, EntityFrame> {
  const angry = `${WOLF_COATS[id]}_angry`; // wolf/wolf_angry, wolf/wolf_black_angry, wolf/wolf_ashen_angry
  return {
    stand: { pose: {}, origin: 'ground', use: 'стоит' },
    step1: { pose: wolfStep(1), origin: 'ground', use: 'шаг: правая задняя и левая передняя вперёд' },
    step2: { pose: wolfStep(-1), origin: 'ground', use: 'шаг: левая задняя и правая передняя вперёд' },
    sit: { pose: WOLF_SIT, origin: 'ground', use: 'сидит (поза игры)' },
    lie: { pose: WOLF_LIE, origin: 'ground', use: 'лежит, лапы вперёд (в игре волк не ложится: ближайшее из его частей)' },
    stand_open: { pose: withHead({}, -12), origin: 'ground', use: 'стоит, говорит: подбородок вверх 12° (у волка игры нет челюсти)' },
    sit_open: { pose: withHead(WOLF_SIT, -12), origin: 'ground', use: 'сидит, говорит: подбородок вверх 12°' },
    lie_open: { pose: withHead(WOLF_LIE, -12), origin: 'ground', use: 'лежит, говорит: подбородок вверх 12°' },
    howl: { pose: withHead(WOLF_SIT, -55), origin: 'ground', use: 'воет: сидит, голова вверх 55°' },
    snarl: { pose: { ...withHead({}, 12), tail: { rot: [deg(1.5393804) - deg(0.62831855), 0, 0] } }, origin: 'ground', texture: angry, use: 'рычит: злой волк игры (его текстура, хвост вверх), голова вниз 12°' },
    beg: { pose: withHead(WOLF_SIT, 0, deg(0.15 * Math.PI)), origin: 'ground', use: 'просит: сидит, голова наклонена набок, как волк игры, который выпрашивает' },
  };
}

/** The chicken of the game 26.3 (AdultChickenModel.createBodyLayer, chicken_temperate.png 64x32): a head 4x6x3 with a
 *  beak 4x2x2 and a red wattle 2x2x2, a body 6x8x6 lying, legs 3x5x3, wings 1x4x6 at its sides. */
export const CHICKEN_MODEL: EntityModel = {
  id: 'chicken', texture: 'chicken/chicken_temperate', size: [64, 32],
  parts: [
    { name: 'head', offset: [0, 15, -4], cubes: [{ tex: [0, 0], from: [-2, -6, -2], size: [4, 6, 3] }], children: [
      { name: 'beak', offset: [0, 0, 0], cubes: [{ tex: [14, 0], from: [-2, -4, -4], size: [4, 2, 2] }] },
      { name: 'red_thing', offset: [0, 0, 0], cubes: [{ tex: [14, 4], from: [-1, -2, -3], size: [2, 2, 2] }] },
    ] },
    { name: 'body', offset: [0, 16, 0], rot: [90, 0, 0], cubes: [{ tex: [0, 9], from: [-3, -4, -3], size: [6, 8, 6] }] },
    { name: 'right_leg', offset: [-2, 19, 1], cubes: [{ tex: [26, 0], from: [-1, 0, -3], size: [3, 5, 3] }] },
    { name: 'left_leg', offset: [1, 19, 1], cubes: [{ tex: [26, 0], from: [-1, 0, -3], size: [3, 5, 3] }] },
    { name: 'right_wing', offset: [-4, 13, 0], cubes: [{ tex: [24, 13], from: [0, 0, -3], size: [1, 4, 6] }] },
    { name: 'left_wing', offset: [4, 13, 0], cubes: [{ tex: [24, 13], from: [-1, 0, -3], size: [1, 4, 6] }] },
  ],
};
/** The frames of a chicken: a step of its code (ChickenModel.setupAnim: the legs swing cos(walk) x 1.4 x speed, at a
 *  walk about 30 degrees), a flap (its wings turned out about z, the game's flap of a falling chicken), a peck (the
 *  game's chicken does not peck: the head down 45 degrees). */
const CHICK = 30;
export const CHICKEN_FRAMES: Record<string, EntityFrame> = {
  stand: { pose: {}, origin: 'ground', use: 'стоит' },
  step1: { pose: { right_leg: { rot: [CHICK, 0, 0] }, left_leg: { rot: [-CHICK, 0, 0] } }, origin: 'ground', use: 'шаг: правая нога назад' },
  step2: { pose: { right_leg: { rot: [-CHICK, 0, 0] }, left_leg: { rot: [CHICK, 0, 0] } }, origin: 'ground', use: 'шаг: правая нога вперёд' },
  peck: { pose: { head: { rot: [45, 0, 0] } }, origin: 'ground', use: 'клюёт: голова вниз 45° (в игре курица не клюёт)' },
  flap1: { pose: { right_wing: { rot: [0, 0, 60] }, left_wing: { rot: [0, 0, -60] } }, origin: 'ground', use: 'машет: крылья вверх' },
  flap2: { pose: { right_wing: { rot: [0, 0, 20] }, left_wing: { rot: [0, 0, -20] } }, origin: 'ground', use: 'машет: крылья вниз' },
};

/** A step of a four-legged creature of the game (QuadrupedModel.setupAnim): the legs swing cos(walk) x 1.4 x speed
 *  radians, the hind right and the front left together. */
const quadStep = (a: number): EntityPose => ({
  right_hind_leg: { rot: [a, 0, 0] }, left_front_leg: { rot: [a, 0, 0] }, left_hind_leg: { rot: [-a, 0, 0] }, right_front_leg: { rot: [-a, 0, 0] },
});
const both = (...ps: EntityPose[]): EntityPose => {
  const out: EntityPose = {};
  for (const p of ps) for (const [k, v] of Object.entries(p)) out[k] = { ...out[k], ...v };
  return out;
};

/** The panda of the game 26.3 (PandaModel.createBodyLayer, 64x64): a head 13x10x9 with a nose 7x5x2 and ears 5x4x1, a
 *  body 19x26x13 lying, legs 6x9x6. */
export const PANDA_MODEL: EntityModel = {
  id: 'panda', texture: 'panda/panda', size: [64, 64],
  parts: [
    { name: 'head', offset: [0, 11.5, -17], cubes: [
      { tex: [0, 6], from: [-6.5, -5, -4], size: [13, 10, 9] }, { tex: [45, 16], from: [-3.5, 0, -6], size: [7, 5, 2] },
      { tex: [52, 25], from: [3.5, -8, -1], size: [5, 4, 1] }, { tex: [52, 25], from: [-8.5, -8, -1], size: [5, 4, 1] },
    ] },
    { name: 'body', offset: [0, 10, 0], rot: [90, 0, 0], cubes: [{ tex: [0, 25], from: [-9.5, -13, -6.5], size: [19, 26, 13] }] },
    { name: 'right_hind_leg', offset: [-5.5, 15, 9], cubes: [{ tex: [40, 0], from: [-3, 0, -3], size: [6, 9, 6] }] },
    { name: 'left_hind_leg', offset: [5.5, 15, 9], cubes: [{ tex: [40, 0], from: [-3, 0, -3], size: [6, 9, 6] }] },
    { name: 'right_front_leg', offset: [-5.5, 15, -9], cubes: [{ tex: [40, 0], from: [-3, 0, -3], size: [6, 9, 6] }] },
    { name: 'left_front_leg', offset: [5.5, 15, -9], cubes: [{ tex: [40, 0], from: [-3, 0, -3], size: [6, 9, 6] }] },
  ],
};
/** The baby panda of the game 26.3 (BabyPandaModel: its own model, not the grown one made small): a head 7x6x5 with a
 *  nose 4x2x1 and ears 3x3x1, a body 9x7x11, legs 3x2x3. The brown cub is the same model in brown_panda_baby.png. */
const BABY_PANDA_PARTS: EntityPart[] = [
  { name: 'head', offset: [0, 19, -3], cubes: [
    { tex: [0, 0], from: [-3.5, -3, -5], size: [7, 6, 5] }, { tex: [24, 6], from: [-2, 1, -6], size: [4, 2, 1] },
    { tex: [24, 0], from: [-4.5, -4, -3.5], size: [3, 3, 1] }, { tex: [33, 0], from: [1.5, -4, -3.5], size: [3, 3, 1] },
  ] },
  { name: 'body', offset: [0, 18.5, 2.5], cubes: [{ tex: [0, 11], from: [-4.5, -3.5, -5.5], size: [9, 7, 11] }] },
  { name: 'right_hind_leg', offset: [-3, 22, 6.5], cubes: [{ tex: [0, 34], from: [-1.5, 0, -1.5], size: [3, 2, 3] }] },
  { name: 'left_hind_leg', offset: [3, 22, 6.5], cubes: [{ tex: [12, 34], from: [-1.5, 0, -1.5], size: [3, 2, 3] }] },
  { name: 'right_front_leg', offset: [-3, 22, -1.5], cubes: [{ tex: [0, 29], from: [-1.5, 0, -1.5], size: [3, 2, 3] }] },
  { name: 'left_front_leg', offset: [3, 22, -1.5], cubes: [{ tex: [12, 29], from: [-1.5, 0, -1.5], size: [3, 2, 3] }] },
];
export const BABY_PANDA_MODEL: EntityModel = { id: 'panda_baby', texture: 'panda/panda_baby', size: [64, 64], parts: BABY_PANDA_PARTS };
export const BROWN_PANDA_MODEL: EntityModel = { id: 'panda_brown', texture: 'panda/brown_panda_baby', size: [64, 64], parts: BABY_PANDA_PARTS };

/** The panda's poses (PandaModel.setupAnim and animateSitting, PandaRenderer.setupRotations). Sitting: the renderer
 *  lifts the panda 0.8 block, turns it a quarter back about a point a block under that, the body 1.74 radians, the
 *  head a quarter down (it looks ahead again), the legs spread (0.27 and 0.57 radians about z). Eating: sitting, the head
 *  bobs 0.2 radians, the front paws up at the mouth (-0.6). On its back: lifted 1.3 (a cub 0.5) and turned over, the
 *  paws wave. A roll: lifted by its height and 0.2 and turned forward, the head 2.06 radians. A sneeze: the head back a
 *  quarter of pi. */
const SIT_ROOT: EntityFrame['root'] = [{ move: [0, 0.8, 0] }, { rotX: 90 }, { move: [0, -1, 0] }];
const SIT_LEGS: EntityPose = {
  right_front_leg: { rot: [0, 0, deg(-0.27079642)] }, left_front_leg: { rot: [0, 0, deg(0.27079642)] },
  right_hind_leg: { rot: [0, 0, deg(0.5707964)] }, left_hind_leg: { rot: [0, 0, deg(-0.5707964)] },
};
const PANDA_SIT: EntityPose = both(SIT_LEGS, { body: { rot: [deg(1.7407963) - 90, 0, 0] }, head: { rot: [90, 0, 0] } });
const PANDA_STEP = deg(1.4 * 0.3);
const backPaws = (s: number): EntityPose => ({ right_hind_leg: { rot: [deg(-0.6 * s), 0, 0] }, left_hind_leg: { rot: [deg(0.6 * s), 0, 0] }, right_front_leg: { rot: [deg(0.3 * s), 0, 0] }, left_front_leg: { rot: [deg(-0.3 * s), 0, 0] } });
const rollPaws: EntityPose = { right_hind_leg: { rot: [deg(-0.5), 0, 0] }, left_hind_leg: { rot: [deg(0.5), 0, 0] }, right_front_leg: { rot: [deg(0.5), 0, 0] }, left_front_leg: { rot: [deg(-0.5), 0, 0] } };
export const PANDA_FRAMES: Record<string, EntityFrame> = {
  stand: { pose: {}, origin: 'ground', use: 'стоит' },
  step1: { pose: quadStep(PANDA_STEP), origin: 'ground', use: 'шаг: правая задняя и левая передняя вперёд' },
  step2: { pose: quadStep(-PANDA_STEP), origin: 'ground', use: 'шаг: левая задняя и правая передняя вперёд' },
  sit: { pose: PANDA_SIT, root: SIT_ROOT, origin: 'ground', use: 'сидит (поза игры)' },
  eat: { pose: both(PANDA_SIT, { head: { rot: [90 + deg(0.2), 0, 0] }, right_front_leg: { rot: [deg(-0.6), 0, deg(-0.27079642)] }, left_front_leg: { rot: [deg(-0.6), 0, deg(0.27079642)] } }), root: SIT_ROOT, origin: 'ground', use: 'сидит и ест: лапы у рта (поза игры)' },
  lie: { pose: both(backPaws(1), { head: { rot: [90, 0, 0] } }), root: [{ move: [0, 1.3, 0] }, { rotX: 180 }], origin: 'ground', use: 'лежит на спине, лапы вверх (поза игры)' },
  roll: { pose: both(rollPaws, { head: { rot: [deg(2.0561945), 0, 0] } }), root: [{ move: [0, 0.8 + 0.2, 0] }, { rotX: -90 }], settle: true, origin: 'ground', use: 'кувырок: на четверти оборота вперёд (поза игры)' },
  sneeze: { pose: { head: { rot: [-45, 0, 0] } }, origin: 'ground', use: 'чихает: голова назад 45° (поза игры)' },
  // up on the hind legs: the game's panda does not stand; the nearest of its own: the sitting turn of the whole panda
  // lifted onto its hind legs (they turned down under it), the front paws up, the chin up a little (no jaw)
  stand_tall: { pose: both(PANDA_SIT, { right_hind_leg: { rot: [-90, 0, 0] }, left_hind_leg: { rot: [-90, 0, 0] }, right_front_leg: { rot: [-60, 0, -25] }, left_front_leg: { rot: [-60, 0, 25] }, head: { rot: [80, 0, 0] } }), root: [{ move: [0, 0.8 + 0.6, 0] }, { rotX: 90 }, { move: [0, -1, 0] }], settle: true, origin: 'ground', use: 'встала на задние лапы, передние вверх (в игре панда не встаёт: ближайшее из её поз)' },
};
/** The cub's poses: the same code (PandaModel.setupAnim; BabyPandaModel.animateSitting moves its parts instead of
 *  turning the head: the body 0.17 radians, the head to y 17.5 z -11.5, the legs forward and back) under the renderer's
 *  sitting turn (its lift of 0.8 block is a grown panda's: the cub is put on the ground), on its back lifted 0.5 and
 *  turned over, a roll lifted by its height 0.3 and 0.2. */
const BABY_SIT: EntityPose = both(SIT_LEGS, {
  body: { rot: [deg(0.17453292), 0, 0], pos: [0, 0, -1.5 - 2.5] }, head: { pos: [0, -(17.5 - 19), -11.5 + 3 + 4], rot: [90, 0, 0] },
  right_front_leg: { pos: [0, 0, -5 + 1.5] }, left_front_leg: { pos: [0, 0, -5 + 1.5] }, right_hind_leg: { pos: [0, 0, 3 - 6.5] }, left_hind_leg: { pos: [0, 0, 3 - 6.5] },
});
// (under the turn the game's head z of -11.5 floats 4 px over the body, its face up: the head is put on the body, 4 px
// back, and turned a quarter down to look ahead like the grown panda's)
// (and moved back 10.5 px over the place it stood on: the turn carries a cub 1.7 studs forward of its stump, its seat)
const BABY_SIT_ROOT: EntityFrame['root'] = [{ move: [0, 0, 10.5 / 16] }, ...SIT_ROOT!];
export const BABY_PANDA_FRAMES: Record<string, EntityFrame> = {
  stand: { pose: {}, origin: 'ground', use: 'стоит' },
  step1: { pose: quadStep(PANDA_STEP), origin: 'ground', use: 'шаг' },
  step2: { pose: quadStep(-PANDA_STEP), origin: 'ground', use: 'шаг, другая пара лап' },
  sit: { pose: BABY_SIT, root: BABY_SIT_ROOT, settle: true, origin: 'ground', use: 'сидит (поза детёныша игры, поставлен на землю)' },
  eat: { pose: both(BABY_SIT, { head: { rot: [90 + deg(0.2), 0, 0] }, right_front_leg: { rot: [deg(-0.6), 0, deg(-0.27079642)] }, left_front_leg: { rot: [deg(-0.6), 0, deg(0.27079642)] } }), root: BABY_SIT_ROOT, settle: true, origin: 'ground', use: 'сидит и ест: лапы у рта (поза детёныша игры)' },
  lie: { pose: backPaws(1), root: [{ move: [0, 0.5, 0] }, { rotX: 180 }], origin: 'ground', use: 'лежит на спине, лапы вверх (поза игры)' },
  roll: { pose: both(rollPaws, { head: { rot: [deg(2.0561945), 0, 0] } }), root: [{ move: [0, 0.3 + 0.2, 0] }, { rotX: -90 }], settle: true, origin: 'ground', use: 'кувырок (поза игры)' },
  sneeze: { pose: { head: { rot: [-45, 0, 0] } }, origin: 'ground', use: 'чихает: голова назад (поза игры)' },
};

/** The sea turtle of the game 26.3 (AdultTurtleModel.createBodyLayer, turtle.png 128x64): a head 6x5x6, a shell
 *  19x20x6 over a belly 11x18x3, wide front flippers 13x1x5, hind flippers 4x1x10 (the belly of eggs is hidden). The
 *  hatchling (BabyTurtleModel, turtle_baby.png 16x16): a head 3x3x3, a body 4x2x4, flippers that are planes. */
export const TURTLE_MODEL: EntityModel = {
  id: 'turtle', texture: 'turtle/turtle', size: [128, 64],
  parts: [
    { name: 'head', offset: [0, 19, -10], cubes: [{ tex: [3, 0], from: [-3, -1, -3], size: [6, 5, 6] }] },
    { name: 'body', offset: [0, 11, -10], rot: [90, 0, 0], cubes: [{ tex: [7, 37], from: [-9.5, 3, -10], size: [19, 20, 6] }, { tex: [31, 1], from: [-5.5, 3, -13], size: [11, 18, 3] }] },
    { name: 'right_front_leg', offset: [-5, 21, -4], cubes: [{ tex: [27, 30], from: [-13, 0, -2], size: [13, 1, 5] }] },
    { name: 'left_front_leg', offset: [5, 21, -4], cubes: [{ tex: [27, 24], from: [0, 0, -2], size: [13, 1, 5] }] },
    { name: 'right_hind_leg', offset: [-3.5, 22, 11], cubes: [{ tex: [1, 23], from: [-2, 0, 0], size: [4, 1, 10] }] },
    { name: 'left_hind_leg', offset: [3.5, 22, 11], cubes: [{ tex: [1, 12], from: [-2, 0, 0], size: [4, 1, 10] }] },
  ],
};
export const BABY_TURTLE_MODEL: EntityModel = {
  id: 'turtle_baby', texture: 'turtle/turtle_baby', size: [16, 16],
  parts: [
    { name: 'head', offset: [0, 22.9, -1], cubes: [{ tex: [0, 6], from: [-1.5, -2, -3], size: [3, 3, 3] }] },
    { name: 'body', offset: [0, 22.9, 1], cubes: [{ tex: [0, 0], from: [-2, -1, -2], size: [4, 2, 4] }] },
    { name: 'right_front_leg', offset: [-2, 23.9, -0.5], cubes: [{ tex: [8, 6], from: [-2, 0, -0.5], size: [2, 0, 1] }] },
    { name: 'left_front_leg', offset: [2, 23.9, -0.5], cubes: [{ tex: [8, 7], from: [0, 0, -0.5], size: [2, 0, 1] }] },
    { name: 'right_hind_leg', offset: [-2, 23.9, 2.5], cubes: [{ tex: [-1, 0], from: [-2, 0, -0.5], size: [2, 0, 1] }] },
    { name: 'left_hind_leg', offset: [2, 23.9, 2.5], cubes: [{ tex: [-1, 1], from: [0, 0, -0.5], size: [2, 0, 1] }] },
  ],
};
/** The turtle on land (TurtleModel.setupAnim): the flippers sweep about y, the front ones cos(walk x 5) x 8 x speed,
 *  the hind ones x 3; at a crawl about 30 and 12 degrees. Looking down: the game's turtle does not; the head 30 down. */
const turtleStep = (s: 1 | -1): EntityPose => ({ right_front_leg: { rot: [0, -30 * s, 0] }, left_front_leg: { rot: [0, 30 * s, 0] }, right_hind_leg: { rot: [0, -12 * s, 0] }, left_hind_leg: { rot: [0, 12 * s, 0] } });
export const TURTLE_FRAMES: Record<string, EntityFrame> = {
  stand: { pose: {}, origin: 'ground', use: 'стоит' },
  step1: { pose: turtleStep(1), origin: 'ground', use: 'ползёт: ласты по диагонали' },
  step2: { pose: turtleStep(-1), origin: 'ground', use: 'ползёт: другая пара ласт' },
  look_down: { pose: { head: { rot: [30, 0, 0] } }, origin: 'ground', use: 'смотрит вниз, на песок (голова вниз 30°; в игре черепаха так не делает)' },
};

/** The parrot of the game 26.3 (ParrotModel.createBodyLayer, 32x32): a head 2x3x2 with a crown 2x1x4, a beak of two
 *  1x2x1 and a feather (a plane 5x4), a body 3x6x3 leaning 0.49 radians, wings 1x5x3 folded back, a tail 3x4x1, legs
 *  1x2x1. Kiwi of video 4 is the red one (parrot_red_blue.png). */
const PARROT_PARTS: EntityPart[] = [
  { name: 'head', offset: [0, 15.69, -2.76], cubes: [{ tex: [2, 2], from: [-1, -1.5, -1], size: [2, 3, 2] }], children: [
    { name: 'head2', offset: [0, -2, -1], cubes: [{ tex: [10, 0], from: [-1, -0.5, -2], size: [2, 1, 4] }] },
    { name: 'beak1', offset: [0, -0.5, -1.5], cubes: [{ tex: [11, 7], from: [-0.5, -1, -0.5], size: [1, 2, 1] }] },
    { name: 'beak2', offset: [0, -1.75, -2.45], cubes: [{ tex: [16, 7], from: [-0.5, 0, -0.5], size: [1, 2, 1] }] },
    { name: 'feather', offset: [0, -2.15, 0.15], rot: [deg(-0.2214), 0, 0], cubes: [{ tex: [2, 18], from: [0, -4, -2], size: [0, 5, 4] }] },
  ] },
  { name: 'body', offset: [0, 16.5, -3], rot: [deg(0.4937), 0, 0], cubes: [{ tex: [2, 8], from: [-1.5, 0, -1.5], size: [3, 6, 3] }] },
  { name: 'tail', offset: [0, 21.07, 1.16], rot: [deg(1.015), 0, 0], cubes: [{ tex: [22, 1], from: [-1.5, -1, -1], size: [3, 4, 1] }] },
  { name: 'left_wing', offset: [1.5, 16.94, -2.76], rot: [deg(-0.6981), deg(-3.1415927), 0], cubes: [{ tex: [19, 8], from: [-0.5, 0, -1.5], size: [1, 5, 3] }] },
  { name: 'right_wing', offset: [-1.5, 16.94, -2.76], rot: [deg(-0.6981), deg(-3.1415927), 0], cubes: [{ tex: [19, 8], from: [-0.5, 0, -1.5], size: [1, 5, 3] }] },
  { name: 'left_leg', offset: [1, 22, -1.05], rot: [deg(-0.0299), 0, 0], cubes: [{ tex: [14, 18], from: [-0.5, 0, -0.5], size: [1, 2, 1] }] },
  { name: 'right_leg', offset: [-1, 22, -1.05], rot: [deg(-0.0299), 0, 0], cubes: [{ tex: [14, 18], from: [-0.5, 0, -0.5], size: [1, 2, 1] }] },
];
export const PARROT_MODEL: EntityModel = { id: 'parrot', texture: 'parrot/parrot_red_blue', size: [32, 32], parts: PARROT_PARTS };
/** Kiwi in a pink baby bonnet (the plan of video 4): the game has none; a cube over the back and top of the head
 *  painted by the engine into a free corner of the texture (16, 26: under the feather and the legs). */
const BONNET = { at: [16, 26] as [number, number], size: [3, 2, 3] as Vec3 };
export const PARROT_BONNET_MODEL: EntityModel = {
  ...PARROT_MODEL, id: 'parrot_bonnet',
  parts: PARROT_PARTS.map((p) => (p.name !== 'head' ? p : { ...p, children: [...(p.children ?? []), { name: 'bonnet', offset: [0, 0, 0], cubes: [{ tex: BONNET.at, from: [-1.5, -3.1, -0.9], size: BONNET.size, inflate: 0.15 }] }] })),
  paint: {
    at: BONNET.at,
    // the island of a cube 3x2x3: its top and bottom (3x3) in a row over the four sides (3 wide, 2 tall): pink, a
    // white frill round the face (the front), a light band under it
    rows: ['...PPPPPP...', '...PPPPPP...', '...PPPPPP...', 'PPPWWWPPPPPP', 'LLLWWWLLLLLL'],
    palette: { P: [236, 120, 170], L: [250, 180, 210], W: [255, 245, 250] },
  },
};
/** The parrot's poses (ParrotModel.prepare and setupAnim): standing (STANDING), flying (FLYING: the legs back 0.7
 *  radians, the wings out about z by the flap angle, the body bobbing 0.3 of it), sitting (SITTING: all down 1.9, the
 *  legs folded 90 degrees, the tail up 30). Asleep: the game's parrot does not sleep; sitting with the head turned back. */
const flying = (f: number): EntityPose => ({
  left_leg: { rot: [40, 0, 0] }, right_leg: { rot: [40, 0, 0] },
  left_wing: { rot: [0, 0, deg(-0.0873 - f)] }, right_wing: { rot: [0, 0, deg(0.0873 + f)] },
  head: { pos: [0, -f * 0.3, 0] }, body: { pos: [0, -f * 0.3, 0] }, tail: { pos: [0, -f * 0.3, 0] },
});
const PARROT_SIT: EntityPose = Object.fromEntries(['head', 'tail', 'body', 'left_wing', 'right_wing', 'left_leg', 'right_leg'].map((n) => [n, {
  pos: [0, -1.9, 0] as Vec3, ...(n === 'tail' ? { rot: [30, 0, 0] as Vec3 } : n.endsWith('_leg') ? { rot: [90, 0, 0] as Vec3 } : {}),
}]));
export const PARROT_FRAMES: Record<string, EntityFrame> = {
  perch: { pose: {}, origin: 'ground', use: 'стоит на жёрдочке, прямо (поза игры)' },
  flap: { pose: flying(0.8), origin: 'ground', use: 'машет: крылья наполовину вверх (полёт игры)' },
  fly: { pose: flying(1.45), origin: 'ground', use: 'летит: крылья раскрыты (полёт игры)' },
  sleep: { pose: both(PARROT_SIT, { head: { rot: [15, 160, 0] } }), origin: 'ground', use: 'спит: сидит, голова повёрнута назад (в игре попугай не спит: ближайшее)' },
};

/** The creatures a library can make props of, with their frames. */
export const ENTITY_MODELS: Record<string, { model: EntityModel; frames: Record<string, EntityFrame> }> = {
  bat: { model: BAT_MODEL, frames: BAT_FRAMES },
  villager: { model: VILLAGER_MODEL, frames: VILLAGER_FRAMES },
  villager_seller: { model: SELLER_MODEL, frames: VILLAGER_FRAMES },
  wolf: { model: wolfModel('wolf'), frames: wolfFrames('wolf') },
  wolf_black: { model: wolfModel('wolf_black'), frames: wolfFrames('wolf_black') },
  wolf_ashen: { model: wolfModel('wolf_ashen'), frames: wolfFrames('wolf_ashen') },
  chicken: { model: CHICKEN_MODEL, frames: CHICKEN_FRAMES },
  panda: { model: PANDA_MODEL, frames: PANDA_FRAMES },
  panda_baby: { model: BABY_PANDA_MODEL, frames: BABY_PANDA_FRAMES },
  panda_brown: { model: BROWN_PANDA_MODEL, frames: BABY_PANDA_FRAMES },
  turtle: { model: TURTLE_MODEL, frames: TURTLE_FRAMES },
  turtle_baby: { model: BABY_TURTLE_MODEL, frames: { stand: TURTLE_FRAMES.stand } },
  parrot: { model: PARROT_MODEL, frames: PARROT_FRAMES },
  parrot_bonnet: { model: PARROT_BONNET_MODEL, frames: PARROT_FRAMES },
};
/** things of the game named after a creature, not the creature (a block of turtle eggs, a nest of them) */
const MOB_THINGS = ['turtle_egg', 'turtle_nest', 'turtle_scute', 'turtle_helmet'];
/** the creatures the rule "mob" held films to before 4 Dec 2026 (a film whose picture is kept is held to these only) */
export const MOBS_BEFORE_WOLVES = ['bat', 'villager', 'villager_seller'];

/** Is a prop of this name a creature of the game (its name is a model's or begins with it and "_")? The rule "mob" of
 *  the standard asks such props to be the game's model, not blocks. */
export const isMobKind = (kind: string): boolean => !MOB_THINGS.some((t) => kind.startsWith(t)) && Object.keys(ENTITY_MODELS).some((m) => kind === m || kind.startsWith(`${m}_`));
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
export function entityMesh(model: EntityModel, pose: EntityPose, o: { scale: number; origin: 'ground' | 'top'; root?: EntityFrame['root']; settle?: boolean }): EntityMesh {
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
  // the renderer's turns of the whole creature: in its space a point of the model (x, y, z) is (-x, 24 - y, z) / 16
  if (o.root?.length) {
    let r: M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
    for (const op of o.root) {
      if ('move' in op) r = mul(r, [1, 0, 0, op.move[0], 0, 1, 0, op.move[1], 0, 0, 1, op.move[2]]);
      else { const a = (op.rotX * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); r = mul(r, [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]); }
    }
    const there = (p: Vec3): Vec3 => { const q = apply(r, [-p[0] / 16, (24 - p[1]) / 16, p[2] / 16]); return [-q[0] * 16, 24 - q[1] * 16, q[2] * 16]; };
    const twist = (n: Vec3): Vec3 => { const q = turn(r, [-n[0], -n[1], n[2]]); return [-q[0], -q[1], q[2]]; };
    for (const q of quads) { q.c = q.c.map(there); q.n = twist(q.n); }
  }
  if (o.settle) {
    const low = Math.max(...quads.flatMap((q) => q.c.map((p) => p[1])));
    for (const q of quads) q.c = q.c.map((p) => [p[0], p[1] + 24 - low, p[2]] as Vec3);
  }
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
