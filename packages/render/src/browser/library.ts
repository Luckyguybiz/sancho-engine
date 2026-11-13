// Browser side of the asset library: JSON records, images and meshes fetched from the library root, cached by id.
// Missing assets are recorded (the renderer never substitutes silently; the caller reports them).

import * as THREE from 'three/webgpu';

/** rbxassetid://123, http://www.roblox.com/asset/?id=123 or rbxasset://path -> library file stem. */
export function assetKey(id: string): string {
  const m = /(?:id=|rbxassetid:\/\/)(\d+)/.exec(id);
  if (m) return m[1];
  return id.replace(/^rbxasset:\/\//, '').replace(/[^A-Za-z0-9._-]+/g, '_');
}

interface MeshJson { positions: number[]; normals: number[] | null; uvs: number[] | null; indices: number[] }

export class Library {
  readonly base: string;
  readonly missing = new Set<string>();
  private images = new Map<string, Promise<HTMLImageElement | ImageBitmap | null>>();
  private textures = new Map<string, Promise<THREE.Texture | null>>();
  private meshes = new Map<string, Promise<THREE.BufferGeometry | null>>();

  constructor(base: string) { this.base = base.replace(/\/$/, ''); }

  async json<T>(rel: string): Promise<T> {
    const r = await fetch(`${this.base}/${rel}`);
    if (!r.ok) throw new Error(`библиотека: нет ${rel} (${r.status})`);
    return r.json() as Promise<T>;
  }

  image(id: string): Promise<HTMLImageElement | ImageBitmap | null> {
    const key = assetKey(id);
    let p = this.images.get(key);
    if (!p) {
      p = (async () => {
        const r = await fetch(`${this.base}/images/${key}.png`);
        if (!r.ok) { this.missing.add(`image ${id}`); return null; }
        return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      })();
      this.images.set(key, p);
    }
    return p;
  }

  texture(id: string, opts: { srgb?: boolean; repeat?: boolean } = {}): Promise<THREE.Texture | null> {
    const k = `${assetKey(id)}|${opts.srgb !== false}|${!!opts.repeat}`;
    let p = this.textures.get(k);
    if (!p) {
      p = this.image(id).then((img) => {
        if (!img) return null;
        const t = new THREE.Texture(img as unknown as HTMLImageElement);
        t.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
        t.flipY = true;
        t.anisotropy = 8;
        if (opts.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.needsUpdate = true;
        return t;
      });
      this.textures.set(k, p);
    }
    return p;
  }

  /** Mesh in Roblox mesh units; Roblox UVs have v down, flipped here for flipY textures. */
  mesh(id: string): Promise<THREE.BufferGeometry | null> {
    const key = assetKey(id);
    let p = this.meshes.get(key);
    if (!p) {
      p = (async () => {
        const r = await fetch(`${this.base}/meshes/${key}.json`);
        if (!r.ok) { this.missing.add(`mesh ${id}`); return null; }
        const m = (await r.json()) as MeshJson;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3));
        if (m.normals) g.setAttribute('normal', new THREE.Float32BufferAttribute(m.normals, 3));
        if (m.uvs) {
          const uv = Float32Array.from(m.uvs);
          for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i];
          g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        }
        g.setIndex(new THREE.Uint32BufferAttribute(m.indices, 1));
        if (!m.normals) g.computeVertexNormals();
        return g;
      })();
      this.meshes.set(key, p);
    }
    return p;
  }
}
