// The contract of staging by recipes (docs/STAGING_RECIPES.md, docs/adr/0012-staging-recipes.md): the director writes an
// intent per phrase (place, recipe, roles, action), a recipe places the roles and the camera relative to the hero in the
// hero's heights, a scene spot of the place gives the ground and the background. Out comes an ordinary plan shot (eye,
// look, fov and the actors' place), so `sancho build` reads it as it reads the director's plan.

/** the hero's height on the screen is the unit of a recipe: H = HERO_UNIT studs times the hero's scale at its largest
 *  size in the shot (a rig of scale 1 is about five studs from the feet to the top of the head) */
export const HERO_UNIT = 5;

export type Pace = 'event' | 'calm';
export type Surface = 'ground' | 'hero' | 'shoulder';

/** what happens on the key word: a body action of the core (ADR 0008) or a pose, a face, a growth */
export interface IntentAction {
  /** the key word (global index); by default the first accent word of the phrase, else its longest word */
  key?: number;
  /** shout, snore, whisper, knocked (the core's body actions), grow (from `from` to the full size on the key word), enter */
  do?: 'shout' | 'snore' | 'whisper' | 'knocked' | 'grow' | 'enter';
  /** the hero's pose and face on the key word (library names) */
  pose?: string;
  face?: string;
  /** the partner's pose on the key word */
  partnerPose?: string;
  /** grow: the size at the start of the shot and on the key word, shares of the cast's scale (by default 0.4 and 1); the
   *  camera frames the full size */
  from?: number;
  to?: number;
  /** one effect on the key word: dust, poof, flash, sparkles, fire, cash */
  fx?: string;
}

/** the intent of one shot: from its first word to the first word of the next intent */
export interface PhraseIntent {
  /** the global index of the shot's first word */
  w: number;
  /** the place (a zone of the library: city, yard, classroom, kitchen) */
  place: string;
  recipe: string;
  /** actors of the cast: the hero the camera is built on; partner beside it; ref, the scale reference; thing, a prop in
   *  the hero's hand (a prop kind) or a model of the map that must be seen (cam.things) */
  roles: { hero: string; partner?: string; ref?: string; thing?: string };
  action?: IntentAction | IntentAction['do'];
  /** the hero's pose at the start of the shot when it is not the recipe's (lying_back for a sleeper in a wide shot) */
  pose?: string;
  emotion?: string;
  pace?: Pace;
  /** a word for the reader of the plan (goes to _note) */
  note?: string;
}

export interface Intent {
  /** the episode: "<scripts folder>/<slug>" */
  episode: string;
  /** the plan variant the cast, the voice and the look are taken from (its shots are not) */
  base: string;
  /** the plan variant written (engine/plan-<variant>.json) */
  variant: string;
  phrases: PhraseIntent[];
}

/** a role of a recipe: where it stands relative to the hero, in the hero's frame (fw along the hero's face, rt to its
 *  right) and in heights (of the hero, or its own with unit self) */
export interface RoleSlot {
  at: [fw: number, rt: number];
  unit?: 'hero' | 'self';
  surface: Surface;
  /** its yaw relative to the hero's (degrees, mirrored with the side), or toward the hero or the camera */
  yaw: number | 'to_hero' | 'to_camera';
  pose: string;
  /** its pose and face on the key word (the word after it with `late`) */
  keyPose?: string;
  keyFace?: string;
  keyDo?: 'knocked' | 'whisper';
  late?: boolean;
  /** it must be in the frame (in_frame) */
  must: boolean;
}

/** the camera relative to the hero: dist and height in hero heights from its feet (height has a floor in studs: the lens
 *  never goes under ground), side in degrees from its face (positive to its right, mirrored by the side of the spot),
 *  where it looks in the hero's frame, the lens */
export interface CameraSlot {
  dist: number;
  height: number;
  minHeight: number;
  side: number;
  look: [fw: number, rt: number, up: number];
  fov: number;
}

export interface Recipe {
  id: string;
  title: string;
  /** the family (scale, people, group, lying): the search falls back to a neighbour of the family */
  family: 'scale' | 'people' | 'group' | 'lying';
  neighbours: string[];
  /** where the numbers come from (accepted shots of the director, the Gneef analysis) */
  source: string;
  hero: { pose: string; keyPose?: string; keyFace?: string; keyDo?: 'shout' | 'snore' | 'knocked'; neck?: [number, number, number]; lying?: boolean };
  partner?: RoleSlot;
  ref?: RoleSlot;
  camera: CameraSlot;
  /** the camera's motion over the shot (cam fields of the plan: push, rise, orbit, shake on the key word) */
  move?: { push?: number; rise?: number; orbit?: number; shake?: number };
  /** a hero that must be of this size (scale times grow): giant at least 2, tiny at most 0.4 */
  size?: 'giant' | 'tiny' | 'normal';
  /** the spot the recipe needs: open ground, or a surface (a desk, a counter) for the hero */
  spot: 'ground' | 'surface';
  /** flags of the plan shot */
  establish?: boolean;
  scaleShot?: boolean;
  /** an effect on the key word, by default */
  fx?: string;
  pace: Pace;
  /** the head of the hero as a share of the frame height the camera dollies to (people recipes); absent: the camera only
   *  turns to bring the heads into the safe zone, its distance is the recipe's (scale recipes) */
  headTarget?: number;
  wish: { size: 'close' | 'medium' | 'wide'; angle: 'low' | 'eye' | 'high' };
}

/** a scene spot of a place, in the zone's frame (x right, z, dy above the zone's floor), found once from the geometry of
 *  the library; rays are the free distance (studs, null: nothing within reach) in 16 directions of yaw (i times 22.5
 *  degrees, yaw 0 looks along -z) at the heights above the spot */
export interface Spot {
  id: string;
  kind: 'ground' | 'surface';
  x: number;
  z: number;
  /** the height of the spot above the zone's floor: the ground, or the top of the surface */
  dy: number;
  /** for a surface, the ground beside it */
  ground: number;
  /** free radius around the spot (studs, up to the reach of the search) */
  free: number;
  /** free height over the spot (studs, null: open sky) */
  ceiling: number | null;
  heights: number[];
  rays: (number | null)[][];
  /** models of the map that serve as a scale reference near the spot (the bus): name, distance and yaw toward it */
  refs: { name: string; dist: number; yaw: number }[];
}

export interface PlaceSpots { zone: string; origin: [number, number, number]; floor: number; spots: Spot[] }
export interface SpotsFile { _doc: string; library: { world: string; worldSha256: string; zonesSha256: string }; made: { by: string; reach: number }; places: Record<string, PlaceSpots> }

/** one try of the search: a recipe on a spot with a side and the direction the camera looks from */
export interface StagingChoice { recipe: string; spot: string; side: 1 | -1; dir: number; score: number }
