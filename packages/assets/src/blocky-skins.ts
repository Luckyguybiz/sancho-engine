// Skins, faces and extra boxes of the blocky heroes, painted by code (nothing is taken from the net): a 64x64 skin per
// hero in the layout of blocky-player.ts, boxes a body wears on top of its six (a shell, a skirt, tails of hair), and
// a 32x32 face per emotion that lies on the front of the head. A face is eyes, brows and a mouth put together: every
// emotion comes with two more mouths for speech (.m1, .m2) and, where the eyes are open, with the same face blinking
// (.blink). Pure: pixels in, pixels out, a seeded grain instead of random noise, so the same code gives the same bytes.

import type { R6Part } from './contract.ts';
import { PLAYER_PX, SKIN_SIZE, boxRect, skinRect, type BoxFace } from './blocky-player.ts';

export interface Bitmap { width: number; height: number; data: Uint8Array } // RGBA rows, top to bottom
export type Color = readonly [number, number, number];

export const FACE_SIZE = 32;
/** The emotions every hero has. */
export const FACE_NAMES = ['calm', 'joy', 'laugh', 'cry', 'cry2', 'sad', 'fear', 'surprise', 'worry', 'anger', 'shout', 'smug', 'wink', 'love', 'dizzy', 'closed', 'sick', 'glow'] as const;
export type FaceName = (typeof FACE_NAMES)[number];
/** The mouths of speech: the emotion's own, half open, open. */
export const MOUTH_SUFFIX = ['', '.m1', '.m2'] as const;

const bitmap = (w: number, h: number): Bitmap => ({ width: w, height: h, data: new Uint8Array(w * h * 4) });
/** a number in [0, 1) from two integers and a seed */
const grain = (x: number, y: number, seed: number): number => { const v = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453; return v - Math.floor(v); };
const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const shade = (c: Color, k: number): Color => [clamp8(c[0] * k), clamp8(c[1] * k), clamp8(c[2] * k)];

function put(b: Bitmap, x: number, y: number, c: Color, a = 255): void {
  if (x < 0 || y < 0 || x >= b.width || y >= b.height) return;
  const o = (y * b.width + x) * 4;
  b.data[o] = c[0]; b.data[o + 1] = c[1]; b.data[o + 2] = c[2]; b.data[o + 3] = a;
}

/** Painter of one rectangle of a picture: x and y from its top left. `amp` is the grain: each pixel is the colour
 *  times 1 +- amp, so flat cloth and skin read as painted, not as a fill. */
class Face {
  private readonly b: Bitmap; private readonly x0: number; private readonly y0: number; readonly w: number; readonly h: number; private readonly seed: number;
  constructor(b: Bitmap, r: [number, number, number, number], seed: number) { this.b = b; [this.x0, this.y0, this.w, this.h] = r; this.seed = seed; }
  px(x: number, y: number, c: Color, amp = 0.05): this {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return this;
    const k = 1 + (grain(this.x0 + x, this.y0 + y, this.seed) - 0.5) * 2 * amp;
    put(this.b, this.x0 + x, this.y0 + y, shade(c, k));
    return this;
  }
  rect(x: number, y: number, w: number, h: number, c: Color, amp = 0.05): this {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.px(i, j, c, amp);
    return this;
  }
  fill(c: Color, amp = 0.05): this { return this.rect(0, 0, this.w, this.h, c, amp); }
  /** rows of text: every letter is a colour of the palette, '.' leaves the pixel as it is */
  art(x: number, y: number, rows: string[], palette: Record<string, Color>, amp = 0.04): this {
    rows.forEach((row, j) => [...row].forEach((ch, i) => { const c = palette[ch]; if (c) this.px(x + i, y + j, c, amp); }));
    return this;
  }
}

class Skin {
  readonly b = bitmap(SKIN_SIZE, SKIN_SIZE);
  private readonly seed: number;
  constructor(seed: number) { this.seed = seed; }
  face(part: R6Part, f: BoxFace, layer: 'base' | 'over' = 'base'): Face { return new Face(this.b, skinRect(part, f, layer), this.seed); }
  /** every face of a part in one colour */
  all(part: R6Part, c: Color, layer: 'base' | 'over' = 'base', amp = 0.05): this {
    for (const f of ['top', 'bottom', 'right', 'front', 'left', 'back'] as const) this.face(part, f, layer).fill(c, amp);
    return this;
  }
  /** the four side faces of a part: rows y..y+h-1 in one colour (a cuff, a hem, a boot) */
  band(part: R6Part, y: number, h: number, c: Color, layer: 'base' | 'over' = 'base', amp = 0.05): this {
    for (const f of ['right', 'front', 'left', 'back'] as const) { const F = this.face(part, f, layer); F.rect(0, y, F.w, h, c, amp); }
    return this;
  }
}

/** A box a body wears beside its six parts: its size and the place of its centre from the centre of the part it sits
 *  on, in skin pixels (x to the actor's right, y up, z to its back), and its own picture, unwrapped as boxRect lays it. */
/** `scale`: the box drawn this many times its size about its own middle (a clip a pixel and a third wide from a picture
 *  of whole pixels) */
/** `rot`: the box turned about its own centre, degrees about x, y, z in that order (a wedge of a chest: a box turned 45
 *  degrees about x, half of it in the torso, shows a triangle from the side) */
export interface ExtraBox { name: string; attach: R6Part; size: [number, number, number]; offset: [number, number, number]; image: Bitmap; scale?: number; rot?: [number, number, number] }

class Box {
  readonly b: Bitmap; readonly size: [number, number, number]; private readonly seed: number;
  constructor(size: [number, number, number], seed: number) { this.size = size; this.seed = seed; this.b = bitmap(2 * size[2] + 2 * size[0], size[2] + size[1]); }
  face(f: BoxFace): Face { return new Face(this.b, boxRect(this.size, [0, 0], f), this.seed); }
  all(c: Color, amp = 0.06): this { for (const f of ['top', 'bottom', 'right', 'front', 'left', 'back'] as const) this.face(f).fill(c, amp); return this; }
  band(y: number, h: number, c: Color, amp = 0.05): this { for (const f of ['right', 'front', 'left', 'back'] as const) { const F = this.face(f); F.rect(0, y, F.w, h, c, amp); } return this; }
}

const LIMBS: R6Part[] = ['Right Arm', 'Left Arm', 'Right Leg', 'Left Leg'];
const ARMS: R6Part[] = ['Right Arm', 'Left Arm'];
const LEGS: R6Part[] = ['Right Leg', 'Left Leg'];
const H = PLAYER_PX['Right Arm'][1];

// ---------------------------------------------------------------- JJ: a red hoodie with white, brown hair

const JJ = {
  skin: [240, 196, 158] as Color, hair: [92, 54, 30] as Color, hairLight: [116, 70, 40] as Color, red: [206, 32, 38] as Color, redDark: [160, 22, 30] as Color,
  white: [240, 240, 236] as Color, pants: [44, 46, 58] as Color, shoe: [236, 236, 232] as Color, sole: [70, 70, 78] as Color,
};

function paintJJ(): { skin: Bitmap; extras: ExtraBox[] } {
  const s = new Skin(11), c = JJ;
  // head: skin, hair over the top, the back and the upper sides, a fringe over the forehead
  s.all('Head', c.skin, 'base', 0.03);
  s.face('Head', 'top').fill(c.hair, 0.1);
  s.face('Head', 'back').fill(c.hair, 0.1);
  for (const f of ['right', 'left'] as const) s.face('Head', f).rect(0, 0, 8, 5, c.hair, 0.1).rect(f === 'right' ? 0 : 3, 5, 5, 2, c.hair, 0.1);
  s.face('Head', 'front').rect(0, 0, 8, 2, c.hair, 0.1).art(0, 2, ['h......h'], { h: c.hair });
  s.face('Head', 'bottom').fill(shade(c.skin, 0.9), 0.02);
  // second layer of the head: the hair stands half a pixel off the head, strands over the forehead
  s.face('Head', 'top', 'over').fill(c.hairLight, 0.12);
  s.face('Head', 'back', 'over').rect(0, 0, 8, 7, c.hair, 0.12);
  for (const f of ['right', 'left'] as const) s.face('Head', f, 'over').rect(0, 0, 8, 4, c.hair, 0.12).rect(f === 'right' ? 0 : 5, 4, 3, 2, c.hair, 0.12);
  s.face('Head', 'front', 'over').art(0, 0, ['hlhhlhhh', 'hhlhhhlh', 'h.h..h.h'], { h: c.hair, l: c.hairLight });
  // body: the hoodie with a white stripe down the middle and a darker hem
  s.all('Torso', c.red);
  s.face('Torso', 'front').rect(3, 0, 2, 12, c.white, 0.03).rect(0, 11, 3, 1, c.redDark).rect(5, 11, 3, 1, c.redDark).art(2, 0, ['w..w'], { w: c.white });
  s.face('Torso', 'back').rect(0, 11, 8, 1, c.redDark);
  for (const f of ['right', 'left'] as const) s.face('Torso', f).rect(0, 11, 4, 1, c.redDark);
  // arms: red sleeves, a white line along the outside, white cuffs, hands
  for (const a of ARMS) {
    s.all(a, c.red);
    s.face(a, a === 'Right Arm' ? 'right' : 'left').rect(1, 0, 2, 8, c.white, 0.03);
    s.band(a, 8, 1, c.white, 'base', 0.03).band(a, 9, H - 9, c.skin, 'base', 0.03);
    s.face(a, 'bottom').fill(shade(c.skin, 0.92), 0.02);
    s.face(a, 'top').fill(c.red);
  }
  // legs: dark trousers, white trainers on a dark sole
  for (const l of LEGS) {
    s.all(l, c.pants, 'base', 0.06);
    s.band(l, 9, 2, c.shoe, 'base', 0.03).band(l, 11, 1, c.sole);
    s.face(l, 'front').rect(0, 10, 4, 1, c.red, 0.03);
    s.face(l, 'bottom').fill(c.sole);
  }
  // the hood lies on the back under the neck
  const hood = new Box([6, 4, 2], 12).all(c.red);
  hood.face('back').rect(1, 1, 4, 2, c.redDark);
  hood.face('top').rect(1, 0, 4, 1, c.redDark);
  return { skin: s.b, extras: [{ name: 'hood', attach: 'Torso', size: [6, 4, 2], offset: [0, 4, 3], image: hood.b }] };
}

// ---------------------------------------------------------------- JJ's sister: a red hood with white fur, long brown hair

const SIS = {
  skin: [246, 206, 172] as Color, hair: [122, 72, 40] as Color, hairLight: [148, 92, 52] as Color, red: [208, 30, 40] as Color, redDark: [164, 22, 32] as Color,
  white: [246, 246, 244] as Color, fur: [226, 228, 232] as Color, skirt: [44, 36, 50] as Color, sock: [244, 244, 246] as Color, pink: [240, 150, 180] as Color,
};

