// Autoplan: a script written for the engine (production/scripts-*/<slug>/script.json, one phrase per shot with zone,
// actors, poses, the action on the key word, camera, effects) becomes a plan in the SHOTS vocabulary. Words come from the
// voice map when the voice exists, else they are estimated from the phrase timings of the script (preview before voice).
// The shot rules then fill camera moves, punch-ins, shakes and flashes as for any plan.
import type { Word, Vec3 } from '@sancho/schema';
import type { ShotsJson } from './import-shots.ts';
import { cleanWord } from './words.ts';

export interface ScriptActor { role: string; pose?: string; act?: string; emotion?: string; mark?: string; scale?: number; move?: string | null; outfit?: number; prop?: string | null; name?: string; tag?: string; face?: string }
export interface ScriptPhrase { n: number; text: string; key?: string; t0?: number; t1?: number; zone: string; cam?: { point?: string; rig?: string; move?: string };
  actors: ScriptActor[]; effect?: string[]; scale?: (string | { role?: string; value?: number })[]; emotion?: string }
export interface ScriptJson { slug: string; title?: string; phrases: ScriptPhrase[]; voice?: string; est_s?: number }
export interface ZoneInfo { origin?: Vec3 | number[]; floor?: number | null; marks: Record<string, { pos: number[]; yaw: number }> }

const FX: Record<string, string> = { flash: 'flash', smoke: 'poof', sparkle: 'sparkles', sparkles: 'sparkles', fire: 'fire', glow: 'sparkles', dust: 'dust', cash: 'cash', money: 'cash', poof: 'poof' };
const RIG = new Set(['face', 'close', 'medium', 'low', 'worm', 'high', 'top', 'wide']);
const MOVE = new Set(['push', 'pull', 'drift_l', 'drift_r', 'rise', 'sink', 'tilt_up', 'zoom', 'orbit']);

/** Words of a script before the voice exists: each phrase spread over its estimated time by word length. */
export function estimateWords(script: ScriptJson, rate = 2.8): Word[] {
  const out: Word[] = [];
  let t = 0;
  for (const ph of script.phrases) {
    const ws = ph.text.split(/\s+/).filter(Boolean);
    const t0 = ph.t0 ?? t, t1 = ph.t1 ?? t0 + ws.length / rate;
    const weight = ws.map((w) => Math.max(1, cleanWord(w).length) + 1);
    const total = weight.reduce((a, b) => a + b, 0);
    let x = t0;
    ws.forEach((w, i) => { const d = ((t1 - t0) * weight[i]) / total; out.push({ i: out.length, word: w, start: +x.toFixed(3), end: +(x + d * 0.9).toFixed(3) }); x += d; });
    t = t1;
  }
  return out;
}

/** first word index of every phrase in the voice words (sequential match of cleaned words, tolerant to small edits) */
export function alignPhrases(script: ScriptJson, words: Word[]): number[] {
  const W = words.map((w) => cleanWord(w.word));
  const starts: number[] = [];
  let k = 0;
  for (const ph of script.phrases) {
    const first = cleanWord(ph.text.split(/\s+/)[0] ?? '');
    let j = k;
    while (j < W.length && W[j] !== first && j < k + 6) j++;
    if (j >= W.length || W[j] !== first) j = k;
    starts.push(j);
    k = j + ph.text.split(/\s+/).filter(Boolean).length;
  }
  return starts;
}

const actorKey = (a: ScriptActor) => (a.name ?? a.role).replace(/[^A-Za-z0-9]/g, '') || a.role;

export interface AutoplanOptions { voiceMap?: string; voice?: string; lut?: string; tail?: number; hide?: string[]; hookSeconds?: number }

