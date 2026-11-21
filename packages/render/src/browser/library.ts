// Browser side of the asset library: JSON records, images and meshes fetched from the library root, cached by id.
// Missing assets are recorded (the renderer never substitutes silently; the caller reports them).

import * as THREE from 'three/webgpu';

import { libraryKey } from '@sancho/assets/keys';

/** Library file stem of an asset id (see packages/assets/src/keys.ts). */
export const assetKey = libraryKey;

interface MeshJson { positions: number[]; normals: number[] | null; uvs: number[] | null; colors?: number[] | null; indices: number[]; light?: number[] }

const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const linearToSrgb = (v: number) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

/** Mip levels computed here, a 2x2 box in linear light like the GPU pass: the GPU mip pass of a fresh page sometimes
 *  came out one level off in a few pixels (DEFECTS B6), these bytes are the same on every run. */
export async function mipChain(img: ImageBitmap, srgb: boolean): Promise<ImageBitmap[]> {
  let w = img.width, h = img.height;
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  let px: Uint8ClampedArray = g.getImageData(0, 0, w, h).data;
  const levels: ImageBitmap[] = [img];
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1);
    const out = new Uint8ClampedArray(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      const y0 = Math.min(h - 1, 2 * y), y1 = Math.min(h - 1, 2 * y + 1);
      for (let x = 0; x < nw; x++) {
        const x0 = Math.min(w - 1, 2 * x), x1 = Math.min(w - 1, 2 * x + 1);
        const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, cc = (y1 * w + x0) * 4, d = (y1 * w + x1) * 4, o = (y * nw + x) * 4;
        for (let k = 0; k < 3; k++) {
          out[o + k] = srgb
            ? linearToSrgb((SRGB_TO_LINEAR[px[a + k]] + SRGB_TO_LINEAR[px[b + k]] + SRGB_TO_LINEAR[px[cc + k]] + SRGB_TO_LINEAR[px[d + k]]) / 4)
            : Math.round((px[a + k] + px[b + k] + px[cc + k] + px[d + k]) / 4);
        }
        out[o + 3] = Math.round((px[a + 3] + px[b + 3] + px[cc + 3] + px[d + 3]) / 4);
      }
    }
    levels.push(await createImageBitmap(new ImageData(out, nw, nh), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
    px = out; w = nw; h = nh;
  }
  return levels;
}

/** A texture from a drawn canvas (price tags, clothing) with its mip levels from the CPU, like library images (B8). */
export async function canvasTexture(canvas: OffscreenCanvas | HTMLCanvasElement, srgb = true): Promise<THREE.Texture> {
  const bmp = await createImageBitmap(canvas, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(bmp as unknown as HTMLImageElement);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.flipY = true;
  t.anisotropy = 8;
  t.mipmaps = (await mipChain(bmp, srgb)) as unknown as typeof t.mipmaps;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

export class Library {
  readonly base: string;
  readonly missing = new Set<string>();
  private images = new Map<string, Promise<HTMLImageElement | ImageBitmap | null>>();
  private textures = new Map<string, Promise<THREE.Texture | null>>();
  private meshes = new Map<string, Promise<THREE.BufferGeometry | null>>();
  private meshIndex: Promise<Set<string>> | null = null;
  private faceTable: Promise<Record<string, string>> | null = null;
  /** the library's pictures are pixel art (a world of blocks, ADR 0012): a texel stays a sharp square when it is larger
   *  than a pixel of the frame. Set from library.json before the first texture is made. */
  pixel = false;
  /** the game's own light (tune lighting 'game'): a mesh of a block world takes its baked light (`light`: the face,
   *  the corner, the levels of sky and blocks) as the attribute blockLight. Set before the first mesh is made. */
  gameLight = false;

  /** faces.json: every warehouse face key -> texture id (empty when the library has none). */
  faces(): Promise<Record<string, string>> {
    this.faceTable ??= this.json<Record<string, string>>('faces.json').catch(() => ({}));
    return this.faceTable;
  }

  private unavailableSet: Promise<Set<string>> | null = null;
  /** Meshes Roblox itself cannot load (meshes/unavailable.json): Studio draws nothing for them, and neither do we. */
  async unavailable(id: string): Promise<boolean> {
    this.unavailableSet ??= fetch(`${this.base}/meshes/unavailable.json`).then(async (r) => new Set<string>(r.ok ? ((await r.json()) as string[]).map((x) => assetKey(x)) : [])).catch(() => new Set<string>());
    return (await this.unavailableSet).has(assetKey(id));
  }

  /** Whether the library has a mesh, without fetching it (meshes/index.json lists the stems). */
  async hasMesh(id: string): Promise<boolean> {
    this.meshIndex ??= fetch(`${this.base}/meshes/index.json`).then(async (r) => new Set<string>(r.ok ? ((await r.json()) as string[]) : [])).catch(() => new Set<string>());
    return (await this.meshIndex).has(assetKey(id));
  }

  constructor(base: string) { this.base = base.replace(/\/$/, ''); }

  async json<T>(rel: string): Promise<T> {
    const r = await fetch(`${this.base}/${rel}`);
    if (!r.ok) throw new Error(`библиотека: нет ${rel} (${r.status})`);
    return r.json() as Promise<T>;
  }

  image(id: string): Promise<HTMLImageElement | ImageBitmap | null> {
    const key = id.startsWith('materials/') ? id : assetKey(id);
    let p = this.images.get(key);
    if (!p) {
      p = (async () => {
        const r = await fetch(id.startsWith('materials/') ? `${this.base}/${id}.png` : `${this.base}/images/${key}.png`);
        if (!r.ok) { this.missing.add(`image ${id}`); return null; }
        return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      })();
      this.images.set(key, p);
    }
    return p;
  }

  texture(id: string, opts: { srgb?: boolean; repeat?: boolean } = {}): Promise<THREE.Texture | null> {
    const k = `${id.startsWith('materials/') ? id : assetKey(id)}|${opts.srgb !== false}|${!!opts.repeat}`;
    let p = this.textures.get(k);
    if (!p) {
      p = this.image(id).then(async (img) => {
        if (!img) return null;
        const t = new THREE.Texture(img as unknown as HTMLImageElement);
        t.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
        t.flipY = true;
        t.anisotropy = 8;
        // mip levels from the CPU, never the GPU pass (DEFECTS B6)
        if (img instanceof ImageBitmap) t.mipmaps = await mipChain(img, opts.srgb !== false) as unknown as typeof t.mipmaps;
        if (opts.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
        if (this.pixel) t.magFilter = THREE.NearestFilter;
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
        if (m.colors) {
          // sRGB colours of CSG operands, linear for the shader
          const c = new Float32Array(m.colors.length), tmp = new THREE.Color();
          for (let i = 0; i < c.length; i += 3) { tmp.setRGB(m.colors[i], m.colors[i + 1], m.colors[i + 2], THREE.SRGBColorSpace); c[i] = tmp.r; c[i + 1] = tmp.g; c[i + 2] = tmp.b; }
          g.setAttribute('color', new THREE.BufferAttribute(c, 3));
        }
        if (this.gameLight && m.light) g.setAttribute('blockLight', new THREE.Float32BufferAttribute(m.light, 3));
        g.setIndex(new THREE.Uint32BufferAttribute(m.indices, 1));
        if (!m.normals) g.computeVertexNormals();
        return g;
      })();
      this.meshes.set(key, p);
    }
    return p;
  }
}
