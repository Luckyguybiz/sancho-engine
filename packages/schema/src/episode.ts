// Episode: the one document a video is made from (script, words with timings, cast, shots, audio, captions, look).
// Version 1 keeps the shot vocabulary of the old engine (tools/shots SHOTS.json) so every existing plan imports without
// loss; the shot rules (rules.json) turn a sparse shot into a full one, then resolve gives times in seconds.

/** One spoken word of the voice track, seconds from the start of the voice file. */
export interface Word {
  i: number;             // global index across the voice map lines
  word: string;
  start: number;
  end: number;
  line?: number;
}

/** A word reference inside a shot: absolute word index plus an optional shift in seconds. */
export interface WordRef { w: number; dt?: number }

export interface CastEntry {
  role?: string;          // library character id (warehouse role: max, dad, grandpa ...)
  outfit?: number | string;
  tag?: string | null;    // price tag text over the head
  tag_scale?: number;
  scale?: number;         // 6 or 10 giant, 0.15 tiny
  variant_of?: string;    // a scale variant stands for another actor (same role and tag)
  base?: string;
}

/** An action on a word inside a shot (pose, face, tag, step, turn, run cycle, jump, fall, growth). */
export interface ActSpec {
  w?: number; dt?: number; t?: number;
  pose?: string; face?: string; tag?: string;
  move?: Vec2Like; turn?: number; lift?: number; tip?: number | boolean;
  cycle?: string; cdur?: number;
  /** size on this word: factor on the cast scale, reached over dur (0.45 s) with a pop unless ease names another (ADR 0008) */
  grow?: number;
  /** a body action of the phrase on this word (shout ...) for ddur seconds, to the end of the shot by default; the word
   *  starts inside it are its beats (ADR 0008) */
  do?: string; ddur?: number;
  /** a snore of who lies on its back: the chest and the chin rise on the breath instead of going back (into the pillow) */
  lying?: boolean;
  /** the partner of a whisper (an actor of the shot) */
  to?: string;
  /** the eyes from this word on: closed or open (ADR 0008, eyes); a short blink on a word is `do: 'blink'` */
  eyes?: 'closed' | 'open';
  /** a hand that goes to a thing (ADR 0015): the point [x, y, z] in the studs of the scene the hand reaches for; the
   *  torso leans and the arm turns to it, `hand` names the arm (Right by default), `dur` is the whole way there and
   *  back (1 s), `hold` how long the hand stays on the point (0.2 s) */
  reach?: readonly [number, number, number] | number[]; hand?: 'Right' | 'Left'; hold?: number;
  /** a tool that digs (ADR 0016): the point [x, y, z] on the ground, in the studs of the scene, the blade goes into;
   *  the torso bows to it, the arm takes the tool round a stroke (down into the ground, a push, up and out to the side
   *  of its hand, back), `dur` is the whole dig, `every` one stroke (0.9 s), `hand` the arm (Right by default) */
  dig?: readonly [number, number, number] | number[]; every?: number;
  /** a dig: `squat` how low the body sits as it digs, a part of the leg's length (0.24 when not told; 0: it stands and
   *  bows); `heap` the point [x, y, z] the sand is thrown to (another heap): the body turns to it with the throw */
  squat?: number; heap?: readonly [number, number, number] | number[];
  dur?: number; ease?: 'out' | 'snap' | 'smooth' | 'linear' | string;
  [k: string]: unknown;
}
export type Vec2Like = readonly [number, number] | number[];

/** `hand: 'Both'`: a thing carried in two hands (a ball, a box) sits between the palms, upright as the body stands */
export interface PropSpec { kind: string; hand?: 'Right' | 'Left' | 'Both'; w0?: number; w1?: number; t0?: number; t1?: number; [k: string]: unknown }

