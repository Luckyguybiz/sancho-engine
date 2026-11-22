// Shots of a horizontal cartoon by recipes (ADR 0012, decision 31): a step of a script is a few beats, each a shot
// whose lens comes from a recipe and moves by default (a push, a turn round the hero, a run beside it), never from
// coordinates set by hand. The stage remembers where every actor stands, how it is posed and what it holds, so a beat
// names only what changes; a beat with a line lasts as long as the take of its voice. The result is the plan
// render-blocky draws. Pure: the takes are looked up through a function the caller gives.
import { createHash } from 'node:crypto';
import { norm } from './standard.ts';
import { STYLES, boundPose, coversFace, listenActs, mergeActs, seedOf, speakActs, wordsOfTake, type Alignment, type GestureAct, type Word } from './gestures.ts';
import { autoEffects, type Acting } from './effects.ts';
import { cutBreaks, splitShot, type PlanShot } from './split.ts';

type Act = Record<string, unknown> & { t?: number };
type Place = [number, number, number, number?];
/** `wear`: what the actor has on (props of the library on a part of its body, as render-blocky takes them) */
export interface Standing { place: Place; pose?: string; face?: string; props?: Record<string, unknown>[]; wear?: Record<string, unknown>[]; life?: boolean }
/** the recipes of the lens: how near, from where, and how it moves when the beat does not say */
export type Lens = 'face' | 'close' | 'medium' | 'full' | 'wide' | 'low' | 'worm' | 'high' | 'top' | 'side' | 'behind' | 'point';
export type Move = 'push' | 'pull' | 'orbit' | 'still';

export interface Beat {
  lens: Lens;
  /** the hero of the shot: the lens is set by it */
  on: string;
  /** seconds; without it the length of the line's take plus a breath, or the recipe's own */
  dur?: number;
  /** who is in the shot besides the hero (default: everyone standing in the place) */
  cast?: string[];
  /** the side of the lens in degrees round the hero from its face (to its left hand more than zero) */
  az?: number;
  move?: Move; amount?: number;
  /** a line: who says what; `t` when in the beat (default: the stage's `lineAt`) */
  say?: Say;
  /** further lines of the same shot, in their order: each starts when the one before it ends (a breath of a dialogue),
   *  at its own `t`, or `over` seconds after the start of the one before it (a chase talks over itself) */
  more?: Say[];
  /** false: no effects of the map by themselves in this shot (a freeze: nothing moves) */
  effects?: boolean;
  /** false: no gestures by themselves in this shot (a freeze, a pose held on purpose) */
  auto?: boolean;
  /** what the actors do in the beat: actions with times from its start */
  acts?: Record<string, Act[]>;
  /** a change of standing at the start of the beat (a new pose, a face, a place, what is held) */
  set?: Record<string, Partial<Standing>>;
  fx?: Record<string, unknown>[]; props?: Record<string, unknown>[]; light?: string;
  /** a beam of sun through a window (src/beam.ts): from where, the point of the floor, its creep; the shot's own */
  beam?: Record<string, unknown>;
  snd?: [number, string, number?][]; /** a title of the shot: from, to, words, colour, and the colour of a frame filled under it (a black screen) */ title?: [number, number, string, string?, string?][];
  /** a badge at the top of the frame: from, to, the words, how high the sun of its icon stands (1 noon, 0 the horizon) */
  badge?: [number, number, string, number?][];
  /** a counter at the top of the frame (HIDING SPOT #1, PLAN A): from, to, the words, the colour; a plate without the sun */
  tag?: [number, number, string, string?][];
  /** without the props the scene keeps in every shot (an insert in another corner of the place) */
  bare?: boolean;
  /** an explicit lens for `point`: the eye and the look in the place, the angle of view */
  eye?: [number, number, number]; look?: [number, number, number]; fov?: number;
  /** more fields of the camera as the engine takes them (shake, punch) */
  cam?: Record<string, unknown>;
  /** a second angle inside the shot: the moment and the lens of it (or several). Without it a shot with a line that is
   *  longer than the standard lets is cut by the stage itself, on a word, by a lens of another size; `false`: this
   *  shot is never cut (a freeze, a flight in one piece) */
  cut?: false | Cut | Cut[];
}
/** a second angle inside a shot: `at` seconds from its start (default: a word near the middle), the lens (default: a
 *  step nearer or wider than the first), its hero (default: who speaks at that moment) */
