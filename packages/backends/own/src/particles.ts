// The effects of a film are the game's own particles (ADR 0012, decision 44; the owner's words of 20 Nov 2026: «Все из
// майнкрафта эффекты»). An effect of a plan (`fx`) is a recipe of particles: each is a flat picture of the game
// (textures/particle of the user's own copy: a heart, a cloud of eight frames, a star of a hit, a rune) or a crumb of
// a block or a thing (4x4 px of its own texture), born at its moment, thrown, pulled down by its weight, bounced off
// the ground, played through its frames by its age and gone when its life is over, as the game does it. Always
// turned to the lens. Nothing is drawn by hand. Pure: the effects of a shot, a moment and where the bodies are in;
// the particles of that moment out.
import type { CFrame, PartRecord, RGB, Vec3 } from '@sancho/schema';

/** a block of the game in studs: the sizes and the speeds of its particles are told in blocks */
export const BLOCK = 2.5;
/** one particle at a moment: where, how wide (studs), which picture of the library, its tint, how solid it is */
export interface Particle { at: Vec3; size: number; image: string; color: RGB; alpha: number }
/** an effect of a plan: its kind, from when (`t`), on whom (`on`) or where (`at`, in the place), and what its kind takes */
export type FxSpec = Record<string, unknown> & { type: string; t?: number; on?: string; at?: number[] };
/** where a body is at a moment: the points effects are born at (the world's studs) */
export interface Body { head: Vec3; top: Vec3; mouth: Vec3; eyes: Vec3; chest: Vec3; feet: Vec3; hands: { Right: Vec3; Left: Vec3 }; /** its size: the head's height over the usual */ k: number }
export interface Scene {
  /** the bodies of the shot at a moment of it (a particle is born where its body was then, not where it is now) */
  bodies: (u: number) => Record<string, Body>;
  /** a point of the place in the world */
  world: (p: readonly number[]) => Vec3;
  /** a number of the shot: the same shot gives the same particles */
  seed: number;
  /** the lens's right hand at the moment (a unit vector): what is born at a head stands beside the face as the lens
   *  sees it, never over it */
  right?: Vec3;
  /** where the lens is at the moment: what falls through the air of a place (the petals) is not drawn near it. A petal
   *  is 0.42 studs; one that passes a stud before the lens of a close shot was a pink block over half the frame and
   *  over the face of the shot's hero (episode 1, the wedding: s26b shots 7, 8, 11, s27b shot 4, s28 shot 10, s31, s34;
   *  the sheets of 26 Nov 2026). Nearer than AIR_NEAR studs it is not there, from there to AIR_FAR it comes in. */
  eye?: Vec3;
}
/** how near the lens a thing of the air is not drawn, and from how far it is whole (studs) */
export const AIR_NEAR = 5, AIR_FAR = 9;

const WHITE: RGB = [255, 255, 255];
const img = (kind: 'particle' | 'crumb' | 'emote', name: string) => `blocky/${kind}/${name}`;
/** the signs an emote may show (blocky-skins EMOTE_ICONS: the library paints them) */
export const EMOTES = ['like', 'heart', 'question', 'exclaim', 'idea'] as const;
const frames = (name: string, n: number, back = false) => Array.from({ length: n }, (_, i) => img('particle', `${name}_${back ? n - 1 - i : i}`));
/** the frames of the game's pictures that play through a life */
const GENERIC = frames('generic', 8, true), SPELL = frames('spell', 8, true), EFFECT = frames('effect', 8, true), SPARK = frames('spark', 8, true), EXPLOSION = frames('explosion', 16), SWEEP = frames('sweep', 8),
  SPLASH = frames('splash', 4), BIG_SMOKE = frames('big_smoke', 12), CHERRY = frames('cherry', 12), RUNES = 'abcdefghijklmnopqrstuvwxyz'.split('').map((c) => img('particle', `sga_${c}`));

/** a number from 0 to 1 that depends only on its keys */
export function rnd(...keys: number[]): number {
  let h = 2166136261;
  for (const k of keys) { h = Math.imul(h ^ (Math.round(k * 1000) | 0), 16777619); h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); }
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const num = (x: unknown, d: number) => (typeof x === 'number' ? x : d);
const rgb = (x: unknown, d: RGB): RGB => (Array.isArray(x) && x.length === 3 ? (x as unknown as RGB) : d);

/** what a recipe makes of one of its particles: thrown from `from` with a speed (studs a second), pulled by a weight
 *  (studs a second squared, down more than zero), stopped by the ground at `floor` (it bounces with a share of its
 *  speed), alive for `life` seconds, `size` studs wide, with pictures played through its life */
