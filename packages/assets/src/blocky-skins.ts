// Skins and faces of the blocky heroes, painted by code (nothing is taken from the net): a 64x64 skin per hero in
// the layout of blocky-player.ts and a 16x16 face per emotion that lies on the front of the head. Pure: pixels in,
// pixels out, a seeded grain instead of random noise, so the same code gives the same bytes.

import type { R6Part } from './contract.ts';
import { PLAYER_PX, SKIN_SIZE, skinRect, type BoxFace } from './blocky-player.ts';

export interface Bitmap { width: number; height: number; data: Uint8Array } // RGBA rows, top to bottom
export type Color = readonly [number, number, number];

export const FACE_SIZE = 16;
/** `talk`, `worry_talk` and `joy2` are the other mouth of `calm`, `worry` and `joy`: a line is spoken by changing between the two */
export const FACE_NAMES = ['calm', 'talk', 'joy', 'joy2', 'cry', 'cry2', 'fear', 'worry', 'worry_talk', 'anger', 'closed'] as const;
export type FaceName = (typeof FACE_NAMES)[number];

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

/** Painter of one face of one part: x and y from the top left of that face as its viewer sees it. `amp` is the grain:
 *  each pixel is the colour times 1 +- amp, so flat cloth and skin read as painted, not as a fill. */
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

const LIMBS: R6Part[] = ['Right Arm', 'Left Arm', 'Right Leg', 'Left Leg'];
const ARMS: R6Part[] = ['Right Arm', 'Left Arm'];
const LEGS: R6Part[] = ['Right Leg', 'Left Leg'];
const H = PLAYER_PX['Right Arm'][1];

// ---------------------------------------------------------------- JJ: a red hoodie with white, brown hair

const JJ = {
  skin: [240, 196, 158] as Color, hair: [92, 54, 30] as Color, hairLight: [116, 70, 40] as Color, red: [206, 32, 38] as Color, redDark: [160, 22, 30] as Color,
  white: [240, 240, 236] as Color, pants: [44, 46, 58] as Color, shoe: [236, 236, 232] as Color, sole: [70, 70, 78] as Color,
};

function paintJJ(): Bitmap {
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
  s.face('Torso', 'back').rect(0, 11, 8, 1, c.redDark).art(2, 0, ['dddd', '.dd.'], { d: c.redDark });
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
  return s.b;
}

// ---------------------------------------------------------------- JJ's sister: a red hood with white fur, long brown hair

const SIS = {
  skin: [246, 206, 172] as Color, hair: [122, 72, 40] as Color, hairLight: [148, 92, 52] as Color, red: [208, 30, 40] as Color, redDark: [164, 22, 32] as Color,
  white: [246, 246, 244] as Color, fur: [226, 228, 232] as Color, skirt: [44, 36, 50] as Color, sock: [244, 244, 246] as Color, pink: [240, 150, 180] as Color,
};

function paintSister(): Bitmap {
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
  // body: a red coat, white fur down the middle and along the hem, the hair over the shoulders and down the back
  s.all('Torso', c.red);
  s.face('Torso', 'front').rect(3, 0, 2, 12, c.white, 0.03).rect(0, 10, 8, 1, c.white, 0.03).rect(0, 11, 8, 1, c.skirt)
    .art(0, 0, ['hh....hh', 'hh....hh', 'hl....lh', 'h......h', 'h......h'], { h: c.hair, l: c.hairLight }, 0.08);
  s.face('Torso', 'back').rect(0, 10, 8, 1, c.white, 0.03).rect(0, 11, 8, 1, c.skirt)
    .art(0, 0, ['hhhhhhhh', 'hhlhhlhh', 'hhhhhhhh', 'hlhhhhlh', 'hhhhlhhh', '.hhhhhh.', '..hhhh..'], { h: c.hair, l: c.hairLight }, 0.08);
  for (const f of ['right', 'left'] as const) s.face('Torso', f).rect(0, 10, 4, 1, c.white, 0.03).rect(0, 11, 4, 1, c.skirt);
  for (const a of ARMS) {
    s.all(a, c.red);
    s.band(a, 7, 2, c.white, 'base', 0.03).band(a, 9, H - 9, c.skin, 'base', 0.03);
    s.face(a, 'bottom').fill(shade(c.skin, 0.92), 0.02);
  }
  // legs: the skirt, white stockings with thin pink stripes, red boots with a white edge
  for (const l of LEGS) {
    s.all(l, c.sock, 'base', 0.02);
    s.band(l, 0, 2, c.skirt).band(l, 3, 1, c.pink, 'base', 0.03).band(l, 5, 1, c.pink, 'base', 0.03).band(l, 7, 1, c.pink, 'base', 0.03);
    s.band(l, 8, 1, c.white, 'base', 0.03).band(l, 9, 3, c.red);
    s.face(l, 'top').fill(c.skirt);
    s.face(l, 'bottom').fill(c.redDark);
  }
  return s.b;
}

