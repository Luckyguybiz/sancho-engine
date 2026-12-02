// Gestures by themselves (ADR 0012, decision 39; the standard's rules `still`, `frozen`, `hang`): who speaks moves with
// its words, who listens shifts its weight and answers the end of a line, so no body in a shot stands while a face
// talks. The moments come from the take of the voice (the times of its letters); the manner is the hero's own. Pure:
// words and numbers in, actions of a plan out.

/** the times of the letters of a take, as the voice service gives them */
export interface Alignment { characters: string[]; starts: number[]; ends: number[] }
export interface Word { text: string; t0: number; t1: number }
export interface GestureAct { t: number; pose?: string; lift?: number; dur?: number; ease?: string; /** the reason of a move (purpose.ts) */ why?: string }

/** The words of a line with their moments: by the letters of the take, or spread evenly by their length when the take
 *  has no times (or is not recorded yet). */
export function wordsOfTake(text: string, seconds: number, al?: Alignment | null): Word[] {
  const out: Word[] = [];
  if (al && al.characters.length === al.starts.length && al.characters.join('') === text) {
    let from = -1;
    for (let i = 0; i <= al.characters.length; i++) {
      const space = i === al.characters.length || /\s/.test(al.characters[i]);
      if (!space && from < 0) from = i;
      if (space && from >= 0) { out.push({ text: al.characters.slice(from, i).join(''), t0: al.starts[from], t1: al.ends[i - 1] }); from = -1; }
    }
    return out;
  }
  const parts = text.split(/\s+/).filter(Boolean), total = parts.reduce((s, p) => s + p.length + 1, 0);
  let t = 0;
  for (const p of parts) { const d = (seconds * (p.length + 1)) / Math.max(1, total); out.push({ text: p, t0: t, t1: t + d * 0.85 }); t += d; }
  return out;
}

/** The manner of a hero: the poses it talks with, the ones for a shout and for a question, how it listens, how often it
 *  changes the pose (seconds), how high it hops on a loud word and how high its body springs on the others. */
export interface Style { talk: string[]; strong: string[]; ask: string[]; listen: string[]; step: number; hop: number; spring: number; shift: number }
export const STYLES: Record<string, Style> = {
  // fusses: many small jumps, hands up and to the face, a new pose on almost every word
  fidgety: { talk: ['open_palms_explain', 'scared_hands_up', 'hand_on_chest', 'shrug', 'point_forward', 'hands_to_face_shock'], strong: ['scream_arms_up', 'fist_pump', 'scared_hands_up'], ask: ['shrug', 'head_tilt_curious'],
    listen: ['head_tilt_curious', 'stand_worried', 'hands_on_hips', 'idle_relaxed'], step: 0.42, hop: 0.6, spring: 0.16, shift: 0.55 },
  // commands with its hands: points, fists on the hips, a finger up
  commanding: { talk: ['point_forward', 'hands_hips', 'open_palms_explain', 'point_up', 'angry_fists'], strong: ['angry_shout_point', 'fist_pump', 'point_up'], ask: ['open_palms_explain', 'hands_hips'],
    listen: ['arms_crossed', 'hands_on_hips', 'head_tilt_curious', 'stand_neutral'], step: 0.5, hop: 0.5, spring: 0.14, shift: 0.65 },
  // calm and wide: open arms, a shrug, slow changes
  calm: { talk: ['open_palms_explain', 'shrug', 'proud_hands_hips', 'point_forward', 'wave_hi'], strong: ['power_spread', 'fist_pump', 'cheer_arms_up'], ask: ['shrug', 'head_tilt_curious'],
    listen: ['hands_on_hips', 'idle_relaxed', 'head_tilt_curious', 'arms_crossed'], step: 0.58, hop: 0.45, spring: 0.14, shift: 0.7 },
  // floats and sways: arms up, a kiss, a slow hop like a wave
  floating: { talk: ['hold_high', 'hands_hips', 'blow_kiss', 'open_palms_explain', 'cheer_arms_up'], strong: ['cheer_arms_up', 'power_spread', 'cast_hearts'], ask: ['head_tilt_curious', 'blow_kiss'],
    listen: ['hands_hips', 'head_tilt_curious', 'hand_on_chest', 'idle_relaxed'], step: 0.5, hop: 0.5, spring: 0.2, shift: 0.65 },
  plain: { talk: ['open_palms_explain', 'shrug', 'point_forward', 'hands_on_hips'], strong: ['fist_pump', 'cheer_arms_up'], ask: ['shrug'], listen: ['idle_relaxed', 'head_tilt_curious', 'hands_on_hips'], step: 0.5, hop: 0.5, spring: 0.12, shift: 0.85 },
};

