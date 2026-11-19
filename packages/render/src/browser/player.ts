// The blocky player (ADR 0012): six boxes with a 64x64 skin on their faces, a second layer a little proud of each
// (hair, a hood, a shell), the face of the moment on the front of the head. Posed from ActorState like the R6
// character: the same joints, the body's own sizes and motors from the asset.

import * as THREE from 'three/webgpu';
import { toMatrix, type CFrame } from '@sancho/assets/cframe';
import type { ActorState, CharacterAsset, R6Part } from '@sancho/assets/contract';
import { R6_PARTS } from '@sancho/assets/contract';
import { partCFrames, type Motors } from '@sancho/assets/r6';
import { PLAYER_SIZE, facePlane, skinBox, type BoxMesh } from '@sancho/assets/blocky-player';
import type { Library } from './library.ts';

/** A character asset drawn as the blocky player: it names its skin. */
export type PlayerAsset = CharacterAsset & { skin: { image: string; layout: 'player-64' }; motors?: Motors };
export const isPlayerAsset = (a: CharacterAsset): a is PlayerAsset => !!(a as Partial<PlayerAsset>).skin;

/** how far the second layer stands off the part, skin pixels: the head's more, as in the game */
const OVER = { Head: 0.5, other: 0.25 };
/** the faces a lowered lid does not replace: their eyes are shut already */
const SHUT = new Set(['closed', 'cry', 'cry2', 'joy', 'joy2']);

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
  private faceMesh!: THREE.Mesh;
  private faceMat!: THREE.MeshStandardNodeMaterial;
  private faceId = '';
  private gaps: string[] = [];
  private faceGap: string | null = null;

  private constructor(asset: PlayerAsset, lib: Library) { this.asset = asset; this.lib = lib; }

  static async create(asset: PlayerAsset, lib: Library): Promise<PlayerView> {
    const v = new PlayerView(asset, lib);
    await v.build();
    return v;
  }

  private async build(): Promise<void> {
    const skin = await this.lib.texture(this.asset.skin.image);
    if (!skin) this.gaps.push(`image ${this.asset.skin.image}`);
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
    const overMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0, alphaTest: 0.5 });
    if (skin) { mat.map = skin; overMat.map = skin; } else mat.color.setRGB(1, 0.84, 0);
    const add = (g: THREE.BufferGeometry, m: THREE.Material, name: string): THREE.Mesh => {
      const mesh = new THREE.Mesh(g, m);
      mesh.name = name;
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      return mesh;
    };
    for (const p of R6_PARTS) {
      this.base[p] = add(geometry(skinBox(p, 'base', 0)), mat, `${this.asset.id}.${p}`);
      // without a skin there is no second layer to cut out of it
      this.over[p] = add(geometry(skinBox(p, 'over', p === 'Head' ? OVER.Head : OVER.other)), overMat, `${this.asset.id}.${p}.over`);
      this.over[p].visible = !!skin;
    }
    this.faceMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0, alphaTest: 0.5 });
    this.faceMat.polygonOffset = true; this.faceMat.polygonOffsetFactor = -2; this.faceMat.polygonOffsetUnits = -2;
    this.faceMesh = add(geometry(facePlane()), this.faceMat, `${this.asset.id}.face`);
    this.faceMesh.castShadow = false;
    this.faceMesh.visible = false;
  }

  /** The face of the state; lids more than half down show the closed face (its eyes are a drawn line). */
  async setFace(face: string, eyes = 0): Promise<void> {
    const name = eyes >= 0.5 && !SHUT.has(face) && this.asset.faces.closed ? 'closed' : face;
    const own = this.asset.faces[name];
    this.faceGap = own ? null : `face ${this.asset.id}/${name}`;
    const id = own ?? this.asset.faces[this.asset.defaultFace];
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

  update(s: ActorState & { parts?: Partial<Record<R6Part, CFrame>> }): void {
    this.group.visible = s.visible;
    const fk = partCFrames(s.root, s.joints, s.scale, this.asset.motors);
    const cfs = s.parts ? ({ ...fk, ...s.parts } as Record<R6Part, CFrame>) : fk;
    const k = s.scale;
    for (const p of R6_PARTS) {
      const m = toMatrix(cfs[p], k, k, k);
      this.base[p].matrix.fromArray(m); this.over[p].matrix.fromArray(m);
      this.base[p].matrixWorldNeedsUpdate = this.over[p].matrixWorldNeedsUpdate = true;
    }
    this.faceMesh.matrix.fromArray(toMatrix(cfs.Head, k, k, k));
    this.faceMesh.matrixWorldNeedsUpdate = true;
  }

  get headDimensions(): readonly number[] { return PLAYER_SIZE.Head; }

  /** ID buffer keys: "<prefix>/head" the head and its face, "<prefix>/hat" the head's second layer, "<prefix>/body" the rest. */
  tagIds(prefix: string): void {
    for (const p of R6_PARTS) {
      this.base[p].userData.idKey = `${prefix}/${p === 'Head' ? 'head' : 'body'}`;
      this.over[p].userData.idKey = `${prefix}/${p === 'Head' ? 'hat' : 'body'}`;
    }
    this.faceMesh.userData.idKey = `${prefix}/head`;
  }

  get missing(): string[] { return [...this.gaps, ...(this.faceGap ? [this.faceGap] : [])]; }
}