export interface Cut { at?: number; lens?: Lens; on?: string; az?: number; move?: Move; amount?: number; eye?: [number, number, number]; look?: [number, number, number]; fov?: number; cam?: Record<string, unknown> }
/** the lens of a second angle by the lens of the first: a step nearer, or back from a face */
const NEXT: Record<Lens, Lens> = { wide: 'full', full: 'medium', medium: 'close', close: 'medium', face: 'medium', low: 'medium', worm: 'medium', high: 'full', top: 'full', side: 'medium', behind: 'medium', point: 'medium' };

/** `sub: false`: the words are not written at the bottom (a title of the shot shows them) */
export interface Say { who: string; text: string; t?: number; over?: number; sub?: boolean }
/** something small that moves in the air of a scene while the heroes do not fill the frame (butterflies, petals,
 *  hearts): `count` things of a `kind` of the library, at `height` over the ground, of a `scale` */
export interface Ambient { kind?: string; count?: number; scale?: number; height?: [number, number]; /** an effect of the game in every shot of the scene instead (`{ type: 'petals', rate: 7 }`) */ fx?: Record<string, unknown> & { type: string } }

interface LensRecipe { rig?: string; dist: number; aim?: number; az: number; move: Move; amount: number; dur: number }
/** distance is in shares of the rig's own; the default motion is what keeps the frame alive */
const LENSES: Record<Exclude<Lens, 'point'>, LensRecipe> = {
  // the head about two thirds of the frame's height; half of it (cut at the chest); a third (at the waist); the body whole
  face: { rig: 'face', dist: 0.74, aim: -0.45, az: 8, move: 'push', amount: 0.1, dur: 1.4 },
  close: { rig: 'face', dist: 0.98, aim: -0.45, az: 14, move: 'push', amount: 0.12, dur: 1.6 },
  medium: { rig: 'close', dist: 0.9, az: 20, move: 'orbit', amount: 16, dur: 1.9 },
  full: { rig: 'medium', dist: 1.0, az: 24, move: 'push', amount: 0.16, dur: 2.0 },
  wide: { rig: 'wide', dist: 0.78, az: 28, move: 'push', amount: 0.2, dur: 2.2 },
  low: { rig: 'low', dist: 0.9, az: 16, move: 'orbit', amount: 18, dur: 1.8 },
  worm: { rig: 'worm', dist: 1, az: 10, move: 'push', amount: 0.14, dur: 1.5 },
  high: { rig: 'high', dist: 1, az: 20, move: 'orbit', amount: 20, dur: 1.9 },
  top: { rig: 'top', dist: 1.25, az: 0, move: 'push', amount: 0.14, dur: 1.8 },
  side: { rig: 'medium', dist: 1.25, az: 80, move: 'push', amount: 0.1, dur: 1.8 },
  behind: { rig: 'medium', dist: 1.15, az: 158, move: 'push', amount: 0.14, dur: 1.8 },
};

export interface Take { file: string; seconds: number; alignment?: Alignment | null }
export interface StageOptions {
  id: string; fps?: number; width?: number; height?: number;
  cast: Record<string, unknown>; speakers?: Record<string, { color: string; voice?: string }>;
  /** the model and settings of the voices: with the voice of the speaker and the text they make the key of a take */
  voice?: { model: string; stability?: number; similarity?: number };
  /** the take of a key, when it is recorded */
  take?: (key: string) => Take | null;
  /** where a sound of the game lies, by its name in the game (`random/eat1`): the effects of the map bring their sounds */
  sound?: (name: string) => string | null | undefined;
  life?: boolean; steps?: boolean;
  /** how lively the lens is: every amount of motion (of a recipe or of a beat) times this (default 1) */
  motion?: number;
  /** degrees a lens that pushes or pulls also turns round what it looks at, to one side and the other by turns: the
   *  ground behind a hero slides, so a shot of a line does not stand (the measure of motion counts it) */
  swing?: number;
  /** the manner of every hero (a name of gestures.ts STYLES): with it, who speaks moves with its words and who listens
   *  shifts its weight and answers the lines, by themselves (the standard: no body stands while a face talks) */
  gestures?: Record<string, string>;
  /** hold the standard's rules of the shots while building: a face asked for a shot with an action of a body, for the
   *  second face in a row with one of them silent, or past the share of faces, becomes a shot to the waist (`notes`) */
  rules?: boolean;
  /** where a line starts in its shot when the beat does not say (default 0.15; the standard lets 0.2) */
  lineAt?: number;
  /** the breath after the last line of a shot before the cut (default 0.3); less than zero: the cut comes that long
   *  before the line ends and its last sound goes over the next shot (a dialogue without pauses); the line of the next
   *  shot still waits for that sound to end */
  breath?: number;
  /** a shot with a line lasts as long as its lines, not as long as the recipe of its lens would hold it */
  tight?: boolean;
  /** a shot with a line longer than this many seconds is cut in two by a second angle (default with `rules`: the
   *  standard's `split`; 0: never) */
  split?: number;
}

