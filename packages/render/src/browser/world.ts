// The scene builder: zone parts (instanced by shape and material), characters, labels, props, effects, Roblox-like
// lighting and post (bloom, ColorCorrection). Same code runs headless for final frames and in the app for live preview.
// One World renders one SceneState at a time; nothing here reads the clock or random state.

import * as THREE from 'three/webgpu';
import { Fn, abs, acos, asin, attribute, cameraPosition, clamp, dot, float, instancedBufferAttribute, mix, mrt, normalView, normalWorld, output, pass, positionViewDirection, positionWorld, pow, renderOutput, screenUV, select, smoothstep, sRGBTransferOETF, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { mul as mulCF, toMatrix, type CFrame } from '@sancho/assets/cframe';
import type { CharacterAsset, DecalRecord, FaceName, LabelState, LightState, PartRecord, SceneState, ZoneChunk } from '@sancho/assets/contract';
import { CharacterView } from './character.ts';
import { PlayerView, isPlayerAsset } from './player.ts';
import * as G from './geometry.ts';
import { drawLabel, labelTexture } from './label.ts';
import { Library } from './library.ts';
import { look, makeMaterial, softCover } from './materials.ts';
import { hiddenPrefixes, isHiddenPath } from './hidden.ts';
import { groundBoxes, standsOnNothing, type GroundBox } from '@sancho/assets/ground';
import { gameLook, gameSky, levelsAt, lightmapAt, type GameLook, type GameMoment, type GameSky } from '@sancho/assets/blocky-light';
import { GAME_FAR, GameLight, SPOT, entityMaterial, gameDome, spotMesh, type LightUniform } from './game-light.ts';

/** Look constants that bring three.js lighting to Roblox Future lighting; fitted against Studio frames. */
/** the pictures of the signs over a head: drawn over everything (no depth test) */
const SIGN_IMAGES = /^blocky\/(emote\/|particle\/(heart|note|angry|glint|critical_hit)$)/;
/** an emote's bubble over the other signs (stars of joy do not cover its picture) */
const signOrder = (image: string) => (image.startsWith('blocky/emote/') ? 30 : 20);

export interface Tune {
  sun: number;          // directional light at Lighting.Brightness 3
  hemi: number;         // sky (OutdoorAmbient) and ground hemisphere fill
  ambient: number;      // flat fill with Lighting.Ambient
  env: number;          // skybox as image-based light, times EnvironmentDiffuseScale
  bg: number;           // skybox brightness behind the scene
  exposure: number;     // multiplies 2^ExposureCompensation
  toneMapping: 'roblox' | 'aces' | 'agx' | 'neutral' | 'reinhard' | 'none';
  bloomScale: number;
  fog: number;          // exponential fog density per stud at Atmosphere.Density 0.3
  shadowRadius: number; // shadow area half size around the camera focus, studs
  shadowMap: number;
  /** how far behind a surface its own shadow starts, studs along the light (unset: the engine's depth bias of -0.0004
   *  of the shadow camera's range, 0.36 studs, under which a hero's shadow stood off its soles) */
  shadowBias?: number;
  /** how far a surface is pushed out along its normal before it is looked up in the shadow map, studs (unset: 0.04) */
  shadowNormalBias?: number;
  samples: number;      // MSAA samples of the scene pass (1: none; MSAA resolve under GPU load differed by a level at edges, B10)
  /** antialiasing of the finished frame: fxaa (a pure shader on the graded picture, same bytes every run) or none */
  aa: 'fxaa' | 'none';
  /** depth of field (0 off): the size of the blur of what is far from the focus, as the reference cartoons made from
   *  skins blur the background of a close shot. The focus is the hero nearest the middle of the frame (focusOn) */
  dof?: number;
  /** Neon: its sRGB colour times this, clipped, drawn finished (Studio: (255, 250, 225) comes out (254, 254, 244)) */
  neon: number;
  ccOrder: 'tint-first' | 'tint-last';
  maxLights: number;    // nearest place lights drawn per frame
  materialDetail: number; // strength of the captured material colour maps (0 off, 1 full)
  materialTile: number;   // tile size multiplier over the captured 16 studs
  debug: '' | 'skymask'; // calibration views
  localLight: number;   // PointLight/SpotLight/SurfaceLight brightness scale
  /** Inside a room of the warehouse (a zone whose light ends with '+warm-interior') the open sky reaches weakly, as in
   *  Studio, where sky light is occluded indoors: factors on the sky's image light, the sky hemisphere, the even fill
   *  and the room's own lamps. */
  interiorEnv: number; interiorHemi: number; interiorAmbient: number; interiorLocal: number;
  /** How a world of blocks is lit (ADR 0012, decision 47): 'cinema' the sun with its shadow map, the sky's hemisphere,
   *  the lamps of the place and the grade of the light; 'game' the game's own light (faces by their way, smooth
   *  lighting of corners, levels of sky and block light through the light map of the time of day, heroes in the light
   *  where they stand, a round spot under them, the game's sky). 'game' needs a library that baked its light. */
  lighting: 'cinema' | 'game';
  /** in the game's light: how much of the grade of the light preset is kept (0 none, the game's own picture; 1 all).
   *  The film's value: a light that names its own (`game.grade` of a preset: a sunset 2) wins in its shots. 0.5: the
   *  owner's probe of 21 Nov (light-three-ways) */
  gameGrade: number;
  /** in the game's light: the game's brightness setting (0 its 'Moody', 0.5 its default, 1 its 'Bright'): how far
   *  the dark is lifted. 1: a room lit by two lanterns read muddy at 0.5 on the probe of 21 Nov (prep/light-before-after) */
  gameBrightness: number;
  /** Engine v2 shader extensions (all 0/unset in v1 so existing episodes stay byte-identical):
   *  aoBoost: strengthens baked corner AO on indirect light (0 off, ~2.2 Blender/Cycles corner contact occlusion);
   *  blockRoughness / floorRoughness: glossy specular sheen on tiled prison floors & blocks (unset = matte 0.98);
   *  playerRoughness / rimLight: soft studio shading & gentle Fresnel rim highlight on heroes;
   *  bloomBase / bloomThreshold / bloomRadius: soft halation on bright windows, lamps, lasers, doorways;
   *  vignette / chroma: subtle cinema lens edge darkening & gentle radial chromatic aberration. */
  aoBoost?: number;
  blockRoughness?: number;
  floorRoughness?: number;
  floorSheen?: number;
  playerRoughness?: number;
  rimLight?: number;
  bloomBase?: number;
  bloomThreshold?: number;
  bloomRadius?: number;
  vignette?: number;
  chroma?: number;
}

/** Switchable Engine Style Presets: v1 (classic Takuto / Mine-imator) vs v2 (Blender / Ligabka cinema shaders). */
export const ENGINE_PRESETS: Record<'v1' | 'v2', Partial<Tune>> = {
  v1: {
    toneMapping: 'none', exposure: 1, sun: 3.0, ambient: 1.0, hemi: 0.85, shadowBias: 0.04, shadowNormalBias: 0.03,
    dof: 2, bloomScale: 0, bloomBase: 0, aoBoost: 0, blockRoughness: 0.98, floorRoughness: 0.98, floorSheen: 0,
    playerRoughness: 0.95, rimLight: 0, vignette: 0, chroma: 0,
  },
  v2: {
    toneMapping: 'agx', exposure: 1.24, sun: 2.85, ambient: 1.22, hemi: 0.98, shadowBias: 0.04, shadowNormalBias: 0.03,
    dof: 3.2, bloomScale: 0.70, bloomBase: 0.28, bloomThreshold: 0.78, bloomRadius: 0.66,
    aoBoost: 2.5, blockRoughness: 0.50, floorRoughness: 0.20, floorSheen: 0.22,
    playerRoughness: 0.70, rimLight: 0.18, vignette: 0.22, chroma: 0.0020,
  },
};

/** Calibrated on hook-v18 (hub-v003 city, day) against Studio captures of the same states: start from the WebGL2 proof
 *  of sancho-engine-app, then coordinate descent on mean SSIM (packages/render/src/node/calibrate.ts). */
export const DEFAULT_TUNE: Tune = {
  sun: 1.55, hemi: 1.3, ambient: 0.7, env: 0.6, bg: 0.62, exposure: 2, toneMapping: 'neutral', bloomScale: 0.6, fog: 0.0022,
  // 8 nearest place lights and a 2048 shadow map: the classroom of granny-loud took 525 ms of GPU a frame with 16 and
  // 4096, 254 ms with these and the same picture (SSIM 1.000); the city did not change (70 ms)
  shadowRadius: 60, shadowMap: 2048, samples: 1, aa: 'fxaa', neon: 1.08, ccOrder: 'tint-first', maxLights: 8, localLight: 2, materialDetail: 1, materialTile: 1, debug: '',
  // rooms (probe on mom-shrinks 19, 25, 28, 41 and granny-loud 7, 10, 15 Nov): less open sky, more warm fill and lamps
  interiorEnv: 0.45, interiorHemi: 0.8, interiorAmbient: 2.0, interiorLocal: 1.6,
  lighting: 'cinema', gameGrade: 0.5, gameBrightness: 1,
};

const SRGB = THREE.SRGBColorSpace;
const FACE_NORMAL: Record<FaceName, [number, number, number]> = {
  Front: [0, 0, -1], Back: [0, 0, 1], Right: [1, 0, 0], Left: [-1, 0, 0], Top: [0, 1, 0], Bottom: [0, -1, 0],
};

/** library.json: where the zone index and the place lighting of the library are, and the look of a library that is not
 *  a Roblox place (a world of blocks, ADR 0012): its pictures sampled as pixel art, its own look constants. */
export interface LibraryIndex { zoneIndex?: string; lighting?: string; look?: { pixel?: boolean; tune?: Partial<Tune> } }

/** What the scene draws an actor with: the R6 character or the blocky player. */
type ActorView = CharacterView | PlayerView;
export interface ZoneIndexEntry { id: string; chunk: string; center: number[]; bounds: ZoneChunk['bounds']; parts: number; kind?: string; light?: string }
export interface ZoneLight { kind: 'point' | 'spot' | 'surface'; cf: number[]; size: number[]; face?: FaceName; color: number[]; brightness: number; range: number; angle?: number; shadows: boolean; path: string }

/** missing: what this frame should show and the library lacks (requirement 4.2), one key each: "mesh <id>", "image <id>",
 *  "union <path>" (a CSG union drawn as its box), "face <character>/<emotion>", "zone <id>", ... A final render stops on
 *  any of them; a preview draws them (yellow boxes for meshes) and marks the frame. */
export interface FrameResult { pixels: Uint8Array; width: number; height: number; gpuMs: number; missing: string[] }

export class World {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 9 / 16, 0.1, 6000);
  readonly lib: Library;
  readonly width: number;
  readonly height: number;
  tune: Tune;
  private sun = new THREE.DirectionalLight(0xffffff, 1);
  /** a beam of sun through a window (ADR 0012, decision 51): one spot with its own shadow map, seen only in a state
   *  whose light names it (an unseen light is not in the scene's lighting: a frame without a beam is the frame it was) */
  private beam = new THREE.SpotLight(0xffffff, 0, 0, 0.2, 0.5, 0);
  private ambient = new THREE.AmbientLight(0xffffff, 1);
  private hemi = new THREE.HemisphereLight(0xbfd8ff, 0x8a7f70, 1);
  private zoneGroup = new THREE.Group();
  private dynamicGroup = new THREE.Group();
  private actors = new Map<string, ActorView>();
  private characters = new Map<string, CharacterAsset>();
  private labels = new Map<string, { mesh: THREE.Mesh; key: string }>();
  private pipeline!: THREE.RenderPipeline;
  private target!: THREE.RenderTarget;
  private u = {
    tint: uniform(new THREE.Color(1, 1, 1)), brightness: uniform(0), contrast: uniform(0), saturation: uniform(0), flash: uniform(0), exposure: uniform(0.725),
    // depth of field: the distance in focus, how far from it a thing is still sharp, the size of the blur (studs)
    focus: uniform(10), focal: uniform(6), bokeh: uniform(0),
    // Engine v2 live shader uniforms (all neutral in v1 so existing episodes stay byte-identical)
    aoBoost: uniform(0), blockRoughness: uniform(0.98), floorRoughness: uniform(0.98), floorSheen: uniform(0),
    playerRoughness: uniform(0.95), rimLight: uniform(0), vignette: uniform(0), chroma: uniform(0),
  };
  private bloomNode: ReturnType<typeof bloom> | null = null;
  private chunks = new Map<string, { group: THREE.Group; bounds: ZoneChunk['bounds']; lights: ZoneLight[]; gaps: string[]; ground: GroundBox[]; levels?: { v: LightVolumeJson; bytes: Uint8Array } }>();
  /** the game's own light (tune lighting 'game'), decided with the library's look before its first mesh */
  private game: GameLight | null = null;
  private gameSkyNow: GameSky | null = null;
  private gameLookNow: GameLook = { grade: 0, brightness: 1 };
  private gameDisc: { sun: THREE.Texture | null; moon: THREE.Texture | null } = { sun: null, moon: null };
  /** the light where each actor stands (by its view's key) */
  private actorLight = new Map<string, LightUniform>();
  /** the round spots under bodies and large things, reused frame to frame */
  private spots: ReturnType<typeof spotMesh>[] = [];
  private libraryGaps = new Set<string>();
  private frameGaps: string[] = [];
  private skyGaps: string[] = [];
  /** preview: draw what is missing as a stand-in and mark the frame; otherwise the caller stops on FrameResult.missing */
  readonly preview: boolean;
  private activeChunks: string[] = [];
  private index: LibraryIndex | null = null;
  private zoneIndex: ZoneIndexEntry[] = [];
  private placeLight: LightState | null = null;
  private localLights = new THREE.Group();
  private lightsKey = '';
  private skyKey = '';
  private envDiffuse = 0.5;
  private pipelineKey = '';
  /** a pipeline with the depth of field that has not drawn yet */
  private dofFresh = false;
  private hidden: string[] = [];
  private usesPlaceLight = false;
  private envScale = 1;
  private localScale = 1;
  /** look constants the caller asked for: they win over the library's own (library.json look.tune) */
  private readonly askedTune: Partial<Tune>;

  /** Whether the camera stands inside a warehouse interior zone (its light ends with '+warm-interior'). */
  private interiorAtCamera(): boolean {
    const p = this.camera.position;
    return this.zoneIndex.some((z) => (z.light ?? '').split('+').includes('warm-interior')
      && p.x >= z.bounds.min[0] && p.x <= z.bounds.max[0] && p.z >= z.bounds.min[2] && p.z <= z.bounds.max[2] && p.y <= z.bounds.max[1] + 2);
  }

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: { width: number; height: number; library: string; tune?: Partial<Tune>; hide?: readonly string[]; preview?: boolean }) {
    this.width = opts.width; this.height = opts.height;
    this.preview = !!opts.preview;
    this.askedTune = opts.tune ?? {};
    this.tune = { ...DEFAULT_TUNE, ...this.askedTune };
    this.syncStyleUniforms();
    this.setHidden(opts.hide ?? []);
    this.lib = new Library(opts.library);
    this.renderer = new THREE.WebGPURenderer({ canvas: canvas as HTMLCanvasElement, antialias: false, alpha: false });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(opts.width, opts.height, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera.aspect = opts.width / opts.height;
    this.scene.add(this.zoneGroup, this.dynamicGroup, this.sun, this.sun.target, this.ambient, this.hemi, this.localLights, this.beam, this.beam.target);
    this.sun.castShadow = true;
    this.beam.visible = false;
    this.beam.castShadow = true;
  }

  async init(): Promise<void> {
    await this.renderer.init();
    this.target = new THREE.RenderTarget(this.width, this.height, { type: THREE.UnsignedByteType, depthBuffer: false });
    this.buildPipeline();
  }

  private buildPipeline(): void {
    const t = this.tune;
    const scenePass = pass(this.scene, this.camera, { samples: t.samples });
    // second target: unlit surfaces (SurfaceGui with LightInfluence 0) keep their own colour, past exposure and tone mapping
    // third target: finished pixels (the measured sky) that skip tone mapping and the grade
    // 'final' blends by each material: opaque ones overwrite it, effects lay their colour over it (finalModes)
    const targets = mrt({ output, unlit: vec4(0), final: vec4(0) });
    targets.setBlendMode('final', new THREE.BlendMode(THREE.MaterialBlending));
    scenePass.setMRT(targets);
    const color = scenePass.getTextureNode('output');
    const unlit = scenePass.getTextureNode('unlit');
    const fin = scenePass.getTextureNode('final') as unknown as ReturnType<typeof vec4>;
    // Engine v2: subtle radial chromatic aberration on scene pass when tune.chroma > 0 (skipped in v1)
    let colorIn: typeof color = color;
    if (t.chroma && t.chroma > 0) {
      const dUv = screenUV.sub(vec2(0.5, 0.5));
      const shift = dUv.mul(dUv.length()).mul(this.u.chroma);
      const caR = (color.sample(screenUV.add(shift)) as unknown as ReturnType<typeof vec4>).r;
      const caB = (color.sample(screenUV.sub(shift)) as unknown as ReturnType<typeof vec4>).b;
      colorIn = vec4(caR, (color as unknown as ReturnType<typeof vec4>).g, caB, (color as unknown as ReturnType<typeof vec4>).a) as unknown as typeof color;
    }
    this.bloomNode = bloom(colorIn, 0, 0, 1);
    const lit = colorIn.add(this.bloomNode);
    // depth of field over the lit picture (before the tone curve, as a lens does it), when the look asks for it
    const hdr = t.dof ? dof(lit, scenePass.getViewZNode(), this.u.focus, this.u.focal, this.u.bokeh) : lit;
    const tm: Record<Exclude<Tune['toneMapping'], 'roblox'>, THREE.ToneMapping> = {
      aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping, reinhard: THREE.ReinhardToneMapping, none: THREE.NoToneMapping,
    };
    let display;
    if (t.toneMapping === 'roblox') {
      // Roblox Studio's own curve, measured with a grey ramp on an unlit SurfaceGui: Narkowicz ACES of
      // 0.725 * 2^ExposureCompensation * colour, then sRGB (0.76 levels rms over 40 steps)
      this.renderer.toneMapping = THREE.NoToneMapping;
      type V3n = ReturnType<typeof vec3>;
      const x = (hdr as unknown as ReturnType<typeof vec4>).rgb.mul(this.u.exposure) as unknown as V3n;
      const aces = x.mul(x.mul(2.51).add(0.03)).div(x.mul(x.mul(2.43).add(0.59)).add(0.14));
      display = vec4(sRGBTransferOETF(clamp(aces, float(0), float(1)) as unknown as V3n) as unknown as V3n, 1);
    } else {
      this.renderer.toneMapping = tm[t.toneMapping];
      display = renderOutput(hdr, tm[t.toneMapping], SRGB);
    }
    const u = this.u;
    const tintLast = t.ccOrder === 'tint-last';
    type V3 = ReturnType<typeof vec3>;
    type V4 = ReturnType<typeof vec4>;
    const disp = display as unknown as V4, ul = unlit as unknown as V4;
    // unlit surfaces get Roblox's own measured curve (Narkowicz ACES of 0.725 * 2^ExposureCompensation * colour)
    const ux = ul.rgb.mul(u.exposure) as unknown as V3;
    const uAces = ux.mul(ux.mul(2.51).add(0.03)).div(ux.mul(ux.mul(2.43).add(0.59)).add(0.14));
    const unlitDisplay = sRGBTransferOETF(clamp(uAces, float(0), float(1)) as unknown as V3) as unknown as V3;
    const graded = Fn(() => {
      let c: V3 = mix(disp.rgb, unlitDisplay, ul.a) as unknown as V3;
      // Roblox ColorCorrectionEffect in display space: brightness, contrast around 0.5, saturation around luma, tint
      if (!tintLast) c = c.mul(u.tint) as V3;
      c = c.add(u.brightness) as V3;
      c = c.sub(0.5).mul(u.contrast.add(1)).add(0.5) as V3;
      const l = tintLast ? dot(c, vec3(0.2126, 0.7152, 0.0722)) : dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(vec3(l), c, u.saturation.add(1)) as V3;
      if (tintLast) c = c.mul(u.tint) as V3;
      // 'final' holds finished colours premultiplied by their cover (opaque Neon and the sky 1, soft effects less)
      c = c.mul(float(1).sub(fin.a)).add(fin.rgb) as V3;
      // Engine v2: gentle cinema edge vignette (vignette = 0 in v1 -> factor 1.0)
      const vd = screenUV.sub(vec2(0.5, 0.5)).length();
      const vig = float(1).sub(smoothstep(float(0.38), float(0.95), vd).mul(u.vignette));
      c = c.mul(vig) as V3;
      c = mix(c, vec3(1), u.flash) as V3;
      return vec4(clamp(c, float(0), float(1)), 1);
    })();
    // debug view for calibration: white where nothing was drawn (sky), black on geometry
    const skyMask = vec4(vec3(float(1).sub((color as unknown as V4).a)), 1);
    // FXAA on the graded display picture (it expects sRGB): edges smoothed by a shader, deterministic unlike MSAA
    const finished = t.aa === 'fxaa' ? fxaa(graded) : graded;
    this.pipeline = new THREE.RenderPipeline(this.renderer, t.debug === 'skymask' ? skyMask : finished);
    this.pipeline.outputColorTransform = false;
    this.pipelineKey = `${t.samples}|${t.aa}|${t.toneMapping}|${t.ccOrder}|${t.debug}|${t.dof ? 'dof' : ''}|${t.chroma && t.chroma > 0 ? 'ca' : ''}`;
    this.dofFresh = !!t.dof;
  }

  private syncStyleUniforms(): void {
    const t = this.tune;
    this.u.aoBoost.value = t.aoBoost ?? 0;
    this.u.blockRoughness.value = t.blockRoughness ?? 0.98;
    this.u.floorRoughness.value = t.floorRoughness ?? t.blockRoughness ?? 0.98;
    this.u.floorSheen.value = t.floorSheen ?? 0;
    this.u.playerRoughness.value = t.playerRoughness ?? 0.95;
    this.u.rimLight.value = t.rimLight ?? 0;
    this.u.vignette.value = t.vignette ?? 0;
    this.u.chroma.value = t.chroma ?? 0;
  }

  /** Change look constants; the post chain is rebuilt only when its structure changes. */
  setTune(t: Partial<Tune>): void {
    this.tune = { ...this.tune, ...t };
    this.syncStyleUniforms();
    if (`${this.tune.samples}|${this.tune.aa}|${this.tune.toneMapping}|${this.tune.ccOrder}|${this.tune.debug}|${this.tune.dof ? 'dof' : ''}|${this.tune.chroma && this.tune.chroma > 0 ? 'ca' : ''}` !== this.pipelineKey) this.buildPipeline();
    if (this.scene.background && 'backgroundIntensity' in this.scene) this.scene.backgroundIntensity = this.tune.bg;
  }

  // ---------------------------------------------------------------- zone

  /** Models the plan hides (hide_models): a name or a dotted path from Workspace, as the Studio player resolves them
   *  (Battery_Film, Hub.Stage). Loaded chunks are dropped and load again without them. */
  setHidden(names: readonly string[]): void {
    const h = hiddenPrefixes(names);
    if (h.join('|') === this.hidden.join('|')) return;
    this.hidden = h;
    for (const c of this.chunks.values()) this.zoneGroup.remove(c.group);
    this.chunks.clear();
    this.lightsKey = '';
  }

  private isHidden(path: string | undefined): boolean {
    return isHiddenPath(path, this.hidden);
  }

  async loadZone(zone: ZoneChunk): Promise<void> {
    if (this.chunks.has(zone.id)) return;
    await this.libraryIndex();
    const g = new THREE.Group();
    g.name = zone.id;
    const parts = this.hidden.length ? zone.parts.filter((p) => !this.isHidden(p.path)) : zone.parts;
    const gaps = await this.addParts(parts, g);
    this.chunks.set(zone.id, { group: g, bounds: zone.bounds, lights: [], gaps, ground: groundBoxes(parts) });
    if (this.game && zone.source?.place?.startsWith('blocky:')) {
      // the levels of light of a place of blocks: without them its heroes would stand in no light the game has
      try {
        const v = await this.lib.json<LightVolumeJson>(`zones/${encodeURIComponent(zone.id)}.light.json`);
        const bin = atob(v.levels), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        this.chunks.get(zone.id)!.levels = { v, bytes };
      } catch { gaps.push(`light ${zone.id}`); }
    }
    this.zoneGroup.add(g);
    try {
      const ls = await this.lib.json<ZoneLight[]>(`zones/${encodeURIComponent(zone.id)}.lights.json`);
      this.chunks.get(zone.id)!.lights = ls.filter((l) => !this.isHidden(l.path));
    } catch { /* a zone without lights */ }
  }

  private async libraryIndex(): Promise<LibraryIndex> {
    if (!this.index) {
      try { this.index = await this.lib.json<LibraryIndex>('library.json'); } catch { this.index = {}; this.libraryGaps.add('library library.json'); }
      // the library's own look, before its first texture is made
      if (this.index.look?.pixel) this.lib.pixel = true;
      if (this.index.look?.tune) this.setTune({ ...this.index.look.tune, ...this.askedTune });
      if (this.tune.lighting === 'game') {
        // the game's colours are the picture: no tone curve, no bloom, no sun and no shadow map
        this.game = new GameLight();
        this.lib.gameLight = true;
        this.setTune({ toneMapping: 'none', bloomScale: 0, ...this.askedTune, lighting: 'game' });
        this.sun.castShadow = false;
        this.renderer.shadowMap.enabled = false;
        const [sun, moon] = await Promise.all([this.lib.texture('blocky/ui/sun'), this.lib.texture('blocky/ui/moon')]);
        this.gameDisc = { sun, moon };
      }
      if (this.index.zoneIndex) {
        try { this.zoneIndex = await this.lib.json<ZoneIndexEntry[]>(this.index.zoneIndex); } catch { this.zoneIndex = []; this.libraryGaps.add(`library ${this.index.zoneIndex}`); }
      }
      if (this.index.lighting) {
        try { this.placeLight = await this.lib.json<LightState>(this.index.lighting); } catch { this.placeLight = null; this.libraryGaps.add(`lighting ${this.index.lighting}`); }
      }
    }
    return this.index;
  }

  /** Chunks to show for a state: the named zone or chunk, else every chunk near the camera. Zone "none" is an empty
   *  world (cast sheets); any other state without a chunk is a missing zone. Returns what the frame lacks. */
  private async showZones(s: SceneState): Promise<string[]> {
    await this.libraryIndex();
    const gaps: string[] = [];
    const want = new Set<string>();
    const byName = this.zoneIndex.find((z) => z.id === s.zone || z.chunk === s.zone);
    if (s.zone === 'none') { /* nothing */ }
    else if (byName) want.add(byName.chunk);
    else if (this.zoneIndex.length && !s.zone.startsWith('hub-v003-hook')) {
      const p = this.camera.position, m = 250;
      for (const z of this.zoneIndex) {
        const b = z.bounds;
        if (p.x > b.min[0] - m && p.x < b.max[0] + m && p.z > b.min[2] - m && p.z < b.max[2] + m) want.add(z.chunk);
      }
      if (!want.size) gaps.push(`zone ${s.zone}`);
    } else want.add(s.zone);
    for (const id of want) {
      if (this.chunks.has(id)) continue;
      try { await this.loadZone(await this.lib.json<ZoneChunk>(`zones/${encodeURIComponent(id)}.json`)); }
      catch { this.lib.missing.add(`zone ${id}`); }
    }
    for (const [id, c] of this.chunks) c.group.visible = want.has(id);
    this.activeChunks = [...want];
    for (const id of want) {
      const c = this.chunks.get(id);
      if (c) gaps.push(...c.gaps); else gaps.push(`zone ${id}`);
    }
    return gaps;
  }

  /** Interior and street lights of the visible chunks: the nearest ones to the camera, without shadows. */
  private placeLights(): void {
    // the game's light has no lamps: what shines is baked into the place
    if (this.game) { if (this.lightsKey !== 'game') { this.lightsKey = 'game'; this.localLights.clear(); } return; }
    const all: ZoneLight[] = [];
    for (const id of this.activeChunks) all.push(...(this.chunks.get(id)?.lights ?? []));
    const p = this.camera.position;
    const near = all.map((l) => ({ l, d: (l.cf[0] - p.x) ** 2 + (l.cf[1] - p.y) ** 2 + (l.cf[2] - p.z) ** 2 }))
      .filter((x) => x.d < (x.l.range + 60) ** 2).sort((a, b) => a.d - b.d).slice(0, this.tune.maxLights).map((x) => x.l);
    const key = near.map((l) => l.path).join('|') + `|${this.localScale}`;
    if (key === this.lightsKey) return;
    this.lightsKey = key;
    this.localLights.clear();
    for (const l of near) {
      const color = new THREE.Color().setRGB(l.color[0] / 255, l.color[1] / 255, l.color[2] / 255, SRGB);
      const intensity = l.brightness * this.tune.localLight * this.localScale;
      const n = FACE_NORMAL[l.face ?? 'Front'];
      const [x, y, z] = [l.cf[0], l.cf[1], l.cf[2]];
      if (l.kind === 'point') {
        const pl = new THREE.PointLight(color, intensity, l.range, 1);
        pl.position.set(x, y, z);
        this.localLights.add(pl);
      } else {
        const dir = new THREE.Vector3(l.cf[3] * n[0] + l.cf[4] * n[1] + l.cf[5] * n[2], l.cf[6] * n[0] + l.cf[7] * n[1] + l.cf[8] * n[2], l.cf[9] * n[0] + l.cf[10] * n[1] + l.cf[11] * n[2]);
        const half = [l.size[0] / 2, l.size[1] / 2, l.size[2] / 2];
        const off = Math.abs(n[0]) * half[0] + Math.abs(n[1]) * half[1] + Math.abs(n[2]) * half[2];
        const sl = new THREE.SpotLight(color, intensity, l.range, THREE.MathUtils.degToRad(Math.min(89, (l.angle ?? 90) / 2)), 0.5, 1);
        sl.position.set(x + dir.x * off, y + dir.y * off, z + dir.z * off);
        sl.target.position.set(sl.position.x + dir.x, sl.position.y + dir.y, sl.position.z + dir.z);
        this.localLights.add(sl, sl.target);
      }
    }
  }

  /** Instanced parts of a zone chunk, prop or effect. Returns what is missing (4.2): a mesh or texture the library
   *  lacks, a union without its geometry or operands (drawn as its box), another approximation. In a preview the
   *  missing ones are yellow boxes. Style 'soft' (dust, smoke and fire effects) draws balls as puffs: their cover falls
   *  to nothing at the outline, they write no depth and cast no shadow. */
  private async addParts(parts0: PartRecord[], into: THREE.Group, style?: 'soft', light?: LightUniform): Promise<string[]> {
    const gaps = new Set<string>();
    const stand: PartRecord[] = [];
    // unions draw with their tessellated mesh once the library has it, from their operands when the export expanded
    // them ("union operand"), and as a box only as a gap
    const parts: PartRecord[] = [];
    for (const p of parts0) {
      const visible = p.transparency < 0.999;
      // an approximation accepted by name with its reason (accepted-approximations.json): a box, not a gap
      if (p.approx?.startsWith('accepted')) { parts.push(p); continue; }
      if (p.approx?.startsWith('union') && p.approx !== 'union operand') {
        if (p.mesh && (await this.lib.hasMesh(p.mesh.id))) { parts.push({ ...p, shape: 'mesh' }); continue; }
        if (visible) { gaps.add(`union ${p.path ?? p.mesh?.id ?? '?'}`); if (this.preview) { stand.push(p); continue; } }
      } else if (p.approx && p.approx !== 'union operand' && visible) {
        gaps.add(`approx ${p.path ?? p.approx}`);
        if (this.preview) { stand.push(p); continue; }
      }
      parts.push(p);
    }
    const groups = new Map<string, PartRecord[]>();
    for (const p of parts) {
      if (p.transparency >= 0.999) continue;
      const tb = Math.round(p.transparency * 20) / 20;
      const k = `${p.shape}|${p.mesh?.id ?? ''}|${p.material}|${tb}|${p.textureId ?? ''}|${p.castShadow ? 1 : 0}`;
      const list = groups.get(k) ?? [];
      list.push(p);
      groups.set(k, list);
    }
    const mtx = new THREE.Matrix4(), col = new THREE.Color(), arr = new Array<number>(16);
    for (const [, list] of groups) {
      const p0 = list[0];
      let geo: THREE.BufferGeometry | null;
      switch (p0.shape) {
        case 'wedge': geo = G.wedge(); break;
        case 'cornerwedge': geo = G.cornerWedge(); break;
        case 'cylinder': geo = G.cylinderX(); break;
        case 'cylinderY': geo = G.cylinderY(); break;
        case 'ball': geo = G.ball(); break;
        case 'head': {
          const h = await this.lib.mesh('rbxasset://avatar/heads/head.mesh');
          if (!h) gaps.add('mesh rbxasset://avatar/heads/head.mesh');
          geo = h ? h.clone().scale(1 / 1.2, 1 / 1.2, 1 / 1.2) : G.head();
          break;
        }
        case 'truss': geo = G.truss(); break;
        case 'mesh': geo = p0.mesh ? await this.lib.mesh(p0.mesh.id) : null; break;
        default: geo = G.box();
      }
      if (!geo) {
        // a mesh Roblox cannot load is drawn by nobody, Studio included: no gap, nothing drawn
        if (p0.mesh && (await this.lib.unavailable(p0.mesh.id))) continue;
        gaps.add(`mesh ${p0.mesh?.id ?? '?'}`); stand.push(...list); continue;
      }
      const map = p0.textureId ? await this.lib.texture(p0.textureId) : null;
      if (p0.textureId && !map) gaps.add(`image ${p0.textureId}`);
      let detail = map ? null : await this.materialDetail(p0.material);
      // plain shapes take the material on their faces, sized per instance; meshes keep the world-aligned projection
      if (detail && p0.shape !== 'mesh' && p0.shape !== 'head') {
        geo = geo.clone();
        geo.setAttribute('partSize', new THREE.InstancedBufferAttribute(Float32Array.from(list.flatMap((q) => drawnSize(q))), 3));
        detail = { ...detail, part: true };
      }
      const tb = Math.round(p0.transparency * 20) / 20;
      // a mesh of a Roblox place may be open or wound either way; the meshes of a block world are closed boxes and
      // planes that carry both of their sides (ADR 0012)
      const mat = makeMaterial({ material: p0.material, transparency: tb, map, detail, side: p0.shape === 'mesh' && !this.lib.pixel ? THREE.DoubleSide : THREE.FrontSide, vertexColors: !!geo.getAttribute('color') });
      // Engine v2 live shaders on blocky world meshes (all uniforms neutral in v1 -> 100% identical to v1!)
      if (this.lib.pixel && p0.shape === 'mesh' && geo.getAttribute('color') && !this.game && !mat.userData.neon) {
        mat.roughnessNode = select(normalWorld.y.greaterThan(0.7), this.u.floorRoughness, this.u.blockRoughness);
        const corner = attribute('color', 'vec3').r.max(0.05);
        mat.aoNode = select(this.u.aoBoost.greaterThan(0.01), pow(corner, this.u.aoBoost), float(1));
        const floorF = pow(float(1).sub(abs(dot(normalView, positionViewDirection))).max(0), float(3.0));
        mat.emissiveNode = vec3(0.88, 0.93, 1.0).mul(floorF).mul(select(normalWorld.y.greaterThan(0.7), this.u.floorSheen, float(0)));
      }
      const soft = style === 'soft' && p0.shape === 'ball';
      if (this.game && !mat.userData.neon && !soft) {
        // the game's light: a block of the place by its baked light, a thing by the light where it stands, any other
        // part of a place (the far ground) by the open sky and the way its face looks
        const gm = geo.getAttribute('blockLight') ? this.game.blockMaterial(map) : light ? entityMaterial(light, { map, alphaTest: map ? 0.5 : 0 }) : this.game.partMaterial(map);
        gm.side = mat.side;
        if (mat.transparent) { gm.transparent = true; gm.opacity = mat.opacity; gm.depthWrite = mat.depthWrite; }
        mat.dispose();
        const im = new THREE.InstancedMesh(geo, gm, list.length);
        this.fill(im, list, mtx, col, arr);
        into.add(im);
        continue;
      }
      if (mat.userData.neon || soft) {
        // finished colours past tone mapping, grade and bloom: Roblox Neon is the part colour brightened until it
        // saturates, flat, with no halo in Studio's frames (sRGB of the instance colour times neon, clipped); a soft
        // puff of dust or smoke is its own colour lightly shaded from above. A transparent Neon part (a fading star)
        // covers 1 - transparency of what is behind, a soft puff less towards its outline.
        const basic = new THREE.MeshBasicNodeMaterial();
        basic.name = `${mat.userData.neon ? 'Neon' : p0.material}${soft ? '/soft' : ''}`;
        const im = new THREE.InstancedMesh(geo, basic, list.length);
        this.fill(im, list, mtx, col, arr);
        type V3n = ReturnType<typeof vec3>;
        const ic = sRGBTransferOETF(instancedBufferAttribute(im.instanceColor!) as unknown as V3n) as unknown as V3n;
        let lit = (mat.userData.neon ? clamp(ic.mul(this.tune.neon), float(0), float(1)) : ic.mul(normalWorld.y.max(0).mul(0.18).add(0.82))) as unknown as V3n;
        // the game's clouds take the colour of the time of day
        if (this.game && p0.path?.includes('.cloud')) lit = lit.mul(this.game.clouds) as unknown as V3n;
        if (tb > 0 || soft) {
          basic.transparent = true;
          basic.depthWrite = false;
          basic.userData.finalMode = 'over';
          const cover = soft ? softCover(1 - tb) : float(1 - tb);
          // zero cover keeps 'output' behind; 'final' takes the colour over what it holds (sky, Neon, other puffs)
          basic.mrtNode = mrt({ output: vec4(0), unlit: vec4(0), final: vec4(lit, cover) });
        } else basic.mrtNode = mrt({ output: vec4(0, 0, 0, 1), unlit: vec4(0), final: vec4(lit, 1) });
        into.add(im);
        continue;
      }
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      im.castShadow = p0.castShadow && p0.transparency < 0.5;
      im.receiveShadow = true;
      this.fill(im, list, mtx, col, arr);
      into.add(im);
    }
    for (const p of parts) {
      if (p.decals) for (const d of p.decals) { if (!(await this.addDecal(p, d, into))) gaps.add(`image ${d.image}`); }
      if (p.gui) for (const g of p.gui) if (g.text) await this.addGuiText(p, g.face, g.text, { font: g.font ?? 'GothamBlack', fg: g.fg ?? [0, 0, 0], bg: g.bg ?? [255, 255, 255], stroke: g.stroke ?? undefined, pixelsPerStud: g.pixelsPerStud, lit: g.lit }, into);
    }
    // preview stand-ins: a yellow box of the part's size for every missing mesh and box-drawn union
    if (this.preview && stand.length) {
      const boxes = stand.map((q) => ({ ...q, shape: 'box' as const, mesh: undefined, textureId: undefined, decals: undefined, gui: undefined, color: [255, 214, 0] as typeof q.color, material: 'SmoothPlastic', transparency: 0 }));
      const im = new THREE.InstancedMesh(G.box(), makeMaterial({ material: 'SmoothPlastic', transparency: 0 }), boxes.length);
      this.fill(im, boxes, mtx, col, arr);
      into.add(im);
    }
    return [...gaps];
  }

  private fill(im: THREE.InstancedMesh, list: PartRecord[], mtx: THREE.Matrix4, col: THREE.Color, arr: number[]): void {
    list.forEach((p, i) => {
      let [sx, sy, sz] = p.size;
      if (p.shape === 'cylinder') { const d = Math.min(sy, sz); sy = sz = d; }
      if (p.shape === 'ball') { const d = Math.min(sx, sy, sz); sx = sy = sz = d; }
      let cf: CFrame = p.cf;
      if (p.shape === 'mesh' && p.mesh) {
        [sx, sy, sz] = p.mesh.scale;
        const o = p.mesh.offset;
        if (o[0] || o[1] || o[2]) cf = [cf[0] + cf[3] * o[0] + cf[4] * o[1] + cf[5] * o[2], cf[1] + cf[6] * o[0] + cf[7] * o[1] + cf[8] * o[2], cf[2] + cf[9] * o[0] + cf[10] * o[1] + cf[11] * o[2], ...cf.slice(3)] as unknown as CFrame;
      }
      if (p.shape === 'head') { const s = p.size; sx = s[0]; sy = s[1]; sz = s[2]; }
      mtx.fromArray(toMatrix(cf, sx, sy, sz, arr));
      im.setMatrixAt(i, mtx);
      const tex = p.textureId && p.shape === 'mesh';
      if (tex) col.setRGB(1, 1, 1);
      else col.setRGB(p.color[0] / 255, p.color[1] / 255, p.color[2] / 255, SRGB);
      im.setColorAt(i, col);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
  }

  /** Plane on a face of a part, slightly off the surface. */
  private facePlane(p: PartRecord, face: FaceName, material: THREE.Material, lift = 0.012): THREE.Mesh {
    const [sx, sy, sz] = p.size;
    const n = FACE_NORMAL[face];
    // face width/height and the plane's orientation in part space (u to the viewer's right, v up)
    let w: number, h: number;
    const basis = new THREE.Matrix4();
    switch (face) {
      case 'Front': w = sx; h = sy; basis.makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1)); break;
      case 'Back': w = sx; h = sy; basis.makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)); break;
      case 'Right': w = sz; h = sy; basis.makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0)); break;
      case 'Left': w = sz; h = sy; basis.makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0)); break;
      case 'Top': w = sx; h = sz; basis.makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)); break;
      default: w = sx; h = sz; basis.makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0));
    }
    const half = [sx / 2, sy / 2, sz / 2];
    const off = new THREE.Matrix4().makeTranslation(n[0] * (half[0] + lift), n[1] * (half[1] + lift), n[2] * (half[2] + lift));
    const local = off.multiply(basis);
    const world = new THREE.Matrix4().fromArray(toMatrix(p.cf));
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    m.matrixAutoUpdate = false;
    m.matrix.copy(world.multiply(local));
    m.receiveShadow = true;
    m.userData.size = [w, h];
    return m;
  }

  /** false when the decal's image is missing */
  private async addDecal(p: PartRecord, d: DecalRecord, into: THREE.Group): Promise<boolean> {
    const t = await this.lib.texture(d.image, { repeat: d.kind === 'texture' });
    if (!t) return false;
    // a plain picture on a face is one material for every part that carries it in the same colour (the particles of
    // an effect are hundreds of such plates a second: a material of its own for each would be built anew every frame)
    const key = d.kind === 'decal' ? `${d.image}|${d.color.join(',')}|${d.transparency}|${p.material}|${d.lit === false ? 'u' : 'l'}` : '';
    const kept = key ? this.decalMats.get(key) : undefined;
    // a sign over a head (an emote, a heart, a note, the sign of anger, the stars of a daze) is drawn over everything,
    // as the reference cartoons lay theirs on the picture: it never sinks into a head or a wall (the owner, 24.11)
    const sign = SIGN_IMAGES.test(d.image);
    if (kept) { const m = this.facePlane(p, d.face, kept); if (sign) m.renderOrder = signOrder(d.image); into.add(m); return true; }
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: look(p.material).roughness, metalness: 0, transparent: true, alphaTest: 0.02 });
    if (key) { mat.userData.shared = true; this.decalMats.set(key, mat); }
    // a decal lies on its part, never in front of the sky: normal blending keeps its light (B20)
    mat.userData.finalMode = 'none';
    // a picture on a clear plate that is not fading (a particle of an effect, an emote over a head) stands in the air
    // and may stand in front of the sky, whose finished pixels a transparent surface leaves on top of it: drawn as a
    // cut-out (its pixels are solid or clear, as the game's are), it is opaque and the sky goes from under it
    if (p.transparency >= 1 && d.lit === false && d.transparency === 0) { mat.transparent = false; mat.alphaTest = 0.5; }
    if (sign) { mat.depthTest = false; mat.depthWrite = false; }
    mat.color.setRGB(d.color[0] / 255, d.color[1] / 255, d.color[2] / 255, SRGB);
    // a picture that the light of the scene does not shade (a particle of the game is as bright in a shadow as in the
    // sun): its colour goes out as its own light, nothing is taken from the lamps
    if (d.lit === false) { mat.emissive.copy(mat.color); mat.emissiveMap = t; mat.emissiveIntensity = 1; mat.color.setRGB(0, 0, 0); mat.roughness = 1; }
    mat.opacity = 1 - d.transparency;
    mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -1;
    const plane = this.facePlane(p, d.face, mat);
    if (sign) plane.renderOrder = signOrder(d.image);
    if (d.kind === 'texture' && d.studsPerTile) {
      const [w, h] = plane.userData.size as [number, number];
      const tex = t.clone();
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(w / d.studsPerTile[0], h / d.studsPerTile[1]);
      tex.offset.set((d.offset?.[0] ?? 0) / d.studsPerTile[0], (d.offset?.[1] ?? 0) / d.studsPerTile[1]);
      tex.needsUpdate = true;
      mat.map = tex;
    } else mat.map = t;
    into.add(plane);
    return true;
  }

  /** the materials of plain pictures on faces, by picture, colour and clearness (kept over the frames) */
  private readonly decalMats = new Map<string, THREE.Material>();

  private async addGuiText(p: PartRecord, face: FaceName, text: string, style: LabelState['style'], into: THREE.Group): Promise<THREE.Mesh> {
    const w = face === 'Left' || face === 'Right' ? p.size[2] : p.size[0];
    const h = face === 'Top' || face === 'Bottom' ? p.size[2] : p.size[1];
    const c = drawLabel(text, w, h, style);
    const map = await labelTexture(c);
    let mat: THREE.Material;
    if (style.lit) {
      const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0, transparent: true });
      m.map = map;
      m.userData.finalMode = 'none'; // text on its part (B20)
      mat = m;
    } else {
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true });
      m.map = map;
      // with the measured Roblox curve an unlit SurfaceGui takes the same road as Roblox: its colour as light,
      // then exposure, tone mapping and grade (the probe: white 255 comes out 223 before the grade)
      if (this.tune.toneMapping !== 'roblox') {
        const tc = texture(map);
        m.mrtNode = mrt({ output: vec4(tc.rgb.mul(0.2), tc.a), unlit: vec4(tc.rgb, tc.a) });
      }
      mat = m;
    }
    mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -1;
    const plane = this.facePlane(p, face, mat, 0.004);
    // the stroke sits outside the face: the canvas has a margin, so the plane grows by it
    const ppu = (c.widthPx - 2 * c.strokePx) / w;
    plane.geometry.dispose();
    plane.geometry = new THREE.PlaneGeometry(c.widthPx / ppu, c.heightPx / ppu);
    into.add(plane);
    return plane;
  }

  // ---------------------------------------------------------------- characters

  addCharacter(c: CharacterAsset): void { this.characters.set(c.id, c); }

  private async actorView(id: string, character: string, outfit: string): Promise<ActorView | null> {
    const key = `${id}|${character}|${outfit}`;
    let v = this.actors.get(key);
    if (v) return v;
    let asset = this.characters.get(character);
    if (!asset) {
      try { asset = await this.lib.json<CharacterAsset>(`characters/${character}.json`); this.characters.set(character, asset); }
      catch { this.lib.missing.add(`character ${character}`); return null; }
    }
    let light: LightUniform | undefined;
    if (this.game) { light = uniform(new THREE.Color(1, 1, 1)); this.actorLight.set(key, light); }
    v = isPlayerAsset(asset) ? await PlayerView.create(asset, this.lib, light ? { light } : undefined, { roughness: this.u.playerRoughness, rim: this.u.rimLight }) : await CharacterView.create(asset, outfit, this.lib);
    v.group.userData.idKey = `actor:${id}`;
    v.tagIds(`actor:${id}`);
    this.actors.set(key, v);
    this.dynamicGroup.add(v.group);
    return v;
  }

  // ---------------------------------------------------------------- frame

  async setState(s0: SceneState): Promise<void> {
    await this.libraryIndex();
    // a state without its own lighting (core: preset "unknown") takes the place lighting of the library
    this.usesPlaceLight = (s0.light.preset === 'unknown' || !s0.light.preset) && !!this.placeLight;
    const s: SceneState = (s0.light.preset === 'unknown' || !s0.light.preset) && this.placeLight
      ? { ...s0, light: { ...this.placeLight, flash: s0.light.flash, colorCorrection: [...this.placeLight.colorCorrection, ...s0.light.colorCorrection] } }
      : s0;
    // camera
    const c = s.camera;
    this.camera.fov = c.fovY;
    this.camera.near = c.near ?? 0.1;
    this.camera.far = c.far ?? 6000;
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    const cm = new THREE.Matrix4().fromArray(toMatrix(c.cf));
    cm.decompose(this.camera.position, this.camera.quaternion, this.camera.scale);
    this.camera.updateMatrixWorld(true);
    const gaps = new Set<string>(this.libraryGaps);
    for (const g of await this.showZones(s)) gaps.add(g);
    this.placeLights();
    // the light map of the moment, before what stands in it takes its light
    if (this.game) {
      // the moment and the look of this shot: what its light names (a sunset its warm colour), else the film's
      const moment = (s.light as LightState & { game?: GameMoment }).game;
      this.gameSkyNow = gameSky({ ...(moment ?? {}), clock: s.light.clockTime });
      this.gameLookNow = gameLook(moment, { grade: this.tune.gameGrade, brightness: this.tune.gameBrightness });
      this.game.set(this.gameSkyNow, this.gameLookNow.brightness);
    }
    const lit: { group: THREE.Object3D; light: LightUniform; scale: number; actor: boolean }[] = [];
    // actors
    const seen = new Set<string>();
    for (const a of s.actors) {
      const v = await this.actorView(a.id, a.character, a.outfit);
      if (!v) { if (a.visible) gaps.add(`character ${a.character}`); continue; }
      seen.add(`${a.id}|${a.character}|${a.outfit}`);
      await v.setFace(a.face, a.eyes ?? 0);
      v.update(a, s.t);
      const al = this.actorLight.get(`${a.id}|${a.character}|${a.outfit}`);
      if (al && a.visible) lit.push({ group: v.group, light: al, scale: a.scale, actor: true });
      if (a.visible) for (const g of v.missing) gaps.add(g);
    }
    for (const [k, v] of this.actors) v.group.visible = seen.has(k) && v.group.visible;
    // an actor over nothing (terrain the renderer does not draw: the beach, the mountains) is a gap of the frame, so the
    // assets stage stops a build before its picture (coordinator, 15 Nov). A state with no place (zone 'none': the face
    // sheets, the warehouse's hero and pose previews) is a portrait on the sky on purpose, not an actor over nothing.
    if (s.zone !== 'none') {
      const ground = [...this.chunks.values()].flatMap((c) => c.ground);
      for (const id of standsOnNothing(ground, s.actors as never)) gaps.add(`ground ${id}`);
    }
    // labels
    for (const l of s.labels) await this.setLabel(l);
    for (const [id, l] of this.labels) if (!s.labels.some((x) => x.id === id && x.visible)) l.mesh.visible = false;
    // props and baked effects: rebuilt every frame (a handful of parts)
    for (const ch of [...this.dynamicGroup.children]) if (ch.userData.transient) { this.dynamicGroup.remove(ch); disposeTree(ch); }
    const transient = new THREE.Group();
    transient.userData.transient = true;
    // one group per prop and per effect, tagged for the ID buffer
    const add = async (key: string, parts: PartRecord[], style?: 'soft') => {
      if (!parts.length) return;
      const g = new THREE.Group();
      g.userData.idKey = key;
      // in the game's light a thing takes the light where it stands
      const light = this.game ? uniform(new THREE.Color(1, 1, 1)) : undefined;
      for (const x of await this.addParts(parts, g, style, light)) gaps.add(x);
      transient.add(g);
      if (light) lit.push({ group: g, light, scale: 1, actor: false });
    };
    for (const p of s.props) {
      if (!p.visible) continue;
      if (p.part) { await add(`prop:${p.id}`, [{ ...p.part, cf: p.cf }]); continue; }
      // warehouse prop: parts relative to its pivot, scaled about the pivot like Model:ScaleTo
      const def = await this.propAsset(p.asset);
      if (!def) { gaps.add(`prop ${p.asset}`); continue; }
      const k = p.scale ?? 1;
      await add(`prop:${p.id}`, def.parts.map((q) => {
        const lc = [q.cf[0] * k, q.cf[1] * k, q.cf[2] * k, ...q.cf.slice(3)] as unknown as CFrame;
        return { ...q, cf: mulCF(p.cf, lc), size: [q.size[0] * k, q.size[1] * k, q.size[2] * k], ...(q.mesh ? { mesh: { ...q.mesh, scale: [q.mesh.scale[0] * k, q.mesh.scale[1] * k, q.mesh.scale[2] * k], offset: [q.mesh.offset[0] * k, q.mesh.offset[1] * k, q.mesh.offset[2] * k] } } : {}) } as PartRecord;
      }));
    }
    // the core gives the particles (the gates measure them); dust, smoke and fire are drawn as soft puffs, the rest
    // (stars, rays, money, the baked parts of a Studio recording) as the parts they are
    for (const f of s.fx) if (f.instances) await add(`fx:${f.id}`, f.instances, f.kind === 'smoke' || f.kind === 'fire' ? 'soft' : undefined);
    this.dynamicGroup.add(transient);
    if (this.game) this.gameLights(lit);
    this.applyLight(s);
    this.focusOn(s);
    // the room's lamps once more: whether the camera is indoors (applyLight) scales them
    this.placeLights();
    if (this.skyPending) await this.skyPending;
    for (const g of this.skyGaps) gaps.add(g);
    this.frameGaps = [...gaps].sort();
  }

  private async setLabel(l: LabelState): Promise<void> {
    const key = `${l.text}|${l.size.join(',')}|${l.style.bg.join(',')}|${l.style.fg.join(',')}`;
    let e = this.labels.get(l.id);
    if (!e || e.key !== key) {
      if (e) { this.dynamicGroup.remove(e.mesh); disposeTree(e.mesh); }
      const group = new THREE.Group();
      const board: PartRecord = { shape: 'box', cf: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], size: l.size, color: l.style.bg, material: 'SmoothPlastic', transparency: 0, reflectance: 0, castShadow: false };
      const boardMat = new THREE.MeshStandardNodeMaterial({ roughness: look('SmoothPlastic').roughness, metalness: 0 });
      boardMat.color.setRGB(l.style.bg[0] / 255, l.style.bg[1] / 255, l.style.bg[2] / 255, SRGB);
      group.add(new THREE.Mesh(new THREE.BoxGeometry(l.size[0], l.size[1], l.size[2]), boardMat));
      for (const f of l.faces) await this.addGuiText(board, f, l.text, l.style, group);
      group.userData.idKey = `label:${l.id}`;
      const mesh = group as unknown as THREE.Mesh;
      mesh.matrixAutoUpdate = false;
      this.dynamicGroup.add(mesh);
      e = { mesh, key };
      this.labels.set(l.id, e);
    }
    e.mesh.visible = l.visible;
    e.mesh.matrix.fromArray(toMatrix(l.cf));
    e.mesh.matrixWorldNeedsUpdate = true;
  }

  /** The game's light where each body and thing stands, and the round spot under each body and large thing. */
  private gameLights(lit: { group: THREE.Object3D; light: LightUniform; scale: number; actor: boolean }[]): void {
    const game = this.game!, table = game.table;
    const levels = this.activeChunks.map((id) => this.chunks.get(id)?.levels).filter((x): x is NonNullable<typeof x> => !!x);
    const ground = this.activeChunks.flatMap((id) => this.chunks.get(id)?.ground ?? []);
    const at = (p: readonly number[]): [number, number] => {
      const v = levels.find((l) => [0, 1, 2].every((a) => p[a] >= l.v.origin[a] && p[a] <= l.v.origin[a] + l.v.size[a] * l.v.block));
      return v ? levelsAt(v.v, v.bytes, p) : [15, 0];
    };
    const box = new THREE.Box3(), c = new THREE.Vector3();
    let used = 0;
    for (const x of lit) {
      x.group.updateMatrixWorld(true);
      box.setFromObject(x.group);
      if (box.isEmpty()) continue;
      box.getCenter(c);
      // a body takes the light at its chest, a thing at its middle
      const [sky, blk] = at([c.x, x.actor ? box.min.y + (box.max.y - box.min.y) * 0.75 : c.y, c.z]);
      const m = lightmapAt(table, sky, blk);
      x.light.value.setRGB(m[0], m[1], m[2]);
      const wide = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
      if (!x.actor && wide < 2) continue;
      // the ground under it: the highest top under its middle, from a little over its lowest point
      let top = -Infinity;
      for (const b of ground) if (c.x >= b.x0 && c.x <= b.x1 && c.z >= b.z0 && c.z <= b.z1 && b.top <= box.min.y + 0.6 && b.top > top) top = b.top;
      if (!Number.isFinite(top)) continue;
      const fade = 1 - (box.min.y - top) / (SPOT.fade * 2.5);
      if (fade <= 0) continue;
      const g = at([c.x, top + 1.25, c.z]), gl = lightmapAt(table, g[0], g[1]);
      if (used >= this.spots.length) { const sp = spotMesh(); this.spots.push(sp); this.dynamicGroup.add(sp.mesh); }
      const sp = this.spots[used++];
      // the game's spot of a player is half a block round; a thing's as wide as most of it
      const r = x.actor ? 1.25 * x.scale : wide * 0.45;
      // the boxes one stands on lie 0.06 under the top of their blocks (blocky-library): the spot lies on the top
      sp.mesh.position.set(c.x, top + 0.08, c.z);
      sp.mesh.scale.set(r, 1, r);
      sp.mesh.visible = true;
      sp.strength.value = SPOT.alpha * Math.min(1, fade) * ((gl[0] + gl[1] + gl[2]) / 3);
    }
    for (let i = used; i < this.spots.length; i++) this.spots[i].mesh.visible = false;
  }

  /** The game's sky, fog and lamps of the moment (no sun, no hemisphere, no lamps of the place). */
  private applyGameLight(s: SceneState): void {
    const L = s.light, t = this.tune, sky = this.gameSkyNow!;
    this.sun.visible = false; this.sun.intensity = 0;
    // the game's light has no lamps: a beam of the plan is not drawn in it
    this.beam.visible = false;
    this.hemi.visible = false;
    // what is drawn by the lamps of three.js still (a label, a picture on a face) sees the open sky's light
    const o = this.game!.open.value;
    this.ambient.color.setRGB(o.r, o.g, o.b, SRGB);
    this.ambient.intensity = 1;
    this.renderer.toneMappingExposure = 1;
    this.u.exposure.value = 0.725;
    const disc = sky.moon ? this.gameDisc.moon : this.gameDisc.sun;
    const key = JSON.stringify([sky, L.sunDirection, !!disc]);
    if (key !== this.domeKey) {
      this.domeKey = key;
      if (this.dome) { this.scene.remove(this.dome); this.dome.geometry.dispose(); (this.dome.material as THREE.Material).dispose(); }
      this.dome = gameDome(sky, L.sunDirection, disc);
      this.scene.add(this.dome);
    }
    if (this.dome) this.dome.position.copy(this.camera.position);
    this.scene.background = null;
    // the game's fog closes at its far distance and starts a tenth before it
    const fc = new THREE.Color().setRGB(sky.fog[0], sky.fog[1], sky.fog[2], SRGB);
    this.scene.fog = new THREE.Fog(fc, GAME_FAR * 0.9, GAME_FAR);
    // the grade of the preset, as much of it as asked (none: the game's own picture)
    const k = this.gameLookNow.grade;
    const cc = L.colorCorrection.reduce((a, x) => ({
      brightness: a.brightness + x.brightness, contrast: a.contrast + x.contrast, saturation: a.saturation + x.saturation,
      tint: [a.tint[0] * x.tint[0] / 255, a.tint[1] * x.tint[1] / 255, a.tint[2] * x.tint[2] / 255],
    }), { brightness: 0, contrast: 0, saturation: 0, tint: [255, 255, 255] as number[] });
    this.u.tint.value.setRGB((255 + (cc.tint[0] - 255) * k) / 255, (255 + (cc.tint[1] - 255) * k) / 255, (255 + (cc.tint[2] - 255) * k) / 255);
    this.u.brightness.value = cc.brightness * k;
    this.u.contrast.value = cc.contrast * k;
    this.u.saturation.value = cc.saturation * k;
    this.u.flash.value = L.flash ?? 0;
    if (this.bloomNode) this.bloomNode.strength.value = 0;
  }

  /** The focus of the depth of field: the head of the visible hero nearest the middle of the frame (the one the lens
   *  looks at), its distance along the lens; nobody in front of the lens: far. A close focus blurs the background more
   *  (a close shot), a far one hardly (a wide shot), as a lens does. */
  private focusOn(s: SceneState): void {
    if (!this.tune.dof) { this.u.bokeh.value = 0; return; }
    const c = s.camera.cf, eye = new THREE.Vector3(c[0], c[1], c[2]);
    // the lens looks along its -Z (the third column of its rotation, turned over)
    const dir = new THREE.Vector3(-c[5], -c[8], -c[11]).normalize();
    let best = Infinity, focus = 40;
    // the point the lens aims at (the hero of the shot, set by its rig) holds the focus: the nearest head to the middle
    // changed from frame to frame when two heroes crossed it, and the sharpness jumped between them (the owner: «мыло
    // уходит куда-то резко»)
    const aim = s.camera.target ? new THREE.Vector3(s.camera.target[0], s.camera.target[1], s.camera.target[2]).sub(eye).dot(dir) : -1;
    if (aim > 0.5) best = -1, focus = aim;
    for (const a of s.actors) {
      if (!a.visible) continue;
      const head = new THREE.Vector3(a.root[0], a.root[1] + 1.9 * a.scale, a.root[2]).sub(eye);
      const along = head.dot(dir);
      if (along < 0.5) continue;
      const off = head.clone().addScaledVector(dir, -along).length() / along;
      if (off < 0.7 && off < best) { best = off; focus = along; }
    }
    this.u.focus.value = focus;
    this.u.focal.value = Math.max(2.5, focus * 0.45);
    this.u.bokeh.value = this.tune.dof * Math.min(1.6, Math.max(0.25, 14 / focus));
  }

  private applyLight(s: SceneState): void {
    if (this.game) { this.applyGameLight(s); return; }
    const L = s.light, t = this.tune;
    const sd = new THREE.Vector3(...L.sunDirection).normalize();
    // shadow area: a box around the point the camera looks at
    const look = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const focus = this.camera.position.clone().addScaledVector(look, Math.min(t.shadowRadius * 0.6, 25));
    // the box moves with the camera by whole texels of the shadow map: a box that slid with a moving lens drew every
    // shadow's edge anew each frame and the edges crawled (a tracking shot, a push); across the light it stands on the
    // grid of its texels, along the light it may go where it likes. The basis is the shadow camera's own (lookAt from
    // the sun with up +Y).
    {
      const texel = (2 * t.shadowRadius) / t.shadowMap;
      const ax = new THREE.Vector3().crossVectors(Math.abs(sd.y) > 0.999 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0), sd).normalize();
      const ay = new THREE.Vector3().crossVectors(sd, ax).normalize();
      const fx = Math.round(focus.dot(ax) / texel) * texel, fy = Math.round(focus.dot(ay) / texel) * texel, fz = focus.dot(sd);
      focus.copy(ax).multiplyScalar(fx).addScaledVector(ay, fy).addScaledVector(sd, fz);
    }
    this.sun.position.copy(focus).addScaledVector(sd, 400);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
    this.sun.intensity = t.sun * (L.brightness / 3);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    const r = t.shadowRadius;
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = 900;
    sc.updateProjectionMatrix();
    this.sun.shadow.mapSize.set(t.shadowMap, t.shadowMap);
    this.sun.shadow.bias = t.shadowBias === undefined ? -0.0004 : -t.shadowBias / (sc.far - sc.near);
    this.sun.shadow.normalBias = t.shadowNormalBias ?? 0.04;
    this.sun.shadow.radius = 3;
    const oa = L.outdoorAmbient, am = L.ambient;
    this.hemi.color.setRGB(oa[0] / 255, oa[1] / 255, oa[2] / 255, SRGB);
    this.hemi.groundColor.setRGB(110 / 255, 100 / 255, 90 / 255, SRGB);
    this.hemi.intensity = t.hemi;
    this.ambient.color.setRGB(am[0] / 255, am[1] / 255, am[2] / 255, SRGB);
    this.ambient.intensity = t.ambient;
    this.renderer.toneMappingExposure = t.exposure * Math.pow(2, L.exposure);
    this.u.exposure.value = 0.725 * (t.toneMapping === 'roblox' ? t.exposure : 1) * Math.pow(2, L.exposure);
    // sky and atmosphere
    this.envDiffuse = L.envDiffuse;
    type Measured = LightState & { skyGradient?: number[][]; sunDisc?: SunDisc };
    const same = this.placeLight?.sky?.up === L.sky?.up ? (this.placeLight as Measured | null) : null;
    const grad = (L as Measured).skyGradient ?? same?.skyGradient;
    const disc = (L as Measured).sunDisc ?? same?.sunDisc;
    this.setSkyGradient(this.tune.debug === 'skymask' ? undefined : grad, disc ? { ...disc, dir: L.sunDirection } : undefined);
    if (this.dome) this.dome.position.copy(this.camera.position);
    if (this.scene.environment) this.scene.environmentIntensity = L.envDiffuse * t.env;
    const sky = L.sky;
    const skyKey = sky ? [sky.rt, sky.lf, sky.up, sky.dn, sky.bk, sky.ft].join('|') : '';
    if (skyKey !== this.skyKey) { this.skyKey = skyKey; void this.loadSky(); }
    const atm = L.atmosphere;
    if (atm && atm.density > 0) {
      const fc = new THREE.Color().setRGB(atm.color[0] / 255, atm.color[1] / 255, atm.color[2] / 255, SRGB);
      this.scene.fog = new THREE.FogExp2(fc, t.fog * (atm.density / 0.3));
    } else this.scene.fog = null;
    // post
    // an interior zone of the warehouse ('…+warm-interior' in the zone index) takes the interior grade instead of the
    // outdoor one, as Warehouse.light does in Studio: warmer tint, a little less contrast and saturation
    const interior = this.usesPlaceLight && this.interiorAtCamera();
    // a room is lit by its lamps and the bounce of its walls, not by the open sky; a light may name the strength of the
    // lamps of the place (`lamps`: the chandeliers of a hall at night, decision 51)
    this.envScale = interior ? t.interiorEnv : 1;
    this.localScale = (interior ? t.interiorLocal : 1) * ((L as LightState & { lamps?: number }).lamps ?? 1);
    this.setBeam((L as LightState & { beam?: BeamState }).beam);
    this.hemi.intensity = t.hemi * (interior ? t.interiorHemi : 1);
    this.ambient.intensity = t.ambient * (interior ? t.interiorAmbient : 1);
    if (this.scene.environment) this.scene.environmentIntensity = L.envDiffuse * t.env * this.envScale;
    const grades = interior ? [...L.colorCorrection.slice(0, -1), INTERIOR_GRADE] : L.colorCorrection;
    const cc = grades.reduce((a, x) => ({
      brightness: a.brightness + x.brightness, contrast: a.contrast + x.contrast, saturation: a.saturation + x.saturation,
      tint: [a.tint[0] * x.tint[0] / 255, a.tint[1] * x.tint[1] / 255, a.tint[2] * x.tint[2] / 255],
    }), { brightness: 0, contrast: 0, saturation: 0, tint: [255, 255, 255] as number[] });
    this.u.tint.value.setRGB(cc.tint[0] / 255, cc.tint[1] / 255, cc.tint[2] / 255);
    this.u.brightness.value = cc.brightness;
    this.u.contrast.value = cc.contrast;
    this.u.saturation.value = cc.saturation;
    this.u.flash.value = L.flash ?? 0;
    if (this.bloomNode) {
      const b = L.bloom;
      if (b) {
        this.bloomNode.strength.value = b.intensity * t.bloomScale;
        this.bloomNode.radius.value = Math.min(1, b.size / 56);
        this.bloomNode.threshold.value = Math.min(0.99, b.threshold / 1.6);
      } else if (t.bloomBase && t.bloomBase > 0) {
        this.bloomNode.strength.value = t.bloomBase;
        this.bloomNode.radius.value = t.bloomRadius ?? 0.62;
        this.bloomNode.threshold.value = t.bloomThreshold ?? 0.84;
      } else {
        this.bloomNode.strength.value = 0;
        this.bloomNode.radius.value = 0;
        this.bloomNode.threshold.value = 1;
      }
    }
  }

  /** The beam of the state's light, or none. A spot from `from` to the point of the floor `to`: full light within 0.7
   *  of `size` round the point, nothing past 1.3 of it (a soft edge), no falling off with distance (the sun), its own
   *  shadow map (the frame of a window, a body in its way); it lights what stands in it, the bodies too. */
  private setBeam(b: BeamState | undefined): void {
    if (!b) { this.beam.visible = false; this.beam.intensity = 0; return; }
    const from = new THREE.Vector3(b.from[0], b.from[1], b.from[2]), to = new THREE.Vector3(b.to[0], b.to[1], b.to[2]);
    const d = Math.max(0.5, from.distanceTo(to)), outer = Math.atan2(b.size * 1.3, d), inner = Math.atan2(b.size * 0.7, d);
    this.beam.visible = true;
    this.beam.position.copy(from);
    this.beam.target.position.copy(to);
    this.beam.target.updateMatrixWorld();
    this.beam.angle = outer;
    this.beam.penumbra = 1 - inner / outer;
    this.beam.color.setRGB(b.color[0] / 255, b.color[1] / 255, b.color[2] / 255, SRGB);
    this.beam.intensity = BEAM_POWER * this.tune.sun * b.power;
    const sh = this.beam.shadow;
    sh.mapSize.set(2048, 2048);
    sh.bias = -0.0004;
    sh.normalBias = 0.04;
    sh.radius = 3;
    sh.camera.near = 0.5;
    sh.camera.far = d * 2 + 20;
    sh.camera.updateProjectionMatrix();
  }

  private propDefs = new Map<string, Promise<{ parts: PartRecord[] } | null>>();
  /** props/<kind>.json for asset ids like "wh:backpack" (or a bare kind). */
  private propAsset(asset: string): Promise<{ parts: PartRecord[] } | null> {
    const kind = asset.replace(/^wh:/, '');
    let p = this.propDefs.get(kind);
    if (!p) {
      p = /^[A-Za-z0-9_]+$/.test(kind) ? this.lib.json<{ parts: PartRecord[] }>(`props/${kind}.json`).catch(() => { this.lib.missing.add(`prop ${asset}`); return null; }) : Promise.resolve(null);
      this.propDefs.set(kind, p);
    }
    return p;
  }

  private materialIndex: Promise<Record<string, { studs: number; gain?: [number, number, number]; contrast?: number }>> | null = null;
  private details = new Map<string, Promise<{ map: THREE.Texture; studs: number; strength: number; part?: boolean; gain?: [number, number, number]; contrast?: number } | null>>();

  /** Captured Roblox material texture for a material name (materials/index.json), or null. */
  private materialDetail(name: string): Promise<{ map: THREE.Texture; studs: number; strength: number; part?: boolean; gain?: [number, number, number]; contrast?: number } | null> {
    this.materialIndex ??= this.lib.json<Record<string, { studs: number; gain?: [number, number, number]; contrast?: number }>>('materials/index.json').catch(() => ({}));
    let p = this.details.get(name);
    if (!p) {
      p = this.materialIndex.then(async (idx) => {
        const e = idx[name];
        if (!e || this.tune.materialDetail === 0) return null;
        const t = await this.lib.texture(`materials/${name}`, { repeat: true });
        // the material's own constants measured against Studio (gain, contrast), when the library has them
        return t ? { map: t, studs: e.studs * this.tune.materialTile, strength: this.tune.materialDetail, ...(e.gain ? { gain: e.gain } : {}), ...(e.contrast ? { contrast: e.contrast } : {}) } : null;
      });
      this.details.set(name, p);
    }
    return p;
  }

  private dome: THREE.Mesh | null = null;
  private domeKey = '';

  /** Sky measured from Studio frames: colour by view elevation (degrees), already graded; drawn as a dome on 'final'. */
  private setSkyGradient(g: number[][] | undefined, sun?: SunDisc & { dir: readonly number[] }): void {
    const key = g ? JSON.stringify([g, sun ?? null]) : '';
    if (key === this.domeKey) return;
    this.domeKey = key;
    if (this.dome) { this.scene.remove(this.dome); this.dome.geometry.dispose(); (this.dome.material as THREE.Material).dispose(); this.dome = null; }
    if (!g || g.length < 2) return;
    const lo = -10, hi = 90, n = 201;
    const data = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const e = lo + ((hi - lo) * i) / (n - 1);
      let k = 0;
      while (k < g.length - 2 && g[k + 1][0] < e) k++;
      const [e0, ...c0] = g[k], [e1, ...c1] = g[k + 1];
      const w = Math.max(0, Math.min(1, (e - e0) / ((e1 - e0) || 1)));
      for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(c0[c] + (c1[c] - c0[c]) * w);
      data[i * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, n, 1);
    tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    const dir = positionWorld.sub(cameraPosition).normalize();
    const elev = asin(clamp(dir.y, float(-1), float(1))).mul(180 / Math.PI);
    const uvx = clamp(elev.sub(lo).div(hi - lo), float(0), float(1));
    let col = texture(tex, vec2(uvx, float(0.5))).rgb;
    if (sun) {
      // the sun as Studio draws it (measured on the granny-loud draft): a flat disc, its colour finished, a soft edge
      const sd = new THREE.Vector3(...(sun.dir as [number, number, number])).normalize();
      const deg = acos(clamp(dot(dir, vec3(sd.x, sd.y, sd.z)), float(-1), float(1))).mul(180 / Math.PI);
      const t = smoothstep(float(sun.radius + sun.edge / 2), float(sun.radius - sun.edge / 2), deg);
      col = mix(col, vec3(sun.color[0] / 255, sun.color[1] / 255, sun.color[2] / 255), t) as unknown as typeof col;
    }
    m.mrtNode = mrt({ output: vec4(0, 0, 0, 1), unlit: vec4(0), final: vec4(col, 1) });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(4000, 48, 24), m);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    this.scene.add(this.dome);
  }

  private skyPending: Promise<void> | null = null;
  private loadSky(): Promise<void> {
    const sky = this.skyKey ? this.skyKey.split('|') : [];
    this.skyPending = (async () => {
      this.skyGaps = [];
      if (this.game) { this.scene.background = null; return; }
      if (!sky.length) { this.scene.background = new THREE.Color(0x7fb2e5); return; }
      const imgs = await Promise.all(sky.map((id) => this.lib.image(id)));
      this.skyGaps = sky.filter((_, i) => !imgs[i]).map((id) => `image ${id}`);
      if (this.skyGaps.length) { this.scene.background = new THREE.Color(0x7fb2e5); return; }
      const cube = new THREE.CubeTexture(imgs as unknown as HTMLImageElement[]);
      cube.colorSpace = SRGB;
      // no GPU mip pass for the sky cube: under load it came out a level off in a few pixels through the bloom (B8)
      cube.generateMipmaps = false;
      cube.minFilter = THREE.LinearFilter;
      cube.needsUpdate = true;
      this.scene.background = cube;
      this.scene.backgroundIntensity = this.tune.bg;
      this.scene.environment = cube;
      this.scene.environmentIntensity = this.envDiffuse * this.tune.env * this.envScale;
    })();
    return this.skyPending;
  }

  /** Render the current state into the readback target and return RGBA rows top to bottom. */
  async render(): Promise<FrameResult> {
    if (this.skyPending) await this.skyPending;
    if (this.tune.debug === 'skymask') { this.scene.background = null; this.renderer.setClearColor(0x000000, 0); this.scene.fog = null; }
    const t0 = performance.now();
    this.nextNodeFrame();
    this.finalModes();
    this.renderer.setRenderTarget(this.target);
    // the depth of field sizes its own targets on its first pass: the first frame of a new pipeline with it came out
    // one flat colour, so that pipeline draws once more before its first picture is kept
    if (this.tune.dof && this.dofFresh) { this.pipeline.render(); this.nextNodeFrame(); this.dofFresh = false; }
    this.pipeline.render();
    this.renderer.setRenderTarget(null);
    const data = (await this.renderer.readRenderTargetPixelsAsync(this.target, 0, 0, this.width, this.height)) as Uint8Array;
    const gpuMs = performance.now() - t0;
    if (this.preview && this.frameGaps.length) markPreview(data, this.width, this.height, this.frameGaps.length);
    return { pixels: data, width: this.width, height: this.height, gpuMs, missing: [...this.frameGaps] };
  }

  /** Every transparent material that is not an effect lets the finished colour behind it ('final': the sky, Neon) show
   *  through as much as it is transparent: glass in front of the sky shows the sky dimmed by the glass, as Studio does
   *  (it used to clear 'final', and a kitchen window showed black where Studio shows the sky). Its own colour blends into
   *  'output' as usual; only the alpha of 'output' (read by the sky mask alone, which keeps the old way) is not kept. */
  private finalModes(): void {
    if (this.tune.debug === 'skymask') return;
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m || Array.isArray(m) || !m.transparent || m.userData.finalMode) return;
      const nm = m as THREE.NodeMaterial;
      nm.userData.finalMode = 'dim';
      // 'final' keeps (1 - a) of its colour and cover, a being this fragment's opacity: rgb by OneMinusSrcAlpha over a
      // zero colour, alpha by Zero and OneMinusSrcAlpha
      nm.blending = THREE.CustomBlending;
      nm.blendSrc = THREE.SrcAlphaFactor; nm.blendDst = THREE.OneMinusSrcAlphaFactor;
      nm.blendSrcAlpha = THREE.ZeroFactor; nm.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
      const dim = mrt({ final: vec4(0, 0, 0, (output as unknown as ReturnType<typeof vec4>).a) });
      nm.mrtNode = nm.mrtNode ? nm.mrtNode.merge(dim) : dim;
      nm.needsUpdate = true;
    });
  }

  private idTarget: THREE.RenderTarget | null = null;

  /** ID buffer of the current state: every actor, label, prop and effect in a colour of its own (index + 1 in 24 bits),
   *  the world black, no light, no post. legend[i] names index i ("actor:Max", "label:tag", "prop:p1", "fx:poof3"); 0 is
   *  the world and the sky. Nearly transparent world parts (glass under 0.5 opacity) do not hide what is behind them. */
  async renderIds(): Promise<{ pixels: Uint8Array; width: number; height: number; legend: string[] }> {
    this.idTarget ??= new THREE.RenderTarget(this.width, this.height, { type: THREE.UnsignedByteType, depthBuffer: true });
    this.idTarget.texture.colorSpace = THREE.NoColorSpace;
    const legend = [''];
    const swaps: [THREE.Mesh, THREE.Material | THREE.Material[], boolean][] = [];
    const materials = new Map<number, THREE.MeshBasicNodeMaterial>();
    const mat = (i: number) => {
      let m = materials.get(i);
      if (!m) {
        m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
        m.fragmentNode = vec4((i & 255) / 255, ((i >> 8) & 255) / 255, ((i >> 16) & 255) / 255, 1);
        m.toneMapped = false;
        materials.set(i, m);
      }
      return m;
    };
    const walk = (o: THREE.Object3D, id: number) => {
      if (!o.visible) return;
      if (o.userData.idKey) { legend.push(o.userData.idKey as string); id = legend.length - 1; }
      const m = o as THREE.Mesh;
      if (m.isMesh && m.userData.spot) { swaps.push([m, m.material, m.visible]); m.visible = false; return; }
      if (m.isMesh && m !== this.dome) {
        const orig = m.material as THREE.Material;
        const seeThrough = id === 0 && !Array.isArray(orig) && orig.transparent && orig.opacity < 0.5;
        swaps.push([m, m.material, m.visible]);
        if (seeThrough) m.visible = false; else m.material = mat(id);
      }
      for (const c of o.children) walk(c, id);
    };
    for (const c of this.scene.children) walk(c, 0);
    const bg = this.scene.background, fog = this.scene.fog, shadows = this.renderer.shadowMap.enabled, tm = this.renderer.toneMapping;
    const dome = this.dome?.visible ?? false;
    if (this.dome) this.dome.visible = false;
    this.scene.background = null; this.scene.fog = null; this.renderer.shadowMap.enabled = false; this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x000000, 1);
    try {
      this.nextNodeFrame();
      this.renderer.setRenderTarget(this.idTarget);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      const pixels = (await this.renderer.readRenderTargetPixelsAsync(this.idTarget, 0, 0, this.width, this.height)) as Uint8Array;
      return { pixels, width: this.width, height: this.height, legend };
    } finally {
      for (const [m, orig, vis] of swaps) { m.material = orig; m.visible = vis; }
      for (const m of materials.values()) m.dispose();
      if (this.dome) this.dome.visible = dome;
      this.scene.background = bg; this.scene.fog = fog; this.renderer.shadowMap.enabled = shadows; this.renderer.toneMapping = tm;
    }
  }

  /** Same picture on the page canvas (live preview in the app). */
  present(): void {
    this.nextNodeFrame();
    this.pipeline.render();
  }

  /** three advances its node frame only from its requestAnimationFrame loop, and the scene pass and bloom redraw once
   *  per node frame: two of our frames inside one tick gave the previous picture again (DEFECTS B9). Every frame of
   *  ours is a node frame of its own. Pinned three 0.187 (ADR 0003): the field is checked, not assumed. */
  private nextNodeFrame(): void {
    const nf = (this.renderer as unknown as { _nodes?: { nodeFrame?: { update(): void } } })._nodes?.nodeFrame;
    if (!nf) throw new Error('three: у рендерера нет nodeFrame, кадр нельзя перерисовать надёжно');
    nf.update();
  }
}