// ---------------------------------------------------------------- Mikey: a green turtle, a tan belly, a shell on the back

const MIK = {
  green: [96, 196, 74] as Color, greenDark: [62, 150, 56] as Color, belly: [222, 200, 112] as Color, bellyLine: [176, 150, 70] as Color,
  shell: [70, 122, 52] as Color, shellDark: [44, 84, 38] as Color, shellLight: [104, 158, 66] as Color,
};

function paintMikey(): Bitmap {
  const s = new Skin(37), c = MIK;
  s.all('Head', c.green, 'base', 0.06);
  s.face('Head', 'top').art(1, 1, ['d....d', '......', '..dd..', '......', '.d..d.'], { d: c.greenDark });
  s.face('Head', 'back').art(1, 2, ['.d..d.', '......', 'd.dd.d'], { d: c.greenDark });
  s.all('Torso', c.green, 'base', 0.06);
  // the belly plate: tan with darker lines across
  s.face('Torso', 'front').rect(1, 1, 6, 10, c.belly, 0.04).rect(1, 3, 6, 1, c.bellyLine).rect(1, 6, 6, 1, c.bellyLine).rect(1, 9, 6, 1, c.bellyLine).rect(3, 1, 2, 10, shade(c.belly, 0.96), 0.03)
    .rect(3, 3, 2, 1, c.bellyLine).rect(3, 6, 2, 1, c.bellyLine).rect(3, 9, 2, 1, c.bellyLine);
  // the shell: on the back and, as a second layer, a pixel proud of it
  const shell = ['dssssssd', 'slsddsls', 'ssdssdss', 'sdsllsds', 'sdsllsds', 'ssdssdss', 'slsddsls', 'ssdssdss', 'sdsllsds', 'ssdssdss', 'slsddsls', 'dssssssd'];
  const sp = { s: c.shell, d: c.shellDark, l: c.shellLight };
  s.face('Torso', 'back').art(0, 0, shell, sp, 0.05);
  s.face('Torso', 'back', 'over').art(0, 0, shell, sp, 0.05);
  for (const f of ['right', 'left'] as const) s.face('Torso', f, 'over').rect(f === 'right' ? 0 : 2, 0, 2, 12, c.shell, 0.06).rect(f === 'right' ? 0 : 3, 0, 1, 12, c.shellDark, 0.06);
  s.face('Torso', 'top', 'over').rect(0, 0, 8, 2, c.shell, 0.06);
  s.face('Torso', 'bottom', 'over').rect(0, 2, 8, 2, c.shellDark, 0.06);
  for (const l of LIMBS) {
    s.all(l, c.green, 'base', 0.06);
    s.band(l, 10, 2, c.greenDark, 'base', 0.05);
    s.face(l, 'bottom').fill(c.greenDark);
    s.face(l, 'front').art(1, 3, ['d.', '..', '.d'], { d: c.greenDark });
  }
  return s.b;
}

// ---------------------------------------------------------------- faces

interface FaceLook { iris: Color; irisDark: Color; lash: Color; brow: Color; mouth: Color; tongue: Color; blush: Color | null; white: Color }
const TEAR: Color = [86, 190, 250], TEAR_LIGHT: Color = [176, 228, 255];