const r2 = (x: number) => Math.round(x * 100) / 100;
/** the calm manner (the stager's default since 2 Dec 2026): a pose of the hands at most this often while a line goes on */
export const CALM_STEP = 1.2;
/** a number of a text that does not change from run to run */
export function seedOf(text: string): number { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; }
const loud = (w: string) => { const letters = w.replace(/[^A-Za-z]/g, ''); return letters.length >= 2 && letters === letters.toUpperCase(); };

/** What a hero does while it says a line: a pose of its own at the start, another every `step` seconds on the start of
 *  a word, a jump and a strong pose on a word in capitals, the pose of a question on a word with «?», a jump on a word
 *  with «!», a small spring of the body on the other words, and its own pose back when the line ends. `from` is where
 *  the line starts in its shot. */
export function speakActs(words: readonly Word[], style: Style, o: { base: string; seed: number; from: number; poses?: boolean; avoid?: (pose: string) => boolean; calm?: boolean }): GestureAct[] {
  // `calm` (the owner after video 10, 2 Dec 2026: «персонажи балуются», the bodies jerk with no reason): one clear pose
  // and it is held. A new pose of the hands not more often than CALM_STEP, a jump only on a word in capitals; no spring
  // of the body on every word, in every pause of the line and on every «!» (the references: one move, then it stands;
  // the pause between moves 0.2-0.33 s at the median, 0.7 s the long ones)
  if (o.calm) return stressActs(words, style, o);
  const out: GestureAct[] = [], poses = o.poses !== false, bad = o.avoid ?? (() => false);
  let k = o.seed % style.talk.length, last = '', posed = -Infinity, moved = -Infinity;
  let jumped = false;
  // (a pose that would put a hand over the face for this lens is not taken: the body springs on that word instead)
  const pose = (t: number, name: string, dur = 0.2) => { if (!poses || name === last || bad(name)) return; out.push({ t: r2(o.from + t), pose: name, dur }); last = name; posed = t; moved = t; };
  const hop = (t: number, h: number, dur = 0.3) => { out.push({ t: r2(o.from + t), lift: h, dur, ease: 'linear' }); moved = t; };
  /** a pose of a list that is not the one the body is in */
  const other = (list: readonly string[], n: number) => { for (let k = 0; k < list.length; k++) { const p = list[(n + k) % list.length]; if (p !== last && !bad(p)) return p; } return list[n % list.length]; };
  for (const [i, w] of words.entries()) {
    // a pause inside the line (a comma, three dots) is not a pause of the body
    while (!o.calm && i > 0 && Number.isFinite(moved) && w.t0 - moved > 0.55) hop(moved + 0.4, style.spring, 0.25);
    // (calm: one jump a line, on a shout of three letters and more: «JJ!» is a name, «ICE CREAM» one shout; two jumps in
    // a line made the check bob speak, the animator of video 9, 2 Dec 2026, c07 and c25)
    if (loud(w.text)) { pose(w.t0, other(style.strong, o.seed + i), 0.16); if (!o.calm || (!jumped && w.text.replace(/[^A-Za-z]/g, '').length >= 3)) { hop(w.t0, style.hop); jumped = true; } continue; }
    if (w.text.includes('?')) { pose(w.t0, other(style.ask, o.seed + i)); if (!poses && !o.calm) hop(w.t0, style.spring, 0.25); continue; }
    if (i === 0 || w.t0 - posed >= style.step) { for (let tries = 0; tries < style.talk.length; tries++) { k = (k + 1) % style.talk.length; if (!bad(style.talk[k])) break; } pose(w.t0, style.talk[k]); }
    // (calm: a word with «!» is a blow of the line: a strong pose, fast, when the hands have not moved for a while)
    if (o.calm) { if (w.text.includes('!') && w.t0 - posed >= CALM_STEP) pose(w.t0, other(style.strong, o.seed + i), 0.14); continue; }
    if (w.text.includes('!')) hop(Math.max(w.t0, w.t1 - 0.2), style.hop * 0.7);
    else if (w.t0 - moved >= 0.3) hop(w.t0, style.spring, 0.25);
  }
  const end = words.length ? words[words.length - 1].t1 : 0;
  if (poses && last && last !== o.base) out.push({ t: r2(o.from + end + 0.1), pose: o.base, dur: 0.25 });
  return out;
}

