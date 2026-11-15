// Roblox binary place/model reader (.rbxl/.rbxm, rbx-dom binary format): chunks META, SSTR, INST, PROP, PRNT, END,
// each LZ4 or zstd compressed. Covers the value types our scenes use; an unknown type leaves the property out and is
// counted, so the rest of the file still reads. Port of the Python proof (packages/assets/studio/rbxl.py).

import fs from 'node:fs';
import zlib from 'node:zlib';

export type RbxValue = string | number | boolean | number[] | Buffer | { p: number[]; r: number[] } | null | RbxValue[];

export class Inst {
  readonly ref: number;
  readonly cls: string;
  props: Record<string, RbxValue> = {};
  parent: Inst | null = null;
  children: Inst[] = [];
  constructor(ref: number, cls: string) { this.ref = ref; this.cls = cls; }
  get name(): string { const v = this.props.Name; return typeof v === 'string' ? v : this.cls; }
  child(name: string): Inst | undefined { return this.children.find((c) => c.name === name); }
  path(): string { const p: string[] = []; for (let x: Inst | null = this; x; x = x.parent) p.push(x.name); return p.reverse().join('.'); }
  *descendants(): Generator<Inst> { const st = [...this.children]; while (st.length) { const c = st.pop()!; yield c; st.push(...c.children); } }
  isA(...names: string[]): boolean { return names.includes(this.cls); }
  ancestor(cls: string): Inst | null { for (let x = this.parent; x; x = x.parent) if (x.cls === cls) return x; return null; }
}

export interface Place { meta: Record<string, string>; insts: Map<number, Inst>; roots: Inst[]; unknown: Map<string, number>; classes: Set<string> }

const MAGIC = Buffer.from('<roblox!\x89\xff\r\n\x1a\n', 'latin1');

function lz4Block(src: Buffer, size: number): Buffer {
  const dst = Buffer.alloc(size);
  let i = 0, o = 0;
  while (i < src.length) {
    const tok = src[i++];
    let lit = tok >> 4;
    if (lit === 15) { let b; do { b = src[i++]; lit += b; } while (b === 255); }
    src.copy(dst, o, i, i + lit); i += lit; o += lit;
    if (i >= src.length) break;
    const off = src[i] | (src[i + 1] << 8); i += 2;
    let ml = tok & 15;
    if (ml === 15) { let b; do { b = src[i++]; ml += b; } while (b === 255); }
    ml += 4;
    const start = o - off;
    for (let k = 0; k < ml; k++) dst[o++] = dst[start + k];
  }
  if (o !== size) throw new Error(`lz4: ${o} байт вместо ${size}`);
  return dst;
}

class Reader {
  b: Buffer; i = 0;
  constructor(b: Buffer) { this.b = b; }
  take(n: number): Buffer { const v = this.b.subarray(this.i, this.i + n); this.i += n; return v; }
  u8() { return this.b[this.i++]; }
  u32() { const v = this.b.readUInt32LE(this.i); this.i += 4; return v; }
  i32() { const v = this.b.readInt32LE(this.i); this.i += 4; return v; }
  f32() { const v = this.b.readFloatLE(this.i); this.i += 4; return v; }
  f64() { const v = this.b.readDoubleLE(this.i); this.i += 8; return v; }
  str(): Buffer { return this.take(this.u32()); }
  left() { return this.b.length - this.i; }
  /** n values of width bytes, stored byte-plane interleaved, big-endian inside a value */
  interleaved(n: number, width: number): Buffer[] {
    const raw = this.take(n * width), out: Buffer[] = [];
    for (let j = 0; j < n; j++) { const v = Buffer.alloc(width); for (let k = 0; k < width; k++) v[k] = raw[k * n + j]; out.push(v); }
    return out;
  }
  i32s(n: number): number[] { return this.interleaved(n, 4).map((x) => { const u = x.readUInt32BE(0); return (u >>> 1) ^ -(u & 1); }); }
  u32s(n: number): number[] { return this.interleaved(n, 4).map((x) => x.readUInt32BE(0)); }
  i64s(n: number): number[] { return this.interleaved(n, 8).map((x) => { const u = x.readBigUInt64BE(0); return Number((u >> 1n) ^ -(u & 1n)); }); }
  f32s(n: number): number[] {
    return this.interleaved(n, 4).map((x) => {
      const u = x.readUInt32BE(0);
      const v = ((u >>> 1) | ((u & 1) << 31)) >>> 0;
      const t = Buffer.alloc(4); t.writeUInt32LE(v, 0); return t.readFloatLE(0);
    });
  }
  refs(n: number): number[] { let acc = 0; return this.i32s(n).map((d) => (acc += d)); }
}

