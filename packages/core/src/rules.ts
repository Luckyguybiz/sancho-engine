// Shot rules (Gneef format): a sparse shot (location, who, camera rig) becomes a full one: key word, action and effect
// on it, camera move, punch-in and shake, scale variant on its word, transition flash. Explicit fields in a shot win.
// Port of tools/shots/shots.py apply_rules; golden tests compare with the Python output on real plans.
import type { Episode, ShotSpec, CamSpec } from '@sancho/schema';
import { cleanWord, pyRound } from './words.ts';

export interface EmoRule { face: string; pose: string; fx: string | null; shake: number }
export interface Rules {
  camera: { push: number; orbit: number; pull_every: number; punch: number; pan?: number; punch_cut?: boolean; punch_az?: number; punch_dx?: number; sweep?: number;
    whip?: { deg: number; dur: number; dirs: string[] };
    /** the motion layer works over any base camera (coordinator, 14 Nov, B13): the plan's camera, explicit or a rig, is the
     *  base frame; its own move values stay, the missing ones come from these rules, the key word gets the punch cut, a
     *  place change the whip; a shot stays still only by cam.still. Off: shots.py's rules (a move key of the plan is the
     *  whole motion, an explicit eye has no whip and half a punch) */
    over_explicit?: boolean;
    /** the whip on a place change when the layer is on and the rules name no whip */
    place_whip?: { deg: number; dur: number; dirs: string[] };
    /** the strength of the layer by the phrase (coordinator, 14 Nov: sharp on an event and the key word, calm on a quiet
     *  phrase): a share per emotion of the key word, and a quiet phrase (its words match `quiet`) takes `quiet` at most.
     *  The orbit, sweep and pan take the share, the push half of it, the punch cut the share when it is under strong */
    energy?: { emo: Record<string, number>; quiet: string; quietShare: number; strong: number;
      /** the director's pace of the shot (shot.pace 'event' or 'calm') wins over the emotion and the words */
      eventShare?: number; calmShare?: number };
    /** the punch cuts as the reference jumps (coordinator, 15 Nov: Gneef 76.6 jumps a minute in its first 18.8 s, about
     *  12 after them): in the first punch_hook seconds every shot cuts on its key word and a shot longer than a second
     *  again on its second stressed word; after them only an event shot cuts (the energy of strong and over) */
    punch_hook?: number;
    /** after the opening a shot cuts on its key word only at this energy and over (an event: anger, fear, power) */
    punch_rest?: number;
    /** the share at the end of a shot the layer's camera stops travelling (it eases out of its path before); the turn runs
     *  evenly through the whole shot */
    hold?: number;
    /** the slowest turn of the layer's sweep, frame widths a second: below it the video reads the picture as frozen */
    turn_min?: number;
    /** the hold of a calm shot (pace calm), when it differs */
    hold_calm?: number;
    /** the shortest shot of the opening that cuts twice, seconds */
    punch2_min?: number;
    /** the least share of the punch cut's sideways jump (punch_az, punch_dx) a soft phrase keeps: its zoom softens, the
     *  jump stays big enough for the video to see (1: always whole) */
    punch_soft_min?: number;
    /** a punch cut this close to the shot's start is a second cut a few frames after it: it gives way (hero.ts clearPunchEdges) */
    punch_edge?: number };
  emo: Record<string, EmoRule>;
  words: { re: string; emo: string }[];
  scale: Record<string, { re: string; rig: string; dist?: number } | string>;
  transition_flash?: boolean;
  /** the colour of that flash, six hex digits (the coordinator, 15 Nov: as Gneef's, magenta FA25FA; the finish draws one
   *  opaque frame of it after the grade) */
  flash_color?: string;
  hook: { seconds: number; min_orbit: number; physical_poses: string[] };
  crowd: { min_actors: number };
  start_face?: string;
  close_up?: { emo?: string[]; rig?: string; dist?: number };
  close_rig_gentle?: number;
  frame: { safe: { top: number; bottom: number; right: number; left: number }; head_max: number; hero_head_max: number; hero_per_video: number; turn_max: number;
    head_target: number; hero_target: number; az_max: number; cover_max: number; head_min: number; establish_max_s: number; head_min_auto?: number; caption_band?: number[] };
  accept?: Record<string, number | string>;
  [k: string]: unknown;
}