/** The stressed word of a line (stressActs): a shout in capitals of three letters and more, else a word with «!», else
 *  one with «?», else the longest word of five letters and more when the line lasts CALM_STEP or longer; -1: none. */
export function stressOf(words: readonly Word[]): { at: number; shout: number; bang: number; ask: number } {
  if (!words.length) return { at: -1, shout: -1, bang: -1, ask: -1 };
  const len = words[words.length - 1].t1 - words[0].t0, letters = (w: Word) => w.text.replace(/[^A-Za-z]/g, '');
  const shout = words.findIndex((w) => loud(w.text) && letters(w).length >= 3), bang = words.findIndex((w) => w.text.includes('!')), ask = words.findIndex((w) => w.text.includes('?'));
  let at = shout >= 0 ? shout : bang >= 0 ? bang : ask >= 0 ? ask : -1;
  if (at < 0 && len >= CALM_STEP) { let best = -1; for (const [i, w] of words.entries()) if (letters(w).length >= 5 && (best < 0 || letters(w).length > letters(words[best]).length)) best = i; at = best; }
  return { at, shout, bang, ask };
}

/** The manner of the reference (the owner, 3 Dec 2026, after compare.mp4: «слишком много рандомных движений… в рефе всё
 *  по существу»): a line gets a gesture only when its beat names one (`gesture`, a pose that means something: shows,
 *  gives, pushes away). The pose comes on the stressed word (the first word when the line has none), fast, and the
 *  hands go back to the body's own pose after the line. No jump. */
export function namedActs(words: readonly Word[], pose: string, o: { base: string; from: number; strong?: boolean }): GestureAct[] {
  if (!words.length || pose === o.base) return [];
  const at = Math.max(0, stressOf(words).at), w = words[at];
  return [{ t: r2(o.from + w.t0), pose, dur: o.strong ? 0.14 : 0.2, ...(o.strong ? { ease: 'pop' } : {}), why: 'gesture' }, { t: r2(o.from + words[words.length - 1].t1 + 0.1), pose: o.base, dur: 0.3, why: 'gesture' }];
}

/** The calm manner (the owner's test of 2 Dec 2026: «лишние поднятия рук», «лица закрываются»): one gesture a line, on
 *  its stressed word, and between gestures the body stands. The stressed word: a shout in capitals (three letters and
 *  more), else a word with «!», else one with «?», else the longest word of five letters and more; a line shorter than
 *  CALM_STEP has none. A shout jumps once; the hands go back to the body's own pose after the line. */
export function stressActs(words: readonly Word[], style: Style, o: { base: string; seed: number; from: number; poses?: boolean; avoid?: (pose: string) => boolean }): GestureAct[] {
  const out: GestureAct[] = [], poses = o.poses !== false, bad = o.avoid ?? (() => false);
  if (!words.length) return out;
  const { at, shout, bang, ask } = stressOf(words);
  if (at < 0) return out;
  const w = words[at], list = shout >= 0 || (at === bang && bang >= 0) ? style.strong : at === ask ? style.ask : style.talk;
  let pose = '';
  for (let k = 0; k < list.length && !pose; k++) { const p = list[(o.seed + at + k) % list.length]; if (p !== o.base && !bad(p)) pose = p; }
  if (poses && pose) out.push({ t: r2(o.from + w.t0), pose, dur: list === style.strong ? 0.14 : 0.2, ...(list === style.strong ? { ease: 'pop' } : {}) });
  if (shout >= 0) out.push({ t: r2(o.from + w.t0), lift: style.hop, dur: 0.3, ease: 'linear' });
  if (poses && pose) out.push({ t: r2(o.from + words[words.length - 1].t1 + 0.1), pose: o.base, dur: 0.3 });
  return out;
}

