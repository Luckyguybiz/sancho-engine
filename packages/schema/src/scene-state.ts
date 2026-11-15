// SceneState: one frame of an episode as evaluate(episode, t) returns it. Enough to draw the frame and to run frame gates.
// From the render session's proposal (packages/assets/src/contract.ts, docs/adr/0001-scene-state.md), unchanged.
import type { CFrame, Vec3, RGB } from './geometry.ts';
import type { PartRecord } from './records.ts';

export type R6Part = 'Head' | 'Torso' | 'Left Arm' | 'Right Arm' | 'Left Leg' | 'Right Leg';
export type R6Joint = 'Root' | 'Neck' | 'Left Shoulder' | 'Right Shoulder' | 'Left Hip' | 'Right Hip';
export const R6_PARTS: readonly R6Part[] = ['Head', 'Torso', 'Left Arm', 'Right Arm', 'Left Leg', 'Right Leg'];
export const R6_JOINTS: readonly R6Joint[] = ['Root', 'Neck', 'Left Shoulder', 'Right Shoulder', 'Left Hip', 'Right Hip'];

/** One frame of the episode as evaluate(episode, t) returns it: enough to draw the frame and to run frame gates. */
export interface SceneState {
  version: 1;
  t: number;              // seconds from the start of the episode
  frame: number;          // frame index at `fps`
  fps: number;
  shot: string;           // shot id
  zone: string;           // library zone id, e.g. "hub-v003/city"
  camera: CameraState;
  actors: ActorState[];
  props: PropState[];
  labels: LabelState[];
  fx: FxState[];
  light: LightState;
}

/** Camera of the delivered (portrait) frame. cf follows Roblox: LookVector = -Z, up = +Y of the CFrame. */
export interface CameraState {
  cf: CFrame;
  fovY: number;           // vertical field of view of the delivered frame, degrees
  target?: Vec3;          // the point the camera aims at (Studio sets Camera.Focus there)
  near?: number;
  far?: number;
}

export interface ActorState {
  id: string;             // actor id inside the episode
  character: string;      // library character id
  outfit: string;         // outfit id inside the character asset
  root: CFrame;           // world CFrame of HumanoidRootPart
  scale: number;          // uniform rig scale: 1 normal, 6 giant, 0.15 tiny
  joints: Partial<Record<R6Joint, CFrame>>; // Motor6D.Transform per joint; missing means rest pose
  parts?: Partial<Record<R6Part | 'Torso', CFrame>>; // world CFrames of the body parts (engine output; Studio bakes and gates use them)
  face: string;           // emotion name (fear, horror, anger, cry, joy, smirk, confusion, pride, calm) or face asset id
  /** how far the eyelids are down over the eyes of the face: 0 or absent open, 1 closed, between them a blink on its way
   *  (ADR 0008). The renderer draws the lids in the skin colour with a lash line; a face without a pair of eyes is a gap. */
  eyes?: number;
  visible: boolean;
  opacity?: number;       // 1 by default
}

export interface PropState {
  id: string;
  asset: string;          // library prop id, or "part" for a plain part described by `part`
  cf: CFrame;
  scale?: number;
  part?: PartRecord;      // inline geometry for simple props (a bill, a box)
  attachTo?: { actor: string; part: R6Part; grip: CFrame }; // when held: cf is ignored, grip is relative to the part
  visible: boolean;
}

export interface LabelState {
  id: string;
  text: string;
  cf: CFrame;             // centre of the sign, front face looks along -Z
  size: Vec3;             // studs: width, height, depth of the board
  style: LabelStyle;
  faces: ('Front' | 'Back')[];
  visible: boolean;
}

export interface LabelStyle {
  font: string;           // Roblox font name, e.g. GothamBlack
  fg: RGB;
  bg: RGB;
  stroke?: { px: number; color: RGB };
  pixelsPerStud: number;
  lit: boolean;           // false: SurfaceGui LightInfluence 0, drawn unlit
}

export type FxKind = 'fire' | 'smoke' | 'flash' | 'money' | 'sparks' | 'confetti' | 'shockwave';

export interface FxState {
  id: string;
  kind: FxKind;
  cf: CFrame;             // emitter
  age: number;            // seconds since the effect started
  seed: number;
  params: Record<string, number>;
  instances?: PartRecord[]; // baked particles (from a Studio dump); when present they are drawn as is
}

export interface LightState {
  preset: string;          // e.g. "hub-day"
  sunDirection: Vec3;      // towards the sun
  brightness: number;      // Lighting.Brightness
  ambient: RGB;
  outdoorAmbient: RGB;
  exposure: number;        // Lighting.ExposureCompensation
  envDiffuse: number;      // EnvironmentDiffuseScale
  envSpecular: number;     // EnvironmentSpecularScale
  shadowSoftness: number;
  clockTime: number;
  sky?: SkyState;
  atmosphere?: { density: number; offset: number; color: RGB; decay: RGB; glare: number; haze: number };
  bloom?: { intensity: number; size: number; threshold: number };
  colorCorrection: { brightness: number; contrast: number; saturation: number; tint: RGB }[];
  flash?: number;          // 0..1 white flash overlay (WH_Flash)
  lut?: string;            // library LUT id; applied by the finish stage, not here
}

export interface SkyState {
  bk: string; dn: string; ft: string; lf: string; rt: string; up: string; // image asset ids
  sun?: string;
}