/** The size a plain part is drawn at (cylinders round on the smaller of Y and Z, balls on the smallest side), as fill() does. */
function drawnSize(p: PartRecord): [number, number, number] {
  let [sx, sy, sz] = p.size;
  if (p.shape === 'cylinder') { const d = Math.min(sy, sz); sy = sz = d; }
  if (p.shape === 'ball') { const d = Math.min(sx, sy, sz); sx = sy = sz = d; }
  return [sx, sy, sz];
}

/** Warehouse 'warm-interior' grade (Warehouse.luau): it replaces the outdoor 'warm-gneef' grade inside rooms. */
const INTERIOR_GRADE = { brightness: 0, contrast: 0.18, saturation: 0.3, tint: [255, 236, 210] };

/** zones/<id>.light.json of a place of blocks (blocky-light.ts lightVolume) */
interface LightVolumeJson { block: number; origin: [number, number, number]; min: [number, number, number]; size: [number, number, number]; levels: string }

/** A beam of sun through a window in the light of a state (decision 51; render-blocky makes it of the shot's `beam`):
 *  where it comes from and the point of the floor it falls on (world studs, at this moment), the radius of its patch
 *  (studs), its strength (1: a little over the sun of the film) and colour (sRGB 0-255). */
export interface BeamState { from: [number, number, number]; to: [number, number, number]; size: number; power: number; color: [number, number, number] }
/** the strength of a beam of power 1, times the film's sun (tune.sun) */
const BEAM_POWER = 4;

