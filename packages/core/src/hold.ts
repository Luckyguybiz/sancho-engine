// How the block game holds a thing in a hand and wears one on the head (ADR 0014, the owner of 25 Nov 2026: «Лопату и
// все предметы должны держать как в майнкрафте»): the display transforms of the game's item models, read from the
// version 26.3 archive (models/item/*.json, models/block/block.json), placed in the frame of the hand the game builds
// (ItemInHandLayer, HumanoidModel.poseRightArm, CustomHeadLayer). Pure: frames in, frames out.
//
// Units of the game's numbers: degrees and pixels of the model (a sixteenth of a block). In the engine a pixel of the
// player is the arm's length over 12 (a pixel of the skin, SKIN_PX at scale 1), and a pixel of an item's mesh is the
// same at the item's scale 1 (the library builds item meshes 16 px to a block).
import type { CFrame } from '@sancho/schema';
import type { Vec3 } from '@sancho/schema';
import { angles, at, chain, inv, mul, point, rad } from './cframe.ts';

/** the parent model an item's picture hangs from: a tool held by its handle, a rod, a mace, a flat thing, a block */
export type ItemKind = 'handheld' | 'handheld_rod' | 'handheld_mace' | 'generated' | 'block';
/** one display transform of the game: rotation (degrees, X then Y then Z as CFrame.Angles), translation (pixels),
 *  scale */
export interface ItemTransform { r: [number, number, number]; t: [number, number, number]; s: number }
/** how the game shows an item: in the right hand, in the left hand (as written in the model; the game mirrors it once
 *  more), on the head (null: a block, centred on the head as it is) */
export interface ItemDisplay { kind: ItemKind; right: ItemTransform; left: ItemTransform; head: ItemTransform | null }

const T = (r: [number, number, number], t: [number, number, number], s: number): ItemTransform => ({ r, t, s });
/** on the head every item of the game (but a block and a skull) shows as `item/generated` says */
const GENERATED_HEAD = T([0, 180, 0], [0, 13, 7], 1);
/** The display transforms of the game's parent models (version 26.3): thirdperson_righthand, thirdperson_lefthand
 *  (a model without one takes the right hand's) and head. */
export const GAME_DISPLAY: Readonly<Record<ItemKind, ItemDisplay>> = {
  handheld: { kind: 'handheld', right: T([0, -90, 55], [0, 4, 0.5], 0.85), left: T([0, 90, -55], [0, 4, 0.5], 0.85), head: GENERATED_HEAD },
  handheld_rod: { kind: 'handheld_rod', right: T([0, 90, 55], [0, 4, 2.5], 0.85), left: T([0, -90, -55], [0, 4, 2.5], 0.85), head: GENERATED_HEAD },
  handheld_mace: { kind: 'handheld_mace', right: T([0, -90, 55], [0, 4, 1], 1), left: T([0, 90, -55], [0, 4, 1], 1), head: GENERATED_HEAD },
  generated: { kind: 'generated', right: T([0, 0, 0], [0, 3, 1], 0.55), left: T([0, 0, 0], [0, 3, 1], 0.55), head: GENERATED_HEAD },
  block: { kind: 'block', right: T([75, 45, 0], [0, 2.5, 0], 0.375), left: T([75, 45, 0], [0, 2.5, 0], 0.375), head: null },
};

/** the size of an item in a hand of the game, pixels of the player: the 16 px picture or block at the display's scale
 *  (a shovel 13.6, an apple 8.8, a block 6) */
export const gameSize = (d: ItemDisplay): number => 16 * d.right.s;

/** how far forward a free arm holding an item is raised by the game (HumanoidModel ArmPose.ITEM: xRot * 0.5 - pi/10),
 *  degrees */
export const ITEM_ARM = 18;
/** The shoulder's forward angle of an arm that holds an item, as the game poses it: half of what the arm had (its swing
 *  in a walk is halved too) and 18 degrees forward. `w` (0-1) blends from the arm's own angle, so a thing taken into a
 *  hand raises the arm over a moment, not in a frame. */
export const itemArm = (pitch: number, w = 1): number => pitch + (pitch * 0.5 + ITEM_ARM - pitch) * w;

/** Where an item held in a hand stands: the frame of the middle of its model (a 16 px picture or block about its centre)
 *  and its scale. `foreArm` is the frame of the half of the arm that carries the hand (the arm turned at its middle by
 *  the elbow), `armSizeY` the arm's length (12 px of the player), `k` the actor's scale. The game's hand is at the end of
 *  the arm, in the middle of its width, on its front face; its frame there is the arm's turned -90 degrees about x (x
 *  to the actor's right, y forward out of the hand, z up the arm), and the item's display transform is applied in it as
 *  the game writes it. The left hand takes its own transform mirrored (the game's ItemTransform.apply: x of the move,
 *  y and z of the turn change sign). `turn` (degrees) turns the item further in its own frame, `size` scales it. */