/** A face of a human hero: the eyes two skin pixels wide and tall (four by four here), brows, a mouth, tears. */
function humanFace(name: FaceName, k: FaceLook): Bitmap {
  const b = bitmap(FACE_SIZE, FACE_SIZE);
  const f = new Face(b, [0, 0, FACE_SIZE, FACE_SIZE], 5);
  const P: Record<string, Color> = { W: k.white, I: k.iris, D: k.irisDark, L: k.lash, B: k.brow, M: k.mouth, T: k.tongue, t: TEAR, l: TEAR_LIGHT, H: [255, 255, 255], w: [250, 250, 250] };
  const eyes = (rows: string[], y = 7) => { f.art(2, y, rows, P, 0); f.art(10, y, rows.map((r) => [...r].reverse().join('')), P, 0); };
  const blush = () => { if (k.blush) { f.rect(1, 11, 2, 1, k.blush, 0); f.rect(13, 11, 2, 1, k.blush, 0); } };
  const open = ['LLLL', 'WHIW', 'WIDW', 'WIIW'];
  switch (name) {
    case 'calm':
      eyes(open); blush();
      f.art(6, 13, ['MMMM'], P, 0).art(5, 12, ['M....M'], P, 0);
      break;
    case 'talk':
      eyes(open); blush();
      f.art(6, 12, ['MMMM', 'MTTM', '.MM.'], P, 0);
      break;
    case 'joy':
      // eyes shut into arcs, a wide open smile
      eyes(['....', '.LL.', 'L..L', '....']); blush();
      f.art(4, 11, ['MMMMMMMM', '.MTTTTM.', '..MMMM..'], P, 0);
      break;
    case 'joy2':
      eyes(['....', '.LL.', 'L..L', '....']); blush();
      f.art(4, 11, ['M......M', '.MMMMMM.'], P, 0);
      break;
    case 'worry':
    case 'worry_talk':
      // brows up in the middle over open eyes; the mouth small and down, or open for a word
      f.art(2, 5, ['..BB', 'BB..'], P, 0).art(10, 5, ['BB..', '..BB'], P, 0);
      eyes(open);
      if (name === 'worry') f.art(6, 13, ['.MM.', 'M..M'], P, 0); else f.art(6, 12, ['.MM.', 'MTTM', 'MTTM', '.MM.'], P, 0);
      break;
    case 'cry':
    case 'cry2': {
      // brows up in the middle, eyes squeezed, tears down the cheeks, a wailing mouth
      f.art(2, 6, ['..BB', 'BB..'], P, 0).art(10, 6, ['BB..', '..BB'], P, 0);
      eyes(['....', 'L..L', '.LL.', '....'], 7);
      const a = name === 'cry';
      f.art(2, 10, a ? ['.tl.', '.lt.', '.tl.', '.lt.', '.tt.', '..t.'] : ['.lt.', '.tl.', '.lt.', '.tl.', '.t..', '.tt.'], P, 0);
      f.art(10, 10, a ? ['.lt.', '.tl.', '.lt.', '.tl.', '.tt.', '.t..'] : ['.tl.', '.lt.', '.tl.', '.lt.', '..t.', '.tt.'], P, 0);
      f.art(6, 12, ['MMMM', 'MTTM', 'MTTM', '.MM.'], P, 0);
      break;
    }
    case 'fear':
      // brows high, the whites wide around a small pupil, the mouth a dark oval
      f.art(2, 5, ['BBBB'], P, 0).art(10, 5, ['BBBB'], P, 0);
      eyes(['WWWW', 'WDDW', 'WDDW', 'WWWW'], 7);
      f.art(6, 12, ['.MM.', 'MTTM', 'MTTM', '.MM.'], P, 0);
      break;
    case 'anger':
      // brows down to the middle over narrowed eyes, the mouth a frown
      f.art(2, 6, ['BB..', '..BB'], P, 0).art(10, 6, ['..BB', 'BB..'], P, 0);
      eyes(['....', 'LLLL', 'WIDW', 'WIIW'], 7);
      f.art(5, 13, ['.MMMM.', 'M....M'], P, 0);
      break;
    default:
      // closed: a lash line where the eyes are
      eyes(['....', '....', 'LLLL', 'L..L']); blush();
      f.art(6, 13, ['MMMM'], P, 0);
  }
  return b;
}