export const SPECIAL: Readonly<Record<number, number[]>> = (() => {
  const vecs: Record<number, number[]> = { 0: [1, 0, 0], 1: [0, 1, 0], 2: [0, 0, 1], 3: [-1, 0, 0], 4: [0, -1, 0], 5: [0, 0, -1] };
  const t: Record<number, number[]> = {};
  for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) {
    if (a % 3 === b % 3) continue;
    // the id names the first two COLUMNS (the right and up vectors); a CFrame stores rows. Checked on hub-v003 as
    // backends/studio/tools/rbxl.py was (14 Nov): Mark_pair_a looks at Mark_pair_b only this way, as Studio reads it;
    // the rows before turned every part with a special id the other way round (its inverse rotation)
    const c0 = vecs[a], c1 = vecs[b];
    const c2 = [c0[1] * c1[2] - c0[2] * c1[1], c0[2] * c1[0] - c0[0] * c1[2], c0[0] * c1[1] - c0[1] * c1[0]];
    t[6 * a + b + 1] = [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[2], c1[2], c2[2]].map((v) => v + 0); // no -0
  }
  return t;
})();

function readValues(r: Reader, t: number, n: number, sstr: Buffer[]): RbxValue[] | null {
  const zip = (...cols: number[][]) => Array.from({ length: n }, (_, i) => cols.map((c) => c[i]));
  switch (t) {
    // strings are usually text; binary blobs stored as strings (ChildData, MeshData) stay bytes
    case 0x01: return Array.from({ length: n }, () => { const b = r.str(); const t = b.toString('utf8'); return t.includes('\uFFFD') ? Buffer.from(b) : t; });
    case 0x02: return Array.from(r.take(n), (x) => !!x);
    case 0x03: return r.i32s(n);
    case 0x04: return r.f32s(n);
    case 0x05: return Array.from({ length: n }, () => r.f64());
    case 0x06: { const s = r.f32s(n), o = r.i32s(n); return zip(s, o); }
    case 0x07: { const sx = r.f32s(n), sy = r.f32s(n), ox = r.i32s(n), oy = r.i32s(n); return zip(sx, ox, sy, oy); }
    case 0x08: return Array.from({ length: n }, () => [r.f32(), r.f32(), r.f32(), r.f32(), r.f32(), r.f32()]);
    case 0x09: case 0x0a: return Array.from(r.take(n));
    case 0x0b: return r.u32s(n);
    case 0x0c: { const a = r.f32s(n), b = r.f32s(n), c = r.f32s(n); return zip(a, b, c); }
    case 0x0d: { const a = r.f32s(n), b = r.f32s(n); return zip(a, b); }
    case 0x0e: { const a = r.f32s(n), b = r.f32s(n), c = r.f32s(n); return zip(a, b, c); }
    case 0x10: {
      const rots: number[][] = [];
      for (let i = 0; i < n; i++) {
        const k = r.u8();
        if (k === 0) rots.push(Array.from({ length: 9 }, () => r.f32()));
        else rots.push(SPECIAL[k] ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]);
      }
      const x = r.f32s(n), y = r.f32s(n), z = r.f32s(n);
      return rots.map((rot, i) => ({ p: [x[i], y[i], z[i]], r: rot }));
    }
    case 0x12: return r.u32s(n);
    case 0x13: return r.refs(n);
    case 0x14: return Array.from({ length: n }, () => { const v = [r.b.readInt16LE(r.i), r.b.readInt16LE(r.i + 2), r.b.readInt16LE(r.i + 4)]; r.i += 6; return v; });
    case 0x15: return Array.from({ length: n }, () => { const c = r.u32(); const o: number[] = []; for (let k = 0; k < c * 3; k++) o.push(r.f32()); return o; });
    case 0x16: return Array.from({ length: n }, () => { const c = r.u32(); const o: number[] = []; for (let k = 0; k < c * 5; k++) o.push(r.f32()); return o; });
    case 0x17: return Array.from({ length: n }, () => [r.f32(), r.f32()]);
    case 0x18: { const a = r.f32s(n), b = r.f32s(n), c = r.f32s(n), d = r.f32s(n); return zip(a, b, c, d); }
    case 0x1a: { const a = r.take(n), b = r.take(n), c = r.take(n); return Array.from({ length: n }, (_, i) => [a[i], b[i], c[i]]); }
    case 0x1b: return r.i64s(n);
    case 0x1c: return r.u32s(n).map((i) => sstr[i] ?? null);
    case 0x1d: return Array.from({ length: n }, () => r.str());
    // Content (Studio of late 2025 on): the source of every value (0 none, 1 a URI, 2 an object), the URIs in order, then
    // the referents of objects; the places of the hub have URIs only. A value without a URI reads as '' like the old string
    case 0x22: {
      const types = r.i32s(n);
      const uris = Array.from({ length: r.u32() }, () => r.str().toString('utf8'));
      let k = 0;
      return types.map((t) => (t === 1 ? uris[k++] ?? '' : ''));
    }
    case 0x1e: { r.u8(); const cf = readValues(r, 0x10, n, sstr)!; r.u8(); const has = Array.from(r.take(n), (x) => !!x); return cf.map((c, i) => (has[i] ? c : null)); }
    default: return null;
  }
}

