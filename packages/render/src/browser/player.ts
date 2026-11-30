// The blocky player (ADR 0012): six boxes with a 64x64 skin on their faces, a second layer a little proud of each
// (hair, a hood), the boxes a body wears beside them (a shell, a skirt, tails of hair), the face of the moment on the
// front of the head. Posed from ActorState like the R6 character: the same joints, the body's own sizes and motors
// from the asset. An arm and a leg are drawn in two halves: the lower one turns at the limb's middle by the bend of the
// elbow or the knee the state carries beside the schema's fields (`bend`, degrees a limb; an elbow closes forward, a
// knee backward); a straight joint is the limb's own box.

import * as THREE from 'three/webgpu';
import { abs, dot, float, normalView, positionViewDirection, pow, vec3 } from 'three/tsl';
import { angles, mul, toMatrix, type CFrame } from '@sancho/assets/cframe';
import type { ActorState, CharacterAsset, R6Part } from '@sancho/assets/contract';
import { R6_PARTS } from '@sancho/assets/contract';
import { partCFrames, type Motors } from '@sancho/assets/r6';
import { PLAYER_SIZE, SKIN_PX, extraBox, facePlane, shellMesh, skinBox, skinHalfBox, type BodyModel, type BoxMesh, type ShellCell } from '@sancho/assets/blocky-player';

/** the plane of a face's sticker (a drop of sweat, the sign of anger): STICKER_SPAN skin pixels wide over the head's
 *  front (blocky-skins), in front of a hair of blocks a pixel thick */
function stickerPlane(): BoxMesh {
  const h = 6 * SKIN_PX, z = -(4 + 1.25) * SKIN_PX;
  return { positions: [h, h, z, -h, h, z, -h, -h, z, h, -h, z], normals: [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1], uvs: [0, 0, 1, 0, 1, 1, 0, 1], indices: [0, 2, 1, 0, 3, 2] };
}
import type { Library } from './library.ts';
import { entityMaterial, type LightUniform } from './game-light.ts';

/** A box a body wears on a part: its size and the place of its centre from the part's centre in skin pixels (x to the
 *  actor's right, y up, z to its back), and its own picture. */
export interface PlayerExtra { name: string; attach: R6Part; size: number[]; offset: number[]; image: string; scale?: number; rot?: number[] }
/** A character asset drawn as the blocky player: it names its skin, and the body the skin is drawn for when its arms
 *  are the slim ones (three pixels wide; without `model` the arms are four wide). */
export type PlayerAsset = CharacterAsset & {
  /** `hat`: the head's second layer as blocks `thick` skin pixels deep (a hood with a rim, a fringe that stands off the
   *  face): its cells as rows of five numbers (ShellCell: x, y, z, u, v). Without it the layer is a thin sheet */
  skin: { image: string; layout: 'player-64'; model?: BodyModel; hat?: { thick: number; cells: number[] } }; motors?: Motors; extras?: PlayerExtra[];
};
export const isPlayerAsset = (a: CharacterAsset): a is PlayerAsset => !!(a as Partial<PlayerAsset>).skin;

/** how far the second layer stands off the part, skin pixels: the head's more, as in the game */
const OVER = { Head: 0.5, other: 0.25 };
const ARMS = ['Right Arm', 'Left Arm', 'Right Leg', 'Left Leg'] as const;
type Arm = (typeof ARMS)[number];
const isArm = (p: R6Part): p is Arm => p !== 'Head' && p !== 'Torso';
/** the way the lower half turns: an elbow forward, a knee backward */
const turnOf = (p: Arm) => (p.endsWith('Leg') ? -1 : 1);

function geometry(m: BoxMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(m.normals, 3));
  // the skin is drawn with v down; library textures are flipped on upload
  g.setAttribute('uv', new THREE.Float32BufferAttribute(m.uvs.map((v, i) => (i % 2 ? 1 - v : v)), 2));
  g.setIndex(m.indices);
  return g;
}

export class PlayerView {
  readonly group = new THREE.Group();
  readonly asset: PlayerAsset;
  private readonly lib: Library;
  private base = {} as Record<R6Part, THREE.Mesh>;
  private over = {} as Record<R6Part, THREE.Mesh>;
  /** the lower halves of the arms and the legs: the parts' own meshes of a limb are its upper half */
  private fore = {} as Record<Arm, { base: THREE.Mesh; over: THREE.Mesh }>;
  private faceMesh!: THREE.Mesh;
  private faceMat!: THREE.Material & { map: THREE.Texture | null };
  private stickerMesh!: THREE.Mesh;
  private stickerMat!: THREE.Material & { map: THREE.Texture | null };
  private stickerId = '';
  /** the game's own light (lighting 'game'): the light where the body stands, set by the world every frame */
  private readonly game: { light: LightUniform } | null;
  /** live v2 studio shading uniforms (roughness + soft Blender-style rim light; 0 = v1 unchanged) */
  private readonly style: { roughness?: unknown; rim?: unknown } | null;
  private faceId = '';
  private extras: { mesh: THREE.Mesh; attach: R6Part }[] = [];
  private gaps: string[] = [];
  private faceGap: string | null = null;