/** Mikey's face: two dots wide apart and a wide mouth. */
function turtleFace(name: FaceName): Bitmap {
  const b = bitmap(FACE_SIZE, FACE_SIZE);
  const f = new Face(b, [0, 0, FACE_SIZE, FACE_SIZE], 5);
  const P: Record<string, Color> = { K: [20, 24, 20], W: [250, 250, 250], M: [52, 20, 24], T: [226, 86, 96], t: TEAR, l: TEAR_LIGHT, B: [36, 96, 40] };
  const eyes = (rows: string[], y = 6) => { f.art(2, y, rows, P, 0); f.art(10, y, rows.map((r) => [...r].reverse().join('')), P, 0); };
  const dots = ['....', '.KK.', '.KK.', '....'];
  switch (name) {
    case 'calm':
      eyes(dots);
      f.art(3, 11, ['M........M', '.MMMMMMMM.'], P, 0);
      break;
    case 'talk':
      eyes(dots);
      f.art(4, 10, ['MMMMMMMM', '.MTTTTM.', '..MMMM..'], P, 0);
      break;
    case 'joy':
      eyes(['....', '.KK.', 'K..K', '....']);
      f.art(3, 10, ['MMMMMMMMMM', 'MMMMMMMMMM', '.MTTTTTTM.', '..MTTTTM..', '...MMMM...'], P, 0);
      break;
    case 'joy2':
      eyes(['....', '.KK.', 'K..K', '....']);
      f.art(3, 11, ['M........M', '.MMMMMMMM.'], P, 0);
      break;
    case 'worry':
    case 'worry_talk':
      f.art(2, 5, ['..BB', 'BB..'], P, 0).art(10, 5, ['BB..', '..BB'], P, 0);
      eyes(dots);
      if (name === 'worry') f.art(5, 12, ['.MMMM.', 'M....M'], P, 0); else f.art(5, 11, ['.MMMM.', 'MTTTTM', '.MMMM.'], P, 0);
      break;
    case 'cry':
    case 'cry2': {
      eyes(['....', 'K..K', '.KK.', '....']);
      const a = name === 'cry';
      f.art(2, 9, a ? ['.tl.', '.lt.', '.tl.', '.tt.'] : ['.lt.', '.tl.', '.lt.', '.t..'], P, 0);
      f.art(10, 9, a ? ['.lt.', '.tl.', '.lt.', '.tt.'] : ['.tl.', '.lt.', '.tl.', '..t.'], P, 0);
      f.art(5, 11, ['.MMMM.', 'MTTTTM', 'M....M'], P, 0);
      break;
    }
    case 'fear':
      eyes(['WWWW', 'WKKW', 'WKKW', 'WWWW'], 5);
      f.art(6, 10, ['.MM.', 'MMMM', 'MTTM', 'MTTM', '.MM.'], P, 0);
      break;
    case 'anger':
      f.art(2, 5, ['BB..', '..BB'], P, 0).art(10, 5, ['..BB', 'BB..'], P, 0);
      eyes(dots, 6);
      f.art(4, 11, ['MMMMMMMM', 'MWMWMWMM', 'MMMMMMMM'], P, 0);
      break;
    default:
      eyes(['....', '....', 'KKKK', '....']);
      f.art(3, 11, ['M........M', '.MMMMMMMM.'], P, 0);
  }
  return b;
}

const JJ_FACE: FaceLook = { iris: [70, 130, 220], irisDark: [28, 52, 110], lash: [52, 30, 18], brow: [70, 40, 22], mouth: [120, 52, 44], tongue: [226, 110, 110], blush: null, white: [252, 252, 252] };
const SIS_FACE: FaceLook = { iris: [60, 200, 226], irisDark: [20, 96, 130], lash: [60, 34, 20], brow: [100, 58, 32], mouth: [150, 56, 60], tongue: [240, 120, 130], blush: [244, 150, 150], white: [252, 252, 252] };

export interface BlockyHero { id: string; name: string; skin: Bitmap; faces: Record<FaceName, Bitmap> }

const faces = (make: (n: FaceName) => Bitmap) => Object.fromEntries(FACE_NAMES.map((n) => [n, make(n)])) as Record<FaceName, Bitmap>;

/** The three heroes of the first probe. */
export function blockyHeroes(): BlockyHero[] {
  return [
    { id: 'jj', name: 'JJ', skin: paintJJ(), faces: faces((n) => humanFace(n, JJ_FACE)) },
    { id: 'mikey', name: 'Mikey', skin: paintMikey(), faces: faces(turtleFace) },
    { id: 'jj_sister', name: 'JJ Sister', skin: paintSister(), faces: faces((n) => humanFace(n, SIS_FACE)) },
  ];
}