/** the name a Content property had as a string before Studio moved it to Content */
const LEGACY: Record<string, string> = {
  'Shirt.ShirtTemplateContent': 'ShirtTemplate', 'Pants.PantsTemplateContent': 'PantsTemplate', 'ShirtGraphic.TextureContent': 'Graphic',
  'MeshPart.MeshContent': 'MeshId', 'MeshPart.TextureContent': 'TextureID', 'SpecialMesh.MeshContent': 'MeshId', 'SpecialMesh.TextureContent': 'TextureId',
  'Decal.TextureContent': 'Texture', 'Texture.TextureContent': 'Texture', 'ImageLabel.ImageContent': 'Image', 'ImageButton.ImageContent': 'Image',
  'ParticleEmitter.TextureContent': 'Texture', 'Beam.TextureContent': 'Texture', 'Trail.TextureContent': 'Texture',
  'Sky.SkyboxBackContent': 'SkyboxBk', 'Sky.SkyboxDownContent': 'SkyboxDn', 'Sky.SkyboxFrontContent': 'SkyboxFt', 'Sky.SkyboxLeftContent': 'SkyboxLf',
  'Sky.SkyboxRightContent': 'SkyboxRt', 'Sky.SkyboxUpContent': 'SkyboxUp', 'Sky.SunTextureContent': 'SunTextureId', 'Sky.MoonTextureContent': 'MoonTextureId',
  'SurfaceAppearance.ColorMapContent': 'ColorMap', 'SurfaceAppearance.NormalMapContent': 'NormalMap', 'SurfaceAppearance.MetalnessMapContent': 'MetalnessMap',
  'SurfaceAppearance.RoughnessMapContent': 'RoughnessMap', 'CharacterMesh.MeshContent': 'MeshId', 'CharacterMesh.BaseTextureContent': 'BaseTextureId',
  'CharacterMesh.OverlayTextureContent': 'OverlayTextureId', 'Sound.AudioContent': 'SoundId', 'Animation.AnimationContent': 'AnimationId',
  'UnionOperation.Content': 'AssetId', 'IntersectOperation.Content': 'AssetId', 'NegateOperation.Content': 'AssetId',
};
function legacyName(cls: string, prop: string): string | null {
  return LEGACY[`${cls}.${prop}`] ?? (prop.endsWith('Content') && prop.length > 7 ? prop.slice(0, -7) : null);
}

