// Shots of a horizontal cartoon by recipes (ADR 0012, decision 31): a step of a script is a few beats, each a shot
// whose lens comes from a recipe and moves by default (a push, a turn round the hero, a run beside it), never from
// coordinates set by hand. The stage remembers where every actor stands, how it is posed and what it holds, so a beat
// names only what changes; a beat with a line lasts as long as the take of its voice. The result is the plan
// render-blocky draws. Pure: the takes are looked up through a function the caller gives.
import { createHash } from 'node:crypto';
import { norm } from './standard.ts';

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
  /** a line: who says what; `t` when in the beat (default 0.15) */
  say?: { who: string; text: string; t?: number };
  /** what the actors do in the beat: actions with times from its start */
  acts?: Record<string, Act[]>;
  /** a change of standing at the start of the beat (a new pose, a face, a place, what is held) */
  set?: Record<string, Partial<Standing>>;
  fx?: Record<string, unknown>[]; props?: Record<string, unknown>[]; light?: string;
  snd?: [number, string, number?][]; title?: [number, number, string, string?][];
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
}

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

export interface Take { file: string; seconds: number }
export interface StageOptions {
  id: string; fps?: number; width?: number; height?: number;
  cast: Record<string, unknown>; speakers?: Record<string, { color: string; voice?: string }>;
  /** the model and settings of the voices: with the voice of the speaker and the text they make the key of a take */
  voice?: { model: string; stability?: number; similarity?: number };
  /** the take of a key, when it is recorded */
  take?: (key: string) => Take | null;
  life?: boolean; steps?: boolean;
  /** how lively the lens is: every amount of motion (of a recipe or of a beat) times this (default 1) */
  motion?: number;
  /** degrees a lens that pushes or pulls also turns round what it looks at, to one side and the other by turns: the
   *  ground behind a hero slides, so a shot of a line does not stand (the measure of motion counts it) */
  swing?: number;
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
  private readonly cues: Record<string, unknown>[] = [];
  /** the lines whose takes are not recorded yet: for the file voice-lines.ts takes */
  readonly wanted: { id: string; voice: string; text: string; label: string }[] = [];
  private t = 0;
  private frames = 0;
  private n = 0;
  private stepOf: { id: string; t: number }[] = [];

  constructor(o: StageOptions) { this.o = o; }