export const takeKey = (voiceId: string, model: string, stability: number, similarity: number, text: string): string =>
  createHash('sha256').update(JSON.stringify([voiceId, model, stability, similarity, 1, text])).digest('hex').slice(0, 20);

const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** every shot lasts a whole count of frames of this rate, so a cut stands on the same moment whatever rate the film is
 *  drawn at (30 or 60), and a line of words that ends with its shot never shows on the first frame of the next */
export const GRID = 30;

export class Stage {
  private readonly o: StageOptions;
  private at: number[] = [0, 0, 0, 0];
  private light: string | undefined;
  private base: Record<string, unknown>[] = [];
  private actors = new Map<string, Standing>();
  private readonly shots: Record<string, unknown>[] = [];
  private readonly lines: Record<string, unknown>[] = [];
  private readonly captions: Record<string, unknown>[] = [];
  /** when the last line said so far ends */
  private heard = -Infinity;
  /** who walked to the end of the beat before, and at which gait */
  private readonly walked = new Map<string, string>();
  /** the last line of every speaker and when it ends */
  private readonly lastLine = new Map<string, { rec: Record<string, unknown>; end: number }>();
  private readonly cues: Record<string, unknown>[] = [];
  /** the lines whose takes are not recorded yet: for the file voice-lines.ts takes */
  readonly wanted: { id: string; voice: string; text: string; label: string }[] = [];
  private t = 0;
  private frames = 0;
  private n = 0;
  private stepOf: { id: string; t: number }[] = [];
  private ambient: Ambient | undefined;
  /** the block the ground of the scene crumbles into under a run, a landing, a drag */
  private ground = 'dirt';
  private faces = 0;
  private lastFace: { voiced: boolean } | null = null;
  /** what the stage changed by the rules of the standard, in words */
  readonly notes: string[] = [];

  constructor(o: StageOptions) { this.o = o; }

  /** a new place: where it stands in the world, its light, who stands where (the stage is cleared) */
  scene(at: number[], who: Record<string, Standing>, light?: string, o: { ambient?: Ambient; ground?: string } = {}): this {
    this.ground = o.ground ?? 'dirt';
    this.at = at; this.light = light; this.base = []; this.actors = new Map(Object.entries(who).map(([k, v]) => [k, { ...v }]));
    this.ambient = o.ambient;
    return this;
  }
  /** the props every shot of the scene has from now on (the grass over a pit not yet dug, then its carpet) */
  keep(props: Record<string, unknown>[]): this { this.base = props; return this; }
  /** a change of standing between beats */
  put(who: Record<string, Partial<Standing> | null>): this {
    for (const [k, v] of Object.entries(who)) { if (v === null) this.actors.delete(k); else this.actors.set(k, { ...(this.actors.get(k) ?? { place: [0, 0, 0] }), ...v } as Standing); }
    return this;
  }
  get now(): number { return this.t; }
  /** marks the start of a step of the script (for the report: where each step begins) */
  step(id: string): this { this.stepOf.push({ id, t: this.t }); return this; }

