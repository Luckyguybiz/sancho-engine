// A recipe on a scene spot: the roles and the camera placed relative to the hero, out as an ordinary plan shot (eye,
// look, fov and the actors' place in the zone's frame; docs/PLAN_FIELDS.md). Pure: no files, no clock.
import { HERO_UNIT, type IntentAction, type PhraseIntent, type Recipe, type RoleSlot, type Spot, type StagingChoice } from './types.ts';

/** yaw i of the spot's rays, degrees; yaw 0 looks along -z (Roblox) */
export const DIRS = 16;
export const dirYaw = (i: number) => (((i % DIRS) + DIRS) % DIRS) * (360 / DIRS);
const rad = (d: number) => (d * Math.PI) / 180;
/** the horizontal look vector of a yaw: (x, z) */
export const fwd = (yaw: number): [number, number] => [-Math.sin(rad(yaw)), -Math.cos(rad(yaw))];
/** the yaw that looks from a toward b */
export const yawToward = (ax: number, az: number, bx: number, bz: number) => norm180((Math.atan2(-(bx - ax), -(bz - az)) * 180) / Math.PI);
export const norm180 = (d: number) => { let x = ((d % 360) + 360) % 360; if (x > 180) x -= 360; return r3(x); };
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** the free distance of a spot along a ray direction at a height above it (the nearest stored height not below it) */
export function rayAt(s: Spot, dir: number, h: number): number | null {
  let k = s.heights.findIndex((x) => x >= h - 1e-9);
  if (k < 0) k = s.heights.length - 1;
  // the lower neighbour too: a lens between two stored heights needs both free
  const ks = k > 0 ? [k - 1, k] : [k];
  let best: number | null = null;
  for (const j of ks) { const d = s.rays[j][((dir % DIRS) + DIRS) % DIRS]; if (d !== null && (best === null || d < best)) best = d; }
  return best;
}

export interface Sizes {
  scale(name: string): number;
  /** the top of the shoulder over the feet and the middle of the upper arm out from the body's axis, studs, at the cast's scale */
  shoulder?(name: string): { up: number; out: number };
}
/** the hero's height unit in the shot: its cast scale at full size (a growth ends at full size) */
export const heroHeight = (sizes: Sizes, hero: string) => HERO_UNIT * sizes.scale(hero);

export const actionOf = (a: PhraseIntent['action']): IntentAction => (typeof a === 'string' ? { do: a } : a ?? {});

/** the recipe's demands on the hero's size and the spot, before any geometry */
export function recipeFits(r: Recipe, k: number): boolean {
  if (r.size === 'giant') return k >= 2;
  if (r.size === 'tiny') return k <= 0.4;
  return true;
}

/** how a background distance reads behind the hero: a building or a wall some way back is best; a wall at the back of
 *  the head or nothing at all (sky, void) is worse */
export function backgroundScore(b: number | null, H: number): number {
  if (b === null) return -1.5;
  if (b < 0.5 * H + 1) return -1;
  if (b > 160) return -0.5;
  return 1 - Math.min(1, Math.abs(Math.log(b / Math.max(8, 3 * H))) / 2.5);
}

/** the choices of spot, side and camera direction for a recipe, best first, deterministic (score, then spot order, then
 *  direction, the side +1 before its mirror). prefer: a spot kept from the shot before, first when it fits */
export function rankChoices(spots: Spot[], r: Recipe, H: number, prefer?: string): StagingChoice[] {
  const out: StagingChoice[] = [];
  const camH = (s: Spot) => Math.max(r.camera.height * H, r.camera.minHeight);
  spots.forEach((s, si) => {
    if (s.kind !== r.spot) return;
    if (r.spot === 'ground' && s.free < 0.22 * H) return;
    if (s.ceiling !== null && s.ceiling < 1.15 * H) return;
    const D = r.camera.dist * H;
    const must = [r.partner, r.ref].filter((x): x is NonNullable<typeof x> => !!x && x.must && x.unit !== 'self' && x.surface === 'ground');
    for (let i = 0; i < DIRS; i++) {
      const toCam = rayAt(s, i, camH(s));
      // room for the lens and for the pull of the shot behind it
      if (toCam !== null && toCam < D * 1.12 + 0.8) continue;
      // the roles that must be seen have room where they stand (a partner behind a desk is not inside the wall)
      const blocked = (m: 1 | -1) => must.some((x) => {
        const d = Math.hypot(x.at[0], x.at[1]) * H;
        if (d < 0.5) return false;
        // the role stands at yaw theta - atan(rt, fw) from the hero (stageShot places it so)
        const yaw = dirYaw(i) + r.camera.side * m - (Math.atan2(x.at[1] * m, x.at[0]) * 180) / Math.PI;
        const free = rayAt(s, Math.round(yaw / (360 / DIRS)), s.kind === 'surface' ? s.heights[s.heights.length - 1] : 1);
        return free !== null && free < d + 0.5;
      });
      const back = rayAt(s, i + DIRS / 2, Math.min(0.5 * H, s.heights[s.heights.length - 1]));
      let score = backgroundScore(back, H);
      // a scale reference of the map behind the hero (the bus) reads the size
      if (r.scaleShot && s.refs.some((x) => Math.abs(norm180(x.yaw - dirYaw(i + DIRS / 2))) <= 60 && x.dist <= 4 * H + 30)) score += 0.5;
      if (prefer && s.id === prefer) score += 2;
      score = r3(score - si * 1e-4);
      if (!blocked(1)) out.push({ recipe: r.id, spot: s.id, side: 1, dir: i, score });
      if (!blocked(-1)) out.push({ recipe: r.id, spot: s.id, side: -1, dir: i, score: r3(score - 1e-5) });
    }
  });
  return out.sort((a, b) => b.score - a.score || a.dir - b.dir || b.side - a.side);
}