interface Seed { born: number; from: Vec3; v: Vec3; weight: number; floor?: number; bounce?: number; life: number; size: number; grow?: number; images: readonly string[]; pick?: number; color: RGB; fade?: number; pop?: boolean;
  /** of the air of the place, not of somebody's action: kept away from the lens (Scene.eye) */
  air?: boolean;
  /** alive (an emote): it springs out past its size and settles, then breathes and bobs for as long as it hangs */
  wobble?: boolean }

/** A particle of a seed at a moment, or nothing when it is not born yet or its life is over. Its flight is stepped at
 *  the game's own 20 ticks a second with the game's drag, so a crumb lands and bounces as a crumb of the game does. */
function particleOf(s: Seed, u: number): Particle | null {
  const age = u - s.born;
  if (age < 0 || age >= s.life) return null;
  let p: [number, number, number] = [s.from[0], s.from[1], s.from[2]], v: [number, number, number] = [s.v[0], s.v[1], s.v[2]];
  const dt = 1 / 20, drag = 0.98;
  for (let t = 0; t < age; t += dt) {
    const h = Math.min(dt, age - t);
    v = [v[0] * drag ** (h / dt), (v[1] - s.weight * h) * drag ** (h / dt), v[2] * drag ** (h / dt)];
    p = [p[0] + v[0] * h, p[1] + v[1] * h, p[2] + v[2] * h];
    if (s.floor !== undefined && p[1] < s.floor) { p[1] = s.floor; v = Math.abs(v[1]) > 2 ? [v[0] * 0.6, -v[1] * (s.bounce ?? 0.3), v[2] * 0.6] : [v[0] * 0.5, 0, v[2] * 0.5]; }
  }
  const x = age / s.life;
  const image = s.pick !== undefined ? s.images[s.pick % s.images.length] : s.images[Math.min(s.images.length - 1, Math.floor(x * s.images.length))];
  // the game lets a heart and a star grow out of nothing in the first moments of their life
  let size = s.size * (1 + (s.grow ?? 0) * x) * (s.pop ? Math.min(1, age / 0.12 + 0.2) : 1);
  if (s.wobble) {
    // out of nothing in a tenth of a second, past its size and back like a spring, then a breath and a bob
    const spring = age < 0.1 ? 0.2 + 8 * age : 1 + 0.25 * Math.exp(-(age - 0.1) * 8) * Math.cos((age - 0.1) * 20);
    size = s.size * spring * (1 + 0.05 * Math.sin(age * Math.PI * 4));
    p = [p[0], p[1] + 0.08 * s.size * Math.sin(age * Math.PI * 3.2), p[2]];
  }
  const alpha = s.fade ? Math.min(1, (1 - x) / s.fade) : 1;
  return { at: p, size, image, color: s.color, alpha };
}

/** the moments a stream gives a particle at: `rate` a second from `t` for `dur`, those alive at `u` (their numbers) */
function born(t: number, dur: number, rate: number, life: number, u: number): number[] {
  const out: number[] = [], n = Math.max(1, Math.round(dur * rate));
  for (let i = Math.max(0, Math.ceil((u - life - t) * rate - 1e-6)); i < n && t + i / rate <= u + 1e-9; i++) out.push(i);
  return out;
}

/** The ground crumbles under a body: `n` crumbs of a block thrown up and out from a point. */
function crumbs(out: Seed[], key: number, at: Vec3, born: number, tex: string, n: number, o: { speed?: number; up?: number; floor?: number; size?: number; dir?: Vec3 } = {}): void {
  for (let i = 0; i < n; i++) {
    const a = rnd(key, i, 1) * Math.PI * 2, sp = (o.speed ?? 3) * (0.4 + rnd(key, i, 2)), d = o.dir ?? [0, 0, 0];
    out.push({ born, from: add(at, [(rnd(key, i, 3) - 0.5) * 0.6, 0.15, (rnd(key, i, 4) - 0.5) * 0.6]), v: [Math.cos(a) * sp + d[0], (o.up ?? 6) * (0.5 + rnd(key, i, 5)) + d[1], Math.sin(a) * sp + d[2]],
      weight: 16 * BLOCK * 0.8, floor: o.floor ?? at[1], life: 0.4 + rnd(key, i, 6) * 0.6, size: (o.size ?? 0.46) * (0.7 + rnd(key, i, 7) * 0.6), images: [0, 1, 2, 3].map((k) => img('crumb', `${tex}/${k}`)), pick: i + Math.floor(rnd(key, i, 8) * 4), color: WHITE });
  }
}
/** A cloud of the game (its eight frames from the largest to a dot): `n` puffs that swell out of a point and rise. */
function cloud(out: Seed[], key: number, at: Vec3, born: number, n: number, o: { color?: RGB; speed?: number; size?: number; rise?: number; life?: number } = {}): void {
  for (let i = 0; i < n; i++) {
    const a = rnd(key, i, 11) * Math.PI * 2, sp = (o.speed ?? 2) * (0.3 + rnd(key, i, 12));
    out.push({ born, from: add(at, [(rnd(key, i, 13) - 0.5) * 0.5, rnd(key, i, 14) * 0.5, (rnd(key, i, 15) - 0.5) * 0.5]), v: [Math.cos(a) * sp, (o.rise ?? 1.2) * (0.4 + rnd(key, i, 16)), Math.sin(a) * sp], weight: -1.5,
      life: (o.life ?? 0.7) * (0.6 + rnd(key, i, 17) * 0.7), size: (o.size ?? 1.0) * (0.7 + rnd(key, i, 18) * 0.7), images: GENERIC, color: o.color ?? WHITE, fade: 0.35 });
  }
}
/** Pictures that rise beside a head and fade: a heart of love, the storm of anger, a note of a song, a star of an idea.
 *  With the lens's side known (`side`) each stands to the left or to the right of the head as the lens sees it, from
 *  the chin to over the crown, so the face stays clear; without it they stand round the point. */