  beat(b: Beat): this {
    // the faces before the beat sets its own: a face the beat changes carries its effect (anger, fear, love)
    const facesBefore = new Map([...this.actors].map(([k, v]) => [k, v.face]));
    if (b.set) this.put(b.set);
    const hero = this.actors.get(b.on);
    if (!hero) throw new Error(`план ${this.shots.length + 1}: героя ${b.on} нет на сцене`);
    const k = this.n++;
    // the lines and their takes: the first at its moment, each next when the one before it ends (or over it)
    let lineDur = 0;
    const heardBefore = this.heard;
    const spoken: { who: string; t0: number; end: number; words: Word[]; text: string }[] = [];
    for (const [i, say] of [...(b.say ? [b.say] : []), ...(b.more ?? [])].entries()) {
      const sp = this.o.speakers?.[say.who], v = this.o.voice, before = spoken[i - 1];
      // (the first line of a shot never starts under the last sound of the shot before it: a cut that comes before a line
      // ends moves the picture, not the voices, and one voice never says two words at once)
      const t0 = say.t ?? (!before ? Math.max(this.o.lineAt ?? 0.15, r3(this.heard - this.t + 0.02)) : say.over !== undefined ? before.t0 + say.over : before.end + 0.12);
      let take: Take | null = null;
      if (sp?.voice && v) {
        const key = takeKey(sp.voice, v.model, v.stability ?? 0.5, v.similarity ?? 0.75, say.text);
        take = this.o.take?.(key) ?? null;
        if (!take) this.wanted.push({ id: `${this.shots.length + 1}-${say.who}`, voice: sp.voice, text: say.text, label: say.who });
      }
      const seconds = take?.seconds ?? Math.min(4.2, Math.max(1.0, 0.4 + 0.06 * say.text.length));
      spoken.push({ who: say.who, t0, end: t0 + seconds, words: wordsOfTake(say.text, seconds, take?.alignment), text: say.text });
      lineDur = Math.max(lineDur, t0 + seconds + (this.o.breath ?? 0.3));
      this.heard = Math.max(this.heard, this.t + t0 + seconds);
      // one voice never says two words at once: a line of a hero that starts while its own line before still sounds
      // breaks that line off there (a shout cut by a blow)
      const mine = this.lastLine.get(say.who), startAt = r3(this.t + t0);
      if (mine && mine.end > startAt + 0.02) mine.rec.stop = r3(startAt - (mine.rec.t as number));
      const rec: Record<string, unknown> = { t: startAt, who: say.who, text: say.text, ...(take ? { voice: take.file } : {}), ...(say.sub === false ? { sub: false } : {}) };
      this.lines.push(rec);
      this.lastLine.set(say.who, { rec, end: this.t + t0 + seconds });
    }
    // the rules of the shots (the standard): a face is for a line or for a short reaction, never for a body in action,
    // never twice in a row with one of the two silent, and not more often than the share of faces lets
    const bodyActs = Object.values(b.acts ?? {}).some((acts) => acts.some((x) => x.walk !== undefined || x.enter !== undefined || x.move !== undefined || (typeof x.lift === 'number' && Math.abs(x.lift) >= 1)) || acts.filter((x) => x.pose !== undefined).length >= 3);
    let lens = b.lens, beat = b;
    const isFace = (l: Lens) => l === 'face' || l === 'close';
    // (a line of the shot before that still sounds under this one is its voice too: a face that listens to its end)
    const voiced = spoken.length > 0 || heardBefore > this.t + 0.4;
    if (this.o.rules && isFace(lens)) {
      const cap = norm('faces').max - 0.03, n = this.shots.length;
      const why = bodyActs ? 'в плане действие тела' : this.lastFace && (!voiced || !this.lastFace.voiced) ? 'второе лицо подряд, одно из двух без реплики'
        : n >= 6 && (this.faces + 1) / (n + 1) > cap ? `лиц уже ${this.faces} из ${n}, больше доли стандарта` : !voiced && (b.dur ?? LENSES[lens as 'face'].dur) > norm('empty').reaction + 1e-6 ? 'лицо без реплики дольше секунды' : '';
      if (why) { this.notes.push(`план ${n + 1}: объектив ${lens} заменён на medium: ${why}`); lens = 'medium'; const { move: _m, amount: _a, ...rest } = b; beat = rest as Beat; }
    }
    this.lastFace = isFace(lens) ? { voiced } : null;
    if (isFace(lens)) this.faces++;
    const rec = lens === 'point' ? null : LENSES[lens];
    // who walks or runs is never shot from straight above: a body seen on its head reads as lying on the ground
    // (the coordinator's note to the pilot). A high lens at an angle shows the same way and the legs with it
    const goes = Object.values(b.acts ?? {}).some((acts) => acts.some((x) => x.walk !== undefined || x.enter !== undefined));
    const steep = lens === 'top' || (lens === 'point' && !!b.eye && !!b.look && Math.atan2(b.eye[1] - b.look[1], Math.hypot(b.eye[0] - b.look[0], b.eye[2] - b.look[2])) > (norm('top walk').degrees * Math.PI) / 180);
    if (goes && steep) throw new Error(`план ${this.shots.length + 1}: идущих и бегущих строго сверху не снимаем (выглядят лежащими): возьми объектив high или точку под углом до ${norm('top walk').degrees} градусов`);
    // a length the beat names is rounded to the grid of frames; one taken from a line is rounded up (the take fits)
    const least = this.o.tight && spoken.length ? 0.7 : rec?.dur ?? 1.6;
    const count = Math.max(1, b.dur !== undefined ? Math.round(b.dur * GRID) : Math.ceil(Math.max(lineDur, least) * GRID - 1e-6));
    const dur = count / GRID;
    // the lens: the recipe's rig round the hero, on the side the beat names or the recipe's own (mirrored every
    // other beat, so two shots of one kind do not look the same), moving unless told to stand
    const cam = this.lensCam(lens, b.on, k, { az: b.az, move: beat.move, amount: beat.amount, eye: b.eye, look: b.look, fov: b.fov, cam: b.cam });
    const names = b.cast ? [b.on, ...b.cast.filter((x) => x !== b.on)] : [...this.actors.keys()];
    const actors: Record<string, unknown> = {}, paceOn = new Map<string, string>();
    for (const name of names) {
      const a = this.actors.get(name);
      if (!a) throw new Error(`план ${this.shots.length + 1}: актёра ${name} нет на сцене`);
      let own = [...(b.acts?.[name] ?? [])].sort((p, q) => (p.t ?? 0) - (q.t ?? 0));
      // a step goes on over a cut: who walked or ran to the end of the shot before and goes on at once in this one
      // comes into it already at its pace. Its way starts a little behind where it stands and a little before the
      // shot, so at the first frame it is where the stage has it and moving (the engine speeds a walk up over its
      // first 15%: a walk begun on the cut would start from a standstill)
      const went = this.walked.get(name), first = own.find((x) => x.walk !== undefined);
      // (a walk without a length takes the time its gait needs: the engine's 8 studs a second at a walk, 15 at a run)
      const wayOf = (x: Act) => { const w = x.walk as number[] | number[][], pts = (Array.isArray(w[0]) ? w : [w]) as number[][]; let len = 0, px = a.place[0], pz = a.place[1]; for (const q of pts) { len += Math.hypot(q[0] - px, q[1] - pz); px = q[0]; pz = q[1]; } return { pts, len, dur: typeof x.dur === 'number' ? x.dur : len / (x.gait === 'run' ? 15 : 8) }; };
      if (went && first && (first.t ?? 0) <= 0.2 && ((first.gait as string | undefined) ?? 'walk') === went && b.set?.[name]?.place === undefined) {
        const { pts, len, dur: wd } = wayOf(first), dx = pts[0][0] - a.place[0], dz = pts[0][1] - a.place[1], seg = Math.hypot(dx, dz);
        const lead = 0.3, f = lead / (wd + lead), vmax = 1 / (1 - 0.15 / 2 - 0.2 / 2), share = f < 0.15 ? (vmax * f * f) / 0.3 : vmax * (0.075 + (f - 0.15)), back = (share * len) / (1 - share);
        if (seg > 1e-6 && back > 0.05 && back < len) {
          a.place = [r3(a.place[0] - (dx / seg) * back), r3(a.place[1] - (dz / seg) * back), a.place[2], a.place[3]];
          own = own.map((x) => (x === first ? { ...x, t: r3((first.t ?? 0) - lead), dur: r3(wd + lead) } : x));
        }
      }
      // who goes to the end of this beat (or all but) hands its pace on to the next one
      for (const x of own) if (x.walk !== undefined && (x.t ?? 0) + wayOf(x).dur >= dur - 0.15) paceOn.set(name, (x.gait as string | undefined) ?? 'walk');
      // gestures by themselves: who speaks moves with its words, who does not shifts its weight and answers the lines.
      // A body the plan moves itself (a walk, a pose after a pose) keeps what the author wrote, with a spring at most
      const style = STYLES[this.o.gestures?.[name] ?? ''];
      let auto: GestureAct[] = [];
      if (style && b.auto !== false && a.life !== false) {
        // while the plan itself carries the body (a walk, a slide) nothing is added; before and after it the body lives
        const carried = own.filter((x) => x.walk !== undefined || x.enter !== undefined || x.move !== undefined).map((x) => [x.t ?? 0, (x.t ?? 0) + (typeof x.dur === 'number' ? x.dur : dur)] as [number, number]);
        const inCarry = (t: number) => carried.some(([p, q]) => t >= p - 0.1 && t < q + 0.05);
        const poses = !boundPose(a.pose) && !(a.props?.length) && !own.some((x) => x.pose !== undefined) && !carried.length, base = a.pose ?? 'rest';
        const mine = spoken.filter((l) => l.who === name), seed = seedOf(`${name}${this.shots.length}`);
        // no gesture of the hero of the shot brings a hand over its face for the side the lens stands on (with the
        // turn the lens makes round it during the shot)
        const azNow = (cam.az as number | undefined) ?? 0, turn = Math.abs((cam.orbit as number | undefined) ?? 0);
        const avoid = name === b.on ? (p: string) => coversFace(p, azNow) || coversFace(p, azNow - turn) || coversFace(p, azNow + turn) : undefined;
        for (const l of mine) auto.push(...speakActs(l.words, style, { base, seed: seedOf(l.text), from: l.t0, poses, avoid }));
        auto.push(...listenActs(dur, style, { base, seed, ends: spoken.filter((l) => l.who !== name).map((l) => l.end), busy: [...mine.map((l) => [l.t0, l.end] as [number, number]), ...carried], poses: poses && !mine.length, avoid }));
        auto = auto.filter((g) => !inCarry(g.t));
      }
      let acts = (auto.length ? mergeActs(own, auto.filter((g) => g.t < dur - 0.05)) : own) as Act[];
      // in a shot of a face a jump of its hero is a low one: a high one takes the head out of the frame
      const cap = name === b.on && lens === 'face' ? norm('headroom').face : name === b.on && lens === 'close' ? norm('headroom').close : 0;
      if (cap) acts = acts.map((x) => (typeof x.lift === 'number' && x.lift > cap && x.lift < 1 ? { ...x, lift: cap } : x));
      actors[name] = { place: a.place[3] === undefined || a.place[3] === null ? a.place.slice(0, 3) : a.place, ...(a.pose ? { pose: a.pose } : {}), face: a.face ?? 'calm', ...(a.props?.length ? { props: a.props } : {}), ...(a.wear?.length ? { wear: a.wear } : {}), ...(a.life === false ? { life: false } : {}), ...(acts.length ? { act: acts } : {}) };
    }
    const props = [...(b.bare ? [] : this.base), ...(b.props ?? [])];
    // the air of the scene lives where the heroes do not fill the frame: a few small things fly about the hero
    if (this.ambient?.kind && !b.bare && !isFace(lens) && lens !== 'medium') {
      const am = this.ambient as Ambient & { kind: string }, [h0, h1] = am.height ?? [1.5, 5];
      let x = seedOf(`${this.shots.length}${am.kind}`);
      const rnd = () => { x = (Math.imul(x ^ (x >>> 15), 2246822507) ^ Math.imul(x ^ (x >>> 13), 3266489909)) >>> 0; return x / 4294967296; };
      for (let i = 0; i < (am.count ?? 3); i++) {
        const from = [hero.place[0] + (rnd() * 2 - 1) * 9, h0 + rnd() * (h1 - h0), hero.place[1] + (rnd() * 2 - 1) * 7];
        props.push({ kind: am.kind, at: from, scale: am.scale ?? 0.1, to: [from[0] + (rnd() * 2 - 1) * 7, h0 + rnd() * (h1 - h0), from[2] + (rnd() * 2 - 1) * 5], tm: 0, dur, arc: 0.5 + rnd(), spin: 160, ease: 'linear' });
      }
    }
    // the effects: the ones the beat names, and the ones the map of actions asks for (a run, a drag, a landing, a
    // bite, a dig, a strong face), each with the game's sound. A face the beat has just set counts as a change of it
    const map: Record<string, Acting> = {};
    for (const [name, spec] of Object.entries(actors as Record<string, Acting>)) {
      const was = facesBefore.get(name), now = spec.face;
      map[name] = was !== undefined && now !== undefined && was !== now ? { ...spec, face: was, act: [{ t: 0.05, face: now }, ...(spec.act ?? [])] } : spec;
    }
    const auto = b.effects === false ? { fx: [], snd: [] } : autoEffects(map, dur, { ground: this.ground });
    const GROUNDED = new Set(['dust', 'crumbs', 'land', 'kick', 'drag', 'explosion']);
    // (what the beat stages itself is not doubled: its own hearts over a head, its own bites with their sounds)
    const own = (type: string, on: unknown) => (b.fx ?? []).some((g) => g.type === type && g.on === on);
    // the air of the scene as the game's particles (the petals of a wedding) is in every shot of it, round its hero
    const air = this.ambient?.fx && !b.bare ? [{ ...this.ambient.fx, on: b.on, t: 0, dur, key: 'air' }] : [];
    const fx = ([...(b.fx ?? []), ...air, ...auto.fx.filter((f) => !((f.type === 'hearts' || f.type === 'eat') && own(f.type, f.on)))] as Record<string, unknown>[])
      .map((f, i) => ({ ...(GROUNDED.has(f.type as string) && f.tex === undefined ? { tex: this.ground } : {}), ...f, seed: (this.shots.length + 1) * 131 + i }));
    for (const [u, name, gain, on, key] of auto.snd) { const file = key === 'eat' && own('eat', on) ? null : this.o.sound?.(name); if (file) this.cues.push({ t: r3(this.t + u), file, gain }); }
    const whole = { dur, at: this.at, actors, cam, ...(fx.length ? { fx } : {}), ...(props.length ? { props } : {}), ...(b.light ?? this.light ? { light: b.light ?? this.light } : {}), ...(b.beam ? { beam: b.beam } : {}) } as PlanShot;
    // a second angle inside the shot: the ones the beat names, or the stage's own where a shot with a line is long
    const pieces: PlanShot[] = [whole];
    let from = 0, lensNow = lens;
    for (const c of this.cutsOf(b, whole, spoken)) {
      const said = spoken.find((l) => l.t0 <= c.at + 0.12 && l.end > c.at + 0.12), on = c.on ?? (said && actors[said.who] ? said.who : b.on);
      let next = c.lens ?? NEXT[lensNow];
      // the share of faces holds here too: a second angle goes to a face only while the standard lets it
      if (this.o.rules && !c.lens && isFace(next) && (isFace(lensNow) || (this.faces + 1) / (this.shots.length + pieces.length + 1) > norm('faces').max - 0.03)) next = lensNow === 'medium' ? 'full' : 'medium';
      // (the pieces stand on the grid of frames, as every shot does)
      const cutAt = Math.round(c.at * GRID), was = Math.round(from * GRID);
      const [a, rest] = splitShot(pieces.pop()!, (cutAt - was) / GRID, this.lensCam(next, on, this.n++, { az: c.az, move: c.move, amount: c.amount, eye: c.eye, look: c.look, fov: c.fov, cam: c.cam }));
      pieces.push({ ...a, dur: (cutAt - was) / GRID }, { ...rest, dur: (count - cutAt) / GRID });
      if (!b.cut) this.notes.push(`план ${this.shots.length + pieces.length - 1}: длинный план с репликой разрезан на ${c.at.toFixed(2)} с вторым ракурсом ${next}`);
      if (isFace(next)) this.faces++;
      this.lastFace = isFace(next) ? { voiced: true } : null;
      from = c.at; lensNow = next;
    }
    this.shots.push(...pieces);
    for (const [u, file, gain] of b.snd ?? []) this.cues.push({ t: r3(this.t + u), file, gain: gain ?? -8 });
    for (const [u0, u1, text, color, back] of b.title ?? []) this.captions.push({ t0: r3(this.t + u0), t1: r3(this.t + u1), text, color: color ?? '#ffffff', ...(back ? { back } : {}) });
    // a badge does not outlive its shot, and the same badge over the next shot is one badge that stays (it does not
    // blink at the cut)
    for (const [u0, u1, text, sun] of b.badge ?? []) {
      const t0 = r3(this.t + u0), t1 = r3(this.t + Math.min(u1, dur));
      let last: Record<string, unknown> | undefined;
      for (const c of this.captions) if (c.icon === 'sun') last = c;
      if (last && last.text === text && t0 - (last.t1 as number) < 0.05) last.t1 = t1;
      else this.captions.push({ t0, t1, text, color: '#ffff55', at: 'top', icon: 'sun', sun: sun ?? 0.6 });
    }
    for (const [u0, u1, text, color] of b.tag ?? []) this.captions.push({ t0: r3(this.t + u0), t1: r3(this.t + u1), text, color: color ?? '#ffffff', at: 'top' });
    // what the beat leaves behind: where a walk ended and how it faced, the last pose and face
    for (const [name, acts] of Object.entries(b.acts ?? {})) {
      const a = this.actors.get(name);
      if (!a) continue;
      for (const x of [...acts].sort((p, q) => (p.t ?? 0) - (q.t ?? 0))) {
        const walk = x.walk as number[] | number[][] | undefined;
        if (walk) {
          const pts = (Array.isArray(walk[0]) ? walk : [walk]) as number[][], from = pts.length > 1 ? pts[pts.length - 2] : [a.place[0], a.place[1]], to = pts[pts.length - 1];
          a.place = [to[0], to[1], r3((Math.atan2(-(to[0] - from[0]), -(to[1] - from[1])) * 180) / Math.PI), a.place[3]];
        }
        if (typeof x.turn === 'number') a.place = [a.place[0], a.place[1], a.place[2] + x.turn, a.place[3]];
        if (Array.isArray(x.move)) a.place = [a.place[0] + (x.move[0] as number), a.place[1] + (x.move[1] as number), a.place[2] + ((x.move[2] as number) ?? 0), a.place[3]];
        if (typeof x.pose === 'string') a.pose = x.pose;
        if (typeof x.face === 'string') a.face = x.face;
      }
    }
    this.walked.clear();
    for (const [name, gait] of paceOn) this.walked.set(name, gait);
    this.frames += count;
    this.t = this.frames / GRID;
    return this;
  }