export function gameHold(foreArm: CFrame, side: 'Right' | 'Left', d: ItemDisplay, armSizeY: number, k: number, o: { turn?: readonly number[]; size?: number } = {}): { cf: CFrame; scale: number } {
  const px = armSizeY / 12, left = side === 'Left', x = left ? d.left : d.right, m = left ? -1 : 1;
  let c = chain(foreArm, at([0, -6 * px, -2 * px]), angles(rad(-90), 0, 0), at([m * x.t[0] * px, x.t[1] * px, x.t[2] * px]), angles(rad(x.r[0]), rad(m * x.r[1]), rad(m * x.r[2])));
  if (o.turn && o.turn.some((v) => v !== 0)) c = mul(c, angles(rad(o.turn[0] ?? 0), rad(o.turn[1] ?? 0), rad(o.turn[2] ?? 0)));
  return { cf: c, scale: x.s * k * (o.size ?? 1) };
}

// ---------------------------------------------------------------- a tool at work (the act `dig`, reach.ts)
/** the far end of a tool's picture from its middle, pixels of the picture: the game draws a tool from the lower left
 *  corner (the end of the handle) to the upper right one (the blade of a shovel, the head of a pickaxe), a pixel and a
 *  half short of the corner */
export const TOOL_TIP = 6.5;
/** How far a hand that digs turns its tool from the game's hold, degrees: in the game's hold a tool points forward
 *  out of the fist, across the arm, and its blade never comes near the ground; a hand that digs holds it blade down,
 *  nearly along the arm (the owner, 25 Nov 2026: «если они копают, очевидно лопаты должны в песок вставляться»). */
export const DIG_GRIP = 60;
/** How far a body that lies turns a tool in its hand from the game's hold, degrees: the game holds a tool forward out
 *  of the fist, and forward of a body on its back is the sky: a shovel in a sleeper's hand stood up over him and lay
 *  across the whole frame of a shot from above (the owner, 26 Nov 2026, #271). Turned a quarter, the tool lies along
 *  the arm, on the ground beside the body, its handle still in the fist. */
export const LIE_GRIP = 90;
/** The hold of the game turned by `grip` degrees in the picture's own plane about the point of the handle that is in
 *  the fist (the fist: the middle of the arm, a pixel above its end): the handle stays in the hand, the blade goes
 *  down. `foreArm` and `armSizeY` as in gameHold. */
export function gripTurn(hold: CFrame, foreArm: CFrame, armSizeY: number, grip: number): CFrame {
  if (!grip) return hold;
  const f = point(inv(hold), point(foreArm, [0, -5 * (armSizeY / 12), 0])), g = (f[0] + f[1]) / 2;
  return chain(hold, at([g, g, 0]), angles(0, 0, rad(grip)), at([-g, -g, 0]));
}
/** the end of the tool (the blade's tip) of a hold: a point of the scene. `scale` is the hold's, `armSizeY` the arm's
 *  length, `k` the actor's scale. */
export function toolTip(hold: CFrame, scale: number, armSizeY: number, k: number): Vec3 {
  const d = TOOL_TIP * (armSizeY / 12 / (k || 1)) * scale;
  return point(hold, [d, d, 0]);
}
/** is it a tool with a handle and a working end (a shovel, a pickaxe, a rod, a mace)? Only such a thing is turned
 *  blade down by a dig; a flat thing or a block stays as the game holds it. */
export const isTool = (d: ItemDisplay): boolean => d.kind === 'handheld' || d.kind === 'handheld_rod' || d.kind === 'handheld_mace';

/** Where an item worn on the head stands (CustomHeadLayer): the head's frame at its centre scaled by 0.625, and in it
 *  the item's head transform (a flat thing stands 4 px over the top and 4 px back, its picture to the front); a block
 *  is a 10 px cube round the head. `headSizeY` is the head's height (8 px of the player). */
export function gameHead(head: CFrame, d: ItemDisplay, headSizeY: number, k: number): { cf: CFrame; scale: number } {
  const px = headSizeY / 8, x = d.head;
  if (!x) return { cf: head, scale: 0.625 * k };
  return { cf: chain(head, at([0.625 * x.t[0] * px, 0.625 * x.t[1] * px, 0.625 * x.t[2] * px]), angles(rad(x.r[0]), rad(x.r[1]), rad(x.r[2]))), scale: 0.625 * x.s * k };
}