export function autoplan(script: ScriptJson, words: Word[], zones: Record<string, ZoneInfo>, o: AutoplanOptions = {}): ShotsJson {
  const starts = alignPhrases(script, words);
  const cast: ShotsJson['actors'] = {};
  const shots: ShotsJson['shots'] = [];
  const keys: string[] = [];
  script.phrases.forEach((ph, i) => {
    const z = zones[ph.zone];
    if (!z) throw new Error(`phrase ${ph.n}: zone ${ph.zone} is not in the warehouse`);
    const c = z.marks.center?.pos ?? (z.origin as number[]) ?? [0, 0, 0];
    const floor = z.floor ?? c[1] ?? 0;
    const w0 = starts[i];
    const n = ph.text.split(/\s+/).filter(Boolean).length;
    const idx = Array.from({ length: n }, (_, j) => w0 + j).filter((j) => j < words.length);
    const keyW = ph.key ? idx.find((j) => cleanWord(words[j].word) === cleanWord(ph.key as string)) ?? idx[idx.length - 1] : idx[idx.length - 1];
    if (ph.key) keys.push(cleanWord(ph.key).replace(/[^a-z0-9']/g, ''));
    const actors: ShotsJson['shots'][number]['actors'] = {};
    let subject: string | null = null;
    let giant = false;
    for (const a of ph.actors) {
      let k = actorKey(a);
      if (!cast[k]) cast[k] = { role: a.role, outfit: a.outfit ?? 1 };
      if ((a.scale ?? 1) !== 1) {
        const v = `${k}${(a.scale ?? 1) > 1 ? 'Giant' : 'Tiny'}`;
        if (!cast[v]) cast[v] = { variant_of: k, scale: a.scale };
        k = v; giant = (a.scale ?? 1) > 1;
      }
      const m = (a.mark && z.marks[a.mark]) || z.marks.center || { pos: c, yaw: 0 };
      const place = [+(m.pos[0] - c[0]).toFixed(3), +(m.pos[2] - c[2]).toFixed(3), m.yaw ?? 0, +((m.pos[1] ?? floor) - floor).toFixed(3)];
      const act: Record<string, unknown> = { w: keyW, dur: 0.2, ease: 'snap' };
      if (a.act) act.pose = a.act;
      if (a.face || a.emotion) act.face = a.face || a.emotion; // a warehouse face named by the script (roar) wins
      if (a.move === 'fall') { act.tip = a.act?.includes('forward') ? -80 : 80; act.dur = 0.35; act.ease = 'out'; }
      else if (a.move === 'step' || a.move === 'walk') { act.move = [0, 2.5]; act.dur = 0.5; act.ease = 'out'; }
      else if (a.move === 'run') { act.cycle = 'run'; act.move = [0, 5]; act.dur = Math.max(0.6, (words[idx[idx.length - 1]]?.end ?? 0) - (words[keyW]?.start ?? 0)); act.ease = 'linear'; }
      else if (a.move === 'jump') { act.lift = 1.6; act.dur = 0.45; act.ease = 'out'; }
      else if (a.move === 'turn') { act.turn = 180; act.dur = 0.35; act.ease = 'out'; }
      actors[k] = { place, pose: a.pose ?? 'stand_neutral', face: 'calm', act: [act] };
      if (a.tag) actors[k].tag = a.tag;  // a sign over the head for this shot (a price, a number)
      if (a.prop) (actors[k].props ??= []).push({ kind: a.prop, hand: 'Right' });
      subject ??= k;
    }
    if (!subject) throw new Error(`phrase ${ph.n}: no actors`);
    // the hook (shots that start in the first 3 s): something physical happens and the camera flies in every shot. A
    // faster voice pulls a shot into the hook: its second actor flinches a step back on the key word (the one actor
    // steps forward), and the camera gets a pan on top of its own move (rules: orbit, pan or rise)
    const inHook = (words[w0]?.start ?? 0) - (words[0]?.start ?? 0) < (o.hookSeconds ?? 3);
    if (inHook) {
      const keys = Object.keys(actors);
      const physical = keys.some((k) => (actors[k].act as Record<string, unknown>[]).some((x) => x.move || x.lift || x.tip || x.turn || x.cycle));
      if (!physical) {
        const who = keys.length > 1 ? keys[keys.length - 1] : keys[0];
        const act = (actors[who].act as Record<string, unknown>[])[0];
        Object.assign(act, { move: [0, keys.length > 1 ? -1.5 : 1.5], dur: Math.max((act.dur as number) ?? 0.2, 0.4), ease: 'out' });
      }
    }
    const fx = (ph.effect ?? []).map((e) => FX[e]).filter(Boolean).map((type) => ({ type, on: subject as string, w: keyW }));
    // a giant reads as a giant only from below (4.5): the script's eye-level rig gives way to a low one
    const giantSubject = (ph.actors.find((a) => actorKey(a) === subject.replace(/(Giant|Tiny)$/, ''))?.scale ?? 1) > 1.5;
    let rig = ph.cam?.rig && RIG.has(ph.cam.rig) ? ph.cam.rig : (giant ? 'low' : 'medium');
    if (giantSubject && !['low', 'worm'].includes(rig)) rig = 'low';
    const cam: Record<string, unknown> = { rig, on: subject };
    // a plain push is what the rules give every shot (push, orbit, pan, sweep, the hook's flight): leave it to them
    if (ph.cam?.move && MOVE.has(ph.cam.move) && ph.cam.move !== 'push') cam.move = ph.cam.move;
    if (inHook && cam.move && !['orbit', 'drift_l', 'drift_r', 'rise'].includes(cam.move as string)) cam.pan = 0.15;
    const shot: ShotsJson['shots'][number] = { w: w0, check: words[w0]?.word?.replace(/[.,!?]+$/, ''), at: [c[0], floor, c[2], 0], key: keyW, actors, cam: cam as never };
    if (fx.length) shot.fx = fx as never;
    if (giant || (ph.scale ?? []).some((x) => (typeof x === 'string' ? x.startsWith('scale') : (x.value ?? 1) !== 1))) shot.scale_shot = true;
    shots.push(shot);
  });
  const last = words[words.length - 1];
  return {
    _doc: `autoplan from ${script.slug} (${script.title ?? ''}): one shot per phrase; rules.json fills camera moves, punch-ins and flashes`,
    title: script.title, voice_map: o.voiceMap ?? '', voice: o.voice, start: 0, end: +((last?.end ?? 0) + (o.tail ?? 0.4)).toFixed(3), fps: 30, lead: 0.06,
    light: null, accent: [...new Set(keys.filter(Boolean))].join('|'), hide_models: o.hide ?? ['PriceFilm', 'Battery_Film', 'Hub.Stage'],
    warehouse: true, wh_light: 'warm-gneef', lut: o.lut, actors: cast, shots,
  };
}