/** a short list for the search: the best direction of the best spots, its mirror, then the second direction */
export function shortList(ranked: StagingChoice[], spots = 3, perSpot = 3): StagingChoice[] {
  const by = new Map<string, StagingChoice[]>();
  for (const c of ranked) { const l = by.get(c.spot) ?? []; if (l.length < perSpot) l.push(c); by.set(c.spot, l); }
  return [...by.values()].slice(0, spots).flat();
}

export interface StageInput {
  phrase: PhraseIntent;
  recipe: Recipe;
  spot: Spot;
  choice: StagingChoice;
  /** the zone's origin and floor in the world: the plan's `at` */
  at: [number, number, number];
  sizes: Sizes;
  key: number;
  n: number;
  part?: string;
  check: string;
  /** prop kinds a hand can hold (core PROP_KINDS and the warehouse's held props) */
  props: ReadonlySet<string>;
  /** the first word of the next shot: an action late by a word stays inside the shot */
  nextW: number;
}

const FACE: Record<string, string> = { anger: 'anger', fear: 'fear', horror: 'horror', shock: 'horror', scared: 'fear', joy: 'joy', calm: 'calm', smug: 'smirk', smirk: 'smirk', confusion: 'confusion', surprise: 'confusion', sad: 'fear' };
export const faceOf = (emotion?: string): string | undefined => (emotion ? FACE[emotion] : undefined);

type Act = Record<string, unknown>;
type Place = [number, number, number, number];

