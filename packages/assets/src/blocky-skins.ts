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
export interface ExtraBox { name: string; attach: R6Part; size: [number, number, number]; offset: [number, number, number]; image: Bitmap }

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
}
const TEAR: Color = [86, 190, 250], TEAR_LIGHT: Color = [190, 232, 255], TOOTH: Color = [250, 250, 250];
export const HEART_EYE: Color = [240, 40, 110];

type Eyes = 'open' | 'wide' | 'happy' | 'closed' | 'sob' | 'angry' | 'half' | 'squint' | 'heart' | 'cross' | 'glow';
type Brows = 'none' | 'flat' | 'up' | 'sad' | 'angry';
/** The mouths, by families: shut, half open and wide open of a smile (smile, smileOpen, grin, laugh, roar), of a plain
 *  mouth (flat, small, open, o, oBig), of a sad one (frown, frownOpen, wail, wailBig), of an angry one (grit, gritOpen),
 *  of a crooked one (smirk, smirkOpen) and of a queasy one (wavy, wavyOpen). */
type Mouth = 'smile' | 'smileOpen' | 'grin' | 'laugh' | 'roar' | 'smirk' | 'smirkOpen' | 'flat' | 'small' | 'open' | 'o' | 'oBig'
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

function drawEye(g: Canvas, kind: Eyes, side: 0 | 1, k: FaceLook): void {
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
  const eyeBottom = (k.eyeY ?? EYE_Y) + EYE_H, cy = eyeBottom + 2.5;
  const cheek = (x: number, y: number, r: number) => [5.5, 25.5].some((cx) => ((x - cx) / (3.6 * r)) ** 2 + ((y - cy) / (2.8 * r)) ** 2 <= 1);
  const underEye = (x: number, y: number) => y === eyeBottom && EYE_X.some((e) => x >= e + 1 && x <= e + EYE_W - 2);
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

function drawMouth(g: Canvas, kind: Mouth, k: FaceLook): void {
  const m = MOUTH_ART[kind], grow = m.wide && k.round ? 2 : 0; // the turtle's mouth is wider
  const rows = grow ? m.rows.map((r) => r.slice(0, r.length / 2) + r[r.length / 2].repeat(2 * grow) + r.slice(r.length / 2)) : m.rows;
  rows.forEach((r, j) => g.art(16 - Math.floor(r.length / 2), m.top + j, [r], { M: k.mouth, T: k.tongue, W: TOOTH }));
}

/** the row of the upper lip of each mouth (MOUTH_ART) */
const LIP = Object.fromEntries(Object.entries(MOUTH_ART).map(([n, m]) => [n, m.lip])) as Record<Mouth, number>;
function drawFangs(g: Canvas, m: Mouth): void {
  const y = LIP[m] + 1;
  g.rect(13, y, 1, 2, TOOTH).rect(18, y, 1, 2, TOOTH).px(13, y + 1, [228, 228, 236]).px(18, y + 1, [228, 228, 236]);
}

/** One face: `mouth` 0 the emotion's own, 1 and 2 the mouths of speech; `blink` shuts open eyes. */
export function paintFace(name: FaceName, k: FaceLook, mouth: 0 | 1 | 2 = 0, blink = false): Bitmap {
  const f = FACE_SPECS[name], g = new Canvas();
  if (k.cover) g.rect(0, k.cover.top, FACE_SIZE, FACE_SIZE - k.cover.top, k.cover.tone);
  const eyes = Array.isArray(f.eyes) ? f.eyes : [f.eyes, f.eyes];
  if (f.blush && k.blush) g.rect(2, 24, 5, 2, k.blush).rect(25, 24, 5, 2, k.blush);
  for (const side of [0, 1] as const) { drawBrow(g, f.brows, side, k); drawEye(g, blink && f.blink ? 'closed' : eyes[side], side, k); }
  // the green rises from the chin over the skin and the lids, under the eyes it thins out
  if (f.green) sickTint(g, k);
  if (f.tears) {
    // two streams down the cheeks, the lighter pixels one step lower on the second face: the tears run
    for (const side of [0, 1] as const) for (let j = 0; j < 10; j++) {
      const x = EYE_X[side] + 2, y = (k.eyeY ?? EYE_Y) + 8 + j;
      g.rect(x, y, 3, 1, (j + f.tears) % 3 === 0 ? TEAR_LIGHT : TEAR);
    }
  }
  if (f.sweat) g.art(27, 8, ['.t.', 'ttt', 'tlt', '.t.'], { t: TEAR, l: TEAR_LIGHT });
  const m = mouth === 0 ? f.mouth : f.talk[mouth - 1];
  drawMouth(g, m, k);
  if (k.fangs) drawFangs(g, m);
  if (k.hair) for (let i = 0; i < FACE_SIZE * FACE_SIZE; i++) if (k.hair.data[i * 4 + 3] > 127) put(g.b, i % FACE_SIZE, Math.floor(i / FACE_SIZE), [k.hair.data[i * 4], k.hair.data[i * 4 + 1], k.hair.data[i * 4 + 2]]);
  return g.b;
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
