// The hero of a shot and the split of a shot (coordinator, 14 Nov): the frame gates judge one actor per shot. A shot of
// one subject is judged by its camera subject. A group shot (the plan asked for the group, or a hand camera holds more
// than one actor) is judged by the actor on the key word; with nobody on it, by the participant nearest the camera. When
// no camera keeps both the hero big enough and the group inside the frame, the shot is split into an establishing part of
// at most a second and a medium part, at a word so the cut lands on speech. Pure functions: no state, no files.
import type { CFrame, ResolvedShot, SceneState, Word } from '@sancho/schema';
import { evaluate, type EvalContext } from './evaluate.ts';

/** a group shot: the plan asked for the whole group, or a camera placed by hand holds more than one actor */
export const isGroupShot = (s: ResolvedShot): boolean => !!s.cam.group || (!!s.cam.eye && Object.keys(s.actors).length > 1);

/** the key word's time inside the shot: the rules put the punch (else the shake) on the key word */
export const keyTime = (s: ResolvedShot): number | undefined => (s.cam.punch_t as number | undefined) ?? (s.cam.shake_t as number | undefined);

/** the actors whose action starts on the key word (within 50 ms) */
export function keyActors(s: ResolvedShot): string[] {
  const kt = keyTime(s);
  if (kt === undefined) return [];
  return Object.entries(s.actors).filter(([, a]) => (a.act ?? []).some((x) => Math.abs((x.t ?? 0) - kt) < 0.05)).map(([n]) => n);
}

/** the participants of a shot by their distance from the lens in a frame of it, nearest first; ties keep the camera subject first */
export function byDistance(s: ResolvedShot, st: SceneState): string[] {
  const e = st.camera.cf;
  const d = (n: string) => {
    const a = st.actors.find((x) => x.id === n && x.visible && x.parts?.Head);
    if (!a) return Infinity;
    const h = a.parts!.Head as CFrame;
    return Math.hypot(h[0] - e[0], h[1] - e[1], h[2] - e[2]);
  };
  return Object.keys(s.actors).map((n) => [n, d(n)] as const).filter(([, x]) => Number.isFinite(x))
    .sort((a, b) => a[1] - b[1] || (a[0] === s.cam.on ? -1 : b[0] === s.cam.on ? 1 : a[0].localeCompare(b[0]))).map(([n]) => n);
}

/**
 * The heroes a shot may be judged by, in order. A shot of one subject: its camera subject. A group shot: the actors on the
 * key word (the camera subject first when it is one of them, then by distance from the lens); with nobody on the key
 * word, the participant nearest the camera. `st` is a frame of the shot with its camera (the middle one).
 */
export function heroesOf(s: ResolvedShot, st: SceneState): string[] {
  if (!isGroupShot(s)) return [s.cam.on];
  const near = byDistance(s, st);
  const key = keyActors(s);
  if (!key.length) return near.length ? [near[0]] : [s.cam.on];
  return [...(key.includes(s.cam.on) ? [s.cam.on] : []), ...near.filter((n) => key.includes(n) && n !== s.cam.on)];
}

/** the hero of a shot: the first of heroesOf */
export const heroOf = (s: ResolvedShot, st: SceneState): string => heroesOf(s, st)[0];

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

/**
 * Split a shot at `at` seconds into two shots with the same staging (the second continues every action where the first
 * stops, so nobody jumps at the cut). The first is establishing, the second is not. Inner times of the second are moved
 * by -at; a punch or a shake that falls in the other part is dropped from that part. `n` and `part` name both parts by
 * the plan's shot number.
 */
/**
 * A punch cut too close to the shot's own cut is a second cut a few frames after it (v9: 2b cut at 2.10 s and punched at
 * 2.16 s, the video counted both): a punch cut that starts sooner than `edge` after the shot starts, or 0.15 s before it
 * ends, gives way to the shot's second punch when that one is clear, else goes; a second punch closer than 0.35 s to
 * the first goes. The engine's rules set cam.punch_edge (the Studio parity has none).
 */
export function clearPunchEdges(c: ResolvedShot['cam'], dur: number, edge = (c.punch_edge as number | undefined) ?? 0): void {
  if (!(edge > 0) || !c.punch_cut || c.punch_t === undefined) return;
  const ok = (t: number) => t >= edge && t <= dur - 0.15;
  const drop2 = () => { delete c.punch2_t; delete c.punch2_w; delete c.punch2; };
  if (!ok(c.punch_t)) {
    if (c.punch2_t !== undefined && ok(c.punch2_t as number)) { c.punch_t = c.punch2_t as number; c.punch_w = c.punch2_w as number; drop2(); }
    else { delete c.punch; delete c.punch_t; delete c.punch_w; delete c.punch_cut; delete c.punch_az; delete c.punch_dx; delete c.punch_side; drop2(); return; }
  }
  if (c.punch2_t !== undefined && (!ok(c.punch2_t as number) || (c.punch2_t as number) < c.punch_t + 0.35)) drop2();
}

