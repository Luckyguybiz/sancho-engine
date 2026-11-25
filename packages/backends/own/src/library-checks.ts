// What the library of a film is held to (ADR 0012, decisions 52 and 53; the owner's words of 22 Nov 2026): the faces of
// a hero have mouths that move when it speaks and a sick face goes green from below (`face art`), the creatures of the
// game are the game's own models with their textures, not built of blocks (`mob`). The measures are the checks of
// `packages/assets` (blocky-checks.ts); here they become the misses of the standard, a hero or a thing at a time, each
// one a plan may name in its `accept` with the reason (`face art <hero>`, `mob <thing>`).
import { libraryFaceArtProblems, mobProblems } from '@sancho/assets/blocky-checks';

/** The misses of `face art` for the heroes a plan casts (the characters of the library): one line a hero, with how
 *  many problems its faces have and the first of them. `accepted(gap)` tells a miss the plan names. */
export function faceArtMisses(lib: string, heroes: readonly string[], accepted: (gap: string) => boolean = () => false): string[] {
  const by = new Map<string, string[]>();
  for (const p of libraryFaceArtProblems(lib, [...heroes])) {
    const m = /^([^:]+): (.*)$/.exec(p), id = m ? m[1] : '?';
    by.set(id, [...(by.get(id) ?? []), m ? m[2] : p]);
  }
  return [...by].filter(([id]) => !accepted(`face art ${id}`)).map(([id, list]) => `face art ${id}: ${list.length} замечаний к лицам (${list.slice(0, 3).join('; ')}${list.length > 3 ? '; …' : ''})`);
}

/** The game's own item a prop of a library stands for, by its name: the game's tools by their own names, and the names
 *  the series gave to things the game has (ADR 0014). Null: no item of the game (a megaphone), or a carried cake. */
export function gameItemFor(kind: string): string | null {
  if (/^(wooden|stone|iron|golden|diamond|netherite)_(shovel|sword|pickaxe|axe|hoe)$/.test(kind)) return kind;
  const named: Record<string, string> = {
    spade: 'iron_shovel', spade_gold: 'golden_shovel', spade_wood: 'wooden_shovel', shovel: 'iron_shovel', shovel_gold: 'golden_shovel', slice: 'melon_slice',
    letter: 'paper', potion: 'potion', spellbook: 'book', book: 'book', golden: 'gold_ingot', ring: 'gold_nugget', glow: 'glowstone_dust', flower: 'pink_tulip', bouquet: 'poppy',
    apple: 'apple', bread: 'bread', stick: 'stick', bone: 'bone', paper: 'paper', torch: 'torch', diamond: 'diamond', cookie: 'cookie', bucket: 'bucket', fishing_rod: 'fishing_rod', melon_slice: 'melon_slice',
  };
  return named[kind] ?? null;
}
/** The misses of `minecraft hold` of the library: a thing a plan puts in a hand that the library made of cells with an
 *  angle on the palm (`hand`) although the game has the item (`minecraft hold <kind>: …`). `metrics` is the library's
 *  props/metrics.json; a thing carried on both forearms (the cake, its grip off the arm's middle) is the owner's own
 *  decision and not a miss. */
export function legacyHeldItems(held: readonly string[], metrics: Record<string, { grip: readonly number[] | null; display?: unknown }>, accepted: (gap: string) => boolean = () => false): string[] {
  const out: string[] = [];
  for (const kind of [...new Set(held)].sort()) {
    const m = metrics[kind], item = gameItemFor(kind);
    if (!m || m.display || !item || (m.grip && Math.abs(m.grip[0]) > 1e-6) || accepted(`minecraft hold ${kind}`)) continue;
    out.push(`minecraft hold ${kind}: предмет собран из клеток с углом hand и держится не как в игре, нужен предмет игры {"item": "${item}"} в библиотеке`);
  }
  return out;
}

/** The misses of `mob` for the things a plan shows (`mob <thing>: why`). */
export function mobMisses(lib: string, kinds: readonly string[], accepted: (gap: string) => boolean = () => false): string[] {
  return mobProblems(lib, [...kinds]).filter((p) => !accepted(/^(mob \S+?):/.exec(p)?.[1] ?? p));
}