/** how long a listener keeps its pose of reaction before it stands as it stood (the `react` manner), seconds */
export const REACT_HOLD = 0.9;

/** What a hero does while it does not speak: it shifts its weight from one listening pose to another every `shift`
 *  seconds, and answers the end of every line it hears (a small jump and a new pose). `busy` are the stretches it
 *  speaks itself or is moved by the plan: nothing is added there.
 *
 *  `mode: 'react'` (the owner on the wedding film, 27.11.2026: «куча моментов, где женщина в свадебном платье просто
 *  махает руками, ничего не происходит, ничего не говорят... супер скучно»; the montage cut 159 silent stretches, 203 s):
 *  no loop of listening poses. The body answers the end of a line it hears with a small jump and one short pose, lets
 *  the pose go after REACT_HOLD seconds and stands. While nothing is said it does nothing: a silence that is too long
 *  is then seen as it is (the checks `idle` and `frozen`) and is cut in the plan, not filled with waving. */
export function listenActs(dur: number, style: Style, o: { base: string; seed: number; ends?: readonly number[]; busy?: readonly [number, number][]; poses?: boolean; avoid?: (pose: string) => boolean; mode?: 'loop' | 'react'; calm?: boolean }): GestureAct[] {
  const out: GestureAct[] = [], poses = o.poses !== false, len = Math.min(0.5, style.shift * 0.6), bad = o.avoid ?? (() => false);
  // the stretches the body is free: the shot without the times it speaks or is moved, each from its own start (a body
  // that has just said its line shifts its weight at once, it does not wait for a beat of a clock)
  const busy = [...(o.busy ?? [])].map(([a, b]) => [a - 0.12, b + 0.08] as [number, number]).sort((p, q) => p[0] - q[0]), free: [number, number][] = [];
  let from = 0;
  for (const [a, b] of busy) { if (a > from) free.push([from, a]); from = Math.max(from, b); }
  if (from < dur) free.push([from, dur]);
  if (o.mode === 'react') {
    const ends = [...(o.ends ?? [])].filter((e) => e > 0.1).sort((p, q) => p - q);
    let pick = o.seed % style.listen.length;
    for (const [i, e] of ends.entries()) {
      const stretch = free.find(([a, b]) => e + 0.05 >= a && e + 0.05 < b - 0.25);
      if (!stretch) continue;
      // (calm: the answer is the pose alone, the body does not jump at the end of every line it hears)
      if (!o.calm) out.push({ t: r2(e + 0.05), lift: style.spring * 1.4, dur: 0.28, ease: 'linear' });
      if (!poses) continue;
      let pose = '';
      for (let tries = 0; tries < style.listen.length && !pose; tries++) { pick = (pick + 1) % style.listen.length; if (style.listen[pick] !== o.base && !bad(style.listen[pick])) pose = style.listen[pick]; }
      if (!pose) continue;
      // (calm: the answer is quick and goes past its mark, then the body holds it: one clear move, not a sway)
      out.push(o.calm ? { t: r2(e + 0.1), pose, dur: 0.18, ease: 'pop' } : { t: r2(e + 0.1), pose, dur: len, ease: 'smooth' });
      // the pose is let go before the stretch ends and before the next line the body answers; else it is held: the
      // body's own line, the next answer or the next shot takes it over
      const back = e + 0.1 + REACT_HOLD, next = ends[i + 1];
      if (back < stretch[1] - 0.22 && (next === undefined || back < next - 0.1)) out.push({ t: r2(back), pose: o.base, dur: len, ease: 'smooth' });
    }
    return out.sort((p, q) => p.t - q.t);
  }
  let k = o.seed % style.listen.length, n = 0;
  for (const [a, b] of free) {
    for (let t = a + (a === 0 ? 0.08 + (o.seed % 4) * 0.05 : 0.04); t < b - 0.22; t += style.shift) {
      if (poses) { for (let tries = 0; tries < style.listen.length; tries++) { k = (k + 1) % style.listen.length; if (!bad(style.listen[k])) break; } const p = n % 2 ? o.base : style.listen[k]; if (bad(p)) out.push({ t: r2(t), lift: style.spring, dur: len, ease: 'linear' }); else out.push({ t: r2(t), pose: p, dur: len, ease: 'smooth' }); }
      // a body that cannot change its pose (it sits, it carries) still breathes with its whole weight: a low hop
      else out.push({ t: r2(t), lift: style.spring, dur: len, ease: 'linear' });
      n++;
    }
  }
  const inFree = (t: number) => free.some(([a, b]) => t >= a && t < b - 0.25);
  for (const e of o.ends ?? []) if (e > 0.1 && inFree(e + 0.05) && !out.some((g) => Math.abs(g.t - (e + 0.05)) < 0.25 && g.lift !== undefined)) out.push({ t: r2(e + 0.05), lift: style.spring * 1.4, dur: 0.28, ease: 'linear' });
  return out.sort((p, q) => p.t - q.t);
}

