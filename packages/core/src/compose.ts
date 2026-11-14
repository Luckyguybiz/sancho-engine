// Composition of a shot from the meaning of its phrase (coordinator, 14 Nov): the autoplan used to stand every actor on
// the zone mark the script named (left, right and back are 18 studs from the centre) and framed one hero in the middle,
// so the partners and the scale were lost. A scheme is chosen from the presets the references use most
// (research/ref-mining/cameras.json) by who is in the phrase and what happens, and the actors are placed around the hero
// so the camera holds them together:
//   macro_tiny     a tiny one next to the shoe of an ordinary person, the camera close and low on the tiny one
//   giant_low_up   a giant from below with an ordinary person at its feet (or that person's reaction, the giant over it)
//   top_down       someone lying, seen from above
//   crowd          three and more: a group around the hero, a wide group shot
//   two_shot       two facing each other in three quarters (both within 35 degrees of the lens)
//   single         one actor: medium, close or low by the emotion, never three of a kind in a row
// A giant or a tiny one with nobody of ordinary size in the phrase gets an extra from the script's cast at its feet: the
// scale needs a reference in the picture (gate 4.5). Pure: no files, no state.

export type Scheme = 'macro_tiny' | 'giant_low_up' | 'top_down' | 'crowd' | 'two_shot' | 'single';

export interface ComposeActor { key: string; role: string; scale: number; pose?: string; act?: string; emotion?: string }
export interface Placed { key: string; dx: number; dz: number; yaw: number; extra?: boolean; role?: string; neck?: number[] }
export interface Composition { scheme: Scheme; hero: string; placed: Placed[]; cam: { rig: string; on: string; with?: string; group?: boolean } }

const LYING = /lying|sleep|lie_|fall|faint|collapse/;
const LOUD = new Set(['anger', 'pride', 'smirk']);
const SHOCK = new Set(['fear', 'horror', 'shock', 'surprise', 'cry', 'confusion']);

/** a point at x to the right and d behind the hero (away from the lens), in the zone's frame turned by yaw0 */
function at(yaw0: number, x: number, d: number): [number, number] {
  const r = (yaw0 * Math.PI) / 180;
  // facing (yaw 0 looks along -Z): forward (-sin, -cos), right (cos, -sin); behind is minus forward
  return [+(x * Math.cos(r) + d * Math.sin(r)).toFixed(3), +(-x * Math.sin(r) + d * Math.cos(r)).toFixed(3)];
}

/**
 * The scheme of a phrase and where its actors stand. `hero` is the actor the phrase is about (the one on the key word);
 * `extras` are roles of the script's cast that may stand in as a person of ordinary size; `recent` are the schemes and
 * rigs of the shots before (a third single of the same rig in a row takes another one).
 */