function paintSister(): { skin: Bitmap; extras: ExtraBox[] } {
  const s = new Skin(23), c = SIS;
  // head: long hair all around, a fringe and two locks beside the face
  s.all('Head', c.skin, 'base', 0.03);
  s.face('Head', 'top').fill(c.hair, 0.1);
  s.face('Head', 'back').fill(c.hair, 0.1);
  for (const f of ['right', 'left'] as const) s.face('Head', f).fill(c.hair, 0.1);
  s.face('Head', 'front').art(0, 0, ['hhhhhhhh', 'hhlhhlhh', 'hh.hh.hh', 'h......h', 'h......h', 'h......h', 'h......h', 'h......h'], { h: c.hair, l: c.hairLight }, 0.08);
  s.face('Head', 'bottom').fill(shade(c.skin, 0.9), 0.02);
  // second layer: the hood, red with a band of white fur around the face
  s.face('Head', 'top', 'over').fill(c.red).rect(0, 6, 8, 2, c.white, 0.03);
  s.face('Head', 'back', 'over').fill(c.red).rect(0, 7, 8, 1, c.redDark);
  s.face('Head', 'right', 'over').fill(c.red).rect(6, 0, 2, 8, c.white, 0.03).rect(0, 7, 6, 1, c.redDark);
  s.face('Head', 'left', 'over').fill(c.red).rect(0, 0, 2, 8, c.white, 0.03).rect(2, 7, 6, 1, c.redDark);
  s.face('Head', 'front', 'over').art(0, 0, ['wwwwwwww', 'wffffffw', 'w......w', 'w......w', 'w......w', 'w......w', 'w......w', 'w......w'], { w: c.white, f: c.fur }, 0.03);
  // body: a red coat, white fur down the middle, the hair over the shoulders
  s.all('Torso', c.red);
  s.face('Torso', 'front').rect(3, 0, 2, 12, c.white, 0.03).art(0, 0, ['hh....hh', 'hh....hh', 'hl....lh', 'h......h', 'h......h'], { h: c.hair, l: c.hairLight }, 0.08);
  for (const a of ARMS) {
    s.all(a, c.red);
    s.band(a, 7, 2, c.white, 'base', 0.03).band(a, 9, H - 9, c.skin, 'base', 0.03);
    s.face(a, 'bottom').fill(shade(c.skin, 0.92), 0.02);
  }
  // legs: white stockings with thin pink stripes, red boots with a white edge
  for (const l of LEGS) {
    s.all(l, c.sock, 'base', 0.02);
    s.band(l, 0, 2, c.skirt).band(l, 3, 1, c.pink, 'base', 0.03).band(l, 5, 1, c.pink, 'base', 0.03).band(l, 7, 1, c.pink, 'base', 0.03);
    s.band(l, 8, 1, c.white, 'base', 0.03).band(l, 9, 3, c.red);
    s.face(l, 'top').fill(c.skirt);
    s.face(l, 'bottom').fill(c.redDark);
  }
  // the skirt of the coat: wider than the body, white fur along its hem; the hair down the back
  const skirt = new Box([10, 4, 6], 24).all(c.red).band(3, 1, c.white, 0.03);
  skirt.face('front').rect(4, 0, 2, 4, c.white, 0.03);
  skirt.face('bottom').fill(c.skirt);
  const hair = new Box([8, 8, 1], 25).all(c.hair, 0.1);
  hair.face('back').art(0, 0, ['hhlhhlhh', 'hhhhhhhh', 'hlhhhhlh', 'hhhhlhhh', 'hhlhhhhh', 'hhhhhlhh', '.hhhhhh.', '..hhhh..'], { h: c.hair, l: c.hairLight }, 0.08);
  return { skin: s.b, extras: [
    { name: 'skirt', attach: 'Torso', size: [10, 4, 6], offset: [0, -5, 0], image: skirt.b },
    { name: 'hair', attach: 'Torso', size: [8, 8, 1], offset: [0, 2, 2.5], image: hair.b },
  ] };
}

// ---------------------------------------------------------------- Mikey: a green turtle, a yellow belly, a shell on the back

const MIK = {
  green: [104, 204, 76] as Color, greenDark: [62, 150, 56] as Color, greenLight: [150, 226, 110] as Color, belly: [246, 222, 104] as Color, bellyLine: [208, 170, 64] as Color,
  shell: [108, 82, 44] as Color, shellDark: [72, 52, 28] as Color, shellLight: [150, 118, 62] as Color, rim: [56, 122, 48] as Color,
};

function paintMikey(): { skin: Bitmap; extras: ExtraBox[] } {
  const s = new Skin(37), c = MIK;
  s.all('Head', c.green, 'base', 0.05);
  s.face('Head', 'top').art(1, 1, ['d....d', '......', '..dd..', '......', '.d..d.'], { d: c.greenDark });
  s.face('Head', 'back').art(1, 2, ['.d..d.', '......', 'd.dd.d'], { d: c.greenDark });
  // a lighter muzzle under the eyes
  s.face('Head', 'front').rect(1, 5, 6, 3, c.greenLight, 0.03);
  s.all('Torso', c.green, 'base', 0.05);
  // the belly plate: yellow with darker lines across and down the middle
  s.face('Torso', 'front').rect(1, 1, 6, 10, c.belly, 0.03).rect(1, 3, 6, 1, c.bellyLine).rect(1, 6, 6, 1, c.bellyLine).rect(1, 9, 6, 1, c.bellyLine)
    .rect(3, 1, 1, 10, c.bellyLine, 0.03).rect(0, 0, 8, 1, c.rim).rect(0, 11, 8, 1, c.rim);
  s.face('Torso', 'back').fill(c.shellDark);
  for (const l of LIMBS) {
    s.all(l, c.green, 'base', 0.05);
    s.band(l, 10, 2, c.greenDark, 'base', 0.05);
    s.face(l, 'bottom').fill(c.greenDark);
    s.face(l, 'front').art(1, 3, ['d.', '..', '.d'], { d: c.greenDark });
  }
  // the shell: a box on the back, brown plates with a green rim
  const shell = new Box([10, 11, 3], 38).all(c.rim);
  const plates = ['rrrrrrrrrr', 'rssdsssdsr', 'rslsdsdslr', 'rdssslsssr', 'rssdsssdsr', 'rslsssdslr', 'rsssdsssdr', 'rdsslssssr', 'rssdsssdsr', 'rslsdsdslr', 'rrrrrrrrrr'];
  shell.face('back').art(0, 0, plates, { r: c.rim, s: c.shell, d: c.shellDark, l: c.shellLight }, 0.05);
  shell.face('front').fill(c.shellDark);
  return { skin: s.b, extras: [{ name: 'shell', attach: 'Torso', size: [10, 11, 3], offset: [0, 0, 3.5], image: shell.b }] };
}

// ---------------------------------------------------------------- Love Curse: pink hair in two tails, a pink dress with a heart

const LOVE = {
  skin: [250, 214, 190] as Color, hair: [255, 122, 190] as Color, hairDark: [226, 84, 160] as Color, hairLight: [255, 172, 216] as Color, dress: [255, 150, 200] as Color,
  dressDark: [232, 96, 160] as Color, white: [252, 250, 252] as Color, heart: [232, 30, 80] as Color, sock: [252, 250, 252] as Color, shoe: [232, 60, 130] as Color,
};

function paintLove(): { skin: Bitmap; extras: ExtraBox[] } {
  const s = new Skin(51), c = LOVE;
  s.all('Head', c.skin, 'base', 0.03);
  s.face('Head', 'top').fill(c.hair, 0.08);
  s.face('Head', 'back').fill(c.hair, 0.08);
  for (const f of ['right', 'left'] as const) s.face('Head', f).rect(0, 0, 8, 6, c.hair, 0.08).rect(f === 'right' ? 0 : 3, 6, 5, 2, c.hair, 0.08);
  s.face('Head', 'front').art(0, 0, ['hhhhhhhh', 'hlhhhhlh', 'hh.hh.hh', 'h......h', 'h......h'], { h: c.hair, l: c.hairLight }, 0.06);
  s.face('Head', 'bottom').fill(shade(c.skin, 0.9), 0.02);
  // second layer: the hair's volume and a fringe with a parting
  s.face('Head', 'top', 'over').fill(c.hairLight, 0.08);
  s.face('Head', 'back', 'over').fill(c.hair, 0.08);
  for (const f of ['right', 'left'] as const) s.face('Head', f, 'over').rect(0, 0, 8, 5, c.hair, 0.08);
  s.face('Head', 'front', 'over').art(0, 0, ['hhlhhlhh', 'hlhhhhlh', 'hh.hh.hh', 'h......h'], { h: c.hair, l: c.hairLight }, 0.06);
  // the dress: pink, a white collar, a red heart on the chest
  s.all('Torso', c.dress);
  s.face('Torso', 'front').art(0, 0, ['.wwwwww.', '..wwww..'], { w: c.white }, 0.02).art(1, 4, ['.hh.hh', 'hhhhhh', 'hhhhhh', '.hhhh.', '..hh..'], { h: c.heart }, 0.03).rect(0, 11, 8, 1, c.dressDark);
  s.face('Torso', 'back').rect(0, 11, 8, 1, c.dressDark).rect(0, 0, 8, 1, c.white, 0.02);
  for (const a of ARMS) {
    s.all(a, c.skin, 'base', 0.03);
    s.band(a, 0, 4, c.dress).band(a, 4, 1, c.white, 'base', 0.02);
    s.face(a, 'top').fill(c.dress);
    s.face(a, 'bottom').fill(shade(c.skin, 0.92), 0.02);
  }
  for (const l of LEGS) {
    s.all(l, c.sock, 'base', 0.02);
    s.band(l, 0, 2, c.dressDark).band(l, 9, 3, c.shoe).band(l, 8, 1, c.heart, 'base', 0.03);
    s.face(l, 'top').fill(c.dressDark);
    s.face(l, 'bottom').fill(c.dressDark);
  }
  // the skirt, two tails of hair beside the head, a bow on top
  const skirt = new Box([10, 5, 6], 52).all(c.dress).band(4, 1, c.white, 0.02);
  skirt.face('front').art(4, 1, ['h.h', 'hhh', '.h.'], { h: c.heart }, 0.03);
  skirt.face('bottom').fill(c.dressDark);
  const tail = (seed: number) => { const b = new Box([2, 10, 2], seed).all(c.hair, 0.08); b.band(0, 1, c.heart, 0.03).band(8, 2, c.hairDark, 0.08); return b.b; };
  const bow = new Box([6, 2, 1], 55).all(c.heart, 0.04);
  bow.face('front').rect(2, 0, 2, 2, shade(c.heart, 0.75));
  return { skin: s.b, extras: [
    { name: 'skirt', attach: 'Torso', size: [10, 5, 6], offset: [0, -5.5, 0], image: skirt.b },
    { name: 'tail_r', attach: 'Head', size: [2, 10, 2], offset: [5.5, -3.5, 1], image: tail(53) },
    { name: 'tail_l', attach: 'Head', size: [2, 10, 2], offset: [-5.5, -3.5, 1], image: tail(54) },
    { name: 'bow', attach: 'Head', size: [6, 2, 1], offset: [0, 5.5, -1], image: bow.b },
  ] };
}

// ---------------------------------------------------------------- faces

/** How a hero's face is drawn: its colours, round eyes without lashes for the turtle, and what covers the skin's own
 *  face when the skin comes from a file (rows from `top` down take the tone). */