  /** The lens of a shot by its recipe: the rig round the hero, on the side the beat names or the recipe's own (mirrored
   *  every other shot, so two shots of one kind do not look the same), moving unless told to stand. */
  private lensCam(lens: Lens, on: string, k: number, o: { az?: number; move?: Move; amount?: number; eye?: number[]; look?: number[]; fov?: number; cam?: Record<string, unknown> }): Record<string, unknown> {
    const rec = lens === 'point' ? null : LENSES[lens];
    const flip = k % 2 ? -1 : 1, move = o.move ?? rec?.move ?? 'push';
    // (a lens at a face comes nearer only a little: the head already fills the frame, a long push takes the eyes out of it)
    const amount = lens === 'face' && move !== 'orbit' ? Math.min(norm('headroom').push, (o.amount ?? rec?.amount ?? 0.12) * (this.o.motion ?? 1)) : (o.amount ?? rec?.amount ?? 0.12) * (this.o.motion ?? 1);
    const swing = this.o.swing ? { orbit: this.o.swing * flip } : {};
    const motion = move === 'push' ? { push: amount, ...swing, ease: 'smooth' } : move === 'pull' ? { push: -amount, ...swing, ease: 'smooth' } : move === 'orbit' ? { orbit: amount * flip, push: 0.05 } : {};
    return rec
      ? { on, rig: rec.rig, auto: false, az: o.az ?? rec.az * flip, dist: rec.dist, ...(rec.aim !== undefined ? { aim: rec.aim } : {}), ...motion, ...(o.cam ?? {}) }
      : { on, eye: o.eye, look: o.look, fov: o.fov ?? 40, ...motion, ...(o.cam ?? {}) };
  }