/** The author's actions and the automatic ones together: what the author wrote stays as it is; an automatic pose near
 *  an author's pose (0.35 s) and an automatic jump near an author's jump or walk are dropped. */
export function mergeActs<T extends { t?: number; pose?: unknown; lift?: unknown; walk?: unknown; move?: unknown }>(own: readonly T[], auto: readonly GestureAct[]): (T | GestureAct)[] {
  const near = (t: number, pick: (a: T) => boolean, within: number) => own.some((a) => pick(a) && Math.abs((a.t ?? 0) - t) < within);
  const kept = auto.filter((g) => (g.pose !== undefined ? !near(g.t, (a) => a.pose !== undefined, 0.35) : !near(g.t, (a) => a.lift !== undefined || a.walk !== undefined || a.move !== undefined, 0.4)));
  return [...own, ...kept].sort((p, q) => (p.t ?? 0) - (q.t ?? 0));
}

/** A pose that holds the body (it sits, lies, carries, digs, hides, holds an umbrella over the head): the hero keeps it
 *  and only springs. */
export const boundPose = (pose: string | undefined): boolean => !!pose && /^(sit|kneel|lying|lie_|carry|duck|hole|pit|dig|sneak|hug|squeezed|cheeks|trance|look_back|wave_walk|fall|flung|stuff|pull|reach|cower|sad_slump|eat|hold_high|umbrella|cast_|dizzy|hand_behind|crouch|hide|push|run_|walk_)/.test(pose);

/** The poses that put a hand over the face, and from which sides of the lens (degrees round the hero from its face, to
 *  its left hand more than zero; a margin for a lens that moves is in the numbers). Measured by the check of a plan
 *  (`hand`: over a tenth of the face behind a forearm) on every pose of the manners and of the stagings, by a lens at
 *  a face, a chest and a waist from five sides (20 Nov 2026; the owner's words: «рука чтобы не перекрывал голову»).
 *  Both hands at the face and a hand at the chin cover it from anywhere; a kiss and a hand on the chest from the
 *  right hand's side. */
export const COVERS: Record<string, [number, number]> = {
  hands_to_face_shock: [-180, 180], hands_to_face: [-180, 180], thinking_chin: [-180, 180], sneeze: [-180, 180], sneeze_windup: [-40, 15],
  blow_kiss: [-180, 35], hand_on_chest: [-180, -8], point_up: [-180, -30], throw_up_r: [-180, -30], eat_bite: [-180, -30],
};
/** Does a pose put a hand over the face for a lens at `az` degrees round the hero? */
export function coversFace(pose: string, az: number): boolean {
  const r = COVERS[pose];
  return !!r && az >= r[0] && az <= r[1];
}
