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
}
const TEAR: Color = [86, 190, 250], TEAR_LIGHT: Color = [190, 232, 255], TOOTH: Color = [250, 250, 250];
export const HEART_EYE: Color = [240, 40, 110];

type Eyes = 'open' | 'wide' | 'happy' | 'closed' | 'sob' | 'angry' | 'half' | 'heart' | 'cross' | 'glow';
type Brows = 'none' | 'flat' | 'up' | 'sad' | 'angry';
type Mouth = 'smile' | 'smirk' | 'grin' | 'laugh' | 'small' | 'open' | 'o' | 'frown' | 'wail' | 'grit' | 'flat' | 'wavy';
interface FaceSpec { eyes: Eyes | [Eyes, Eyes]; brows: Brows; mouth: Mouth; talk: [Mouth, Mouth]; tears?: 0 | 1 | 2; blush?: boolean; sweat?: boolean; blink?: boolean; green?: boolean }

/** What each emotion is made of: the eyes (one kind or the viewer's left and right), the brows, the mouth at rest and the
 *  two mouths of speech. */
export const FACE_SPECS: Record<FaceName, FaceSpec> = {
  calm: { eyes: 'open', brows: 'none', mouth: 'smile', talk: ['small', 'open'], blink: true },
  joy: { eyes: 'happy', brows: 'none', mouth: 'grin', talk: ['smile', 'grin'], blush: true },
  laugh: { eyes: 'happy', brows: 'up', mouth: 'laugh', talk: ['grin', 'laugh'], blush: true },
  cry: { eyes: 'sob', brows: 'sad', mouth: 'wail', talk: ['open', 'wail'], tears: 1 },
  cry2: { eyes: 'sob', brows: 'sad', mouth: 'wail', talk: ['open', 'wail'], tears: 2 },
  sad: { eyes: 'half', brows: 'sad', mouth: 'frown', talk: ['small', 'open'], blink: true },
  fear: { eyes: 'wide', brows: 'up', mouth: 'wail', talk: ['o', 'wail'], sweat: true },
  surprise: { eyes: 'wide', brows: 'up', mouth: 'o', talk: ['small', 'o'], blink: true },
  worry: { eyes: 'open', brows: 'sad', mouth: 'frown', talk: ['small', 'open'], blink: true },
  anger: { eyes: 'angry', brows: 'angry', mouth: 'grit', talk: ['open', 'grit'], blink: true },
  shout: { eyes: 'angry', brows: 'angry', mouth: 'wail', talk: ['open', 'wail'] },
  smug: { eyes: 'half', brows: 'flat', mouth: 'smirk', talk: ['small', 'open'], blink: true },
  wink: { eyes: ['open', 'happy'], brows: 'none', mouth: 'grin', talk: ['smile', 'grin'], blush: true },
  love: { eyes: 'heart', brows: 'none', mouth: 'grin', talk: ['smile', 'grin'], blush: true },
  dizzy: { eyes: 'cross', brows: 'sad', mouth: 'wavy', talk: ['small', 'wavy'] },
  closed: { eyes: 'closed', brows: 'none', mouth: 'smile', talk: ['small', 'open'] },
  // episode 2: the face goes green from a smell (garlic), and the red eyes of a vampire that glow in the dark
  sick: { eyes: 'half', brows: 'sad', mouth: 'wavy', talk: ['small', 'wavy'], sweat: true, blink: true, green: true },
  glow: { eyes: 'glow', brows: 'angry', mouth: 'smirk', talk: ['open', 'grin'] },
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
    case 'open': case 'angry': case 'half': {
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
/** the green of a face that feels sick: a sallow green under the eyes and a lighter one at its edge */
export const SICK_GREEN: readonly [Color, Color] = [[122, 184, 78], [168, 208, 120]];
/** on a green turtle the same green would not show: its sick colour is a pale yellow-green */
export const SICK_TURTLE: readonly [Color, Color] = [[200, 206, 98], [226, 228, 150]];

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

function drawMouth(g: Canvas, kind: Mouth, k: FaceLook): void {
  const cx = 16, y = 26, w = k.round ? 2 : 0; // the turtle's mouth is wider
  const P = { M: k.mouth, T: k.tongue, W: TOOTH };
  switch (kind) {
    case 'smile': g.rect(cx - 4 - w, y + 1, 8 + 2 * w, 1, k.mouth).rect(cx - 5 - w, y, 1, 1, k.mouth).rect(cx + 4 + w, y, 1, 1, k.mouth); break;
    case 'smirk': g.rect(cx - 3, y + 1, 6, 1, k.mouth).rect(cx + 3, y, 2, 1, k.mouth).rect(cx + 5, y - 1, 1, 1, k.mouth); break;
    case 'grin': g.rect(cx - 5 - w, y - 1, 10 + 2 * w, 1, k.mouth).rect(cx - 4 - w, y, 8 + 2 * w, 2, k.mouth).rect(cx - 3 - w, y + 2, 6 + 2 * w, 1, k.mouth).rect(cx - 3 - w, y + 1, 6 + 2 * w, 1, k.tongue).rect(cx - 4 - w, y, 8 + 2 * w, 1, TOOTH); break;
    case 'laugh': g.rect(cx - 6 - w, y - 2, 12 + 2 * w, 1, k.mouth).rect(cx - 5 - w, y - 1, 10 + 2 * w, 4, k.mouth).rect(cx - 4 - w, y + 3, 8 + 2 * w, 1, k.mouth).rect(cx - 5 - w, y - 1, 10 + 2 * w, 1, TOOTH).rect(cx - 3 - w, y + 1, 6 + 2 * w, 2, k.tongue); break;
    case 'small': g.rect(cx - 2, y, 4, 2, k.mouth); break;
    case 'open': g.rect(cx - 3 - w, y - 1, 6 + 2 * w, 4, k.mouth).rect(cx - 2 - w, y + 1, 4 + 2 * w, 2, k.tongue); break;
    case 'o': g.oval(cx - 2, y - 1, 5, 5, k.mouth).rect(cx - 1, y + 1, 3, 2, k.tongue); break;
    case 'frown': g.rect(cx - 4, y, 8, 1, k.mouth).rect(cx - 5, y + 1, 1, 1, k.mouth).rect(cx + 4, y + 1, 1, 1, k.mouth); break;
    case 'wail': g.rect(cx - 4 - w, y - 2, 8 + 2 * w, 1, k.mouth).rect(cx - 5 - w, y - 1, 10 + 2 * w, 5, k.mouth).rect(cx - 4 - w, y + 4, 8 + 2 * w, 1, k.mouth).rect(cx - 3 - w, y + 1, 6 + 2 * w, 3, k.tongue).rect(cx - 3 - w, y - 1, 6 + 2 * w, 1, TOOTH); break;
    case 'grit': g.art(cx - 5, y - 1, ['MMMMMMMMMM', 'MWMWMWMWMM', 'MWMWMWMWMM', 'MMMMMMMMMM'], P); break;
    case 'flat': g.rect(cx - 3, y + 1, 6, 1, k.mouth); break;
    default: g.art(cx - 5, y, ['.MM...MM..', 'M..M.M..M.', '....M....M'], P);
  }
}

/** the row of the upper lip of each mouth (drawMouth's y = 26): fangs hang from it, two pixels long, under a shut
 *  mouth below its line and inside an open one */
const LIP: Record<Mouth, number> = { smile: 27, smirk: 27, grin: 25, laugh: 24, small: 26, open: 25, o: 25, frown: 26, wail: 24, grit: 25, flat: 27, wavy: 26 };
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
  if (f.green) {
    // the cheeks and the skin over the mouth go green, the top row of it dotted lighter: the colour rises from below
    const c = k.round ? SICK_TURTLE : SICK_GREEN;
    for (const x0 of [1, 21]) g.rect(x0, 23, 10, 6, c[0]);
    g.rect(11, 25, 10, 4, c[0]);
    for (let x = 1; x < 31; x += 2) g.px(x, 22, c[1]);
  }
  for (const side of [0, 1] as const) { drawBrow(g, f.brows, side, k); drawEye(g, blink && f.blink ? 'closed' : eyes[side], side, k); }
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
  const k: FaceLook = cover ? { ...look, cover: { top: cover.top ?? 12, tone: faceTone(cover.skin) } } : look;
  const out: Record<string, Bitmap> = {};
  for (const n of FACE_NAMES) MOUTH_SUFFIX.forEach((m, i) => {
    out[`${n}${m}`] = paintFace(n, k, i as 0 | 1 | 2);
    if (FACE_SPECS[n].blink) out[`${n}.blink${m}`] = paintFace(n, k, i as 0 | 1 | 2, true);
  });
  return out;
}

/** The heroes: JJ, Mikey, JJ's sister, Love Curse. */
export function blockyHeroes(): BlockyHero[] {
  const make = (id: string, name: string, p: { skin: Bitmap; extras: ExtraBox[] }, look: FaceLook): BlockyHero => {
    // a painted skin has no face of its own to cover (top below the picture); the half shut and the angry eye still
    // take the skin's tone for their lid
    const faces = heroFaces({ ...look, cover: { top: FACE_SIZE, tone: faceTone(p.skin) } });
    return { id, name, skin: p.skin, extras: p.extras, look, faces };
  };
  return [
    make('jj', 'JJ', paintJJ(), JJ_FACE),
    make('mikey', 'Mikey', paintMikey(), MIK_FACE),
    make('jj_sister', 'JJ Sister', paintSister(), SIS_FACE),
    make('love_curse', 'Love Curse', paintLove(), LOVE_FACE),
  ];
}