/** the plan shot of a recipe on a spot (docs/PLAN_FIELDS.md) */
export function stageShot(i: StageInput): Record<string, unknown> {
  const { phrase: ph, recipe: R, spot: S, choice: C, sizes } = i;
  const m = C.side;
  const act = actionOf(ph.action);
  const kHero = sizes.scale(ph.roles.hero);
  const H = HERO_UNIT * kHero;
  const camYaw = dirYaw(C.dir);
  const theta = norm180(camYaw + R.camera.side * m);
  const f = fwd(theta), rt = fwd(theta - 90);
  const heroDy = S.dy, groundDy = S.kind === 'surface' ? S.ground : S.dy;
  const off = (fw: number, r: number, U: number): [number, number] => [S.x + (f[0] * fw + rt[0] * r * m) * U, S.z + (f[1] * fw + rt[1] * r * m) * U];
  const cd = fwd(camYaw);
  const eye: [number, number, number] = [S.x + cd[0] * R.camera.dist * H, heroDy + Math.max(R.camera.height * H, R.camera.minHeight), S.z + cd[1] * R.camera.dist * H];
  const [lx, lz] = off(R.camera.look[0], R.camera.look[1], H);
  const look: [number, number, number] = [lx, heroDy + R.camera.look[2] * H, lz];
  const key = i.key;
  const late = Math.min(key + 1, i.nextW - 1);
  const heroFace = faceOf(ph.emotion);

  // the hero
  const hero: Record<string, unknown> = { place: [r3(S.x), r3(S.z), theta, r3(heroDy)] as Place, pose: ph.pose ?? R.hero.pose, face: R.pace === 'calm' || !heroFace ? 'calm' : heroFace };
  const lying = R.hero.lying || ph.pose === 'lying_back';
  if (lying) hero.face = 'w_existential_angst';
  if (R.hero.neck || lying) hero.neck = R.hero.neck ?? [6, 0, 0];
  const acts: Act[] = [];
  const grows = act.do === 'grow' || act.from !== undefined;
  if (grows) {
    hero.grow = act.from ?? 0.4;
    acts.push({ w: key, dur: 0.3, ease: 'pop', grow: act.to ?? 1 });
  }
  if (act.do === 'enter' || R.id === 'enter') {
    const e = off(0, 1.2, H);
    acts.push({ w: ph.w, dur: 0.5, ease: 'snap', pose: R.hero.keyPose ?? 'run_happy', face: act.face ?? heroFace ?? 'joy', enter: [r3(e[0] - S.x), r3(e[1] - S.z)], gait: 'run' });
  }
  // the intent's body action wins; a pose of the intent without one is a reaction (the crowd that does not fall)
  const heroDo = act.do && ['shout', 'snore', 'knocked'].includes(act.do) ? act.do : act.pose && !act.do ? undefined : lying ? 'snore' : R.hero.keyDo;
  const falls = heroDo === 'knocked' || R.hero.keyDo !== 'knocked';
  const keyAct: Act = { w: key, dur: 0.2, ease: 'snap' };
  const pose = act.pose ?? R.hero.keyPose;
  if (pose && !(R.id === 'enter')) keyAct.pose = pose;
  // a shout has the recipe's shouting face; any other key word shows the phrase's emotion
  const face = act.face ?? (lying ? R.hero.keyFace ?? 'w_sadfaic' : heroDo === 'shout' ? R.hero.keyFace ?? heroFace : heroFace ?? R.hero.keyFace);
  if (face) keyAct.face = face;
  if (heroDo) keyAct.do = heroDo;
  // a shout is a hop on the word (granny-loud 1a, 2a, 3a: lift 0.25 to 0.35), the hook's physical action
  if (heroDo === 'shout') keyAct.lift = 0.3;
  const listener = ph.roles.partner ?? ph.roles.ref;
  if (act.do === 'whisper' && listener) Object.assign(keyAct, { do: 'whisper', to: listener, ddur: 0.9 });
  if (Object.keys(keyAct).length > 3) acts.push(keyAct);
  hero.act = acts;
  if (ph.roles.thing && i.props.has(ph.roles.thing)) hero.props = [{ kind: ph.roles.thing, hand: 'Right' }];
  const actors: Record<string, Record<string, unknown>> = { [ph.roles.hero]: hero };

  // the partner and the reference
  const inFrame = [ph.roles.hero];
  const place = (name: string, slot: RoleSlot, isPartner: boolean) => {
    const k = sizes.scale(name);
    let { at, surface, must } = slot;
    let yaw = slot.yaw;
    // a tiny partner beside a hero of a size rides on its shoulder (granny-loud 11, 17), where the frame of the hero holds it
    if (isPartner && surface === 'ground' && R.spot === 'ground' && k <= 0.4 && kHero >= 0.9 && kHero <= 2.5) { surface = 'shoulder'; at = [-0.01, 0.17]; yaw = 87; must = true; }
    // on a shoulder: standing on the top of the upper arm (the rig's numbers when known), not inside the head
    const sh = surface === 'shoulder' ? sizes.shoulder?.(ph.roles.hero) : undefined;
    if (sh) at = [at[0], sh.out / H];
    // a shoulder holds only a tiny one; a partner of a size stands beside the hero, turned to it
    if (surface === 'shoulder' && k > 0.4 * kHero) { surface = 'ground'; at = [0.1, 0.42]; yaw = 'to_hero'; }
    let U = slot.unit === 'self' ? HERO_UNIT * k : H;
    // a role bigger than the hero keeps its body off the hero: its centre at least a third of its height plus a quarter
    // of the hero's away (a giant beside people in the establishing shot went through them, 4.6)
    const far = 0.35 * HERO_UNIT * k + 0.25 * H, d0 = Math.hypot(at[0], at[1]) * U;
    if (k > kHero && surface === 'ground' && d0 > 1e-6 && d0 < far) U *= far / d0;
    const [x, z] = off(at[0], at[1], U);
    const dy = surface === 'ground' ? groundDy : surface === 'hero' ? heroDy : heroDy + (sh ? sh.up + 0.15 : 0.55 * H);
    const y = typeof yaw === 'number' ? norm180(theta + yaw * m) : yaw === 'to_hero' ? yawToward(x, z, S.x, S.z) : yawToward(x, z, eye[0], eye[2]);
    const a: Record<string, unknown> = { place: [r3(x), r3(z), y, r3(dy)] as Place, pose: slot.pose, face: heroFace && R.pace === 'event' ? 'fear' : 'calm', act: [] as Act[] };
    const at2 = slot.late ? late : key;
    const ka: Act = { w: at2, dur: 0.2, ease: 'snap' };
    // nobody stands idle (a row of standing people is refused): without a pose of its own a role flinches, a giant roars
    const kp = (isPartner && act.partnerPose ? act.partnerPose : slot.keyPose) ?? (k > kHero ? 'scream_arms_up' : 'flinch_cover');
    if (kp) ka.pose = kp;
    if (slot.keyFace) ka.face = slot.keyFace;
    if (slot.keyDo === 'knocked' && falls) ka.do = 'knocked';
    if (slot.keyDo === 'whisper') Object.assign(ka, { do: 'whisper', to: ph.roles.hero, ddur: 0.9 });
    if (Object.keys(ka).length > 3) (a.act as Act[]).push(ka);
    actors[name] = a;
    if (must) inFrame.push(name);
  };
  // a role the recipe has no slot for stands behind the hero, at a distance in its own heights when it is the bigger one
  const defaultSlot = (name: string, fw: number, r: number): RoleSlot => ({ at: [fw, r], unit: sizes.scale(name) > kHero ? 'self' : 'hero', surface: 'ground', yaw: -20, pose: sizes.scale(name) > kHero ? 'scream_arms_up' : 'stand_neutral', must: false });
  if (ph.roles.partner) place(ph.roles.partner, R.partner ?? defaultSlot(ph.roles.partner, -0.6, 0.55), true);
  if (ph.roles.ref) place(ph.roles.ref, R.ref ?? defaultSlot(ph.roles.ref, -0.6, -0.7), false);

  // the camera
  const cam: Record<string, unknown> = { eye: eye.map(r3), look: look.map(r3), fov: R.camera.fov, on: ph.roles.hero };
  if (ph.roles.partner && inFrame.includes(ph.roles.partner)) cam.with = ph.roles.partner;
  if (ph.roles.ref && inFrame.includes(ph.roles.ref)) cam.scale_ref = ph.roles.ref;
  if (ph.roles.thing && !i.props.has(ph.roles.thing)) cam.things = ph.roles.thing;
  if (R.move?.push !== undefined) cam.push = R.move.push;
  if (R.move?.rise !== undefined) cam.rise = R.move.rise;
  if (R.move?.orbit !== undefined) cam.orbit = R.move.orbit;
  if (R.move?.shake) { cam.shake = R.move.shake; cam.shake_w = key; }

  // the effect on the key word
  const fx: Record<string, unknown>[] = [];
  // a puff on a sleeper covers its body (5.4): a lying hero gets an effect only when the intent asks
  const fxType = act.fx ?? (lying ? undefined : grows ? 'poof' : R.fx ?? (heroDo === 'shout' || heroDo === 'knocked' ? 'dust' : undefined));
  if (fxType) fx.push({ type: fxType, on: ph.roles.hero, w: key, ...(fxType === 'poof' ? { h: 0.2 } : {}) });
  if (R.id === 'crowd' && ph.roles.partner) fx.push({ type: 'dust', on: ph.roles.partner, w: late });

  const shot: Record<string, unknown> = {
    n: i.n, ...(i.part ? { part: i.part } : {}), w: ph.w, check: i.check, at: [...i.at, 0], key,
    ...(ph.emotion ? { emo: ph.emotion } : {}), pace: ph.pace ?? R.pace, scale: false, solve: false, fx_auto: false,
    actors, cam, in_frame: inFrame, ...(fx.length ? { fx } : {}),
    ...(R.establish ? { establish: true } : {}), ...(R.scaleShot || grows ? { scale_shot: true } : {}),
    wish: { size: R.wish.size, angle: R.wish.angle, side: Math.round(R.camera.side * m) },
    _recipe: { id: R.id, spot: C.spot, side: m, dir: C.dir },
    ...(ph.note ? { _note: ph.note } : {}),
  };
  return shot;
}

/** the key word of a phrase: the action's, else the first accent word, else the longest word */
export function keyWord(words: readonly { word: string }[], w0: number, w1: number, accent: ReadonlySet<string>, given?: number): number {
  if (given !== undefined) {
    if (given < w0 || given >= w1) throw new Error(`ключевое слово ${given} вне фразы ${w0}..${w1 - 1}`);
    return given;
  }
  const clean = (s: string) => s.replace(/[^\p{L}\p{N}']/gu, '').toLowerCase();
  for (let w = w0; w < w1; w++) if (accent.has(clean(words[w].word))) return w;
  let best = w0;
  for (let w = w0; w < w1; w++) if (clean(words[w].word).length > clean(words[best].word).length) best = w;
  return best;
}