export interface FaceLook {
  iris: Color; irisDark: Color; lash: Color; brow: Color; mouth: Color; tongue: Color; blush: Color | null; white: Color;
  round?: boolean; cover?: { top: number; tone: Color } | null;
  /** the row of the 32 the eyes start at (14 unless the skin's own fringe comes lower) */
  eyeY?: number;
  /** what lies over the face after it is drawn: the hair of a skin from a file (its fringe and the hair beside the
   *  cheeks), a picture of the face's size with clear pixels where the face shows */
  hair?: Bitmap;
  /** two small fangs from the upper lip (a vampire), white on every mouth */
  fangs?: boolean;
  /** the skin's own face under the drawn one (skinFront): not drawn, the green of a sick face tints its skin */
  under?: Bitmap;
  /** how the eyes and brows are drawn. 'drawn' (the default): lashes, a shaded iris, thin slanted brows. 'flat': the
   *  look of a skin of the game and of the reference cartoons made from skins: an eye is a white box of whole skin
   *  pixels, the iris and the pupil are squares that change their size and place with the emotion, glints are
   *  squares, a shut eye is a bar of a darker skin tone, brows are blocks; no lashes and no outlines */
  style?: 'drawn' | 'flat';
  /** flat look: where the eyes are on the face, in pixels of the skin (0-8 from the face's top left; quarters allowed):
   *  x of the viewer's left and right eye, y, width and height of one eye (2 by 2 unless said) */
  eyes?: { x: [number, number]; y: number; w?: number; h?: number };
  /** rectangles [x, y, w, h] in pixels of the skin that take the skin's tone before a face is drawn: the skin's own
   *  eyes and mouth where the drawn ones do not lie over them */
  clear?: [number, number, number, number][];
  /** flat look: the colour of a shut eye's bar (a darker skin tone unless said) */
  lid?: Color;
  /** flat look: the size of the iris of an open eye in pixels of the skin, [width, height]: the inner half of the eye
   *  unless said (a skin's eye of a white and a coloured pixel); [0.5, 0.5] is a small square pupil in the white */
  irisBox?: [number, number];
  /** flat look: the iris of `irisBox` stands in the lower inner corner of the eye, the white above it and on its outer
   *  side (the reference's girl); without it a small iris is in the middle of the eye's height, a little off its inner edge */
  irisLow?: boolean;
  /** flat look: rows of the 32 the lower lid takes at the bottom of an open eye, a bar of the lid's colour under the
   *  white (2 unless said; 0: the white fills the eye's box) */
  lower?: number;
  /** flat look: a lighter square in the iris of an open eye (a skin whose eye has one) */
  glint?: boolean;
  /** flat look: joy with shining eyes (a large iris with two glints); without it joy keeps the open eyes of the look */
  sparkle?: boolean;
  /** false: no brows are drawn (a fringe lies where they would be, or the skin has its own) */
  brows?: boolean;
  /** the mouth of a face that does not speak. 'drawn' (the default): the emotion's own mouth. 'none': a shut mouth is
   *  not drawn (a skin without a mouth: the reference's heroes show a mouth when they grin, shout or speak), an open one
   *  is. 'skin': the skin's own mouth stays as it is in every emotion. The mouths of speech (.m1, .m2) are always drawn */
  restMouth?: 'drawn' | 'none' | 'skin';
  /** rectangles [x, y, w, h] in pixels of the skin that take the skin's tone before a mouth is drawn: the skin's own mouth */
  mouthClear?: [number, number, number, number][];
  /** flat look: the colour of the tears (the game's blue unless said) */
  tear?: Color;
  /** flat look: the eyes of an emotion of this hero instead of the ones FACE_SPECS gives (one kind, or the viewer's left
   *  and right): the reference draws each hero's emotions its own way. 'skin': the skin's own eye stays as it is, nothing
   *  is drawn (the reference's Mikey: calm, he looks with the dots of his skin, the white eyes only in a fright or in
   *  anger); 'skinLow': the skin's eye, the outer lower pixel of the eye's box, pressed down to its lower half (a sad,
   *  a crying eye) */
  eyesOf?: Partial<Record<FaceName, FlatEyes | [FlatEyes, FlatEyes]>>;
  /** flat look: a tear is a drop of one skin pixel under the outer column of each eye (the reference's Mikey), not a
   *  stream down to the chin; 'right' or 'left': one drop only, under the eye on that side of the picture (the owner,
   *  24.11: «2 слезы, оставь только правую сбоку, такие дубли не делай») */
  tearDrop?: boolean | 'right' | 'left';
  /** flat look: the glints of shining eyes (sparkle). 'outer' (the default, the reference's girl): a glint of half a skin
   *  pixel towards the iris's outer top, one of a quarter towards its inner bottom. 'inner' (the reference's Mikey): the
   *  iris a row taller, a glint two by three of the 32 at its inner top, a single one at its outer bottom, of a pale blue */
  glints?: 'outer' | 'inner';
  /** flat look: rows of the 32 from the bottom of an eye's box up to the bar of a shut eye (3 unless said; the
   *  reference's Mikey shuts his eyes in the lower half of the skin's eye pixel: 2) */
  shutRow?: number;
  /** the mouths of speech. 'drawn' (the default): the emotion's own family. 'skin': the skin's own mouth (the
   *  rectangles of mouthClear, as the skin draws them) squeezed to half its height (.m1) and stretched to one and a half
   *  (.m2): a hero whose mouth is part of his skin (the reference's Mikey, an open mouth with a red tongue) speaks with it */
  talkMouth?: 'drawn' | 'skin';
  /** the mouth at rest of an emotion of this hero instead of the one FACE_SPECS gives (the reference's girls keep a
   *  small mouth in joy and fright: 'o', 'smileOpen') */
  mouthOf?: Partial<Record<FaceName, Mouth>>;
  /** the two mouths of speech of this hero in every emotion (half open, open) instead of each emotion's family (the
   *  reference's girls speak with a small mouth: 'cute', 'o') */
  talkMouths?: [Mouth, Mouth];
  /** the row of the 32 every mouth of this hero starts at, instead of its own (the reference's girls: their eyes take
   *  rows 5 and 6 of the skin, the mouth sits right under them in row 7, 28 of the 32; what passes the chin is cut) */
  mouthTop?: number;
  /** the line round every drawn mouth (its edge pixels), the mouth's own colour inside it: the smooth mouth of the
   *  reference's JJ (a black line, white teeth, red inside, a pink tongue) */
  mouthLine?: Color;
}
/** the eyes a look may give an emotion (FaceLook.eyesOf) */
export type FlatEyes = 'open' | 'wide' | 'happy' | 'closed' | 'half' | 'squint' | 'angry' | 'heart' | 'cross' | 'glow' | 'sparkle' | 'skin' | 'skinLow';
const TEAR: Color = [86, 190, 250], TEAR_LIGHT: Color = [190, 232, 255], TOOTH: Color = [250, 250, 250];
/** the stream of tears of the flat look: its edges, its middle and the glint that runs in it */
const FLAT_TEAR_LIGHT: Color = [110, 196, 255], FLAT_TEAR_GLINT: Color = [215, 240, 255];
/** the strokes across a blush and the rim of a heart eye */
const BLUSH_LINE: Color = [255, 214, 222], HEART_RIM: Color = [120, 0, 30];
/** a heart eye of the flat look: 10x9, its rim `o`, its red `r`, a glint `h` */
const HEART_OUTLINED = ['.oo....oo.', 'ohro..orro', 'orrroorrro', 'orrrrrrrro', 'orrrrrrrro', '.orrrrrro.', '..orrrro..', '...orro...', '....oo....'];
/** the tears of the flat look: the blue of the reference's */
const FLAT_TEAR: Color = [0, 150, 255];
/** the glints of the shining eyes of the reference's Mikey: a pale blue, not the white of the eye */
const FLAT_GLINT: Color = [224, 228, 240];
export const HEART_EYE: Color = [240, 40, 110];

/** `sparkle` is drawn by the flat look only: the eyes of its joy (a large iris with two glints) */
type Eyes = 'open' | 'wide' | 'happy' | 'closed' | 'sob' | 'angry' | 'half' | 'squint' | 'heart' | 'cross' | 'glow' | 'sparkle' | 'skin' | 'skinLow';
type Brows = 'none' | 'flat' | 'up' | 'sad' | 'angry';
/** The mouths, by families: shut, half open and wide open of a smile (smile, smileOpen, grin, laugh, roar), of a plain
 *  mouth (flat, small, open, o, oBig), of a sad one (frown, frownOpen, wail, wailBig), of an angry one (grit, gritOpen),
 *  of a crooked one (smirk, smirkOpen) and of a queasy one (wavy, wavyOpen). */
type Mouth = 'smile' | 'smileOpen' | 'grin' | 'laugh' | 'roar' | 'smirk' | 'smirkOpen' | 'flat' | 'small' | 'open' | 'o' | 'oBig' | 'cute'
  | 'frown' | 'frownOpen' | 'wail' | 'wailBig' | 'grit' | 'gritOpen' | 'wavy' | 'wavyOpen';
interface FaceSpec { eyes: Eyes | [Eyes, Eyes]; brows: Brows; mouth: Mouth; talk: [Mouth, Mouth]; tears?: 0 | 1 | 2; blush?: boolean; sweat?: boolean; blink?: boolean; green?: boolean }

/** What each emotion is made of: the eyes (one kind or the viewer's left and right), the brows, the mouth at rest and the
 *  two mouths of speech. The three mouths of an emotion are of its own family and of three sizes, so a hero who speaks
 *  always moves the mouth (ADR 0012, decision 52): no mouth of speech is the mouth at rest, the half open one (.m1) is
 *  not the wide open one (.m2), each pair differs in at least MOUTH_MIN of the mouth's box (mouthProblems). */
export const FACE_SPECS: Record<FaceName, FaceSpec> = {
  calm: { eyes: 'open', brows: 'none', mouth: 'smile', talk: ['smileOpen', 'open'], blink: true },
  joy: { eyes: 'happy', brows: 'none', mouth: 'grin', talk: ['smileOpen', 'laugh'], blush: true },
  laugh: { eyes: 'happy', brows: 'up', mouth: 'laugh', talk: ['smileOpen', 'roar'], blush: true },
  cry: { eyes: 'sob', brows: 'sad', mouth: 'wail', talk: ['frownOpen', 'wailBig'], tears: 1 },
  cry2: { eyes: 'sob', brows: 'sad', mouth: 'wail', talk: ['frownOpen', 'wailBig'], tears: 2 },
  sad: { eyes: 'half', brows: 'sad', mouth: 'frown', talk: ['frownOpen', 'open'], blink: true },
  fear: { eyes: 'wide', brows: 'up', mouth: 'wail', talk: ['o', 'wailBig'], sweat: true },
  surprise: { eyes: 'wide', brows: 'up', mouth: 'o', talk: ['open', 'oBig'], blink: true },
  worry: { eyes: 'open', brows: 'sad', mouth: 'frown', talk: ['frownOpen', 'open'], blink: true },
  anger: { eyes: 'angry', brows: 'angry', mouth: 'grit', talk: ['gritOpen', 'wail'], blink: true },
  shout: { eyes: 'angry', brows: 'angry', mouth: 'wail', talk: ['gritOpen', 'wailBig'] },
  smug: { eyes: 'half', brows: 'flat', mouth: 'smirk', talk: ['smirkOpen', 'open'], blink: true },
  wink: { eyes: ['open', 'happy'], brows: 'none', mouth: 'grin', talk: ['smileOpen', 'laugh'], blush: true },
  love: { eyes: 'heart', brows: 'none', mouth: 'grin', talk: ['smileOpen', 'laugh'], blush: true },
  dizzy: { eyes: 'cross', brows: 'sad', mouth: 'wavy', talk: ['wavyOpen', 'oBig'] },
  closed: { eyes: 'closed', brows: 'none', mouth: 'smile', talk: ['smileOpen', 'open'] },
  // episode 2: the face goes green from a smell (garlic), and the red eyes of a vampire that glow in the dark. The whole
  // skin of the face goes a little green, the cheeks and under the eyes a little more (sickTint); the eyes squint, the
  // mouth stays a mouth over it
  sick: { eyes: 'squint', brows: 'sad', mouth: 'wavy', talk: ['wavyOpen', 'open'], sweat: true, blink: true, green: true },
  glow: { eyes: 'glow', brows: 'angry', mouth: 'smirk', talk: ['smirkOpen', 'gritOpen'] },
};

/** every face a hero's library has: each emotion, its mouths of speech, and those with its eyes shut for a blink */
export function faceKeys(): string[] {
  const out: string[] = [];
  for (const n of FACE_NAMES) for (const m of MOUTH_SUFFIX) { out.push(`${n}${m}`); if (FACE_SPECS[n].blink) out.push(`${n}.blink${m}`); }
  return out;
}