const MOVE_KEYS = ['move', 'push', 'orbit', 'pan', 'tilt', 'rise', 'zoom'];
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const sgn = (x: number, d: number) => `${x >= 0 ? '+' : '-'}${Math.abs(x).toFixed(d)}`;
const sgnInt = (x: number) => `${x >= 0 ? '+' : '-'}${Math.abs(Math.trunc(x))}`;
const re = (src: string, flags = '') => new RegExp(src, flags + 'u');

/** Python truthiness for the values plans hold (0, '', null, undefined, empty list are false). */
const truthy = (v: unknown) => !(v === undefined || v === null || v === false || v === 0 || v === '' || (Array.isArray(v) && v.length === 0));

/**
 * Applies the rules to every shot in place (callers pass a deep copy) and returns a note per shot.
 * Scale variants inherit role and tag from the actor they stand for before this runs (see importShots).
 */
/**
 * The emotions of the script and of the faces (docs/PLAN_FIELDS.md: horror, cry, smirk, confusion, pride, calm) as the
 * emotions of the rules (shots-rules.json emo): the plan may write either (shots-scripts, 15 Nov: a plan with «confusion»
 * stopped the episode with «unknown emotion»).
 */
export const EMO_ALIAS: Record<string, string> = { horror: 'fear', scared: 'fear', worry: 'fear', cry: 'sad', crying: 'sad', smirk: 'smug', confusion: 'shock', surprise: 'shock', pride: 'power', angry: 'anger', happy: 'joy', calm: 'joy' };