export function readPlace(file: string | Buffer): Place {
  const b = typeof file === 'string' ? fs.readFileSync(file) : file;
  if (!b.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('не двоичный файл Roblox');
  const r = new Reader(b);
  r.take(MAGIC.length); r.take(2); r.i32(); r.i32(); r.take(8);
  const classes = new Map<number, { name: string; refs: number[] }>();
  const insts = new Map<number, Inst>();
  const sstr: Buffer[] = [];
  const meta: Record<string, string> = {};
  const unknown = new Map<string, number>();
  while (r.left() >= 16) {
    const name = r.take(4).toString('latin1');
    const clen = r.u32(), ulen = r.u32(); r.take(4);
    let data: Buffer;
    if (clen === 0) data = r.take(ulen);
    else {
      const comp = r.take(clen);
      data = comp.readUInt32BE(0) === 0x28b52ffd ? zlib.zstdDecompressSync(comp) : lz4Block(comp, ulen);
    }
    const c = new Reader(data);
    if (name === 'META') { const n = c.u32(); for (let i = 0; i < n; i++) meta[c.str().toString()] = c.str().toString(); }
    else if (name === 'SSTR') { c.u32(); const n = c.u32(); for (let i = 0; i < n; i++) { c.take(16); sstr.push(c.str()); } }
    else if (name === 'INST') {
      const cid = c.u32(), cname = c.str().toString(); c.u8();
      const refs = c.refs(c.u32());
      classes.set(cid, { name: cname, refs });
      for (const ref of refs) insts.set(ref, new Inst(ref, cname));
    } else if (name === 'PROP') {
      const cid = c.u32(), pname = c.str().toString(), t = c.u8();
      const cl = classes.get(cid)!;
      let vals: RbxValue[] | null = null;
      try { vals = readValues(c, t, cl.refs.length, sstr); } catch { vals = null; }
      if (!vals) { const k = `${cl.name}.${pname}:${t}`; unknown.set(k, (unknown.get(k) ?? 0) + 1); continue; }
      cl.refs.forEach((ref, i) => { insts.get(ref)!.props[pname] = vals![i]; });
      // a Content property also answers to the name the property had before Content (ShirtTemplate, MeshId ...), so the
      // readers of places keep working on a place Studio saved in the new form
      if (t === 0x22) { const old = legacyName(cl.name, pname); if (old) cl.refs.forEach((ref, i) => { const x = insts.get(ref)!; if (x.props[old] === undefined) x.props[old] = vals![i]; }); }
    } else if (name === 'PRNT') {
      c.u8();
      const n = c.u32(), kids = c.refs(n), parents = c.refs(n);
      kids.forEach((k, i) => {
        const ch = insts.get(k), par = insts.get(parents[i]);
        if (!ch) return;
        ch.parent = par ?? null;
        if (par) par.children.push(ch);
      });
    } else if (name === 'END\0') break;
  }
  const roots = [...insts.values()].filter((x) => !x.parent);
  return { meta, insts, roots, unknown, classes: new Set([...classes.values()].map((x) => x.name)) };
}

export function find(place: Place, dotted: string): Inst | undefined {
  const parts = dotted.split('.');
  let cur = place.roots.find((r) => r.name === parts[0]);
  for (const p of parts.slice(1)) cur = cur?.child(p);
  return cur;
}

/** rbx-dom CFrame value -> Roblox component order (x, y, z, R00..R22). */
export function cframeOf(v: RbxValue | undefined): number[] | null {
  if (!v || typeof v !== 'object' || !('p' in v)) return null;
  return [...v.p, ...v.r];
}