function rise(out: Seed[], key: number, at: Vec3, born: number, n: number, images: readonly string[], o: { color?: RGB; size?: number; r?: number; up?: number; life?: number; pick?: boolean; side?: Vec3; k?: number } = {}): void {
  for (let i = 0; i < n; i++) {
    const r = o.r ?? 0.9, k = o.k ?? 1, away = (rnd(key, i, 21) < 0.5 ? -1 : 1) * (0.95 + rnd(key, i, 20) * 0.9) * k;
    const off: Vec3 = o.side ? [o.side[0] * away, (rnd(key, i, 22) - 0.75) * 1.5 * k, o.side[2] * away] : [(rnd(key, i, 21) - 0.5) * 2 * r, (rnd(key, i, 22) - 0.3) * r, (rnd(key, i, 23) - 0.5) * 2 * r];
    out.push({ born: born + i * 0.07, from: add(at, off), v: [(rnd(key, i, 24) - 0.5) * 0.6, (o.up ?? 1.6) * (0.7 + rnd(key, i, 25) * 0.6), (rnd(key, i, 26) - 0.5) * 0.6],
      weight: 0, life: (o.life ?? 0.9) * (0.8 + rnd(key, i, 27) * 0.4), size: (o.size ?? 0.8) * (0.8 + rnd(key, i, 28) * 0.4), images, ...(o.pick ? { pick: Math.floor(rnd(key, i, 29) * images.length) } : {}), color: o.color ?? WHITE, fade: 0.3, pop: true });
  }
}
/** Drops that jump out and fall: the sweat of a fright, the tears of a cry, the water of a bucket. */
function drops(out: Seed[], key: number, at: Vec3, born: number, n: number, o: { color?: RGB; speed?: number; up?: number; floor?: number; size?: number } = {}): void {
  for (let i = 0; i < n; i++) {
    const a = rnd(key, i, 31) * Math.PI * 2, sp = (o.speed ?? 1.6) * (0.4 + rnd(key, i, 32));
    out.push({ born: born + i * 0.03, from: at, v: [Math.cos(a) * sp, (o.up ?? 3) * (0.5 + rnd(key, i, 33)), Math.sin(a) * sp], weight: 16 * BLOCK * 0.5, floor: o.floor, bounce: 0, life: 0.45 + rnd(key, i, 34) * 0.3, size: (o.size ?? 0.3) * (0.8 + rnd(key, i, 35) * 0.5),
      images: SPLASH, color: o.color ?? [110, 170, 255] });
  }
}
/** Stars that burst out of a blow. */
function burst(out: Seed[], key: number, at: Vec3, born: number, n: number, image: string, o: { color?: RGB; speed?: number; size?: number; life?: number } = {}): void {
  for (let i = 0; i < n; i++) {
    const a = rnd(key, i, 41) * Math.PI * 2, e = (rnd(key, i, 42) - 0.3) * Math.PI * 0.8, sp = (o.speed ?? 6) * (0.5 + rnd(key, i, 43));
    out.push({ born, from: at, v: [Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 1.5, Math.sin(a) * Math.cos(e) * sp], weight: 10, life: (o.life ?? 0.4) * (0.7 + rnd(key, i, 44) * 0.6), size: (o.size ?? 0.45) * (0.7 + rnd(key, i, 45) * 0.6), images: [image], color: o.color ?? WHITE, fade: 0.4 });
  }
}
/** One picture that plays its frames on the spot: a flash, a blast, the sweep of a blow. */
function still(out: Seed[], at: Vec3, born: number, images: readonly string[], life: number, size: number, color: RGB = WHITE, fade = 0): void {
  out.push({ born, from: at, v: [0, 0, 0], weight: 0, life, size, images, color, ...(fade ? { fade } : {}) });
}