export function applyRules(ep: Episode, R: Rules): string[] {
  const words = ep.words, end = ep.end;
  // a plan whose words run past the voice map (the map of an older text, shots-scripts 15 Nov: words[k] was undefined)
  ep.shots.forEach((s, i) => {
    if (s.w >= words.length) throw new Error(`план ${i + 1}: его первое слово ${s.w} за концом карты голоса (${words.length} слов): карта голоса от другого текста, запиши голос заново или поправь w`);
  });
  const acc = ep.accent ? re(String.raw`\b(` + ep.accent + String.raw`)\b`, 'i') : null;
  const starts = [...ep.shots.map((s) => s.w), words.length];
  const variants = new Map<string, string>();
  for (const [n, a] of Object.entries(ep.cast)) {
    if (a.variant_of) variants.set(`${a.variant_of}|${(a.scale ?? 1) > 1 ? 'giant' : 'tiny'}`, n);
  }
  const wordRules = R.words.map((r) => ({ re: re(r.re), emo: r.emo }));
  const notes: string[] = [];
  let prevAt: number[] | null = null;
  // the engine's memory of scale (R.scale_memory seconds): a giant or a tiny one shown in a shot of the last seconds has
  // its scale established, so a close-up of it needs no reference of ordinary size (gate 4.5)
  const scaleMem = typeof R.scale_memory === 'number' ? (R.scale_memory as number) : 0;
  const shownAt = new Map<string, number>();
  let nMoves = 0;
  ep.shots.forEach((s: ShotSpec, i: number) => {
    const idx: number[] = [];
    for (let k = starts[i]; k < Math.min(starts[i + 1], words.length); k++) if (words[k].start < end) idx.push(k);
    const text = idx.map((k) => cleanWord(words[k].word));
    let key: number | null = s.key ?? null;
    if (key === null && acc) {
      const j = text.findIndex((t) => acc.test(t));
      if (j >= 0) key = idx[j];
    }
    if (key === null) {
      outer: for (let j = 0; j < idx.length; j++) for (const r of wordRules) if (r.re.test(text[j])) { key = idx[j]; break outer; }
    }
    if (key === null) {
      let best = idx[0], bl = -1;
      for (const k of idx) { const l = cleanWord(words[k].word).length; if (l > bl) { bl = l; best = k; } }
      key = best;
    }
    const kt = cleanWord(words[key].word);
    let emo = s.emo || wordRules.find((r) => r.re.test(kt))?.emo;
    if (!emo) { outer2: for (const r of wordRules) for (const t of text) if (r.re.test(t)) { emo = r.emo; break outer2; } }
    emo = emo || 'shock';
    if (!R.emo[emo] && EMO_ALIAS[emo]) emo = EMO_ALIAS[emo];
    const E = R.emo[emo];
    if (!E) throw new Error(`план ${i + 1}: эмоции «${emo}» нет в правилах (есть ${Object.keys(R.emo).filter((k) => !k.startsWith('_')).join(', ')}; синонимы ${Object.keys(EMO_ALIAS).join(', ')})`);
    const c: CamSpec = s.cam;
    let subj = c.on;
    const note: string[] = [`key "${kt}"`, emo];
    // scale variant on its word
    if (s.scale !== false) {
      for (const [kind, rule] of Object.entries(R.scale)) {
        if (kind.startsWith('_') || typeof rule === 'string') continue;
        const v = variants.get(`${subj}|${kind}`);
        if (v && (s.scale === kind || text.some((t) => re(rule.re).test(t)))) {
          s.actors[v] = s.actors[subj];
          delete s.actors[subj];
          for (const e of s.fx || []) if (e.on === subj) e.on = v;
          c.on = subj = v;
          (s as Record<string, unknown>).scale_shot = true;
          if (!c.rig_locked) {
            c.rig = rule.rig;
            if (rule.dist !== undefined) c.dist = rule.dist;
          }
          note.push(kind);
          break;
        }
      }
    }
    const a = s.actors[subj];
    if (!a) throw new Error(`shot ${i + 1}: camera subject ${subj} is not in the shot`);
    if (!truthy(a.act)) {
      a.act = [{ w: key, pose: E.pose, face: E.face, dur: 0.16, ease: 'snap' }];
      if (a.face === undefined || a.face === null || a.face === E.face) a.face = R.start_face ?? 'neutral';
      note.push(`act ${E.pose}`);
    }
    const cu = R.close_up ?? {};
    if ((cu.emo ?? []).includes(emo) && Object.keys(s.actors).length === 1 && !c.rig_locked && !['worm', 'top', undefined, null].includes(c.rig as string)) {
      c.rig = cu.rig;
      if (!has(c, 'dist')) c.dist = cu.dist ?? 1.0;
      note.push('big face');
    }
    // fx_auto: false (a director's plan, the autoplan): no effect for the emotion of the key word; effects come from the plan
    if (!truthy(s.fx) && E.fx && s.fx_auto !== false) {
      const fx: Record<string, unknown> = { type: E.fx, on: subj, w: key };
      if (E.fx === 'cash') fx.hand = 'Right';
      s.fx = [fx as never];
      note.push(`fx ${E.fx}`);
    }
    const layer = !!R.camera.over_explicit;
    // the fields of the motion the rules add over the plan's camera: the solver may scale them down so the motion keeps the
    // hero in the safe zone (_layer), never the plan's own values
    const planKeys = new Set(Object.keys(c));
    const layerKeys: string[] = [];
    let energyShare = 1;
    const still = layer && (truthy(c.still) || c.move === 'still');
    const placeChange = prevAt !== null && (s.at[0] !== prevAt[0] || s.at[1] !== prevAt[1] || s.at[2] !== prevAt[2]);
    if (layer) {
      if (!still) {
        // the layer over the plan's camera, component by component: what the plan set stays, the rest comes from the rules,
        // as strong as the phrase is
        nMoves += 1;
        const sign = nMoves % 2 ? 1 : -1;
        const added: string[] = [];
        const en = R.camera.energy;
        let share = en ? (en.emo[emo] ?? 1) : 1;
        const pace = (s as { pace?: string }).pace;
        if (en && pace === 'event') share = en.eventShare ?? 1;
        else if (en && pace === 'calm') share = Math.min(share, en.calmShare ?? en.quietShare);
        else if (en && text.some((t) => re(en.quiet, 'i').test(t))) share = Math.min(share, en.quietShare);
        energyShare = share;
        if (share !== 1) note.push(`energy ${share}`);
        if (!has(c, 'push') && c.move === undefined) { c.push = pyRound((nMoves % R.camera.pull_every === 0 ? -R.camera.push * 0.7 : R.camera.push) * (0.5 + share / 2), 4); added.push(`push ${sgn(c.push as number, 2)}`); }
        if (!has(c, 'orbit')) {
          c.orbit = R.camera.orbit * sign;
          if (words[s.w].start - (ep.start ?? 0) < R.hook.seconds) c.orbit = Math.max(R.hook.min_orbit + 4, R.camera.orbit) * sign;
          c.orbit = pyRound((c.orbit as number) * share, 1);
          added.push(`orbit ${sgnInt(c.orbit as number)}`);
        }
        if (!has(c, 'pan') && R.camera.pan) c.pan = pyRound(R.camera.pan * sign * share, 4);
        if (!has(c, 'sweep') && truthy(R.camera.sweep)) {
          c.sweep = pyRound((R.camera.sweep as number) * sign * share, 4); added.push(`sweep ${sgn(c.sweep as number, 2)}`);
          // a calm shot turns slowly, but not so slowly that the picture freezes (evaluate keeps the floor, fitLayer too)
          if (R.camera.turn_min && !has(c, 'turn_min')) c.turn_min = R.camera.turn_min;
        }
        if (added.length) note.push(`cam ${added.join(' ')}`);
        // move, then hold: the layer's path ends before the shot does (the plan's own ease and hold stay)
        // a calm shot holds longer (a pause the video measures as heroes standing, at least 0.3 s)
        if (R.camera.hold && !has(c, 'hold') && !has(c, 'ease')) { c.hold = pace === 'calm' ? (R.camera.hold_calm ?? R.camera.hold) : R.camera.hold; c.ease = 'out'; }
        layerKeys.push(...['push', 'orbit', 'pan', 'sweep'].filter((k) => added.some((a) => a.startsWith(k)) || (k === 'pan' && has(c, 'pan') && !planKeys.has('pan'))));
      }
    } else if (!MOVE_KEYS.some((k) => has(c, k))) {
      nMoves += 1;
      const sign = nMoves % 2 ? 1 : -1;
      c.push = nMoves % R.camera.pull_every === 0 ? -R.camera.push * 0.7 : R.camera.push;
      c.orbit = R.camera.orbit * sign;
      c.pan = (R.camera.pan ?? 0) * sign;
      if (truthy(R.camera.sweep)) c.sweep = (R.camera.sweep as number) * sign;
      if (words[s.w].start - (ep.start ?? 0) < R.hook.seconds) c.orbit = Math.max(R.hook.min_orbit + 4, R.camera.orbit) * sign;
      note.push(`cam push ${sgn(c.push, 2)} orbit ${sgnInt(c.orbit)}`);
    }
    if ((c.rig === 'face' || c.rig === 'close') && !truthy(c.over)) {
      const g = R.close_rig_gentle ?? 0.3;
      if (has(c, 'orbit')) c.orbit = pyRound((c.orbit as number) * g, 1);
      if (has(c, 'pan')) c.pan = pyRound((c.pan as number) * g, 3);
      if (!has(c, 'punch')) c.punch = 0;
    }
    const W = R.camera.whip;
    if (layer) {
      // the whip on a place change, the punch cut on the key word, over an explicit camera too
      const PW = W ?? R.camera.place_whip;
      if (!still && PW && placeChange && !has(c, 'whip_deg')) { c.whip_deg = PW.deg; c.whip_dur = PW.dur; c.whip_dir = PW.dirs[i % PW.dirs.length]; note.push('whip'); }
      // the punch cut is the event of the key word: whole on a strong phrase, softer on a quiet one; dense in the opening,
      // on events only after it
      const soft = R.camera.energy && energyShare < R.camera.energy.strong ? energyShare : 1;
      const shotStart = words[s.w].start;
      const shotEnd = i + 1 < ep.shots.length ? words[starts[i + 1]]?.start ?? shotStart + 1 : ep.end;
      const inHook = R.camera.punch_hook === undefined || shotStart - (ep.start ?? 0) < R.camera.punch_hook;
      const cuts = inHook || energyShare >= (R.camera.punch_rest ?? R.camera.energy?.strong ?? 0.8);
      if (!still && cuts && !has(c, 'punch')) { c.punch = pyRound(R.camera.punch * soft, 4); c.punch_w = key; }
      if (!still && cuts && truthy(c.punch) && !has(c, 'punch_cut') && R.camera.punch_cut) {
        if (!has(c, 'punch_w')) c.punch_w = key;
        c.punch_cut = true;
        if (R.camera.punch_edge && !has(c, 'punch_edge')) c.punch_edge = R.camera.punch_edge;
        const softJump = Math.max(soft, R.camera.punch_soft_min ?? 0);
        if (!has(c, 'punch_az')) c.punch_az = pyRound((R.camera.punch_az ?? 9) * (i % 2 ? 1 : -1) * softJump, 2);
        if (!has(c, 'punch_dx')) c.punch_dx = pyRound((R.camera.punch_dx ?? 0) * (i % 2 ? 1 : -1) * softJump, 4);
        note.push('punch cut');
        // a second cut in the opening: another stressed word, clear of the key word and of the shot's edges; the earlier of
        // the two cuts aside and the later back to the middle, so a word before the key word takes the first cut (unless
        // the plan named the punch word)
        if (R.camera.punch_hook !== undefined && inHook && shotEnd - shotStart > (R.camera.punch2_min ?? 0.8) && !has(c, 'punch2_w')) {
          const kt0 = words[key].start;
          const swap = !planKeys.has('punch_w');
          const free = idx.filter((k) => k !== key && (swap ? Math.abs(words[k].start - kt0) : words[k].start - kt0) >= 0.35 && words[k].start >= shotStart + 0.2 && words[k].start <= shotEnd - 0.2);
          const stressed = free.filter((k) => acc?.test(cleanWord(words[k].word)));
          const pick = (stressed.length ? stressed : free).sort((a, b) => cleanWord(words[b].word).length - cleanWord(words[a].word).length)[0];
          if (pick !== undefined) {
            if (words[pick].start < kt0) { c.punch2_w = c.punch_w; c.punch_w = pick; } else c.punch2_w = pick;
            note.push('punch cut 2');
          }
        }
      }
      for (const k of ['punch', 'punch_az', 'punch_dx']) if (has(c, k) && !planKeys.has(k)) layerKeys.push(k);
      if (layerKeys.length) c._layer = [...new Set(layerKeys)];
    } else {
      if (W && !has(c, 'whip_deg') && !truthy(c.eye)) {
        c.whip_deg = W.deg; c.whip_dur = W.dur; c.whip_dir = W.dirs[i % W.dirs.length];
      }
      if (!has(c, 'punch')) {
        c.punch = R.camera.punch; c.punch_w = key;
        if (truthy(c.eye)) c.punch = pyRound(R.camera.punch * 0.5, 3);
        else if (R.camera.punch_cut) {
          c.punch_cut = true;
          if (!has(c, 'punch_az')) c.punch_az = (R.camera.punch_az ?? 9) * (i % 2 ? 1 : -1);
          if (!has(c, 'punch_dx')) c.punch_dx = (R.camera.punch_dx ?? 0) * (i % 2 ? 1 : -1);
        }
      }
    }
    if (has(c, 'az') && !truthy(c.eye) && !truthy(c.over) && !truthy(c.az_free)) {
      c.az = Math.max(-R.frame.az_max, Math.min(R.frame.az_max, c.az as number));
    }
    if (!has(c, 'shake') && E.shake) { c.shake = E.shake; c.shake_w = key; }
    if (!truthy(c.eye) && !truthy(c.over) && !truthy(c.az_free) && !truthy(c.toward)) {
      const lim = Math.max(0, R.frame.turn_max - 12 - Math.abs((c.orbit as number) ?? 0) / 2 - Math.abs(c.punch_cut ? ((c.punch_az as number) ?? 0) : 0));
      c.az = Math.max(-lim, Math.min(lim, (c.az as number) ?? 0));
    }
    const at = s.at;
    const flash = !!(R.transition_flash && prevAt !== null && (at[0] !== prevAt[0] || at[1] !== prevAt[1] || at[2] !== prevAt[2]));
    (s as Record<string, unknown>)._flash = flash;
    if (flash) note.push('flash');
    prevAt = at;
    if (scaleMem > 0) {
      const now = words[s.w]?.start ?? 0;
      const scaled = Object.keys(s.actors).filter((a) => (ep.cast[a]?.scale ?? 1) !== 1);
      const known = scaled.filter((a) => shownAt.has(a) && now - (shownAt.get(a) as number) <= scaleMem);
      if (known.length) (s as Record<string, unknown>)._scale_known = known;
      for (const a of scaled) shownAt.set(a, now);
    }
    notes.push(note.join(', '));
  });
  return notes;
}
