// The game's own light in the renderer (ADR 0012, decision 47; tune `lighting: 'game'`): no lamps of three.js and no
// shadow map. A block of a place is its texture times what the library baked into its vertices (the face's way, the
// corner's darkness, the levels of sky and block light) through the light map of the moment; a hero or a thing is its
// texture times the light map at the point where it stands and the game's two fixed lamps of its creatures; under them
// a round soft spot on the ground. The sky is the game's: its colour and fog by the time of day, the glow round a low
// sun, the square sun or moon from the game's own pictures.
//
// The game multiplies colours in sRGB: the texture's colour is taken back to sRGB, multiplied there and returned to
// linear for the pass, so a level of the light map is the same on screen as in the game.

import * as THREE from 'three/webgpu';
import { abs, acos, asin, attribute, cameraPosition, clamp, dot, float, materialColor, max, min, mix, mrt, normalWorld, positionWorld, select, smoothstep, sRGBTransferEOTF, sRGBTransferOETF, texture, uniform, positionGeometry, vec2, vec3, vec4 } from 'three/tsl';
import { ENTITY_LAMPS, lightmapTable, type GameSky } from '@sancho/assets/blocky-light';

type V3 = ReturnType<typeof vec3>;
type V4 = ReturnType<typeof vec4>;

/** the colour of the game: back to sRGB, times a multiplier there, linear again */
function inGame(c: V4, k: V3): V4 {
  const s = sRGBTransferOETF(c.rgb as unknown as V3) as unknown as V3;
  return vec4(sRGBTransferEOTF(s.mul(k) as unknown as V3) as unknown as V3, c.a) as unknown as V4;
}

/** The brightness of a face by the way it looks, from its normal (the blocks' own is baked): top 1, bottom 0.5, north
 *  and south 0.8, east and west 0.6. */
function faceWay(): ReturnType<typeof float> {
  const n = normalWorld;
  return select(n.y.greaterThan(0.5), float(1), select(n.y.lessThan(-0.5), float(0.5), select(abs(n.z).greaterThan(abs(n.x)), float(0.8), float(0.6)))) as unknown as ReturnType<typeof float>;
}

/** the game's two lamps of its creatures: 0.4 everywhere, 0.6 of each by its angle, at most 1 */
function entityLamps(): ReturnType<typeof float> {
  const [a, b] = ENTITY_LAMPS;
  const n = normalWorld;
  const s = dot(n, vec3(a[0], a[1], a[2])).max(0).add(dot(n, vec3(b[0], b[1], b[2])).max(0)).mul(0.6).add(0.4);
  return min(s, float(1)) as unknown as ReturnType<typeof float>;
}

const colorUniform = () => uniform(new THREE.Color(1, 1, 1));
export type LightUniform = ReturnType<typeof colorUniform>;

/** The light map of the moment, kept as a 16x16 picture the blocks sample between levels, and what it gives. */
export class GameLight {
  readonly map: THREE.DataTexture;
  /** the light map at the open sky (a far ground, a part of a place that has no light of its own) */
  readonly open: LightUniform = colorUniform();
  /** the colour of the clouds of the moment */
  readonly clouds: LightUniform = colorUniform();
  table: Uint8Array = new Uint8Array(16 * 16 * 4);
  private key = '';
  constructor() {
    this.map = new THREE.DataTexture(new Uint8Array(16 * 16 * 4), 16, 16);
    this.map.magFilter = THREE.LinearFilter; this.map.minFilter = THREE.LinearFilter; this.map.generateMipmaps = false;
    this.map.colorSpace = THREE.NoColorSpace;
  }
  set(sky: GameSky, gamma: number): void {
    const key = JSON.stringify([sky, gamma]);
    if (key === this.key) return;
    this.key = key;
    this.table = lightmapTable(sky, gamma);
    (this.map.image.data as Uint8Array).set(this.table);
    this.map.needsUpdate = true;
    const t = this.table, i = (15 * 16) * 4;
    this.open.value.setRGB(t[i] / 255, t[i + 1] / 255, t[i + 2] / 255);
    this.clouds.value.setRGB(sky.clouds[0], sky.clouds[1], sky.clouds[2]);
  }

  /** a block of a place: its texture times the baked face, corner and levels through the light map */
  blockMaterial(map: THREE.Texture | null): THREE.MeshBasicNodeMaterial {
    const m = new THREE.MeshBasicNodeMaterial();
    m.name = 'game/block';
    if (map) { m.map = map; m.alphaTest = 0.5; }
    const l = attribute('blockLight', 'vec3') as unknown as V3;
    const at = vec2(l.z.add(0.5).div(16), l.y.add(0.5).div(16));
    const k = (texture(this.map, at).rgb as unknown as V3).mul(l.x) as unknown as V3;
    m.colorNode = inGame(materialColor as unknown as V4, k);
    return m;
  }

  /** a part with no light of its own: its face's way under the given light (the open sky by default) */
  partMaterial(map: THREE.Texture | null, light: LightUniform = this.open, entity = false): THREE.MeshBasicNodeMaterial {
    const m = new THREE.MeshBasicNodeMaterial();
    m.name = entity ? 'game/entity' : 'game/part';
    if (map) { m.map = map; m.alphaTest = 0.5; }
    m.colorNode = inGame(materialColor as unknown as V4, (light as unknown as V3).mul(entity ? entityLamps() : faceWay()) as unknown as V3);
    return m;
  }
}

/** A material of a hero or a thing in the game's light: its picture times the light where it stands and the lamps of
 *  the game's creatures; no highlight, no shadow map. `alphaTest` as the cinema material had it. */
