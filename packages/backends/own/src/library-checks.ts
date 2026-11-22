// What the library of a film is held to (ADR 0012, decision 53; the owner's words of 22 Nov 2026): the faces of a hero
// have three mouths that are told apart (`face art`), the creatures of the game are the game's own models, not built
// of blocks (`mob`). The checks of the art itself are being made in `packages/assets` by its owner; until they come,
// these are the measures the standard holds, on the pictures and the records of the library as they are. Pure.
import type { Image } from '@sancho/assets/png';

/** how many points two pictures of a face differ in (a point differs by more than 30 over its three channels) */
export function pictureDiff(a: Image, b: Image): number {
  if (a.width !== b.width || a.height !== b.height) return a.width * a.height;
  let n = 0;
  for (let i = 0; i < a.width * a.height; i++) {
    let d = 0;
    for (let k = 0; k < 3; k++) d += Math.abs(a.data[i * a.channels + k] - b.data[i * b.channels + k]);
    if (d > 30) n++;
  }
  return n;
}

/** The emotions of a hero whose three mouths are not told apart: the pairs (own, half open, open) that differ in fewer
 *  than `least` points. `face(name)` gives the picture of a face of the hero, or null. */
export function faceArtIssues(emotions: readonly string[], face: (name: string) => Image | null, least: number): { emotion: string; pair: string; points: number }[] {
  const out: { emotion: string; pair: string; points: number }[] = [];
  for (const e of emotions) {
    const m = { '': face(e), '.m1': face(`${e}.m1`), '.m2': face(`${e}.m2`) };
    for (const [p, q] of [['', '.m1'], ['', '.m2'], ['.m1', '.m2']] as const) {
      const a = m[p], b = m[q];
      if (!a || !b) continue;
      const d = pictureDiff(a, b);
      if (d < least) out.push({ emotion: e, pair: `${e}${p || ''}/${e}${q}`, points: d });
    }
  }
  return out;
}

/** the creatures of the game by their names (the textures of the game's `entity` folder): a thing of the library
 *  named after one of them is a mob */
export const GAME_MOBS: readonly string[] = ['bat', 'bee', 'cat', 'chicken', 'cow', 'creeper', 'enderman', 'fox', 'frog', 'ghast', 'parrot', 'phantom', 'pig', 'rabbit', 'sheep', 'skeleton', 'slime', 'spider', 'squid', 'villager', 'wolf', 'zombie'];
/** The mobs of a film built of blocks: a thing named after a creature of the game (`bat`, `bat_up`) whose model is
 *  painted with the atlas of the blocks instead of the creature's own texture of the game. `texture(kind)` gives what
 *  the model of a thing is painted with. */
export function mobIssues(kinds: readonly string[], texture: (kind: string) => string | null): { kind: string; why: string }[] {
  const out: { kind: string; why: string }[] = [];
  for (const k of kinds) {
    const mob = GAME_MOBS.find((m) => k === m || k.startsWith(`${m}_`));
    if (!mob) continue;
    const t = texture(k);
    if (!t || /atlas/.test(t)) out.push({ kind: k, why: `${mob} собран из блоков (${t ?? 'без текстуры'}), а не из модели и текстуры игры entity/${mob}` });
  }
  return out;
}
