// R6 character from the library: six parts (limbs as boxes with the classic clothing template, the classic head mesh),
// face decal on the head, accessories on their attach parts. update() poses it from ActorState with the same
// forward kinematics as Roblox Motor6Ds.

import * as THREE from 'three/webgpu';
import { mul, toMatrix, type CFrame } from '@sancho/assets/cframe';
import type { ActorState, CharacterAsset, R6Part } from '@sancho/assets/contract';
import { R6_PARTS } from '@sancho/assets/contract';
import { partCFrames, partSize, type Motors } from '@sancho/assets/r6';
import { head as headGeometry, limb } from './geometry.ts';
import { look } from './materials.ts';
import { canvasTexture, type Library } from './library.ts';
import { lidStep, lidTexture } from './eyelids.ts';

export const HEAD_MESH = 'rbxasset://avatar/heads/head.mesh';
const SRGB = THREE.SRGBColorSpace;
const css = (c: readonly number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;

type Img = HTMLImageElement | ImageBitmap;

/** Body colour, then pants, then shirt over pants on the torso; the template keeps its own resolution. */
function composite(part: R6Part, body: readonly number[], shirt: { img: Img; color: readonly number[] } | null, pants: { img: Img; color: readonly number[] } | null): OffscreenCanvas {
  const ref = shirt?.img ?? pants?.img;
  const w = ref ? ref.width : 585, h = ref ? ref.height : 559;
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = css(body);
  g.fillRect(0, 0, w, h);
  const layer = (l: { img: Img; color: readonly number[] }) => {
    if (l.color.every((x) => x >= 254)) { g.drawImage(l.img, 0, 0, w, h); return; }
    const t = new OffscreenCanvas(w, h);
    const tg = t.getContext('2d', { willReadFrequently: true })!;
    tg.drawImage(l.img, 0, 0, w, h);
    tg.globalCompositeOperation = 'multiply';
    tg.fillStyle = css(l.color);
    tg.fillRect(0, 0, w, h);
    tg.globalCompositeOperation = 'destination-in';
    tg.drawImage(l.img, 0, 0, w, h);
    g.drawImage(t, 0, 0);
  };
  const arm = part === 'Left Arm' || part === 'Right Arm';
  const leg = part === 'Left Leg' || part === 'Right Leg';
  if (pants && !arm) layer(pants);
  if (shirt && !leg) layer(shirt);
  return c;
}


export class CharacterView {
  readonly group = new THREE.Group();
  readonly parts = {} as Record<R6Part, THREE.Mesh>;
  private headMesh!: THREE.Mesh;
  private faceMesh!: THREE.Mesh;
  private faceMat!: THREE.MeshStandardNodeMaterial;
  private faceId = '';
  /** what this character lacks in the library (4.2): outfit, clothing images, head mesh, accessories; and the face */
  private gaps: string[] = [];
  private faceGap: string | null = null;
  private lidLevel = 0;
  private eyeGap: string | null = null;
  private headSize: [number, number, number] = [1.25, 1.25, 1.25];
  private headNorm = 1;
  private headPart: [number, number, number] = [1, 1, 1];
  private accessories: { mesh: THREE.Mesh; attach: R6Part; offset: CFrame; scale: [number, number, number]; meshOffset: [number, number, number] }[] = [];
  readonly asset: CharacterAsset;
  private readonly lib: Library;

  private constructor(asset: CharacterAsset, lib: Library) { this.asset = asset; this.lib = lib; }

  static async create(asset: CharacterAsset, outfitId: string, lib: Library): Promise<CharacterView> {
    const v = new CharacterView(asset, lib);
    await v.build(outfitId);
    return v;
  }

  private async build(outfitId: string): Promise<void> {
    const a = this.asset;
    // an unknown outfit is a gap; the first outfit stands in only so a preview has something to show
    if (!a.outfits[outfitId]) this.gaps.push(`outfit ${a.id}/${outfitId}`);
    const outfit = a.outfits[outfitId] ?? Object.values(a.outfits)[0];
    const [shirtImg, pantsImg] = await Promise.all([
      outfit?.shirt ? this.lib.image(outfit.shirt.image) : null,
      outfit?.pants ? this.lib.image(outfit.pants.image) : null,
    ]);
    if (outfit?.shirt && !shirtImg) this.gaps.push(`image ${outfit.shirt.image}`);
    if (outfit?.pants && !pantsImg) this.gaps.push(`image ${outfit.pants.image}`);
    const shirt = shirtImg && outfit?.shirt ? { img: shirtImg, color: outfit.shirt.color } : null;
    const pants = pantsImg && outfit?.pants ? { img: pantsImg, color: outfit.pants.color } : null;
    const plastic = look('Plastic');
    for (const p of R6_PARTS) {
      if (p === 'Head') continue;
      const mat = new THREE.MeshStandardNodeMaterial({ roughness: plastic.roughness, metalness: 0 });
      mat.map = await canvasTexture(composite(p, a.bodyColors[p], shirt, pants));
      const m = new THREE.Mesh(limb(p), mat);
      m.name = `${a.id}.${p}`;
      m.castShadow = true; m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      this.parts[p] = m;
      this.group.add(m);
    }
    // head: classic head mesh from Studio content when the library has it, the built-in barrel otherwise
    const headId = a.head.kind === 'classic' ? HEAD_MESH : a.head.mesh.id;
    const hm = await this.lib.mesh(headId);
    if (!hm) this.gaps.push(`mesh ${headId}`);
    const hg = hm ?? headGeometry();
    hg.computeBoundingBox();
    const bb = hg.boundingBox!;
    // the Head mesh type fits head.mesh (1.2 studs) to the part height (1) and multiplies by Scale: 1.25 studs
    const scale = a.head.kind === 'classic' ? a.head.scale : a.head.mesh.scale;
    // the Head part size scales the mesh too: kids have a 1.36 x 0.68 x 0.68 Head, 0.68 of the standard 2 x 1 x 1
    const hp = (a as CharacterAsset & { bodySizes?: Record<R6Part, readonly number[]> }).bodySizes?.Head;
    this.headPart = hp ? [hp[0] / 2, hp[1], hp[2]] : [1, 1, 1];
    this.headNorm = a.head.kind === 'classic' ? 1 / (bb.max.y - bb.min.y) : 1;
    this.headSize = [(bb.max.x - bb.min.x) * scale[0] * this.headNorm * this.headPart[0], (bb.max.y - bb.min.y) * scale[1] * this.headNorm * this.headPart[1], (bb.max.z - bb.min.z) * scale[2] * this.headNorm * this.headPart[2]];
    const headMat = new THREE.MeshStandardNodeMaterial({ roughness: plastic.roughness, metalness: 0 });
    headMat.color.setRGB(a.bodyColors.Head[0] / 255, a.bodyColors.Head[1] / 255, a.bodyColors.Head[2] / 255, SRGB);
    this.headMesh = new THREE.Mesh(hg, headMat);
    this.headMesh.castShadow = true; this.headMesh.receiveShadow = true; this.headMesh.matrixAutoUpdate = false;
    this.parts.Head = this.headMesh;
    this.group.add(this.headMesh);
    // face: the same head geometry with planar UVs from the front, drawn on top with the decal's alpha
    const fg = hg.clone();
    const pos = fg.getAttribute('position') as THREE.BufferAttribute;
    const sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y;
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      const front = pos.getZ(i) < 0;
      uv[i * 2] = front ? 0.5 - pos.getX(i) / sx : -1;
      uv[i * 2 + 1] = 0.5 + pos.getY(i) / sy;
    }
    fg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.faceMat = new THREE.MeshStandardNodeMaterial({ roughness: plastic.roughness, metalness: 0, transparent: true, alphaTest: 0.05 });
    this.faceMat.polygonOffset = true; this.faceMat.polygonOffsetFactor = -2; this.faceMat.polygonOffsetUnits = -2;
    // the face lies on the opaque head, never in front of the sky: it blends normally. The sky-keeping blend of
    // transparent parts (World.finalModes) took about half of its light (DEFECTS B20: teeth grey, faces duller than Studio)
    this.faceMat.userData.finalMode = 'none';
    this.faceMesh = new THREE.Mesh(fg, this.faceMat);
    this.faceMesh.matrixAutoUpdate = false;
    this.faceMesh.visible = false;
    this.group.add(this.faceMesh);
    // accessories
    for (const acc of outfit?.accessories ?? []) {
      if (!acc.mesh) { this.gaps.push(`accessory ${a.id}/${acc.name}`); continue; }
      const g = await this.lib.mesh(acc.mesh.id);
      if (!g) { this.gaps.push(`mesh ${acc.mesh.id}`); continue; }
      const mat = new THREE.MeshStandardNodeMaterial({ roughness: look(acc.material).roughness, metalness: 0 });
      const tex = acc.textureId ? await this.lib.texture(acc.textureId) : null;
      if (acc.textureId && !tex) this.gaps.push(`image ${acc.textureId}`);
      if (tex) { mat.map = tex; mat.alphaTest = 0.3; }
      else mat.color.setRGB(acc.color[0] / 255, acc.color[1] / 255, acc.color[2] / 255, SRGB);
      const m = new THREE.Mesh(g, mat);
      m.castShadow = true; m.receiveShadow = true; m.matrixAutoUpdate = false;
      this.accessories.push({ mesh: m, attach: acc.attach, offset: acc.offset, scale: [...acc.mesh.scale] as [number, number, number], meshOffset: [...acc.mesh.offset] as [number, number, number] });
      this.group.add(m);
    }
  }

  /** The face of the state, and how far its eyelids are down (ActorState.eyes; 0 open). */
  async setFace(face: string, eyes = 0): Promise<void> {
    // the character's own face for an emotion, else any warehouse face by key (roar, tired, w_...), else its default
    const table = await this.lib.faces();
    const own = this.asset.faces[face] ?? table[face] ?? (face.startsWith('rbx') || /^\d+$/.test(face) ? face : null);
    // an unknown emotion is a gap (4.2); the default face stands in only for a preview
    this.faceGap = own ? null : `face ${this.asset.id}/${face}`;
    const id = own ?? this.asset.faces[this.asset.defaultFace] ?? table[this.asset.defaultFace];
    if (!id) { this.faceGap ??= `face ${this.asset.id}/${this.asset.defaultFace}`; return; }
    const level = lidStep(eyes);
    if (id !== this.faceId || level !== this.lidLevel) {
      this.faceId = id;
      this.lidLevel = level;
      // lids down: the same picture with its eyes wiped down to the lash line; a face without a pair of eyes cannot close them
      const lids = level > 0 ? await lidTexture(this.lib, id, level) : null;
      const t = lids ?? await this.lib.texture(id);
      this.eyeGap = level > 0 && !lids && t ? `eyes ${this.asset.id}/${face}` : null;
      this.faceMat.map = t;
      this.faceMat.needsUpdate = true;
      this.faceMesh.visible = !!t;
    }
    if (!this.faceMat.map) this.faceGap ??= `image ${id}`;
  }

  update(s: ActorState & { parts?: Partial<Record<R6Part, CFrame>> }): void {
    this.group.visible = s.visible;
    // the core may hand over finished part CFrames (rigs with non-default sizes); otherwise forward kinematics of R6
    const fk = partCFrames(s.root, s.joints, s.scale, (this.asset as CharacterAsset & { motors?: Motors }).motors);
    const cfs = s.parts ? { ...fk, ...s.parts } as Record<R6Part, CFrame> : fk;
    const k = s.scale;
    const sizes = (this.asset as CharacterAsset & { bodySizes?: Record<R6Part, readonly number[]> }).bodySizes;
    for (const p of R6_PARTS) {
      const m = this.parts[p];
      if (p === 'Head') continue;
      const sz = sizes?.[p] ? [sizes[p][0] * k, sizes[p][1] * k, sizes[p][2] * k] : partSize(p, k);
      m.matrix.fromArray(toMatrix(cfs[p], sz[0], sz[1], sz[2]));
      m.matrixWorldNeedsUpdate = true;
    }
    const hs = this.asset.head.kind === 'classic' ? this.asset.head.scale : this.asset.head.mesh.scale;
    const n = this.headNorm * k;
    const hp = this.headPart;
    const hm = toMatrix(cfs.Head, hs[0] * n * hp[0], hs[1] * n * hp[1], hs[2] * n * hp[2]);
    this.headMesh.matrix.fromArray(hm);
    this.faceMesh.matrix.fromArray(hm);
    this.headMesh.matrixWorldNeedsUpdate = this.faceMesh.matrixWorldNeedsUpdate = true;
    for (const a of this.accessories) {
      const base = cfs[a.attach];
      const off: CFrame = [a.offset[0] * k, a.offset[1] * k, a.offset[2] * k, ...a.offset.slice(3)] as unknown as CFrame;
      const w = mul(base, off);
      const mo: CFrame = [a.meshOffset[0] * k, a.meshOffset[1] * k, a.meshOffset[2] * k, 1, 0, 0, 0, 1, 0, 0, 0, 1];
      a.mesh.matrix.fromArray(toMatrix(mul(w, mo), a.scale[0] * k, a.scale[1] * k, a.scale[2] * k));
      a.mesh.matrixWorldNeedsUpdate = true;
    }
    if (s.opacity !== undefined && s.opacity < 1) {
      this.group.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) { m.transparent = true; m.opacity = s.opacity!; } });
    }
  }

  get headDimensions(): readonly number[] { return this.headSize; }

  /** ID buffer keys of the meshes: "<prefix>/head" the bare head and its face, "<prefix>/hat" what sits on the head
   *  (hair, hats, glasses), "<prefix>/body" limbs, torso and the other accessories. */
  tagIds(prefix: string): void {
    for (const p of R6_PARTS) if (p !== 'Head') this.parts[p].userData.idKey = `${prefix}/body`;
    this.headMesh.userData.idKey = `${prefix}/head`;
    this.faceMesh.userData.idKey = `${prefix}/head`;
    for (const a of this.accessories) a.mesh.userData.idKey = `${prefix}/${a.attach === 'Head' ? 'hat' : 'body'}`;
  }

  /** What the character lacks for the current outfit and face (requirement 4.2). */
  get missing(): string[] { return [...this.gaps, ...(this.faceGap ? [this.faceGap] : []), ...(this.eyeGap ? [this.eyeGap] : [])]; }
}