class Canvas {
  readonly b = bitmap(FACE_SIZE, FACE_SIZE);
  px(x: number, y: number, c: Color): this { put(this.b, Math.round(x), Math.round(y), c); return this; }
  rect(x: number, y: number, w: number, h: number, c: Color): this { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) put(this.b, i, j, c); return this; }
  /** a filled ellipse inside the box x..x+w-1, y..y+h-1 */
  oval(x: number, y: number, w: number, h: number, c: Color): this {
    const cx = x + (w - 1) / 2, cy = y + (h - 1) / 2, rx = w / 2, ry = h / 2;
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (((i - cx) / rx) ** 2 + ((j - cy) / ry) ** 2 <= 1.02) put(this.b, i, j, c);
    return this;
  }
  /** a line two pixels thick from (x0, y0) to (x1, y1) */
  line(x0: number, y0: number, x1: number, y1: number, c: Color, thick = 2): this {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let k = 0; k <= n; k++) { const x = Math.round(x0 + ((x1 - x0) * k) / n), y = Math.round(y0 + ((y1 - y0) * k) / n); for (let t = 0; t < thick; t++) put(this.b, x, y + t, c); }
    return this;
  }
  art(x: number, y: number, rows: string[], palette: Record<string, Color>): this {
    rows.forEach((row, j) => [...row].forEach((ch, i) => { const c = palette[ch]; if (c) put(this.b, x + i, y + j, c); }));
    return this;
  }
}

// the eyes stand in boxes eight wide from x = 4 (the viewer's left) and x = 20, ten tall from y = 14
const EYE_X = [4, 20] as const, EYE_Y = 14, EYE_W = 8, EYE_H = 10;
const HEART_ART = ['.rr..rr.', 'rrrrrrrr', 'rhrrrrrr', 'rrrrrrrr', '.rrrrrr.', '..rrrr..', '...rr...'];

/** the eyes of the flat look unless the look says its own: two by two skin pixels at x 1 and 5, y 4 (the commonest skin) */
const FLAT_EYES = { x: [1, 5], y: 4, w: 2, h: 2 } as const;
interface EyeBox { x: number; y: number; w: number; h: number }
/** the box an eye is drawn in, pixels of the 32 */
function eyeBox(k: FaceLook, side: 0 | 1): EyeBox {
  if (k.style !== 'flat') return { x: EYE_X[side], y: k.eyeY ?? EYE_Y, w: EYE_W, h: EYE_H };
  const e = k.eyes ?? FLAT_EYES, q = FACE_SIZE / 8;
  return { x: Math.round(e.x[side] * q), y: Math.round(e.y * q), w: Math.round((e.w ?? FLAT_EYES.w) * q), h: Math.round((e.h ?? FLAT_EYES.h) * q) };
}
/** a square spiral in an eye of eight by eight: knocked silly */
const SPIRAL_ART = ['dddddddd', 'd......d', 'd.dddd.d', 'd.d..d.d', 'd.d.dd.d', 'd.d....d', 'd.dddddd', 'd.......'];

/** An eye of the flat look, measured on the reference cartoon (Takuto, «Dark JJ Sister Is Marrying JJ?!»): squares
 *  only. An open eye is the white with the iris on its inner side over a bar of the lower lid; a shut eye is that bar
 *  alone; a wide eye is a taller white with a small square pupil and no lid; the eyes of joy have a large iris with two
 *  glints. The inner side of an eye is the one towards the nose. */
function drawFlatEye(g: Canvas, kind: Eyes, side: 0 | 1, k: FaceLook): void {
  const { x, y, w, h } = eyeBox(k, side), half = Math.floor(w / 2), q = FACE_SIZE / 8;
  const tone = k.cover?.tone ?? SKIN_FALLBACK, lid = k.lid ?? ([clamp8(tone[0] * 0.88), clamp8(tone[1] * 0.79), clamp8(tone[2] * 0.68)] as Color);
  /** x of a block `bw` wide that starts `d` pixels from the inner edge of the eye */
  const inner = (d: number, bw: number) => (side === 0 ? x + w - d - bw : x + d);
  const outerX = side === 0 ? x : x + w - half, innerX = side === 0 ? x + w - half : x;
  const lower = Math.max(0, Math.min(h - 2, k.lower ?? 2));
  // the iris: the inner half of the eye, or the look's own square a little off the inner edge in the middle of the white
  const iw = k.irisBox ? Math.min(w, Math.max(1, Math.round(k.irisBox[0] * q))) : half, ih0 = k.irisBox ? Math.max(1, Math.round(k.irisBox[1] * q)) : h;
  const off = k.irisBox && !k.irisLow ? Math.floor((w - iw) / 3) : 0;
  /** the white `rows` tall from row `top` of the box with the iris in it, the lower lid under it down to the box's end */
  const open = (top: number, rows: number) => {
    const ih = Math.min(ih0, rows), iy = k.irisLow ? top + rows - ih : top + Math.floor((rows - ih) / 2);
    g.rect(x, y, w, h, tone).rect(x, y + top, w, rows, k.white).rect(inner(off, iw), y + iy, iw, ih, k.iris);
    if (k.glint && ih >= 4 && iw >= 4) g.rect(inner(off + iw - 3, 2), y + iy + 1, 2, 2, mixC(k.iris, k.white, 0.6));
    if (top + rows < h) g.rect(x, y + top + rows, w, h - top - rows, lid);
  };
  switch (kind) {
    case 'open': open(0, h - lower); break;
    case 'half':
      // the lower lid a row higher: a sad or a bored eye
      open(0, h - Math.max(lower, 2) - 1);
      break;
    case 'squint':
      // lids from above and from below, a slit between
      open(2, h - 2 - Math.max(lower, 2));
      break;
    case 'angry':
      // a brow of two steps down to the nose that cuts the eye
      open(0, h - lower); g.rect(outerX, y, w - half, 1, k.lash).rect(innerX, y, half, 1, tone).rect(innerX, y + 1, half, 2, k.lash);
      break;
    case 'wide':
      // the white a row taller above and below, the pupil a small square in its middle, no lid
      g.rect(x, y - 1, w, h + 2, k.white).rect(x + half - 1, y + Math.floor(h / 2) - 1, 2, 2, k.iris);
      break;
    case 'sparkle': {
      // joy: the white a row taller above, the iris three quarters of it from its inner lower corner, a glint of half a
      // skin pixel towards its outer top and one of a quarter towards its inner bottom, the lid under the white.
      // Mikey's (glints 'inner', measured at 2:30 of the reference): the iris a row taller, the large glint at its inner
      // top, the small one at its outer bottom, both a pale blue
      const own = k.glints === 'inner', sw = w - 2, sh = own ? h - 1 : h - 2;
      g.rect(x, y - 1, w, h + 1, k.white).rect(inner(0, sw), y + h - sh, sw, sh, k.iris);
      if (own) g.rect(inner(1, 2), y + h - sh + 1, 2, 3, FLAT_GLINT).px(inner(sw - 2, 1), y + h - 2, FLAT_GLINT);
      else g.rect(inner(sw - 3, 2), y + h - sh + 1, 2, 2, k.white).px(inner(1, 1), y + h - 2, k.white);
      // (Mikey's shining eye has no lid under it: the white goes down to his mouth)
      if (!own || lower) g.rect(x, y + h, w, 2, lid);
      break;
    }
    case 'skin':
      // the skin's own eye, as the skin draws it: nothing over it
      break;
    case 'skinLow': {
      // the skin's eye (the outer lower pixel of the box) pressed to its lower half: its upper half takes the skin's tone
      const ex = side === 0 ? x : x + w - q, ey = y + h - q, hq = Math.floor(q / 2);
      g.rect(ex, ey, q, hq, tone).rect(ex, ey + hq, q, q - hq, k.iris);
      break;
    }
    case 'happy':
      // shut with a smile: an arc of blocks, its ends down
      g.rect(x, y, w, h, tone).rect(x + 1, y + 2, w - 2, 2, k.lash).rect(x, y + 4, 2, 2, k.lash).rect(x + w - 2, y + 4, 2, 2, k.lash);
      break;
    case 'closed':
      g.rect(x, y, w, h, tone).rect(x, y + h - (k.shutRow ?? 3), w, 2, lid);
      break;
    case 'sob':
      // squeezed shut: an arc of blocks, its ends up
      g.rect(x, y, w, h, tone).rect(x, y + 2, 2, 2, k.lash).rect(x + w - 2, y + 2, 2, 2, k.lash).rect(x + 1, y + 4, w - 2, 2, k.lash);
      break;
    case 'heart':
      // a heart a pixel larger than the eye on every side, outlined in a dark red, a glint at its upper left
      g.rect(x, y, w, h, tone).art(x - 1, y - 1, HEART_OUTLINED, { o: HEART_RIM, r: HEART_EYE, h: [255, 215, 225] });
      break;
    case 'glow':
      // a red pupil with a hot middle in the white, no lid
      g.rect(x, y, w, h, k.white).rect(x + half - 2, y + Math.floor(h / 2) - 2, 4, 4, GLOW_EYE[1]).rect(x + half - 1, y + Math.floor(h / 2) - 1, 2, 2, GLOW_EYE[2]);
      break;
    default:
      g.rect(x, y, w, h, k.white).art(x, y, SPIRAL_ART, { d: k.lash });
  }
}

function drawEye(g: Canvas, kind: Eyes, side: 0 | 1, k: FaceLook): void {
  if (k.style === 'flat') { drawFlatEye(g, kind, side, k); return; }
  const x = EYE_X[side], y = k.eyeY ?? EYE_Y;
  const lashCorner = () => { if (!k.round) g.rect(side === 0 ? x - 1 : x + EYE_W, y, 1, 2, k.lash); };
  switch (kind) {
    case 'open': case 'angry': case 'half': case 'squint': {
      if (k.round) {
        g.oval(x, y, EYE_W, EYE_H, k.white).oval(x + 2, y + 3, 4, 5, k.irisDark).rect(x + 2, y + 3, 2, 2, TOOTH);
      } else {
        g.rect(x, y + 1, EYE_W, EYE_H - 1, k.white).rect(x, y, EYE_W, 1, k.lash);
        g.rect(x + 2, y + 2, 5, 7, k.iris).rect(x + 2, y + 2, 5, 3, k.irisDark).rect(x + 3, y + 4, 3, 3, k.irisDark);
        g.rect(x + 2, y + 2, 2, 2, TOOTH).px(x + 6, y + 8, TOOTH);
        g.rect(x, y + EYE_H - 1, EYE_W, 1, shade(k.lash, 1.6));
        lashCorner();
      }
      // a lid from above: half of the eye for a bored or sad look, a slant towards the nose for an angry one
      if (kind === 'half') { g.rect(x, y, EYE_W, 4, k.cover?.tone ?? SKIN_FALLBACK).rect(x, y + 4, EYE_W, 1, k.lash); }
      // a squint: the upper lid as the half eye's, the lower one pushed up by the cheek, a slit of the eye between
      if (kind === 'squint') {
        const lid = k.cover?.tone ?? SKIN_FALLBACK;
        g.rect(x, y, EYE_W, 3, lid).rect(x, y + 3, EYE_W, 1, k.lash).rect(x, y + EYE_H - 2, EYE_W, 2, lid).rect(x + 1, y + EYE_H - 2, EYE_W - 2, 1, shade(k.lash, 1.6));
      }
      if (kind === 'angry') {
        for (let i = 0; i < EYE_W; i++) { const cut = Math.round(((side === 0 ? i : EYE_W - 1 - i) / (EYE_W - 1)) * 4); g.rect(x + i, y - 1, 1, cut + 1, k.cover?.tone ?? SKIN_FALLBACK); g.rect(x + i, y + cut, 1, 1, k.lash); }
      }
      break;
    }
    case 'wide':
      if (k.round) g.oval(x - 1, y - 1, EYE_W + 2, EYE_H + 2, k.white).oval(x + 3, y + 3, 3, 4, k.irisDark).px(x + 3, y + 3, TOOTH);
      else { g.rect(x, y - 1, EYE_W, EYE_H + 2, k.white).rect(x, y - 2, EYE_W, 1, k.lash).rect(x + 3, y + 2, 3, 4, k.iris).rect(x + 4, y + 3, 1, 2, k.irisDark).px(x + 3, y + 2, TOOTH); lashCorner(); }
      break;
    case 'happy':
      // an arc, its ends down
      g.line(x, y + 6, x + 2, y + 3, k.lash).line(x + 2, y + 3, x + 5, y + 3, k.lash).line(x + 5, y + 3, x + 7, y + 6, k.lash);
      break;
    case 'closed':
      g.rect(x, y + 5, EYE_W, 2, k.lash).rect(side === 0 ? x : x + EYE_W - 1, y + 7, 1, 1, k.lash);
      break;
    case 'sob':
      // squeezed shut: an arc, its ends up
      g.line(x, y + 3, x + 2, y + 6, k.lash).line(x + 2, y + 6, x + 5, y + 6, k.lash).line(x + 5, y + 6, x + 7, y + 3, k.lash);
      break;
    case 'heart':
      g.art(x, y + 1, HEART_ART, { r: HEART_EYE, h: [255, 190, 210] });
      break;
    case 'glow': {
      // the whole eye red, lighter to its middle, a hot spot in it; the lid slants to the nose as an angry one
      g.rect(x, y + 1, EYE_W, EYE_H - 1, GLOW_EYE[0]).rect(x + 1, y + 2, EYE_W - 2, EYE_H - 3, GLOW_EYE[1]).rect(x + 3, y + 4, 2, 3, GLOW_EYE[2]);
      for (let i = 0; i < EYE_W; i++) { const cut = Math.round(((side === 0 ? i : EYE_W - 1 - i) / (EYE_W - 1)) * 3); g.rect(x + i, y, 1, cut + 1, k.cover?.tone ?? SKIN_FALLBACK); g.rect(x + i, y + cut, 1, 1, k.lash); }
      break;
    }
    default:
      // a cross: knocked silly
      g.line(x + 1, y + 1, x + 6, y + 7, k.lash).line(x + 6, y + 1, x + 1, y + 7, k.lash);
  }
}
const SKIN_FALLBACK: Color = [240, 200, 164];
/** the eye of a vampire in the dark: a deep red rim, a bright red, a hot middle */
export const GLOW_EYE: readonly [Color, Color, Color] = [[150, 10, 20], [255, 36, 36], [255, 214, 190]];
/** the green a face that feels sick goes to: its skin is mixed towards it (sickTint) */
export const SICK_GREEN: Color = [60, 196, 96];
/** on a green turtle the same green would not show: its sick colour is a pale yellow-green */
export const SICK_TURTLE: Color = [214, 214, 96];
/** how far the skin goes to the sick colour: the whole face evenly, the cheeks a little deeper in three steps from their
 *  rim to their middle (a soft shade, not a patch with an edge), a row under each eye deeper still, as a shadow */
