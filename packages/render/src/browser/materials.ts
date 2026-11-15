// Roblox Enum.Material -> physically based parameters. Roblox's own material textures are not shipped with Studio
// (downloaded on demand), so the look comes from roughness, metalness and colour; textures arrive with the library (M2).

import * as THREE from 'three/webgpu';
import { abs, attribute, dot, float, max, mix, normalGeometry, normalView, normalWorld, positionGeometry, positionViewDirection, positionWorld, select, texture, triplanarTexture, vec2, vec4 } from 'three/tsl';

export interface MaterialLook { roughness: number; metalness: number; emissive?: number; glass?: boolean; envIntensity?: number }

const LOOK: Record<string, MaterialLook> = {
  Plastic: { roughness: 0.62, metalness: 0 },
  SmoothPlastic: { roughness: 0.42, metalness: 0 },
  Wood: { roughness: 0.8, metalness: 0 },
  WoodPlanks: { roughness: 0.8, metalness: 0 },
  Metal: { roughness: 0.42, metalness: 0.55 },
  DiamondPlate: { roughness: 0.38, metalness: 0.6 },
  CorrodedMetal: { roughness: 0.7, metalness: 0.4 },
  Foil: { roughness: 0.25, metalness: 0.8 },
  Concrete: { roughness: 0.92, metalness: 0 },
  Brick: { roughness: 0.92, metalness: 0 },
  Cobblestone: { roughness: 0.92, metalness: 0 },
  Pavement: { roughness: 0.92, metalness: 0 },
  Asphalt: { roughness: 0.95, metalness: 0 },
  Slate: { roughness: 0.85, metalness: 0 },
  Granite: { roughness: 0.8, metalness: 0 },
  Marble: { roughness: 0.45, metalness: 0 },
  Grass: { roughness: 0.98, metalness: 0 },
  LeafyGrass: { roughness: 0.98, metalness: 0 },
  Sand: { roughness: 0.98, metalness: 0 },
  Fabric: { roughness: 0.98, metalness: 0 },
  Carpet: { roughness: 0.98, metalness: 0 },
  Ice: { roughness: 0.15, metalness: 0 },
  Glass: { roughness: 0.08, metalness: 0.1, glass: true },
  Neon: { roughness: 1, metalness: 0, emissive: 1 },
  ForceField: { roughness: 1, metalness: 0, emissive: 0.6 },
};

export function look(material: string): MaterialLook {
  return LOOK[material] ?? LOOK.Plastic;
}

export interface MaterialOptions {
  material: string;
  transparency: number;
  map?: THREE.Texture | null;
  /** Roblox material colour map captured from Studio (white part, flat light), normalised to white SmoothPlastic.
   *  part: the geometry carries a per-instance "partSize" (studs) and the map lies on the faces of the part, from its
   *  maximum corner, as Roblox anchors it (measured: studio_assets.py matprobe); otherwise world-aligned triplanar. */
  detail?: { map: THREE.Texture; studs: number; strength: number; part?: boolean; gain?: [number, number, number]; contrast?: number } | null;
  vertexColors?: boolean;
  side?: THREE.Side;
}

/** One material per (Roblox material, transparency bucket, texture). Instance colours come from instanceColor. */
/** Cover of a soft ball seen from the camera (a puff of dust, not a ball): 1 - r^2 of the projected radius (the squared
 *  cosine between the surface normal and the view), times two, so the puff carries as much cover over its disc as the
 *  ball of that transparency the core made, gathered to the middle and gone at the outline. */
export function softCover(opacity: number): ReturnType<typeof float> {
  const c = abs(dot(normalView, positionViewDirection));
  return c.mul(c).mul(2 * opacity).min(1) as unknown as ReturnType<typeof float>;
}

type V4 = ReturnType<typeof vec4>;

/** A material's own constants from the library (materials/index.json): contrast around the map's average colour (its
 *  last mip), then a gain per channel, as measured against Studio (the granny-loud lawn was darker, flatter and greener
 *  than Studio's). No constants: the map as captured. */
function tuned(col: V4, d: { map: THREE.Texture; gain?: [number, number, number]; contrast?: number }): V4 {
  let c = col;
  if (d.contrast && d.contrast !== 1) {
    const avg = texture(d.map, vec2(0.5, 0.5)).level(float(12)) as unknown as V4;
    c = avg.add(c.sub(avg).mul(d.contrast)).max(0) as unknown as V4;
  }
  if (d.gain) c = c.mul(vec4(d.gain[0], d.gain[1], d.gain[2], 1)) as unknown as V4;
  return c;
}

export function makeMaterial(o: MaterialOptions): THREE.MeshStandardNodeMaterial {
  const l = look(o.material);
  const m = new THREE.MeshStandardNodeMaterial({ roughness: l.roughness, metalness: l.metalness });
  m.name = `${o.material}${o.transparency ? '/t' + o.transparency.toFixed(2) : ''}`;
  // a textured mesh is opaque with its picture's alpha as a cut, like an accessory: as a transparent material it took
  // the sky-keeping blend and half of its light (B20)
  if (o.map) { m.map = o.map; m.alphaTest = 0.5; }
  else if (o.detail && o.detail.part) {
    // on the part: studs from its maximum corner, the face picked by the geometry normal; the captured top view has the
    // X axis down the image and Z across, and Roblox runs the long side of bricks and planks along X on every face
    // (along Z on the X faces)
    const size = attribute('partSize', 'vec3');
    const d = positionGeometry.mul(size).sub(size.mul(0.5)).div(o.detail.studs);
    const n = abs(normalGeometry);
    const uv = select(n.y.greaterThan(max(n.x, n.z)), vec2(d.z, d.x), select(n.z.greaterThan(n.x), vec2(d.y, d.x), vec2(d.y, d.z))).add(0.5);
    m.colorNode = mix(vec4(1, 1, 1, 1), tuned(texture(o.detail.map, uv) as unknown as V4, o.detail), float(o.detail.strength));
  } else if (o.detail) {
    // world-aligned triplanar tiling: the instance colour multiplies it like Part.Color tints a Roblox material
    const tex = triplanarTexture(texture(o.detail.map), null, null, float(1 / o.detail.studs), positionWorld, normalWorld);
    // strength 0 is a plain colour, 1 the full captured colour map
    m.colorNode = mix(vec4(1, 1, 1, 1), tuned(tex as unknown as V4, o.detail), float(o.detail.strength));
  }
  let opacity = 1 - o.transparency;
  if (l.glass) opacity = Math.min(opacity, 0.45 + 0.4 * (1 - o.transparency));
  if (opacity < 0.999) { m.transparent = true; m.opacity = opacity; m.depthWrite = opacity > 0.6; }
  if (l.emissive) {
    // Neon is unlit and glows: the instance colour drives emission through the node graph in world.ts
    m.userData.neon = l.emissive;
  }
  if (o.side !== undefined) m.side = o.side;
  // CSG union meshes carry the colour of every operand per vertex; the instance colour is white for them
  if (o.vertexColors) m.vertexColors = true;
  return m;
}
