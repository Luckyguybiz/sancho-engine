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

/** The misses of `mob` for the things a plan shows (`mob <thing>: why`). */
export function mobMisses(lib: string, kinds: readonly string[], accepted: (gap: string) => boolean = () => false): string[] {
  return mobProblems(lib, [...kinds]).filter((p) => !accepted(/^(mob \S+?):/.exec(p)?.[1] ?? p));
}