export const SICK_MIX = { even: 0.42, rim: 0.46, mid: 0.5, cheek: 0.54, under: 0.62 } as const;
const mixC = (a: Color, b: Color, t: number): Color => [clamp8(a[0] + (b[0] - a[0]) * t), clamp8(a[1] + (b[1] - a[1]) * t), clamp8(a[2] + (b[2] - a[2]) * t)];
/** how near (the sum of the channels) a pixel of a skin is to its tone to be skin: the grain of a painted skin stays
 *  within about 40, a light strand of hair (Love Curse's fringe, 73) is not skin */
const SKIN_NEAR = 60;
const dist = (a: readonly number[], b: readonly number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

/** The green over a face that feels sick (decision 52, redone after the coordinator's frame of act 3: a lower half of
 *  green with a checkered edge read as a thing on the face). Every pixel of skin on the face goes the same way to the
 *  sick colour, from the top of the forehead to the chin: the cover of the skin's tone and the lids of that tone, and
 *  where the face is clear, the skin under it (`under`: its own colour, grain and all, within SKIN_NEAR of the tone; a
 *  turtle is skin all over). The cheeks (an oval under each eye) and a row under each eye go a little deeper, as a
 *  shade does: no row of the face where the colour changes across its whole width. Eyes, brows, the sweat and the hair
 *  stay; the mouth is drawn over it. */
function sickTint(g: Canvas, k: FaceLook): void {
  const tone = k.cover?.tone ?? SKIN_FALLBACK, c = k.round ? SICK_TURTLE : SICK_GREEN;
  const boxes = [eyeBox(k, 0), eyeBox(k, 1)];
  const eyeBottom = boxes[0].y + boxes[0].h, cy = eyeBottom + 2.5;
  const cheek = (x: number, y: number, r: number) => [5.5, 25.5].some((cx) => ((x - cx) / (3.6 * r)) ** 2 + ((y - cy) / (2.8 * r)) ** 2 <= 1);
  const underEye = (x: number, y: number) => y === eyeBottom && boxes.some((b) => x >= b.x + 1 && x <= b.x + b.w - 2);
  for (let y = 0; y < FACE_SIZE; y++) for (let x = 0; x < FACE_SIZE; x++) {
    const o = (y * FACE_SIZE + x) * 4, d = g.b.data;
    let base: Color | null = null;
    if (d[o + 3] > 127) { if (d[o] === tone[0] && d[o + 1] === tone[1] && d[o + 2] === tone[2]) base = tone; }
    else if (k.under) { const u: Color = [k.under.data[o], k.under.data[o + 1], k.under.data[o + 2]]; if (k.round || dist(u, tone) <= SKIN_NEAR) base = u; }
    if (!base) continue;
    const t = underEye(x, y) ? SICK_MIX.under : cheek(x, y, 0.5) ? SICK_MIX.cheek : cheek(x, y, 0.75) ? SICK_MIX.mid : cheek(x, y, 1) ? SICK_MIX.rim : SICK_MIX.even;
    g.px(x, y, mixC(base, c, t));
  }
}

function drawBrow(g: Canvas, kind: Brows, side: 0 | 1, k: FaceLook): void {
  if (kind === 'none') return;
  if (k.style === 'flat') {
    // two blocks over the eye, the inner one (towards the nose) higher or lower than the outer one
    const b = eyeBox(k, side), half = Math.floor(b.w / 2), top = b.y - 4;
    const outer = side === 0 ? b.x : b.x + b.w - half, inner = side === 0 ? b.x + b.w - half : b.x;
    const dy = kind === 'flat' ? [0, 0] : kind === 'up' ? [-1, -2] : kind === 'sad' ? [1, -1] : [-1, 1];
    g.rect(outer, top + dy[0], b.w - half, 2, k.brow).rect(inner, top + dy[1], half, 2, k.brow);
    return;
  }
  const x = EYE_X[side], y = (k.eyeY ?? EYE_Y) - 4;
  // the inner end is the one towards the nose
  const inX = side === 0 ? x + EYE_W - 1 : x, outX = side === 0 ? x : x + EYE_W - 1;
  if (kind === 'flat') g.line(outX, y + 1, inX, y + 1, k.brow);
  else if (kind === 'up') g.line(outX, y - 1, inX, y - 2, k.brow);
  else if (kind === 'sad') g.line(outX, y + 1, inX, y - 2, k.brow);
  else g.line(outX, y - 1, inX, y + 2, k.brow);
}

/** Every mouth as pixel rows: M the mouth's colour, T the tongue, W teeth, '.' the face under it. `top` is its first row
 *  of the 32, each row is centred on the face's middle (x 16); `wide`: the turtle's mouth grows by two columns on each
 *  side of its middle (a row's middle pixel repeated). `lip` is the row of its upper lip: fangs hang from it, two pixels
 *  long, under a shut mouth below its line and inside an open one. */
const MOUTH_ART: Record<Mouth, { top: number; rows: string[]; wide?: boolean; lip: number }> = {
  smile: { top: 26, lip: 27, wide: true, rows: ['M........M', '.MMMMMMMM.'] },
  smileOpen: { top: 26, lip: 26, wide: true, rows: ['MMMMMMMMMM', '.MWWWWWWM.', '..MTTTTM..', '...MMMM...'] },
  grin: { top: 25, lip: 25, wide: true, rows: ['MMMMMMMMMM', '.WWWWWWWW.', '.MTTTTTTM.', '..MMMMMM..'] },
  laugh: { top: 24, lip: 24, wide: true, rows: ['MMMMMMMMMMMM', '.WWWWWWWWWW.', '.MMMMMMMMMM.', '.MMTTTTTTMM.', '.MMTTTTTTMM.', '..MMMMMMMM..'] },
  roar: { top: 24, lip: 24, wide: true, rows: ['MMMMMMMMMMMMMM', 'MWWWWWWWWWWWWM', '.MMMMMMMMMMMM.', '.MMMTTTTTTMMM.', '..MTTTTTTTTM..', '..MMTTTTTTMM..', '....MMMMMM....'] },
  smirk: { top: 25, lip: 27, rows: ['..........M.', '........MM..', '..MMMMMM....'] },
  smirkOpen: { top: 24, lip: 25, rows: ['...........M', '.....MMMMMM.', '..MMMWWWWM..', '..MMTTTTM...', '..MMTTTTM...', '...MMMMM....'] },
  flat: { top: 27, lip: 27, rows: ['MMMMMM'] },
  small: { top: 26, lip: 26, rows: ['MMMM', 'MMMM'] },
  open: { top: 25, lip: 25, wide: true, rows: ['.MMMMMM.', 'MMMMMMMM', 'MMMMMMMM', 'MTTTTTTM', '.MTTTTM.'] },
  o: { top: 25, lip: 25, rows: ['.MMM.', 'MMMMM', 'MTTTM', 'MTTTM', '.MMM.'] },
  // the small open mouth of the reference's girls (3:04-3:08): a straight upper lip, dark inside, the tongue at its bottom
  cute: { top: 26, lip: 26, rows: ['MMMMMM', 'MMTTMM', '.MMMM.'] },
  oBig: { top: 24, lip: 24, rows: ['..MMMM..', '.MMMMMM.', 'MMMMMMMM', 'MMTTTTMM', 'MMTTTTMM', 'MMTTTTMM', '.MTTTTM.', '..MMMM..'] },
  frown: { top: 26, lip: 26, wide: true, rows: ['.MMMMMMMM.', 'M........M'] },
  frownOpen: { top: 24, lip: 24, wide: true, rows: ['...MMMM...', '..MMMMMM..', '.MMMMMMMM.', '.MMTTTTMM.', 'MM......MM'] },
  wail: { top: 24, lip: 24, wide: true, rows: ['.MMMMMMMM.', 'MMWWWWWWMM', 'MMMMMMMMMM', 'MMTTTTTTMM', 'MMTTTTTTMM', 'MMTTTTTTMM', '.MMMMMMMM.'] },
  wailBig: { top: 24, lip: 24, wide: true, rows: ['..MMMMMMMM..', '.MMWWWWWWMM.', 'MMMMMMMMMMMM', 'MMMTTTTTTMMM', 'MMTTTTTTTTMM', 'MMTTTTTTTTMM', '.MMTTTTTTMM.', '..MMMMMMMM..'] },
  grit: { top: 25, lip: 25, rows: ['MMMMMMMMMM', 'MWMWMWMWMM', 'MWMWMWMWMM', 'MMMMMMMMMM'] },
  gritOpen: { top: 24, lip: 24, wide: true, rows: ['MMMMMMMMMMMM', 'MWMWMWMWMWMM', 'MMMMMMMMMMMM', 'MMMTTTTTTMMM', 'MWMWMWMWMWMM', 'MMMMMMMMMMMM'] },
  wavy: { top: 26, lip: 26, rows: ['.MM...MM..', 'M..M.M..M.', '....M....M'] },
  wavyOpen: { top: 25, lip: 25, rows: ['.MM....MM.', 'M..MMMM..M', 'M.MMTTMM.M', '..MMMMMM..'] },
};

/** the mouths that are shut: a look without a mouth at rest (restMouth 'none') does not draw them */
const SHUT_MOUTHS: ReadonlySet<Mouth> = new Set<Mouth>(['smile', 'flat', 'small', 'frown', 'smirk', 'wavy']);

function drawMouth(g: Canvas, kind: Mouth, k: FaceLook): void {
  const m = MOUTH_ART[kind], grow = m.wide && k.round ? 2 : 0; // the turtle's mouth is wider
  const rows = grow ? m.rows.map((r) => r.slice(0, r.length / 2) + r[r.length / 2].repeat(2 * grow) + r.slice(r.length / 2)) : m.rows;
  const top = k.mouthTop ?? m.top;
  // a mouth with a line (the owner of 24.11, #9: «гладкий рот: чёрный контур, белые зубы, красный внутри, розовый
  // язык»): a pixel of the mouth's colour at the shape's edge takes the line, the inside keeps the mouth's red
  const at = (j: number, i: number) => (rows[j]?.[i] ?? '.') !== '.';
  const lined = k.mouthLine ? rows.map((r, j) => [...r].map((ch, i) => (ch === 'M' && (!at(j - 1, i) || !at(j + 1, i) || !at(j, i - 1) || !at(j, i + 1)) ? 'L' : ch)).join('')) : rows;
  lined.forEach((r, j) => { if (top + j < FACE_SIZE) g.art(16 - Math.floor(r.length / 2), top + j, [r], { M: k.mouth, T: k.tongue, W: TOOTH, L: k.mouthLine ?? k.mouth }); });
}

/** the row of the upper lip of each mouth (MOUTH_ART) */
const LIP = Object.fromEntries(Object.entries(MOUTH_ART).map(([n, m]) => [n, m.lip])) as Record<Mouth, number>;
function drawFangs(g: Canvas, m: Mouth, k?: FaceLook): void {
  // a mouth moved to its own row (mouthTop) takes its lip along, and a narrow one there has its fangs at its corners
  // (the episode 2 vampire keeps its fangs where they were)
  const art = MOUTH_ART[m], y = (k?.mouthTop !== undefined ? k.mouthTop + LIP[m] - art.top : LIP[m]) + 1;
  const len = Math.max(...art.rows.map((r) => r.length)), x0 = 16 - Math.floor(len / 2), [a, b] = len < 8 && k?.mouthTop !== undefined ? [x0 + 1, x0 + len - 2] : [13, 18];
  g.rect(a, y, 1, 2, TOOTH).rect(b, y, 1, 2, TOOTH).px(a, y + 1, [228, 228, 236]).px(b, y + 1, [228, 228, 236]);
}

// ---------------------------------------------------------------- emotes over a head

/** The signs over a head (the owner, 24.11: «иконки сделай более красивыми популярными»): the popular emoji look,
 *  smooth, in a white speech bubble with a dark rim. Each is drawn in shapes on a picture of EMOTE_SIZE, four samples a
 *  pixel each way (its edges smooth): `draw(fill)` paints the sign in the bubble's middle (24, 22 the centre of a
 *  sign about 30 across). The game has none of them; they are painted here. */
export const EMOTE_SIZE = 64;
type Shape = (x: number, y: number) => boolean;
type Fill = (shape: Shape, c: Color) => void;
const disc = (cx: number, cy: number, r: number): Shape => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const oval = (cx: number, cy: number, rx: number, ry: number): Shape => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const box = (x0: number, y0: number, w: number, h: number, r = 0): Shape => (x, y) => {
  if (x < x0 || y < y0 || x > x0 + w || y > y0 + h) return false;
  const dx = Math.max(x0 + r - x, 0, x - (x0 + w - r)), dy = Math.max(y0 + r - y, 0, y - (y0 + h - r));
  return dx * dx + dy * dy <= r * r;
};
const poly = (pts: number[][]): Shape => (x, y) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
/** a thick line from a to b with round ends */
const stroke = (ax: number, ay: number, bx: number, by: number, r: number): Shape => (x, y) => {
  const vx = bx - ax, vy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)));
  return (x - ax - t * vx) ** 2 + (y - ay - t * vy) ** 2 <= r * r;
};
/** a thick arc round (cx, cy) from angle a0 to a1 (degrees, 0 to the right, growing clockwise as y goes down) */
const arc = (cx: number, cy: number, r: number, w: number, a0: number, a1: number): Shape => (x, y) => {
  const d = Math.hypot(x - cx, y - cy);
  if (Math.abs(d - r) > w / 2) return false;
  let a = (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
  while (a < a0) a += 360;
  return a <= a1;
};
const either = (...xs: Shape[]): Shape => (x, y) => xs.some((f) => f(x, y));

const RIM: Color = [30, 30, 36], PAPER: Color = [255, 255, 255];
export const EMOTE_ICONS: Record<string, { draw: (fill: Fill) => void }> = {
  // a white thumb up on a blue disc (the like of the video sites)
  like: { draw: (f) => {
    f(disc(32, 24, 17), [32, 104, 228]); f(disc(32, 24, 17.5), [32, 104, 228]);
    f(box(21, 21, 5, 13, 1.2), PAPER);
    f(either(box(27, 21, 13, 13, 3), poly([[27, 22], [30, 12], [33, 11], [35, 13], [33.5, 21]])), PAPER);
    for (const y of [25, 28.5, 32]) f(box(36, y - 0.6, 4.5, 1.2), [200, 215, 245]);
  } },
  // a red heart with a shine
  heart: { draw: (f) => {
    const heart = either(disc(25, 19, 8.5), disc(39, 19, 8.5), poly([[16.8, 21], [47.2, 21], [32, 38]]));
    f(heart, [222, 32, 62]);
    f(either(disc(25, 18, 5.5), disc(39, 18, 5.5), poly([[20, 20], [44, 20], [32, 32]])), [242, 58, 86]);
    f(oval(23, 15.5, 3, 2.2), [255, 214, 222]);
  } },
  // a red question mark with a shine
  question: { draw: (f) => {
    const q = either(arc(32, 17, 7.5, 5.5, 180, 405), stroke(37.3, 22.3, 32, 27, 2.75), stroke(32, 27, 32, 30, 2.75), disc(32, 36.5, 3.4));
    f(q, [226, 36, 46]);
    f(arc(32, 17, 7.5, 1.4, 205, 250), [255, 190, 190]);
  } },
  // a red exclamation mark with a shine
  exclaim: { draw: (f) => {
    f(either(poly([[27.5, 8], [36.5, 8], [34.5, 29], [29.5, 29]]), disc(32, 8.8, 4.5), disc(32, 36, 3.6)), [226, 36, 46]);
    f(stroke(30.2, 10, 30.8, 22, 0.9), [255, 190, 190]);
  } },
  // a glowing light bulb with rays and a grey screw cap
  idea: { draw: (f) => {
    for (const a of [-160, -125, -90, -55, -20]) {
      const r = (a * Math.PI) / 180;
      f(stroke(32 + Math.cos(r) * 13.5, 22 + Math.sin(r) * 13.5, 32 + Math.cos(r) * 16.5, 22 + Math.sin(r) * 16.5, 1.3), [255, 176, 32]);
    }
    f(either(disc(32, 22, 10), poly([[25.5, 26.5], [38.5, 26.5], [36.5, 33], [27.5, 33]])), [255, 206, 40]);
    f(disc(32, 23, 6.5), [255, 226, 96]);
    f(oval(28.5, 18.5, 2.3, 3.2), [255, 252, 220]);
    f(box(27.5, 33, 9, 2.6, 1), [150, 152, 162]); f(box(28, 35.6, 8, 2.4, 1), [118, 120, 132]); f(box(29.5, 38, 5, 2.2, 1), [150, 152, 162]);
  } },
};
/** The picture of an emote: the bubble (an oval with a tail at its lower left) with its sign inside. */
export function paintEmote(icon: string): Bitmap {
  const e = EMOTE_ICONS[icon];
  if (!e) throw new Error(`значок «${icon}»: такого нет (есть: ${Object.keys(EMOTE_ICONS).join(', ')})`);
  const N = EMOTE_SIZE, S = 4, acc = new Float32Array(N * N * 4);
  const fill: Fill = (shape, c) => {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let hit = 0;
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) if (shape(x + (i + 0.5) / S, y + (j + 0.5) / S)) hit++;
      if (!hit) continue;
      const a = hit / (S * S), o = (y * N + x) * 4;
      // over what is there: a full cover takes the colour, a part of one mixes into it
      for (let k = 0; k < 3; k++) acc[o + k] = acc[o + k] * (1 - a) + c[k] * a;
      acc[o + 3] = acc[o + 3] + (1 - acc[o + 3]) * a;
    }
  };
  // the bubble: a dark rim round a white oval, a tail to the speaker below at its left
  fill(either(oval(32, 24, 30, 23), poly([[14, 38], [26, 44], [9, 58]])), RIM);
  fill(either(oval(32, 24, 27, 20), poly([[16.5, 39], [24.5, 43], [12.5, 53.5]])), PAPER);
  e.draw(fill);
  const g = bitmap(N, N);
  for (let i = 0; i < N * N; i++) {
    const a = acc[i * 4 + 3];
    if (a <= 0) continue;
    // straight colour (the coverage mixed the colours over the white or the rim already)
    g.data.set([Math.round(acc[i * 4] / Math.max(a, 1e-6) * (a >= 0.999 ? 1 : 1)), Math.round(acc[i * 4 + 1] / Math.max(a, 1e-6)), Math.round(acc[i * 4 + 2] / Math.max(a, 1e-6)), Math.round(a * 255)].map((v) => Math.max(0, Math.min(255, v))), i * 4);
  }
  return g;
}