  /** Where a shot is cut by a second angle: at the moments the beat names, or, for a shot with a line longer than the
   *  standard lets, at a word near each even share of it (the start of a next line first), never inside a flight and
   *  never leaving a piece too short to read. */
  private cutsOf(b: Beat, shot: PlanShot, spoken: readonly { t0: number; end: number; words: Word[] }[]): (Cut & { at: number })[] {
    if (b.cut === false) return [];
    const dur = shot.dur, least = norm('split').piece, grid = (x: number) => Math.round(x * GRID) / GRID;
    const named = b.cut ? (Array.isArray(b.cut) ? b.cut : [b.cut]) : null, limit = this.o.split ?? (this.o.rules ? norm('split').max : 0);
    const n = named ? named.length + 1 : limit > 0 && spoken.length && dur > limit + 1e-6 ? Math.ceil(dur / limit - 1e-6) : 1;
    // the moments a cut reads well: a breath before a word, best before the first word of a next line
    const words = spoken.flatMap((l, i) => l.words.map((w, j) => ({ t: l.t0 + w.t0 - 0.05, line: i > 0 && j === 0 }))).filter((w) => w.t > least && w.t < dur - least);
    const out: (Cut & { at: number })[] = [];
    let last = 0;
    for (let i = 1; i < n; i++) {
      const c = named?.[i - 1] ?? {}, target = c.at ?? (dur * i) / n;
      let at = c.at !== undefined ? grid(c.at) : NaN;
      if (c.at === undefined) {
        const fits = (t: number) => t - last >= least - 1e-6 && dur - t >= least - 1e-6 && !cutBreaks(shot, t);
        const near = words.map((w) => ({ t: grid(w.t), far: Math.abs(w.t - target) - (w.line ? 0.3 : 0) })).filter((w) => fits(w.t) && Math.abs(w.t - target) <= (dur / n) * 0.45).sort((p, q) => p.far - q.far)[0];
        at = near ? near.t : fits(grid(target)) ? grid(target) : NaN;
      }
      if (!(at > last + 1e-6 && at < dur - 1e-6)) continue;
      out.push({ ...c, at });
      last = at;
    }
    return out;
  }

  /** The plan for render-blocky, with the audio the caller gives (music, steps, sources) and its known gaps. */
  plan(audio: Record<string, unknown> = {}, accept: { gap: string; why: string }[] = []): Record<string, unknown> {
    const { cues = [], ...rest } = audio as { cues?: Record<string, unknown>[] };
    return {
      id: this.o.id, fps: this.o.fps ?? 30, width: this.o.width ?? 1920, height: this.o.height ?? 1080, cast: this.o.cast,
      speakers: Object.fromEntries(Object.entries(this.o.speakers ?? {}).map(([k, v]) => [k, { color: v.color }])),
      life: this.o.life ?? true, ...(this.o.steps ?? true ? { steps: true } : {}),
      shots: this.shots, lines: this.lines, captions: this.captions,
      audio: { ...rest, cues: [...cues, ...this.cues].sort((p, q) => (p.t as number) - (q.t as number)) },
      accept, _steps: this.stepOf, ...(this.notes.length ? { _notes: this.notes } : {}),
    };
  }
  get seconds(): number { return this.t; }
  get count(): number { return this.shots.length; }
}