/** the block the ground of a place crumbles into when the effect does not name one */
export const GROUND = 'dirt';
/** the colours the game tints its white particles with here: the dust of the ground, the pink of a love spell */
export const DUST: RGB = [190, 170, 140], LOVE: RGB = [255, 120, 200];
/** the kinds of effects a plan may name, each with what it is in the game */
export const FX_KINDS: Record<string, string> = {
  dust: 'крошки земли и облачко пыли из-под ног', poof: 'облачко (появление, исчезновение, удар)', crumbs: 'крошки блока или предмета', kick: 'крошки из-под ног на бегу',
  drag: 'струя крошек и пыли от ступней, пока тело тащат', land: 'приземление: облачко и крошки, при сильном ударе больше', eat: 'крошки еды от рта', hearts: 'сердца над головой',
  heart_shot: 'залп сердец с хвостом заклинания', sparkles: 'искры идеи и радости', angry: 'злость над головой', note: 'ноты', sweat: 'капли испуга', tears: 'слёзы', dizzy: 'звёзды по кругу над головой',
  spell: 'заклинание: завитки вверх', runes: 'руны у рук на заряде', flash: 'вспышка', explosion: 'взрыв', sweep: 'взмах удара', crit: 'звёзды удара', splash: 'брызги воды', smoke: 'дым', flame: 'огонь', petals: 'лепестки в воздухе', spark: 'искры снятого проклятия',
  emote: 'облачко со значком над головой: like, heart, question, exclaim, idea (рисунок движка, в игре таких нет)',
};