export interface ActorInShot {
  place?: number[];       // [x, z, yaw, dy] inside the location
  grow?: number;          // size at the start of the shot: factor on the cast scale (ADR 0008)
  pose?: string;
  face?: string;
  /** the eyes at the start of the shot: closed (eyelids drawn over the eyes of the face) or open, the default (ADR 0008) */
  eyes?: 'closed' | 'open';
  act?: ActSpec[];
  props?: PropSpec[];
  /** the actors this one carries or holds in the shot (on its hands, its shoulder, in its backpack): their touch is
   *  staged, gate 4.6 lets the pair touch up to a contact depth (coordinator, 15 Nov) */
  holds?: string[];
  /** framed in part on purpose ('waist': from the waist down, 'legs': its legs and feet only, a giant around a tiny hero):
   *  its head gates (5.1 and the face) are silent (coordinator, 15 Nov) */
  framed?: 'waist' | 'legs';
  [k: string]: unknown;
}

export interface FxSpec { type: string; on?: string; w?: number; dt?: number; t?: number; hand?: string; [k: string]: unknown }

/** Camera of a shot: a rig framed on an actor (or a fixed eye and look) plus moves. Fields as in SHOTS.json. */
export interface CamSpec {
  rig?: string; on: string; over?: string; az?: number; dist?: number; up?: number; aim?: number; fov?: number;
  eye?: number[]; look?: number[]; toward?: unknown;
  move?: string; amt?: number; push?: number; orbit?: number; pan?: number; sweep?: number; rise?: number; tilt?: number; zoom?: number;
  punch?: number; punch_w?: number; punch_t?: number; punch_cut?: boolean; punch_az?: number; punch_dx?: number;
  shake?: number; shake_w?: number; shake_dt?: number; shake_t?: number;
  whip_deg?: number; whip_dur?: number; whip_dir?: string;
  rig_locked?: boolean; az_free?: boolean;
  /** the plan's partner on the key word (a hero: its face and action are judged) */
  with?: string | string[];
  /** a scale reference (a person of ordinary size a giant or a tiny one is read against): not a hero; judged by 4.5 only
   *  (its figure seen, its feet on the ground in the picture, the captions over at most a third of it) */
  scale_ref?: string | string[];
  [k: string]: unknown;
}

export interface ShotSpec {
  w: number;              // first word of the shot (global index)
  check?: string;         // that word, for a sanity check
  at: number[];           // [x, ground y, z, yaw] of the location
  key?: number;           // key word index (else chosen by the rules)
  emo?: string;           // emotion of the key word (else by the rules)
  actors: Record<string, ActorInShot>;
  fx?: FxSpec[];
  cam: CamSpec;
  hero?: boolean; establish?: boolean; scale?: string | false; warehouse?: boolean;
  in_frame?: string[];    // the actors the script's phrase names on screen (written by the autoplan; gate 2.1)
  [k: string]: unknown;
}

export interface EpisodeAudio { voice?: string; voiceMap?: string; sfxCues?: string; music?: string }

export interface Episode {
  schema: 'sancho-episode/1';
  id: string;             // episode/plan, e.g. price-argon-009/probe-15s
  title?: string;
  fps: number;
  start: number;          // clip start in the voice track, seconds
  end: number;            // clip end
  lead: number;           // a shot starts this much before its first word
  accent?: string;        // regex alternation of accent words
  light?: string | null;
  warehouse?: boolean;
  whLight?: string;
  lut?: string;
  grade?: Record<string, unknown> | null;
  hide: string[];
  audio: EpisodeAudio;
  words: Word[];
  cast: Record<string, CastEntry>;
  shots: ShotSpec[];
  rules?: boolean;        // false: use the shots as written
  hookCheck?: boolean;    // false: no hook check (zone test plans)
  source?: { format: 'shots-json'; path?: string };
}

/** A shot after the rules and resolve: times in seconds from the clip start, every inner time relative to the shot. */
export interface ResolvedShot extends ShotSpec {
  t0: number;
  t1: number;
  _flash?: boolean;
  scale_shot?: boolean;
  n?: number;             // the plan's shot number (set by the camera solver; a split shot keeps it in both parts)
  part?: 'a' | 'b';       // a part of a split shot: a establishing, b medium
}

export interface Resolved {
  shots: ResolvedShot[];
  notes: string[];        // what the rules added per shot (for the plan table)
  errors: string[];       // plan errors (words, hook, crowd, unknown actors, camera)
}