/** The sun disc of a lighting preset, measured from Studio frames: radius and soft edge in degrees, finished colour. */
export interface SunDisc { radius: number; edge: number; color: number[] }

/** Preview mark along the bottom of the frame: a dark band with the count of missing assets (software 2D canvas). */
function markPreview(px: Uint8Array, w: number, h: number, n: number): void {
  const bh = Math.max(24, Math.round(h * 0.03));
  const c = new OffscreenCanvas(w, bh);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = 'rgb(20,20,20)';
  g.fillRect(0, 0, w, bh);
  g.fillStyle = 'rgb(255,214,0)';
  g.font = `bold ${Math.round(bh * 0.6)}px sans-serif`;
  g.textBaseline = 'middle';
  g.fillText(`ПРЕДПРОСМОТР · нет ассетов: ${n}`, Math.round(bh * 0.4), bh / 2);
  const band = g.getImageData(0, 0, w, bh).data;
  px.set(band.subarray(0, w * bh * 4), (h - bh) * w * 4);
}

function disposeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    m.geometry?.dispose?.();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    // a material kept over the frames (the picture of a particle) is not thrown away with the frame's own things
    if (Array.isArray(mat)) mat.forEach((y) => { if (!y.userData.shared) y.dispose(); }); else if (mat && !mat.userData.shared) mat.dispose?.();
  });
}