export function entityMaterial(light: LightUniform, o: { map?: THREE.Texture | null; alphaTest?: number; color?: THREE.Color } = {}): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'game/entity';
  if (o.map) m.map = o.map;
  if (o.color) m.color.copy(o.color);
  if (o.alphaTest) m.alphaTest = o.alphaTest;
  m.colorNode = inGame(materialColor as unknown as V4, (light as unknown as V3).mul(entityLamps()) as unknown as V3);
  return m;
}

// ---------------------------------------------------------------- the spot under a body

/** The game's spot under a creature: a round soft shadow on the ground, half dark at most, weaker as the body is
 *  higher over the ground (gone two blocks up), dimmer in a dim place. */
export const SPOT = { alpha: 0.6, fade: 2 };
const strengthUniform = () => uniform(0.5);
export type SpotStrength = ReturnType<typeof strengthUniform>;
/** A spot of radius 1 lying flat (the world scales it): it multiplies what is under it by 1 - strength in its middle,
 *  softly to nothing at its rim. */
export function spotMesh(): { mesh: THREE.Mesh; strength: SpotStrength } {
  const strength = strengthUniform();
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.name = 'game/spot';
  // a soft disc: full to 0.75 of its radius, gone at its rim (the game's own picture of it)
  const p = positionGeometry, r = p.x.mul(p.x).add(p.z.mul(p.z)).sqrt();
  const a = clamp(float(1).sub(r).mul(4), float(0), float(1));
  // drawn as the soft effects are: over the finished picture ('final' darkens what is under it by its cover), so the
  // spot darkens the ground after the grade, as the game lays its shadow over the lit ground
  m.mrtNode = mrt({ output: vec4(0), unlit: vec4(0), final: vec4(0, 0, 0, a.mul(strength)) });
  m.polygonOffset = true; m.polygonOffsetFactor = -4; m.polygonOffsetUnits = -4;
  m.userData.finalMode = 'over';
  m.fog = false;
  const g = new THREE.PlaneGeometry(2, 2);
  g.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, m);
  mesh.userData.spot = true;
  mesh.renderOrder = 10;
  return { mesh, strength };
}

// ---------------------------------------------------------------- the sky

/** The size of the game's sun and moon: half the side of the square over its distance (30 and 20 at 100). */
export const SUN_HALF = 0.3, MOON_HALF = 0.2;
/** how far the game sees, studs: its fog closes there (12 chunks of 16 blocks, 2.5 studs a block) */
export const GAME_FAR = 12 * 16 * 2.5;

/** The game's sky as a dome on 'final': the sky's colour above, the fog's at the horizon (as the game's sky plane
 *  sixteen blocks up fades into its fog), the glow round a low sun towards it, the square sun or moon added over. */
export function gameDome(sky: GameSky, sunDir: readonly number[], disc: THREE.Texture | null): THREE.Mesh {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  m.name = 'game/sky';
  const dir = positionWorld.sub(cameraPosition).normalize();
  const up = dir.y as unknown as ReturnType<typeof float>;
  const top = vec3(...sky.sky), fog = vec3(...sky.fog);
  // the share of fog along a ray to a plane 16 blocks up, the fog closing at the game's far distance
  const share = clamp(float(16 * 2.5 / GAME_FAR).div(max(up, float(1e-3))), float(0), float(1));
  let col = mix(top, fog, select(up.greaterThan(0), share, float(1))) as unknown as V3;
  const sd = new THREE.Vector3(...(sunDir as [number, number, number])).normalize();
  const [sr, sg, sb, sa] = sky.sunrise;
  if (sa > 0) {
    // the glow: a fan on the horizon under the sun, strongest at its middle, gone 60 degrees round and 40 up
    const flat = new THREE.Vector3(sd.x, 0, sd.z).normalize();
    const along = dot(vec2(dir.x, dir.z).normalize(), vec2(flat.x, flat.z));
    const round = acos(clamp(along, float(-1), float(1))).mul(180 / Math.PI);
    const elev = asin(clamp(up, float(-1), float(1))).mul(180 / Math.PI);
    const w = smoothstep(float(60), float(0), round).mul(smoothstep(float(40 * sa + 4), float(0), elev.max(0))).mul(sa);
    col = mix(col, vec3(sr, sg, sb), w) as unknown as V3;
  }
  if (disc) {
    // the square on the plane through the sun's point, square to its direction
    const s = sky.moon ? MOON_HALF : SUN_HALF;
    const e1 = new THREE.Vector3().crossVectors(sd, Math.abs(sd.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
    const e2 = new THREE.Vector3().crossVectors(e1, sd).normalize();
    const c = dot(dir, vec3(sd.x, sd.y, sd.z));
    const q = dir.div(max(c, float(1e-3)));
    const u = dot(q, vec3(e1.x, e1.y, e1.z)).div(s * 2).add(0.5), v = dot(q, vec3(e2.x, e2.y, e2.z)).div(s * 2).add(0.5);
    const inside = c.greaterThan(0).and(u.greaterThan(0)).and(u.lessThan(1)).and(v.greaterThan(0)).and(v.lessThan(1));
    const t = texture(disc, vec2(u, v)) as unknown as V4;
    // the game adds its sun and moon over the sky
    const add = (sRGBTransferOETF(t.rgb as unknown as V3) as unknown as V3).mul(t.a);
    col = col.add(select(inside, add, vec3(0))) as unknown as V3;
  }
  m.mrtNode = mrt({ output: vec4(0, 0, 0, 1), unlit: vec4(0), final: vec4(clamp(col, float(0), float(1)) as unknown as V3, 1) });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(4000, 48, 24), m);
  dome.frustumCulled = false;
  dome.renderOrder = -1000;
  return dome;
}