// ---------------------------------------------------------------- stickers over the hair

/** The 2D signs the reference cartoons stick on a head: a drop of sweat at its upper corner (fright, worry) and the
 *  red sign of anger (four strokes round a point) at the other. They stand in front of the hair (a fringe of blocks
 *  would hide them on the face itself) and may reach past the head's edge: a picture of STICKER_SIZE pixels on a plane
 *  STICKER_SPAN skin pixels wide over the head's front (the head is its middle 8, 32 pixels of the picture). */
export const STICKER_SIZE = 48, STICKER_SPAN = 12;
/** the emotions of the flat look that wear a sticker, and which */
export const FLAT_STICKERS: Partial<Record<FaceName, 'sweat' | 'vein'>> = { fear: 'sweat', worry: 'sweat', sick: 'sweat', surprise: 'sweat', anger: 'vein', shout: 'vein' };
const SWEAT_ART = ['...oo...', '..ollo..', '..ollo..', '.ollllo.', '.ollllo.', 'ollllllo', 'owlllllo', 'owlllllo', 'ollllllo', '.ollllo.', '..oooo..'];
const VEIN_ART = ['...rr..rr...', '...rr..rr...', '.rrrd..drrr.', 'rrd......drr', 'rr........rr', '............', '............', 'rr........rr', 'rrd......drr', '.rrrd..drrr.', '...rr..rr...', '...rr..rr...'];
/** The sticker of an emotion of a look, or nothing. The viewer's right is the hero's left. */
export function paintSticker(name: FaceName, k: FaceLook): Bitmap | null {
  const kind = k.style === 'flat' ? FLAT_STICKERS[name] : undefined;
  if (!kind) return null;
  const g = bitmap(STICKER_SIZE, STICKER_SIZE);
  const art = (x: number, y: number, rows: string[], pal: Record<string, Color>) => rows.forEach((row, j) => [...row].forEach((ch, i) => { const c = pal[ch]; if (c) put(g, x + i, y + j, c); }));
  // the head is 8..39 of the picture: the drop stands over the upper corner at the viewer's right, half off the head;
  // the sign of anger over the corner at the viewer's left
  if (kind === 'sweat') art(36, 6, SWEAT_ART, { o: [40, 110, 200], l: [140, 210, 255], w: [255, 255, 255] });
  else art(4, 4, VEIN_ART, { r: [235, 35, 45], d: [150, 0, 14] });
  return g;
}