export function compose(actors: ComposeActor[], hero: string, yaw0: number, o: { extras: string[]; recent: string[]; askRig?: string; index: number }): Composition {
  const tiny = actors.filter((a) => a.scale <= 0.6), giant = actors.filter((a) => a.scale >= 1.5);
  const normal = actors.filter((a) => a.scale > 0.6 && a.scale < 1.5);
  const placed: Placed[] = [];
  const put = (key: string, x: number, d: number, yaw: number, extra?: { role: string }) => {
    const [dx, dz] = at(yaw0, x, d);
    placed.push({ key, dx, dz, yaw: +(yaw0 + yaw).toFixed(1), ...(extra ? { extra: true, role: extra.role } : {}) });
  };
  const extraFor = (taken: Set<string>): ComposeActor | null => {
    const role = o.extras.find((r) => !taken.has(r));
    return role ? { key: `${role.replace(/(^|_)([a-z])/g, (_, __, c: string) => c.toUpperCase())}Extra`, role, scale: 1 } : null;
  };
  const roles = new Set(actors.map((a) => a.role));
  const lying = actors.find((a) => LYING.test(`${a.pose ?? ''} ${a.act ?? ''}`));
  const h = actors.find((a) => a.key === hero) ?? actors[0];

  if (tiny.length) {
    // the tiny one by the shoe of an ordinary person: the camera close and low on it, the person's legs behind it
    // the reference is a person of ordinary size (a giant in the same phrase is not one: it needs its own reference)
    const t = tiny.find((a) => a.key === hero) ?? tiny[0];
    const ref = normal[0] ?? extraFor(roles);
    put(t.key, 0, 0, 0);
    if (ref) put(ref.key, 0.9, 1.3, -20, actors.includes(ref) ? undefined : { role: ref.role });
    actors.filter((a) => a !== t && a !== ref).forEach((a, i) => { const k = Math.max(1, a.scale); put(a.key, (i % 2 ? -1 : 1) * (1.4 + 0.6 * k), 1.5 + 0.8 * k, i % 2 ? 25 : -25); });
    // a run of tiny phrases changes the view: close by the shoe, then from above over the person's shoulder
    const rig = pick(['close', 'high'], 'macro_tiny', o.recent);
    // from above only onto a face that looks up (5.4): the tiny one lifts its head to the person over it
    if (rig === 'high') placed[0].neck = [-55, 0, 0];
    return { scheme: 'macro_tiny', hero: t.key, placed, cam: { rig, on: t.key, ...(rig === 'high' ? { group: true } : {}) } };
  }
  if (giant.length) {
    // a giant from below with an ordinary person at its feet, between the lens and the giant, off to one side
    const g = giant.find((a) => a.key === hero) ?? giant[0];
    put(g.key, 0, 0, 0);
    const refs = normal.length ? normal : [extraFor(roles)].filter(Boolean) as ComposeActor[];
    refs.forEach((r, i) => put(r.key, (i % 2 ? -1 : 1) * (1.4 + 0.25 * g.scale), -(1.5 + 0.45 * g.scale) - i * 0.8, 160, actors.includes(r) ? undefined : { role: r.role }));
    giant.filter((a) => a !== g).forEach((a, i) => put(a.key, (i % 2 ? 1 : -1) * (2.2 * a.scale), 1.5 * a.scale, i % 2 ? 20 : -20));
    if (lying && lying.key === g.key) return { scheme: 'top_down', hero: g.key, placed, cam: { rig: 'high', on: g.key, group: true } };
    // a run of giant phrases changes the view and stays below the giant (4.5): from the feet up, from the ground, and a
    // close reaction of the person of the phrase looking up with the giant over it
    const rig = pick(normal.length ? ['low', 'worm', 'close'] : ['low', 'worm'], 'giant_low_up', o.recent);
    if (rig === 'close') return { scheme: 'giant_low_up', hero: normal[0].key, placed, cam: { rig: 'close', on: normal[0].key } };
    return { scheme: 'giant_low_up', hero: g.key, placed, cam: { rig, on: g.key, group: true } };
  }
  if (lying) {
    put(lying.key, 0, 0, 0);
    actors.filter((a) => a !== lying).forEach((a, i) => put(a.key, (i % 2 ? -1 : 1) * 2, 0.5 + i, i % 2 ? 30 : -30));
    return { scheme: 'top_down', hero: lying.key, placed, cam: { rig: 'high', on: lying.key, group: actors.length > 1 } };
  }
  if (actors.length >= 3) {
    // a group around the hero: an arc behind it, every face turned towards the hero and the lens
    put(h.key, 0, 0, 0);
    actors.filter((a) => a !== h).forEach((a, i) => { const side = i % 2 ? -1 : 1, row = Math.floor(i / 2); put(a.key, side * (2.2 + 1.6 * row), 1.2 + 1.4 * row, side * -20); });
    return { scheme: 'crowd', hero: h.key, placed, cam: { rig: o.askRig === 'high' ? 'high' : 'wide', on: h.key, group: true } };
  }
  if (actors.length === 2) {
    // two in three quarters towards each other, both within 35 degrees of the lens; the hero on the left or the right by turn
    const other = actors.find((a) => a !== h)!;
    const s = o.index % 2 ? 1 : -1;
    put(h.key, 1.4 * s, 0, 30 * s);
    put(other.key, -1.4 * s, 0.4, -30 * s);
    return { scheme: 'two_shot', hero: h.key, placed, cam: { rig: 'medium', on: h.key, with: other.key } };
  }
  // one actor: the rig by the emotion, never a third of the same rig in a row
  put(h.key, 0, 0, 0);
  const emo = h.emotion ?? '';
  const order = LOUD.has(emo) ? ['low', 'close', 'medium'] : SHOCK.has(emo) ? ['close', 'face', 'medium'] : ['medium', 'close', 'low'];
  const asked = o.askRig && ['face', 'close', 'medium', 'low', 'high'].includes(o.askRig) ? [o.askRig] : [];
  const rig = pick([...new Set([...asked, ...order])], 'single', o.recent);
  return { scheme: 'single', hero: h.key, placed, cam: { rig, on: h.key } };
}

/** the first rig whose class is not the class of both shots before (never three of a kind in a row) */
function pick(rigs: string[], scheme: Scheme, recent: string[]): string {
  const last2 = recent.slice(-2);
  return rigs.find((r) => !(last2.length === 2 && last2.every((x) => x === `${scheme}:${r}`))) ?? rigs[0];
}

/** the class of a shot for the variety rule: the scheme and its rig */
export const schemeClass = (c: Composition): string => `${c.scheme}:${c.cam.rig}`;
