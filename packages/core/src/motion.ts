// Motion of the heroes inside a shot, on their own words (ADR 0008). Pure: everything it needs comes in as arguments.
//
// Growth: an actor's size changes over the shot, not only from shot to shot. ActorInShot.grow is the factor on the
// cast scale at the start of the shot; every action with `grow` takes it to a new factor on its word, over `dur` with a
// "pop" by default (a little past the new size and back), so several of them make a growth by steps (each snore
// bigger). The camera frames the shot on the largest size of the shot, so the hero grows into the frame instead of the
// framing taking the growth back.

/** A size key: on time t (seconds from the shot start) the factor goes to `grow` over `dur` seconds. */
export interface GrowKey { t: number; grow: number; dur?: number; ease?: string }

export const GROW_DUR = 0.45;

/** The easing of every change on a word (ShotRig's): snap, linear, out, smooth by default; 'pop' overshoots. */
export function ease(u: number, kind?: string): number {
  u = Math.min(1, Math.max(0, u));
  if (kind === 'pop') return popEase(u);
  if (kind === 'snap') return 1 - (1 - Math.min(1, Math.max(0, u * 2.5))) ** 3;
  if (kind === 'linear') return u;
  if (kind === 'out') return 1 - (1 - u) ** 3;
  return u * u * (3 - 2 * u);
}

/** Ease out with an overshoot (easeOutBack): about 10% past the target at 60% of the way, then back to it. */
export function popEase(x: number): number {
  const u = Math.min(1, Math.max(0, x));
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * (u - 1) ** 3 + c1 * (u - 1) ** 2;
}

/** The size keys of an actor in a shot: the start factor and the actions that carry `grow`, in time order. */
export function growKeys(spec: { grow?: unknown; act?: { t?: number; grow?: unknown; dur?: unknown; ease?: unknown }[] } | undefined): { g0: number; keys: GrowKey[] } {
  const g0 = typeof spec?.grow === 'number' && spec.grow > 0 ? spec.grow : 1;
  const keys = (spec?.act ?? [])
    .filter((a) => typeof a.grow === 'number' && (a.grow as number) > 0)
    .map((a) => ({ t: a.t ?? 0, grow: a.grow as number, ...(typeof a.dur === 'number' ? { dur: a.dur } : {}), ...(typeof a.ease === 'string' ? { ease: a.ease } : {}) }))
    .sort((a, b) => a.t - b.t);
  return { g0, keys };
}

/** The size factor at time u of the shot. Each key starts from the size its moment has (a key that comes while the
 *  previous one is still under way takes over from where that one is), `ease` 'pop' unless the key names another. */
export function growthAt(u: number, g0: number, keys: readonly GrowKey[], ease: (x: number, kind?: string) => number): number {
  const at = (x: number, n: number): number => {
    let v = g0;
    for (let i = 0; i < n; i++) {
      const k = keys[i];
      if (x < k.t) break;
      const from = at(k.t, i);
      const w = (k.ease ?? 'pop') === 'pop' ? popEase((x - k.t) / Math.max(k.dur ?? GROW_DUR, 0.01)) : ease((x - k.t) / Math.max(k.dur ?? GROW_DUR, 0.01), k.ease);
      v = from + (k.grow - from) * w;
    }
    return v;
  };
  return at(u, keys.length);
}

/** The largest size of the shot (start or any key): the camera frames on it. */
export function growthMax(g0: number, keys: readonly GrowKey[]): number {
  return Math.max(g0, ...keys.map((k) => k.grow));
}

type ShotActors = { actors: Record<string, Parameters<typeof growKeys>[0]> };

/** The largest size of an actor in a resolved shot (cast scale times its largest growth): what staging and the walls
 *  check measure it at (4.6), as the camera does. 0 when the actor is not in the shot. */
export function maxScale(shot: ShotActors, actor: string, castScale = 1): number {
  const spec = shot.actors[actor];
  if (!spec) return 0;
  const g = growKeys(spec);
  return castScale * growthMax(g.g0, g.keys);
}

/** The size of an actor u seconds into a resolved shot (cast scale times its growth then), as evaluate draws it. */
export function scaleAt(shot: ShotActors, actor: string, castScale: number, u: number): number {
  const spec = shot.actors[actor];
  if (!spec) return 0;
  const g = growKeys(spec);
  return castScale * (g.keys.length || g.g0 !== 1 ? growthAt(u, g.g0, g.keys, ease) : 1);
}