  private constructor(asset: PlayerAsset, lib: Library, game: { light: LightUniform } | null, style: { roughness?: unknown; rim?: unknown } | null) { this.asset = asset; this.lib = lib; this.game = game; this.style = style; }

  /** `game`: draw the body in the game's own light (its picture times the light where it stands and the game's two
   *  lamps of its creatures, no highlight) instead of the lamps of the scene */
  static async create(asset: PlayerAsset, lib: Library, game?: { light: LightUniform }, style?: { roughness?: unknown; rim?: unknown }): Promise<PlayerView> {
    const v = new PlayerView(asset, lib, game ?? null, style ?? null);
    await v.build();
    return v;
  }

  private async build(): Promise<void> {
    const skin = await this.lib.texture(this.asset.skin.image);
    if (!skin) this.gaps.push(`image ${this.asset.skin.image}`);
    const make = (alphaTest = 0, withRim = true): THREE.Material & { map: THREE.Texture | null; color: THREE.Color } => {
      if (this.game) return entityMaterial(this.game.light, { alphaTest });
      const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0, ...(alphaTest ? { alphaTest } : {}) });
      if (this.style?.roughness) m.roughnessNode = this.style.roughness as never;
      if (withRim && this.style?.rim) {
        const fresnel = pow(float(1).sub(abs(dot(normalView, positionViewDirection))).max(0), float(2.8));
        m.emissiveNode = vec3(0.95, 0.97, 1.0).mul(fresnel).mul(this.style.rim as never);
      }
      return m;
    };
    const mat = make(), overMat = make(0.5);
    const model = this.asset.skin.model ?? 'wide';
    if (skin) { mat.map = skin; overMat.map = skin; } else mat.color.setRGB(1, 0.84, 0);
    const add = (g: THREE.BufferGeometry, m: THREE.Material, name: string): THREE.Mesh => {
      const mesh = new THREE.Mesh(g, m);
      mesh.name = name;
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      return mesh;
    };
    for (const p of R6_PARTS) {
      this.base[p] = add(geometry(isArm(p) ? skinHalfBox(p, 'upper', 'base', 0, model) : skinBox(p, 'base', 0, model)), mat, `${this.asset.id}.${p}`);
      // without a skin there is no second layer to cut out of it
      const hat = p === 'Head' ? this.asset.skin.hat : undefined;
      const cells: ShellCell[] = [];
      if (hat) for (let i = 0; i + 4 < hat.cells.length; i += 5) cells.push({ x: hat.cells[i], y: hat.cells[i + 1], z: hat.cells[i + 2], u: hat.cells[i + 3], v: hat.cells[i + 4] });
      this.over[p] = add(geometry(hat ? shellMesh(cells, p, hat.thick, model) : isArm(p) ? skinHalfBox(p, 'upper', 'over', OVER.other, model) : skinBox(p, 'over', p === 'Head' ? OVER.Head : OVER.other, model)), overMat, `${this.asset.id}.${p}.over`);
      this.over[p].visible = !!skin;
      if (isArm(p)) {
        this.fore[p] = { base: add(geometry(skinHalfBox(p, 'lower', 'base', 0, model)), mat, `${this.asset.id}.${p}.fore`), over: add(geometry(skinHalfBox(p, 'lower', 'over', OVER.other, model)), overMat, `${this.asset.id}.${p}.fore.over`) };
        this.fore[p].over.visible = !!skin;
      }
    }
    for (const e of this.asset.extras ?? []) {
      const t = await this.lib.texture(e.image);
      if (!t) { this.gaps.push(`image ${e.image}`); continue; }
      const m = make(0.5);
      m.map = t;
      // the box stands at its place on the part: the part's own matrix then carries it
      const g = geometry(extraBox(e.size));
      if (e.scale && e.scale !== 1) g.scale(e.scale, e.scale, e.scale);
      // turned about its own centre before it is put in its place (x, then y, then z)
      if (e.rot) { const d = Math.PI / 180; g.rotateX(e.rot[0] * d); g.rotateY(e.rot[1] * d); g.rotateZ(e.rot[2] * d); }
      g.translate(e.offset[0] * SKIN_PX, e.offset[1] * SKIN_PX, e.offset[2] * SKIN_PX);
      this.extras.push({ mesh: add(g, m, `${this.asset.id}.${e.name}`), attach: e.attach });
    }
    this.faceMat = make(0.5, false);
    this.faceMat.polygonOffset = true; this.faceMat.polygonOffsetFactor = -2; this.faceMat.polygonOffsetUnits = -2;
    this.faceMesh = add(geometry(facePlane()), this.faceMat, `${this.asset.id}.face`);
    this.faceMesh.castShadow = false;
    this.faceMesh.visible = false;
    this.stickerMat = make(0.5, false);
    // a sign is drawn over its own head, never into it (a sweat drop at the head's edge cut by the hood)
    this.stickerMat.depthTest = false; this.stickerMat.depthWrite = false;
    this.stickerMesh = add(geometry(stickerPlane()), this.stickerMat, `${this.asset.id}.sticker`);
    this.stickerMesh.castShadow = false; this.stickerMesh.renderOrder = 20; this.stickerMesh.receiveShadow = false;
    this.stickerMesh.visible = false;
  }

  /** The face of the state; lids more than half down show the same face blinking (`<emotion>.blink`, with the mouth
   *  of the moment), when the emotion has open eyes to shut. */
  async setFace(face: string, eyes = 0): Promise<void> {
    const m = /^(.*?)(\.m[12])?$/.exec(face)!;
    const blink = `${m[1]}.blink${m[2] ?? ''}`;
    const name = eyes >= 0.5 && this.asset.faces[blink] ? blink : face;
    const own = this.asset.faces[name];
    this.faceGap = own ? null : `face ${this.asset.id}/${name}`;
    const id = own ?? this.asset.faces[this.asset.defaultFace];
    // the sticker of the face (`<face>!`): shown with it, hidden without one
    const st = own ? this.asset.faces[`${name}!`] : undefined;
    if ((st ?? '') !== this.stickerId) {
      this.stickerId = st ?? '';
      const t = st ? await this.lib.texture(st) : null;
      this.stickerMat.map = t; this.stickerMat.needsUpdate = true;
      this.stickerMesh.visible = !!t;
    }
    if (!id) return;
    if (id !== this.faceId) {
      this.faceId = id;
      const t = await this.lib.texture(id);
      this.faceMat.map = t;
      this.faceMat.needsUpdate = true;
      this.faceMesh.visible = !!t;
      if (!t) this.faceGap ??= `image ${id}`;
    }
  }

  /** `time`: the film's seconds (a sign on the head pulses with them) */
  update(s: ActorState & { parts?: Partial<Record<R6Part, CFrame>>; bend?: Partial<Record<Arm, number>> }, time = 0): void {
    this.group.visible = s.visible;
    const fk = partCFrames(s.root, s.joints, s.scale, this.asset.motors);
    const cfs = s.parts ? ({ ...fk, ...s.parts } as Record<R6Part, CFrame>) : fk;
    const k = s.scale;
    for (const p of R6_PARTS) {
      const m = toMatrix(cfs[p], k, k, k);
      this.base[p].matrix.fromArray(m); this.over[p].matrix.fromArray(m);
      this.base[p].matrixWorldNeedsUpdate = this.over[p].matrixWorldNeedsUpdate = true;
    }
    for (const a of ARMS) {
      const bend = s.bend?.[a] ?? 0;
      const m = toMatrix(bend ? mul(cfs[a], angles((turnOf(a) * bend * Math.PI) / 180, 0, 0)) : cfs[a], k, k, k);
      this.fore[a].base.matrix.fromArray(m); this.fore[a].over.matrix.fromArray(m);
      this.fore[a].base.matrixWorldNeedsUpdate = this.fore[a].over.matrixWorldNeedsUpdate = true;
    }
    this.faceMesh.matrix.fromArray(toMatrix(cfs.Head, k, k, k));
    this.faceMesh.matrixWorldNeedsUpdate = true;
    // a sign on the head is alive, as the reference's are (the owner, 24.11: «такие эмоции все должна быть анимация
    // всегда везде»): it beats a little larger and smaller three times a second and bobs, never still
    const beat = 1 + 0.1 * Math.sin(time * Math.PI * 2 * 3), bob = 0.12 * SKIN_PX * Math.sin(time * Math.PI * 2 * 1.5);
    this.stickerMesh.matrix.fromArray(toMatrix(cfs.Head, k, k, k)).multiply(new THREE.Matrix4().makeTranslation(0, bob, 0)).multiply(new THREE.Matrix4().makeScale(beat, beat, 1));
    this.stickerMesh.matrixWorldNeedsUpdate = true;
    for (const e of this.extras) { e.mesh.matrix.fromArray(toMatrix(cfs[e.attach], k, k, k)); e.mesh.matrixWorldNeedsUpdate = true; }
  }

  get headDimensions(): readonly number[] { return PLAYER_SIZE.Head; }

  /** ID buffer keys: "<prefix>/head" the head and its face, "<prefix>/hat" the head's second layer, "<prefix>/body" the rest. */
  tagIds(prefix: string): void {
    for (const p of R6_PARTS) {
      this.base[p].userData.idKey = `${prefix}/${p === 'Head' ? 'head' : 'body'}`;
      this.over[p].userData.idKey = `${prefix}/${p === 'Head' ? 'hat' : 'body'}`;
    }
    for (const a of ARMS) this.fore[a].base.userData.idKey = this.fore[a].over.userData.idKey = `${prefix}/body`;
    this.faceMesh.userData.idKey = `${prefix}/head`;
    this.stickerMesh.userData.idKey = `${prefix}/hat`;
    for (const e of this.extras) e.mesh.userData.idKey = `${prefix}/${e.attach === 'Head' ? 'hat' : 'body'}`;
  }

  get missing(): string[] { return [...this.gaps, ...(this.faceGap ? [this.faceGap] : [])]; }
}