/** One face: `mouth` 0 the emotion's own, 1 and 2 the mouths of speech; `blink` shuts open eyes. */
export function paintFace(name: FaceName, k: FaceLook, mouth: 0 | 1 | 2 = 0, blink = false): Bitmap {
  const f = FACE_SPECS[name], g = new Canvas();
  if (k.cover) g.rect(0, k.cover.top, FACE_SIZE, FACE_SIZE - k.cover.top, k.cover.tone);
  if (k.clear) skinPatch(g, k, k.clear);
  const own = k.style === 'flat' ? k.eyesOf?.[name] : undefined;
  const eyes: Eyes[] = own ? (Array.isArray(own) ? own : [own, own]) : Array.isArray(f.eyes) ? f.eyes : [f.eyes, f.eyes];
  if (f.blush && k.blush) {
    // the flat look: a bar under each eye, as wide as the eye; its joy has the lid there instead
    if (k.style === 'flat') {
      // a pink patch under each eye with three short strokes of a lighter pink across it (/ / /), as the reference blushes
      if (name !== 'joy') for (const side of [0, 1] as const) {
        const b = eyeBox(k, side), y = b.y + b.h + 1;
        g.rect(b.x - 1, y, b.w + 2, 3, k.blush);
        for (let i = 0; i < 3; i++) { const x = b.x + i * 3; g.px(x, y + 2, BLUSH_LINE).px(x + 1, y + 1, BLUSH_LINE).px(x + 2, y, BLUSH_LINE); }
      }
    }
    else g.rect(2, 24, 5, 2, k.blush).rect(25, 24, 5, 2, k.blush);
  }
  // the flat look draws its joy with open eyes that shine (the reference), not with the arcs of a laugh
  // and cries with its eyes open over the tears
  const flat = k.style === 'flat', eyeOf = (e: Eyes): Eyes => (!flat || own ? e : name === 'joy' && e === 'happy' ? (k.sparkle ? 'sparkle' : 'open') : e === 'sob' ? 'open' : e);
  for (const side of [0, 1] as const) { if (k.brows !== false) drawBrow(g, f.brows, side, k); drawEye(g, blink && f.blink ? 'closed' : eyeOf(eyes[side]), side, k); }
  // the green rises from the chin over the skin and the lids, under the eyes it thins out
  if (f.green) sickTint(g, k);
  if (f.tears && flat && k.tearDrop) {
    // a drop of one skin pixel under the outer column of each eye (the reference's Mikey, 2:02-2:08)
    const q = FACE_SIZE / 8;
    const sides = k.tearDrop === 'right' ? [1] as const : k.tearDrop === 'left' ? [0] as const : [0, 1] as const;
    for (const side of sides) { const b = eyeBox(k, side); g.rect(side === 0 ? b.x : b.x + b.w - q, b.y + b.h, q, q, k.tear ?? FLAT_TEAR); }
  } else if (f.tears && flat) {
    // a stream from under the outer half of each eye down to the chin, a skin pixel wide (wider on the second face),
    // dark at its edges and light in its middle, a glint in it that has run a step lower on the second face
    for (const side of [0, 1] as const) {
      const b = eyeBox(k, side), w = f.tears === 2 ? 6 : 4, x = side === 0 ? b.x : b.x + b.w - w, y0 = b.y + b.h;
      for (let y = y0; y < FACE_SIZE; y++) {
        g.rect(x, y, w, 1, k.tear ?? FLAT_TEAR).rect(x + 1, y, w - 2, 1, FLAT_TEAR_LIGHT);
        if ((y - y0 + f.tears) % 4 === 0) g.px(x + 1, y, FLAT_TEAR_GLINT);
      }
    }
  } else if (f.tears) {
    // two streams down the cheeks, the lighter pixels one step lower on the second face: the tears run
    for (const side of [0, 1] as const) for (let j = 0; j < 10; j++) {
      const b = eyeBox(k, side), x = b.x + 2, y = b.y + b.h - 2 + j;
      g.rect(x, y, 3, 1, (j + f.tears) % 3 === 0 ? TEAR_LIGHT : TEAR);
    }
  }
  if (f.sweat && !flat) g.art(27, 8, ['.t.', 'ttt', 'tlt', '.t.'], { t: TEAR, l: TEAR_LIGHT });
  const m = mouth === 0 ? (k.mouthOf?.[name] ?? f.mouth) : (k.talkMouths ?? f.talk)[mouth - 1], rest = k.restMouth ?? 'drawn';
  // a face that does not speak may keep the skin's own mouth, or have none while its mouth is shut
  if (!(mouth === 0 && (rest === 'skin' || (rest === 'none' && SHUT_MOUTHS.has(m))))) {
    if (k.mouthClear) skinPatch(g, k, k.mouthClear);
    if (mouth > 0 && k.talkMouth === 'skin' && k.under && k.mouthClear?.length) skinMouth(g, k, mouth === 1 ? 0.5 : 1.5);
    else drawMouth(g, m, k);
    if (k.fangs) drawFangs(g, m, k);
  }
  if (k.hair) for (let i = 0; i < FACE_SIZE * FACE_SIZE; i++) if (k.hair.data[i * 4 + 3] > 127) put(g.b, i % FACE_SIZE, Math.floor(i / FACE_SIZE), [k.hair.data[i * 4], k.hair.data[i * 4 + 1], k.hair.data[i * 4 + 2]]);
  // the flat look of a skin from a file: the face is opaque, what the drawn face leaves clear is the skin's own face
  // (24.11: a picture clear there let the skin's own eye or mouth peek out in a thin line at the edge of a drawn one,
  // the lens sees the face plane and the head's front a hair apart)
  if (k.style === 'flat' && k.under) {
    const u = k.under;
    for (let i = 0; i < FACE_SIZE * FACE_SIZE; i++) if (g.b.data[i * 4 + 3] === 0 && u.data[i * 4 + 3] > 127) put(g.b, i % FACE_SIZE, Math.floor(i / FACE_SIZE), [u.data[i * 4], u.data[i * 4 + 1], u.data[i * 4 + 2]]);
  }
  return g.b;
}

/** A skin of the game as it was before version 1.8 (64x32: one arm and one leg drawn, a second layer on the head only)
 *  as a skin of today (64x64), the way the game itself reads it: the left arm and the left leg are the right ones
 *  mirrored (each face flipped, the outer and the inner side change places), the new second layers stay clear. */
export function legacySkin(old: Bitmap): Bitmap {
  if (old.width !== SKIN_SIZE || old.height !== SKIN_SIZE / 2) throw new Error(`старый скин это ${SKIN_SIZE}x${SKIN_SIZE / 2}, а не ${old.width}x${old.height}`);
  const out = bitmap(SKIN_SIZE, SKIN_SIZE);
  out.data.set(old.data);
  /** a rectangle of the old skin to a place of the new one, flipped left to right */
  const flip = (sx: number, sy: number, w: number, h: number, dx: number, dy: number) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const s = ((sy + j) * SKIN_SIZE + sx + w - 1 - i) * 4, d = ((dy + j) * SKIN_SIZE + dx + i) * 4;
      for (let c = 0; c < 4; c++) out.data[d + c] = old.data[s + c];
    }
  };
  // a limb's island is 16 by 16 from its corner: top and bottom in a row over right, front, left, back (4 wide each)
  for (const [sx, sy, dx, dy] of [[0, 16, 16, 48], [40, 16, 32, 48]]) {
    flip(sx + 4, sy, 4, 4, dx + 4, dy); flip(sx + 8, sy, 4, 4, dx + 8, dy);            // top, bottom
    flip(sx + 8, sy + 4, 4, 12, dx, dy + 4); flip(sx + 4, sy + 4, 4, 12, dx + 4, dy + 4); // the left side from the right one, the front
    flip(sx, sy + 4, 4, 12, dx + 8, dy + 4); flip(sx + 12, sy + 4, 4, 12, dx + 12, dy + 4); // the right side from the left one, the back
  }
  return out;
}

/** The skin's own mouth (the box round the rectangles of mouthClear) drawn again from its top row, its height times
 *  `k` (half: a mouth that closes in speech; one and a half: one that opens wide), every row of it a row of the skin's
 *  mouth; the columns stay as they are. */
function skinMouth(g: Canvas, k: FaceLook, scale: number): void {
  const q = FACE_SIZE / 8, rs = k.mouthClear!;
  const x0 = Math.round(Math.min(...rs.map((r) => r[0])) * q), x1 = Math.round(Math.max(...rs.map((r) => r[0] + r[2])) * q);
  const y0 = Math.round(Math.min(...rs.map((r) => r[1])) * q), y1 = Math.round(Math.max(...rs.map((r) => r[1] + r[3])) * q);
  const h = y1 - y0, nh = Math.max(1, Math.min(FACE_SIZE - y0, Math.round(h * scale))), u = k.under!;
  for (let ty = 0; ty < nh; ty++) {
    const sy = y0 + Math.min(h - 1, Math.floor((ty * h) / nh));
    for (let x = x0; x < x1; x++) { const o = (sy * u.width + x) * 4; put(g.b, x, y0 + ty, [u.data[o], u.data[o + 1], u.data[o + 2]]); }
  }
}

/** Rectangles [x, y, w, h] (pixels of the skin) of the skin's own face painted over with the skin round them, where
 *  a drawn eye or mouth takes the place of the skin's own: each pixel takes the skin's colour of its column just
 *  below the rectangles (above them at the chin), so a face shaded from its middle to its edges stays shaded (one tone
 *  over a turtle's face was a patch the owner saw, 24.11). Without the skin's face: its tone. */
function skinPatch(g: Canvas, k: FaceLook, rects: readonly (readonly number[])[]): void {
  const q = FACE_SIZE / 8, tone = k.cover?.tone ?? SKIN_FALLBACK, u = k.under;
  const boxes = rects.map(([x, y, w, h]) => [Math.round(x * q), Math.round(y * q), Math.round(w * q), Math.round(h * q)]);
  const inside = (x: number, y: number) => boxes.some(([bx, by, bw, bh]) => x >= bx && x < bx + bw && y >= by && y < by + bh);
  for (const [bx, by, bw, bh] of boxes) for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) {
    if (!u) { put(g.b, x, y, tone); continue; }
    let from = -1;
    const ok = (yy: number) => !inside(x, yy) && u.data[(yy * FACE_SIZE + x) * 4 + 3] > 127;
    for (let yy = y + 1; yy < FACE_SIZE && from < 0; yy++) if (ok(yy)) from = yy;
    for (let yy = y - 1; yy >= 0 && from < 0; yy--) if (ok(yy)) from = yy;
    const o = (from * FACE_SIZE + x) * 4;
    put(g.b, x, y, from < 0 ? tone : [u.data[o], u.data[o + 1], u.data[o + 2]]);
  }
}

/** The hair a skin has over its face, as a picture of the face's size: the pixels of the head's front that have the
 *  colour of its top corner (the fringe, the hair beside the cheeks), and whatever the second layer has there. */
export function skinHair(skin: Bitmap): Bitmap {
  const [x0, y0] = skinRect('Head', 'front'), [hx, hy] = skinRect('Head', 'front', 'over');
  const out = bitmap(FACE_SIZE, FACE_SIZE), k = FACE_SIZE / 8;
  const at = (x: number, y: number) => { const o = (y * skin.width + x) * 4; return [skin.data[o], skin.data[o + 1], skin.data[o + 2], skin.data[o + 3]]; };
  const hair = at(x0, y0);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const b = at(x0 + x, y0 + y), o = at(hx + x, hy + y);
    const c = o[3] > 127 ? o : Math.abs(b[0] - hair[0]) + Math.abs(b[1] - hair[1]) + Math.abs(b[2] - hair[2]) < 48 ? b : null;
    if (c) for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) put(out, x * k + i, y * k + j, [c[0], c[1], c[2]]);
  }
  return out;
}

/** The skin's own face as a picture of the face's size: the head's front with its second layer over it, each pixel of
 *  the skin four by four. A face is drawn over it; a sick face tints its skin (sickTint) and is measured on it
 *  (sickProblems). */