/** The particles of the effects of a shot at a moment `u` of it. */
export function particles(fx: readonly FxSpec[], u: number, sc: Scene): Particle[] {
  const seeds: Seed[] = [];
  for (const [n, e] of fx.entries()) {
    // (an effect keeps its own number over a cut of its shot, so its particles are the same ones on both sides)
    const t = num(e.t, 0), key = typeof e.seed === 'number' ? e.seed : sc.seed * 131 + n, dur = num(e.dur, 0);
    // nothing of this effect can be seen yet, or any more (the longest life of a particle is under four seconds)
    if (u < t - 0.5 || u > t + dur + 4) continue;
    const bodyAt = (when: number): Body | undefined => (typeof e.on === 'string' ? sc.bodies(Math.max(0, Math.min(u, when)))[e.on] : undefined);
    const place = (when: number, part: keyof Omit<Body, 'hands' | 'k'> = 'chest'): Vec3 | undefined => (Array.isArray(e.at) ? sc.world(e.at) : bodyAt(when)?.[part]);
    const tex = typeof e.tex === 'string' ? e.tex : GROUND, color = e.color === undefined ? undefined : rgb(e.color, WHITE), k = bodyAt(t)?.k ?? 1;
    switch (e.type) {
      case 'dust': { const p = place(t, 'feet'); if (p) { crumbs(seeds, key, p, t, tex, num(e.count, 6), { speed: 2.6, up: 5 }); cloud(seeds, key, p, t, 4, { color: color ?? DUST, size: 1.1, speed: 1.8, life: 0.6 }); } break; }
      case 'poof': { const p = place(t, 'chest'); if (p) cloud(seeds, key, p, t, num(e.count, 10), { color, size: 1.3 * k, speed: 3, rise: 1.6, life: 0.8 }); break; }
      // (`dir`: thrown that way besides, studs a second in the axes of the shot; `fall`: they fall that far under where they are born)
      case 'crumbs': { const p = place(t, 'feet'); if (p) crumbs(seeds, key, p, t, tex, num(e.count, 8), { speed: num(e.speed, 3), up: num(e.up, 6), floor: typeof e.floor === 'number' ? e.floor : typeof e.fall === 'number' ? p[1] - e.fall : undefined, dir: Array.isArray(e.dir) && Array.isArray(e.at) ? sub(sc.world([e.at[0] + e.dir[0], e.at[1] + e.dir[1], e.at[2] + e.dir[2]]), p) : undefined }); break; }
      case 'land': {
        const p = place(t, 'feet'), power = Math.min(3, Math.max(0.5, num(e.power, 1)));
        if (p) { crumbs(seeds, key, p, t, tex, Math.round(4 * power), { speed: 2.5 + power, up: 3.5 + power }); cloud(seeds, key, p, t, Math.round(3 * power), { color: color ?? DUST, size: 0.8 + 0.2 * power, speed: 2 + power, rise: 0.6, life: 0.55 }); }
        break;
      }
      // streams: every particle is born where the body was at its own moment, so the crumbs stay behind who runs
      case 'kick': case 'drag': {
        const rate = num(e.rate, e.type === 'drag' ? 16 : 7), life = 0.9;
        for (const i of born(t, dur, rate, life, u)) {
          const at = t + i / rate, p = place(at, 'feet');
          if (!p) continue;
          crumbs(seeds, key * 977 + i, p, at, tex, e.type === 'drag' ? 2 : 1, { speed: 2, up: e.type === 'drag' ? 3.6 : 4.6, size: 0.4 });
          if (e.type === 'drag' && i % 2 === 0) cloud(seeds, key * 977 + i, p, at, 1, { color: color ?? DUST, size: 1.0, speed: 0.9, rise: 0.9, life: 0.6 });
        }
        break;
      }
      case 'eat': {
        // a bite: the crumbs of what is eaten fly from the mouth and fall, as when the game's player eats
        const p = place(t, 'mouth');
        if (p) crumbs(seeds, key, p, t, typeof e.tex === 'string' ? e.tex : 'cake_side', num(e.count, 9), { speed: 2.2, up: 2.8, floor: bodyAt(t)?.feet[1], size: 0.34 });
        break;
      }
      case 'hearts': {
        const rate = num(e.rate, 4), size = num(e.size, 1) * 0.85;
        for (const i of born(t, Math.max(dur, 1 / rate), rate, 1.2, u)) { const at = t + i / rate, p = place(at, 'top'); if (p) rise(seeds, key * 977 + i, p, at, 1, [img('particle', 'heart')], { size: size * (bodyAt(at)?.k ?? 1), r: num(e.r, 1.1), color, side: sc.right, k: bodyAt(at)?.k ?? 1 }); }
        break;
      }
      case 'heart_shot': {
        // a volley: every heart flies from the hand (or a point) to its aim, a tail of the spell behind it, a flash and
        // a few stars where it lands
        const count = num(e.count, 5), gap = num(e.gap, 0.1), flight = num(e.flight, 0.7), size = num(e.size, 2) * 0.5, tail = num(e.trail, 3), c = color ?? LOVE;
        for (let i = 0; i < count; i++) {
          const t0 = t + i * gap;
          if (u < t0 || u > t0 + flight + 1) continue;
          const from = Array.isArray(e.at) ? sc.world(e.at) : bodyAt(t0)?.hands.Right, aim: unknown = e.to;
          const to = typeof aim === 'string' ? sc.bodies(Math.max(0, Math.min(u, t0 + flight)))[aim]?.chest : Array.isArray(aim) ? sc.world(aim as number[]) : undefined;
          if (!from || !to) continue;
          const v: Vec3 = [(to[0] - from[0]) / flight, (to[1] - from[1]) / flight, (to[2] - from[2]) / flight];
          seeds.push({ born: t0, from, v, weight: 0, life: flight, size, images: [img('particle', 'heart')], color: WHITE, pop: true });
          for (let j = 1; j <= tail * 3; j++) { const b = t0 + (j / (tail * 3 + 1)) * flight; seeds.push({ born: b, from: add(from, [v[0] * (b - t0), v[1] * (b - t0), v[2] * (b - t0)]), v: [(rnd(key, i, j, 51) - 0.5) * 1.2, 0.6 + rnd(key, i, j, 52), (rnd(key, i, j, 53) - 0.5) * 1.2], weight: -1, life: 0.45, size: size * 0.55, images: SPELL, color: c, fade: 0.4 }); }
          burst(seeds, key * 977 + i, to, t0 + flight, 4, img('particle', 'enchanted_hit'), { color: c, speed: 4, size: 0.4, life: 0.35 });
        }
        break;
      }
      // (the game's glint is green of its own: a colour of the plan multiplies its pixels, and pink on green came out a dark
      // green, the aura of video 9 on 1 Dec 2026; a coloured star is the white star of the same shape, the glow)
      case 'sparkles': { const p = place(t, 'top'); if (p) rise(seeds, key, p, t, num(e.count, 6), [img('particle', color ? 'glow' : 'glint')], { color, size: 0.75 * k, r: num(e.r, 1.2), up: 1.0, life: 0.9, ...(typeof e.on === 'string' ? { side: sc.right, k } : {}) }); break; }
      case 'angry': { const p = place(t, 'top'); if (p) rise(seeds, key, p, t, num(e.count, 2), [img('particle', 'angry')], { size: 0.75 * k, r: 0.5, up: 0.9, life: 1.1, side: sc.right, k }); break; }
      case 'note': { const p = place(t, 'top'); if (p) for (const i of born(t, Math.max(dur, 0.3), num(e.rate, 3), 1, u)) rise(seeds, key * 977 + i, p, t + i / num(e.rate, 3), 1, [img('particle', 'note')], { size: 0.85 * k, r: 0.9, up: 1.5, life: 0.9, side: sc.right, k, color: color ?? ([[255, 90, 90], [90, 220, 110], [110, 150, 255], [255, 220, 80]] as RGB[])[i % 4] }); break; }
      case 'sweat': { const p = place(t, 'top'); if (p) drops(seeds, key, add(p, sc.right ? [sc.right[0] * 0.9 * k, -0.3 * k, sc.right[2] * 0.9 * k] : [0, 0, 0]), t, num(e.count, 5), { color: color ?? [120, 190, 255], speed: 1.9, up: 2.6, size: 0.42 * k, floor: bodyAt(t)?.chest[1] }); break; }
      case 'tears': { const rate = num(e.rate, 6); for (const i of born(t, Math.max(dur, 0.3), rate, 0.8, u)) { const at = t + i / rate, p = place(at, 'eyes'); if (p) drops(seeds, key * 977 + i, add(p, sc.right ? [sc.right[0] * (i % 2 ? 0.55 : -0.55) * k, 0, sc.right[2] * (i % 2 ? 0.55 : -0.55) * k] : [0, 0, 0]), at, 1, { color: color ?? [90, 165, 255], speed: 1.4, up: 1.2, size: 0.4 * k, floor: bodyAt(at)?.feet[1] }); } break; }
      case 'dizzy': {
        // stars that go round over a head for as long as the head spins
        const n = num(e.count, 4), life = Math.max(dur, 0.8), b = bodyAt(u);
        if (b && u >= t && u < t + life) for (let i = 0; i < n; i++) { const a = (u - t) * 5 + (i / n) * Math.PI * 2; seeds.push({ born: u, from: add(b.top, [Math.cos(a) * 0.95 * b.k, 0.35 * b.k, Math.sin(a) * 0.95 * b.k]), v: [0, 0, 0], weight: 0, life: 1, size: 0.6 * b.k, images: [img('particle', 'critical_hit')], color: color ?? [255, 230, 90] }); }
        break;
      }
      case 'spell': {
        const rate = num(e.rate, 10), c = color ?? LOVE, hand = e.hand === 'Left' ? 'Left' : 'Right';
        for (const i of born(t, Math.max(dur, 0.2), rate, 1, u)) {
          const at = t + i / rate, p = Array.isArray(e.at) ? sc.world(e.at) : e.hand ? bodyAt(at)?.hands[hand] : bodyAt(at)?.chest;
          if (p) seeds.push({ born: at, from: add(p, [(rnd(key, i, 61) - 0.5) * 1.2, (rnd(key, i, 62) - 0.5) * 1.0, (rnd(key, i, 63) - 0.5) * 1.2]), v: [(rnd(key, i, 64) - 0.5) * 0.8, 1.2 + rnd(key, i, 65), (rnd(key, i, 66) - 0.5) * 0.8], weight: -1, life: 0.6 + rnd(key, i, 67) * 0.4, size: 0.5, images: i % 2 ? SPELL : EFFECT, color: c, fade: 0.4 });
        }
        break;
      }
      case 'runes': {
        // the signs of the game's enchanting table gather at a hand that is charged
        const rate = num(e.rate, 12), c = color ?? LOVE, hand = e.hand === 'Left' ? 'Left' : 'Right', life = 0.5;
        for (const i of born(t, Math.max(dur, 0.2), rate, life, u)) {
          const at = t + i / rate, p = Array.isArray(e.at) ? sc.world(e.at) : bodyAt(at)?.hands[hand];
          if (!p) continue;
          const off: Vec3 = [(rnd(key, i, 71) - 0.5) * 3, (rnd(key, i, 72) - 0.2) * 2.4, (rnd(key, i, 73) - 0.5) * 3];
          seeds.push({ born: at, from: add(p, off), v: [-off[0] / life, -off[1] / life, -off[2] / life], weight: 0, life, size: 0.36, images: RUNES, pick: Math.floor(rnd(key, i, 74) * 26), color: c, fade: 0.3, pop: true });
        }
        break;
      }
      case 'emote': {
        // a white bubble with a sign beside the head, as the reference hangs its signs (Takuto, 2:26 and 5:44): on the
        // lens's right of the head, its middle a head and a third away from the head's middle and a quarter of a head
        // over it, about the head's size; it pops in, hangs with a small rise for its time and fades in its last fifth
        const icon = typeof e.icon === 'string' && (EMOTES as readonly string[]).includes(e.icon) ? e.icon : 'like', life = Math.max(0.4, num(e.dur, 1.4));
        const p = place(t, 'head');
        if (p) seeds.push({ born: t, from: add(p, sc.right ? [sc.right[0] * 1.35 * k, 0.3 * k, sc.right[2] * 1.35 * k] : [0, 1.3 * k, 0]), v: [0, 0.12 * k, 0], weight: 0, life, size: num(e.size, 1) * 1.25 * k, images: [img('emote', icon)], color: WHITE, fade: 0.2, wobble: true });
        break;
      }
      case 'flash': { const p = place(t, 'chest'); if (p) still(seeds, p, t, [img('particle', 'flash')], 0.22, num(e.size, 4), color ?? [255, 250, 225], 1); break; }
      case 'explosion': {
        const p = place(t, 'chest'), size = num(e.size, 5);
        if (p) { still(seeds, p, t, EXPLOSION, 0.45, size); crumbs(seeds, key, p, t, tex, num(e.count, 12), { speed: 6, up: 7, floor: typeof e.floor === 'number' ? e.floor : p[1] - 1 }); for (let i = 0; i < 4; i++) still(seeds, add(p, [(rnd(key, i, 81) - 0.5) * 2, rnd(key, i, 82) * 1.5, (rnd(key, i, 83) - 0.5) * 2]), t + 0.1 + i * 0.05, BIG_SMOKE, 0.9, size * 0.45, [200, 200, 200], 0.4); }
        break;
      }
      case 'sweep': { const p = place(t, 'chest'); if (p) still(seeds, p, t, SWEEP, 0.2, num(e.size, 2.6)); break; }
      case 'crit': { const p = place(t, 'chest'); if (p) burst(seeds, key, p, t, num(e.count, 8), img('particle', e.magic ? 'enchanted_hit' : 'critical_hit'), { color, speed: num(e.speed, 6) }); break; }
      case 'splash': { const p = place(t, 'feet'); if (p) { drops(seeds, key, p, t, num(e.count, 8), { color, speed: 2.4, up: 4, floor: p[1] - num(e.fall, 0), size: 0.34 }); rise(seeds, key, p, t, 3, [img('particle', 'bubble')], { color: color ?? [150, 200, 255], size: 0.3, r: 0.5, up: 1.2, life: 0.5 }); } break; }
      case 'smoke': { const rate = num(e.rate, 4); for (const i of born(t, Math.max(dur, 0.3), rate, 1.6, u)) { const at = t + i / rate, p = place(at, 'chest'); if (p) seeds.push({ born: at, from: add(p, [(rnd(key, i, 91) - 0.5) * 0.6, 0, (rnd(key, i, 92) - 0.5) * 0.6]), v: [(rnd(key, i, 93) - 0.5) * 0.5, 1.4 + rnd(key, i, 94), (rnd(key, i, 95) - 0.5) * 0.5], weight: 0, life: 1.2 + rnd(key, i, 96) * 0.4, size: num(e.size, 1.2), grow: 0.8, images: BIG_SMOKE, color: color ?? [150, 150, 150], fade: 0.5 }); } break; }
      case 'flame': { const rate = num(e.rate, 8); for (const i of born(t, Math.max(dur, 0.3), rate, 0.7, u)) { const at = t + i / rate, p = place(at, 'chest'); if (p) seeds.push({ born: at, from: add(p, [(rnd(key, i, 101) - 0.5) * 0.3, 0, (rnd(key, i, 102) - 0.5) * 0.3]), v: [0, 0.9 + rnd(key, i, 103) * 0.6, 0], weight: 0, life: 0.5 + rnd(key, i, 104) * 0.2, size: 0.42, images: [img('particle', 'flame')], color: WHITE, fade: 0.5 }); } break; }
      case 'petals': {
        // the petals of the game's cherry fall through the air of a place, each its own of twelve; `size` scales a petal (1 is
        // the game's own)
        const rate = num(e.rate, 6), life = 3.2, c = Array.isArray(e.at) ? sc.world(e.at) : bodyAt(0)?.chest, r = num(e.r, 9), top = num(e.top, 7);
        if (c) for (const i of born(t - life, Math.max(dur, 0.1) + life, rate, life, u)) {
          const at = t - life + i / rate;
          seeds.push({ born: at, from: [c[0] + (rnd(key, i, 111) - 0.5) * 2 * r, c[1] - 2.5 + top * (0.4 + rnd(key, i, 112) * 0.6), c[2] + (rnd(key, i, 113) - 0.5) * 2 * r], v: [(rnd(key, i, 114) - 0.5) * 1.6 + 0.6, -(0.9 + rnd(key, i, 115) * 0.8), (rnd(key, i, 116) - 0.5) * 1.2], weight: 0, life, size: 0.42 * num(e.size, 1), images: CHERRY, pick: Math.floor(rnd(key, i, 117) * 12), color: color ?? WHITE, fade: 0.15, air: true });
        }
        break;
      }
      case 'spark': { const p = place(t, 'chest'); if (p) for (let i = 0; i < num(e.count, 14); i++) { const a = rnd(key, i, 121) * Math.PI * 2, el = (rnd(key, i, 122) - 0.2) * Math.PI, sp = num(e.speed, 5) * (0.5 + rnd(key, i, 123)); seeds.push({ born: t + rnd(key, i, 124) * Math.max(dur, 0.05), from: p, v: [Math.cos(a) * Math.cos(el) * sp, Math.sin(el) * sp + 2, Math.sin(a) * Math.cos(el) * sp], weight: 6, life: 0.7 + rnd(key, i, 125) * 0.5, size: 0.5, images: SPARK, color: color ?? [255, 215, 90], fade: 0.3 }); } break; }
      default: break;
    }
  }
  const out: Particle[] = [];
  for (const s of seeds) {
    const p = particleOf(s, u);
    if (!p) continue;
    if (s.air && sc.eye) {
      const d = Math.hypot(p.at[0] - sc.eye[0], p.at[1] - sc.eye[1], p.at[2] - sc.eye[2]);
      if (d < AIR_NEAR) continue;
      if (d < AIR_FAR) p.alpha *= (d - AIR_NEAR) / (AIR_FAR - AIR_NEAR);
    }
    out.push(p);
  }
  return out;
}