  /** a new place: where it stands in the world, its light, who stands where (the stage is cleared) */
  scene(at: number[], who: Record<string, Standing>, light?: string): this {
    this.at = at; this.light = light; this.base = []; this.actors = new Map(Object.entries(who).map(([k, v]) => [k, { ...v }]));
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
    if (b.set) this.put(b.set);
    const hero = this.actors.get(b.on);
    if (!hero) throw new Error(`план ${this.shots.length + 1}: героя ${b.on} нет на сцене`);
    const k = this.n++;
    // the line and its take
    let lineDur = 0;
    if (b.say) {
      const sp = this.o.speakers?.[b.say.who], v = this.o.voice, t0 = b.say.t ?? 0.15;
      let take: Take | null = null;
      if (sp?.voice && v) {
        const key = takeKey(sp.voice, v.model, v.stability ?? 0.5, v.similarity ?? 0.75, b.say.text);
        take = this.o.take?.(key) ?? null;
        if (!take) this.wanted.push({ id: `${this.shots.length + 1}-${b.say.who}`, voice: sp.voice, text: b.say.text, label: b.say.who });
      }
      lineDur = t0 + (take?.seconds ?? Math.min(4.2, Math.max(1.0, 0.4 + 0.06 * b.say.text.length))) + 0.3;
      this.lines.push({ t: r3(this.t + t0), who: b.say.who, text: b.say.text, ...(take ? { voice: take.file } : {}) });
    }
    const rec = b.lens === 'point' ? null : LENSES[b.lens];
    // who walks or runs is never shot from straight above: a body seen on its head reads as lying on the ground
    // (the coordinator's note to the pilot). A high lens at an angle shows the same way and the legs with it
    const goes = Object.values(b.acts ?? {}).some((acts) => acts.some((x) => x.walk !== undefined || x.enter !== undefined));
    const steep = b.lens === 'top' || (b.lens === 'point' && !!b.eye && !!b.look && Math.atan2(b.eye[1] - b.look[1], Math.hypot(b.eye[0] - b.look[0], b.eye[2] - b.look[2])) > (norm('top walk').degrees * Math.PI) / 180);
    if (goes && steep) throw new Error(`план ${this.shots.length + 1}: идущих и бегущих строго сверху не снимаем (выглядят лежащими): возьми объектив high или точку под углом до ${norm('top walk').degrees} градусов`);
    // a length the beat names is rounded to the grid of frames; one taken from a line is rounded up (the take fits)
    const count = Math.max(1, b.dur !== undefined ? Math.round(b.dur * GRID) : Math.ceil(Math.max(lineDur, rec?.dur ?? 1.6) * GRID - 1e-6));
    const dur = count / GRID;
    // the lens: the recipe's rig round the hero, on the side the beat names or the recipe's own (mirrored every
    // other beat, so two shots of one kind do not look the same), moving unless told to stand
    const flip = k % 2 ? -1 : 1, move = b.move ?? rec?.move ?? 'push', amount = (b.amount ?? rec?.amount ?? 0.12) * (this.o.motion ?? 1);
    const swing = this.o.swing ? { orbit: this.o.swing * flip } : {};
    const motion = move === 'push' ? { push: amount, ...swing, ease: 'smooth' } : move === 'pull' ? { push: -amount, ...swing, ease: 'smooth' } : move === 'orbit' ? { orbit: amount * flip, push: 0.05 } : {};
    const cam = rec
      ? { on: b.on, rig: rec.rig, auto: false, az: b.az ?? rec.az * flip, dist: rec.dist, ...(rec.aim !== undefined ? { aim: rec.aim } : {}), ...motion, ...(b.cam ?? {}) }
      : { on: b.on, eye: b.eye, look: b.look, fov: b.fov ?? 40, ...motion, ...(b.cam ?? {}) };
    const names = b.cast ? [b.on, ...b.cast.filter((x) => x !== b.on)] : [...this.actors.keys()];
    const actors: Record<string, unknown> = {};
    for (const name of names) {
      const a = this.actors.get(name);
      if (!a) throw new Error(`план ${this.shots.length + 1}: актёра ${name} нет на сцене`);
      const acts = [...(b.acts?.[name] ?? [])].sort((p, q) => (p.t ?? 0) - (q.t ?? 0));
      actors[name] = { place: a.place[3] === undefined || a.place[3] === null ? a.place.slice(0, 3) : a.place, ...(a.pose ? { pose: a.pose } : {}), face: a.face ?? 'calm', ...(a.props?.length ? { props: a.props } : {}), ...(a.wear?.length ? { wear: a.wear } : {}), ...(a.life === false ? { life: false } : {}), ...(acts.length ? { act: acts } : {}) };
    }
    const props = [...(b.bare ? [] : this.base), ...(b.props ?? [])];
    this.shots.push({ dur, at: this.at, actors, cam, ...(b.fx ? { fx: b.fx } : {}), ...(props.length ? { props } : {}), ...(b.light ?? this.light ? { light: b.light ?? this.light } : {}) });
    for (const [u, file, gain] of b.snd ?? []) this.cues.push({ t: r3(this.t + u), file, gain: gain ?? -8 });
    for (const [u0, u1, text, color] of b.title ?? []) this.captions.push({ t0: r3(this.t + u0), t1: r3(this.t + u1), text, color: color ?? '#ffffff' });
    for (const [u0, u1, text, sun] of b.badge ?? []) this.captions.push({ t0: r3(this.t + u0), t1: r3(this.t + u1), text, color: '#ffe14d', at: 'top', icon: 'sun', sun: sun ?? 0.6 });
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
    this.frames += count;
    this.t = this.frames / GRID;
    return this;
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
      accept, _steps: this.stepOf,
    };
  }
  get seconds(): number { return this.t; }
  get count(): number { return this.shots.length; }
}