export function skinFront(skin: Bitmap): Bitmap {
  const [x0, y0] = skinRect('Head', 'front'), [hx, hy] = skinRect('Head', 'front', 'over');
  const out = bitmap(FACE_SIZE, FACE_SIZE), k = FACE_SIZE / 8;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const ob = ((y0 + y) * skin.width + x0 + x) * 4, oo = ((hy + y) * skin.width + hx + x) * 4, o = skin.data[oo + 3] > 127 ? oo : ob;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) put(out, x * k + i, y * k + j, [skin.data[o], skin.data[o + 1], skin.data[o + 2]]);
  }
  return out;
}

const JJ_FACE: FaceLook = { iris: [78, 140, 232], irisDark: [30, 60, 130], lash: [48, 28, 16], brow: [70, 40, 22], mouth: [112, 44, 40], tongue: [232, 112, 112], blush: [240, 160, 150], white: [252, 252, 252] };
const SIS_FACE: FaceLook = { iris: [70, 210, 236], irisDark: [20, 104, 140], lash: [56, 30, 18], brow: [100, 58, 32], mouth: [150, 50, 60], tongue: [244, 124, 134], blush: [246, 150, 150], white: [252, 252, 252] };
const LOVE_FACE: FaceLook = { iris: [244, 90, 170], irisDark: [150, 30, 96], lash: [90, 30, 70], brow: [214, 70, 150], mouth: [170, 40, 80], tongue: [250, 130, 150], blush: [255, 140, 170], white: [255, 250, 252] };
const MIK_FACE: FaceLook = { iris: [20, 24, 20], irisDark: [20, 24, 20], lash: [20, 40, 20], brow: [36, 96, 40], mouth: [58, 22, 26], tongue: [232, 92, 100], blush: [240, 150, 130], white: [252, 252, 252], round: true };

export type { FaceLook as BlockyFaceLook };
export interface BlockyHero { id: string; name: string; skin: Bitmap; extras: ExtraBox[]; look: FaceLook; faces: Record<string, Bitmap> }

/** the tone under a face: the commonest colour of the lower part of the head's front on a skin */
export function faceTone(skin: Bitmap): Color {
  const [x0, y0] = skinRect('Head', 'front');
  const count = new Map<string, number>();
  for (let y = y0 + 3; y < y0 + 8; y++) for (let x = x0; x < x0 + 8; x++) { const o = (y * skin.width + x) * 4; const k = `${skin.data[o]},${skin.data[o + 1]},${skin.data[o + 2]}`; count.set(k, (count.get(k) ?? 0) + 1); }
  const best = [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0].split(',').map(Number);
  return [best[0], best[1], best[2]];
}

/** Every face of a look. `skin`: a skin from a file has a face of its own drawn on it, so the faces cover it from
 *  `top` (rows of the 32) down with the tone of that skin. */
export function heroFaces(look: FaceLook, cover?: { skin: Bitmap; top?: number }): Record<string, Bitmap> {
  const k: FaceLook = cover ? { ...look, cover: { top: cover.top ?? 12, tone: faceTone(cover.skin) }, under: look.under ?? skinFront(cover.skin) } : look;
  const out: Record<string, Bitmap> = {};
  for (const n of FACE_NAMES) MOUTH_SUFFIX.forEach((m, i) => {
    out[`${n}${m}`] = paintFace(n, k, i as 0 | 1 | 2);
    if (FACE_SPECS[n].blink) out[`${n}.blink${m}`] = paintFace(n, k, i as 0 | 1 | 2, true);
  });
  // the sticker of an emotion goes with every face of it (its mouths, its blink): `<face>!`
  for (const n of FACE_NAMES) { const st = paintSticker(n, k); if (st) for (const key of Object.keys(out)) if (key === n || key.startsWith(`${n}.`)) out[`${key}!`] = st; }
  return out;
}

// ---------------------------------------------------------------- the face art check (standard rule "face art")

/** The box every mouth lies in, [x, y, width, height] of the 32: from under the eyes to the chin, between the cheeks. */
export const MOUTH_BOX = [6, 22, 20, 10] as const;
/** The least share of MOUTH_BOX in which any two of an emotion's three mouths (at rest, .m1, .m2) differ: 0.08, that is
 *  16 pixels of the face's 32x32, four pixels of the skin by area. In a medium shot (the head a third of a frame 1080
 *  tall) a pixel of the face is about 12 pixels of the frame, so the change is a patch of some 45 by 45 pixels: seen on
 *  a phone. The mouths of 21 November that stood still (joy, love, wink: the mouth at rest was the open one) differed
 *  in 0 of the box; the least pair of the mouths of decision 52 (series heroes and the painted ones) differs in 0.105. */
export const MOUTH_MIN = 0.08;

/** two pixels differ when one is drawn and the other not, or both are drawn in colours apart by more than 48 (sum of
 *  the channels): the grain of a skin is not a change */
function pixelDiffers(a: Bitmap, b: Bitmap, i: number): boolean {
  const o = i * 4, ea = a.data[o + 3] > 127, eb = b.data[o + 3] > 127;
  if (ea !== eb) return true;
  return ea && Math.abs(a.data[o] - b.data[o]) + Math.abs(a.data[o + 1] - b.data[o + 1]) + Math.abs(a.data[o + 2] - b.data[o + 2]) > 48;
}

/** The share of MOUTH_BOX in which two faces differ (0 the same mouth, 1 every pixel of the box). */
export function mouthChange(a: Bitmap, b: Bitmap): number {
  const [x0, y0, w, h] = MOUTH_BOX;
  let n = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (pixelDiffers(a, b, y * FACE_SIZE + x)) n++;
  return n / (w * h);
}

/** The mouths of a hero that do not move: for every emotion (and its blink) each pair of its mouth at rest, .m1 and
 *  .m2 must differ in MOUTH_MIN of the mouth's box. Faces missing from the set are a problem too. Pure: faces in,
 *  words out (empty: the mouths move). */
export function mouthProblems(faces: Record<string, Bitmap>): string[] {
  const out: string[] = [];
  for (const n of FACE_NAMES) for (const base of FACE_SPECS[n].blink ? [n, `${n}.blink`] : [n]) {
    const keys = MOUTH_SUFFIX.map((m) => `${base}${m}`);
    const missing = keys.filter((k) => !faces[k]);
    if (missing.length) { out.push(`${base}: нет лиц ${missing.join(', ')}`); continue; }
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]] as const) {
      const d = mouthChange(faces[keys[i]], faces[keys[j]]);
      if (d < MOUTH_MIN) out.push(`${base}: рты «${keys[i]}» и «${keys[j]}» различаются на ${Math.round(d * 100)}% области рта, нужно от ${MOUTH_MIN * 100}%`);
    }
  }
  return out;
}

/** A sick face as the coordinator asked after the frame of act 3 (23 November): the whole skin of the face goes green
 *  evenly, without a border of the tone across it. Measured on what is seen: each face over the skin's own face
 *  (skinFront of `skin`; without it the clear pixels of a face are not seen and not counted). The skin is what the calm
 *  face shows within SKIN_NEAR of its middle colour (the median from row 12 down) outside the boxes of the eyes and
 *  brows and the place of the mouth (hair, a mouth, a turtle's dark spots are not skin). Two problems: the skin changes
 *  (by more than 30, the sum of the channels) on less than 80% of it (a patch of green, a band); the change, averaged
 *  over the skin of a row, differs by more than 24 between two rows two apart (a border across the face, sharp or
 *  dithered over two rows, as the stripe of 21 November and the green lower half of 22 November had; the deeper cheeks
 *  and the shadow under the eyes are patches and move the average of a row by about 10). */
export function sickProblems(faces: Record<string, Bitmap>, skin?: Bitmap): string[] {
  const sick = faces.sick, calm = faces.calm;
  if (!sick || !calm) return ['sick: нет лица sick или calm'];
  const under = skin ? skinFront(skin) : null;
  const seen = (f: Bitmap, x: number, y: number): Color | null => {
    const o = (y * FACE_SIZE + x) * 4;
    if (f.data[o + 3] > 127) return [f.data[o], f.data[o + 1], f.data[o + 2]];
    return under ? [under.data[o], under.data[o + 1], under.data[o + 2]] : null;
  };
  const y0 = 12, lower: Color[] = [];
  for (let y = y0; y < FACE_SIZE; y++) for (let x = 0; x < FACE_SIZE; x++) { const c = seen(calm, x, y); if (c) lower.push(c); }
  if (!lower.length) return ['sick: на лице calm не видно кожи'];
  const med = [0, 1, 2].map((ch) => lower.map((c) => c[ch]).sort((a, b) => a - b)[lower.length >> 1]);
  // the eyes squint and the brows frown on purpose, and the white of a pale hero's eye is as light as its skin: the
  // boxes of the eyes and brows (down to the lowest eyes a look may have) and the place of the mouth are never skin
  const eye = (x: number, y: number) => y < 26 && EYE_X.some((e) => x >= e - 1 && x <= e + EYE_W);
  const mouth = (x: number, y: number) => y >= 22 && x >= 8 && x <= 23;
  const skinAt = (x: number, y: number) => { if (eye(x, y) || mouth(x, y)) return false; const c = seen(calm, x, y); return !!c && dist(c, med) <= SKIN_NEAR; };
  const change = (x: number, y: number) => { const s = seen(sick, x, y); return s ? dist(s, seen(calm, x, y)!) : 765; };
  const out: string[] = [];
  let n = 0, changed = 0;
  for (let y = y0; y < FACE_SIZE; y++) for (let x = 0; x < FACE_SIZE; x++) if (skinAt(x, y)) { n++; if (change(x, y) > 30) changed++; }
  if (!n) return ['sick: на лице calm не видно кожи'];
  if (changed / n < 0.8) out.push(`sick: тон меняется на ${Math.round((100 * changed) / n)}% кожи лица, нужно от 80% (зелень пятном или полосой, а не всё лицо)`);
  for (let y = y0; y < FACE_SIZE - 2; y++) {
    const cols = Array.from({ length: FACE_SIZE }, (_, x) => x).filter((x) => skinAt(x, y) && skinAt(x, y + 2));
    if (cols.length < 8) continue;
    const mean = (r: number) => cols.reduce((a, x) => a + change(x, r), 0) / cols.length;
    const d = Math.abs(mean(y + 2) - mean(y));
    if (d > 24) { out.push(`sick: граница тона поперёк лица между рядами ${y} и ${y + 2} (тон кожи меняется на ${Math.round(d)})`); break; }
  }
  return out;
}

/** Everything the rule "face art" asks of a hero's faces: mouths that move (mouthProblems) and a sick face green all
 *  over without a border across it (sickProblems, measured over `skin` when it is given). */
export function faceArtProblems(faces: Record<string, Bitmap>, skin?: Bitmap): string[] {
  return [...mouthProblems(faces), ...sickProblems(faces, skin)];
}

/** The heroes: JJ, Mikey, JJ's sister, Love Curse. */
export function blockyHeroes(): BlockyHero[] {
  const make = (id: string, name: string, p: { skin: Bitmap; extras: ExtraBox[] }, look: FaceLook): BlockyHero => {
    // a painted skin has no face of its own to cover (top below the picture); the half shut and the angry eye still
    // take the skin's tone for their lid, the green of a sick face tints the skin's own face under it
    const faces = heroFaces({ ...look, cover: { top: FACE_SIZE, tone: faceTone(p.skin) }, under: skinFront(p.skin) });
    return { id, name, skin: p.skin, extras: p.extras, look, faces };
  };
  return [
    make('jj', 'JJ', paintJJ(), JJ_FACE),
    make('mikey', 'Mikey', paintMikey(), MIK_FACE),
    make('jj_sister', 'JJ Sister', paintSister(), SIS_FACE),
    make('love_curse', 'Love Curse', paintLove(), LOVE_FACE),
  ];
}