/** The pictures of the library a set of effects is drawn with (the check of a plan looks for each in the library). */
export function fxImages(fx: readonly FxSpec[]): string[] {
  const out = new Set<string>(), all = (list: readonly string[]) => list.forEach((x) => out.add(x)), crumb = (tex: string) => all([0, 1, 2, 3].map((k) => img('crumb', `${tex}/${k}`)));
  for (const e of fx) {
    const tex = typeof e.tex === 'string' ? e.tex : GROUND;
    if (['dust', 'crumbs', 'land', 'kick', 'drag', 'explosion'].includes(e.type)) crumb(tex);
    if (['dust', 'poof', 'land', 'drag'].includes(e.type)) all(GENERIC);
    if (e.type === 'eat') crumb(typeof e.tex === 'string' ? e.tex : 'cake_side');
    if (e.type === 'hearts' || e.type === 'heart_shot') out.add(img('particle', 'heart'));
    if (e.type === 'heart_shot') { all(SPELL); out.add(img('particle', 'enchanted_hit')); }
    if (e.type === 'sparkles') out.add(img('particle', e.color === undefined ? 'glint' : 'glow'));
    if (e.type === 'angry' || e.type === 'note' || e.type === 'flash' || e.type === 'flame') out.add(img('particle', e.type));
    if (e.type === 'sweat' || e.type === 'tears' || e.type === 'splash') all(SPLASH);
    if (e.type === 'splash') out.add(img('particle', 'bubble'));
    if (e.type === 'dizzy') out.add(img('particle', 'critical_hit'));
    if (e.type === 'crit') out.add(img('particle', e.magic ? 'enchanted_hit' : 'critical_hit'));
    if (e.type === 'spell') { all(SPELL); all(EFFECT); }
    if (e.type === 'runes') all(RUNES);
    if (e.type === 'explosion') { all(EXPLOSION); all(BIG_SMOKE); }
    if (e.type === 'sweep') all(SWEEP);
    if (e.type === 'smoke') all(BIG_SMOKE);
    if (e.type === 'petals') all(CHERRY);
    if (e.type === 'spark') all(SPARK);
    if (e.type === 'emote') out.add(img('emote', typeof e.icon === 'string' && (EMOTES as readonly string[]).includes(e.icon) ? e.icon : 'like'));
  }
  return [...out].sort();
}

/** The particles as the parts a renderer draws: each a plate turned to the lens that is itself clear and carries its
 *  picture on the side the lens sees. `camera` is the lens of the moment. */
export function particleParts(ps: readonly Particle[], camera: CFrame): PartRecord[] {
  // the plate's front looks at the lens: its own X is the lens's left, its Z the way the lens looks
  const r = camera, rot = [-r[3], r[4], -r[5], -r[6], r[7], -r[8], -r[9], r[10], -r[11]];
  return ps.map((p) => ({
    shape: 'box' as const, cf: [p.at[0], p.at[1], p.at[2], ...rot] as unknown as CFrame, size: [p.size, p.size, 0.02] as Vec3, color: [255, 255, 255] as RGB, material: 'SmoothPlastic', transparency: 1, reflectance: 0, castShadow: false,
    decals: [{ kind: 'decal' as const, face: 'Front' as const, image: p.image, color: p.color, transparency: Math.round((1 - p.alpha) * 10) / 10, lit: false }],
  }));
}