export function splitShot(s: ResolvedShot, at: number, n: number): [ResolvedShot, ResolvedShot] {
  const a = structuredClone(s), b = structuredClone(s);
  a.t1 = r4(s.t0 + at); b.t0 = r4(s.t0 + at);
  a.n = n; b.n = n; a.part = 'a'; b.part = 'b';
  a.establish = true; b.establish = false;
  for (const x of Object.values(b.actors)) {
    for (const q of x.act ?? []) q.t = r4((q.t ?? 0) - at);
    for (const p of x.props ?? []) { if (p.t0 !== undefined) p.t0 = r4(p.t0 - at); if (p.t1 !== undefined) p.t1 = r4(p.t1 - at); }
  }
  for (const e of b.fx ?? []) e.t = r4((e.t ?? 0) - at);
  for (const k of ['punch_t', 'punch2_t', 'shake_t'] as const) if (b.cam[k] !== undefined) b.cam[k] = r4((b.cam[k] as number) - at);
  const drop = (c: ResolvedShot['cam'], keep: (t: number) => boolean) => {
    if (c.punch_t !== undefined && !keep(c.punch_t)) { delete c.punch; delete c.punch_t; delete c.punch_w; delete c.punch_cut; delete c.punch_az; delete c.punch_dx; delete c.punch_side; }
    if (c.shake_t !== undefined && !keep(c.shake_t)) { delete c.shake; delete c.shake_t; delete c.shake_w; }
    if (c.punch2_t !== undefined && (!keep(c.punch2_t as number) || c.punch_t === undefined)) { delete c.punch2_t; delete c.punch2_w; delete c.punch2; }
  };
  drop(a.cam, (t) => t < at);
  drop(b.cam, (t) => t >= 0);
  clearPunchEdges(a.cam, a.t1 - a.t0); clearPunchEdges(b.cam, b.t1 - b.t0);
  // the second part starts on a cut, not on a whip
  delete b.cam.whip_deg; delete b.cam.whip_dur; delete b.cam.whip_dir;
  return [a, b];
}

/**
 * Where a shot may be split: word starts inside it (less the lead, like every shot start), leaving at least `minPart`
 * seconds on both sides and at most `maxFirst` for the establishing part. The key word comes first, then the others from
 * the middle of the shot out.
 */
export function splitTimes(s: ResolvedShot, words: Word[], clipStart: number, lead: number, maxFirst = 1, minPart = 0.25): number[] {
  const dur = s.t1 - s.t0;
  const ok = (t: number) => t >= minPart - 1e-9 && t <= maxFirst + 1e-9 && dur - t >= minPart - 1e-9;
  const out: number[] = [];
  const kt = keyTime(s);
  if (kt !== undefined && ok(kt - lead)) out.push(r4(kt - lead));
  const inner = words.map((w) => r4(w.start - clipStart - s.t0 - lead)).filter((t) => ok(t) && !out.includes(t));
  inner.sort((x, y) => Math.abs(x - dur / 2) - Math.abs(y - dur / 2));
  return [...out, ...inner];
}

/** the plan's name of a shot: its number in the plan, with a letter for a part of a split shot */
export const shotLabel = (s: ResolvedShot, i: number): string => (s.n ? `${s.n}${s.part ?? ''}` : String(i + 1));

/**
 * The hero rule on every group shot before the solvers run: the camera subject becomes the shot's hero, so the staging
 * solver clears the way for it, the camera frames it, the gates judge it and the cheat turns it to the lens. Returns the
 * changes (shot number, from, to).
 */
export function assignHeroes(ctx: EvalContext): { shot: number; from: string; to: string }[] {
  const out: { shot: number; from: string; to: string }[] = [];
  ctx.resolved.shots.forEach((s, i) => {
    if (!isGroupShot(s)) return;
    const h = heroOf(s, evaluate(ctx, (s.t0 + s.t1) / 2));
    if (h !== s.cam.on) { out.push({ shot: s.n ?? i + 1, from: s.cam.on, to: h }); s.cam = { ...s.cam, on: h }; }
  });
  return out;
}
