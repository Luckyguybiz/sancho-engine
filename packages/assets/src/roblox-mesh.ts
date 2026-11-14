// Roblox mesh file parser (versions 2.00, 3.0x, 4.0x, 5.00 plain; 6.00 and 7.00 chunked with COREMESH v1 plain or
// v2 Draco, LODS) and the 1.x text format. Returns LOD0 triangles in mesh units.

import draco3d from 'draco3d';

export interface ParsedMesh {
  version: string;
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  indices: Uint32Array;
  min: [number, number, number];
  max: [number, number, number];
}

type DracoModule = Awaited<ReturnType<typeof draco3d.createDecoderModule>>;
let decoderModule: DracoModule | null = null;

async function draco(data: Uint8Array): Promise<Omit<ParsedMesh, 'version' | 'min' | 'max'>> {
  decoderModule ??= await draco3d.createDecoderModule({});
  const M = decoderModule;
  const dec = new M.Decoder();
  const buf = new M.DecoderBuffer();
  buf.Init(new Int8Array(data.buffer, data.byteOffset, data.byteLength), data.byteLength);
  const mesh = new M.Mesh();
  const st = dec.DecodeBufferToMesh(buf, mesh);
  if (!st.ok()) throw new Error('draco: ' + st.error_msg());
  const nv = mesh.num_points(), nf = mesh.num_faces();
  const attr = (type: number): Float32Array | null => {
    const id = dec.GetAttributeId(mesh, type);
    if (id < 0) return null;
    const a = dec.GetAttribute(mesh, id);
    const n = a.num_components();
    const arr = new M.DracoFloat32Array();
    dec.GetAttributeFloatForAllPoints(mesh, a, arr);
    const out = new Float32Array(nv * n);
    for (let i = 0; i < nv * n; i++) out[i] = arr.GetValue(i);
    M.destroy(arr);
    return out;
  };
  const positions = attr(M.POSITION)!, normals = attr(M.NORMAL), uvs = attr(M.TEX_COORD);
  const indices = new Uint32Array(nf * 3);
  const fa = new M.DracoInt32Array();
  for (let f = 0; f < nf; f++) {
    dec.GetFaceFromMesh(mesh, f, fa);
    indices[f * 3] = fa.GetValue(0); indices[f * 3 + 1] = fa.GetValue(1); indices[f * 3 + 2] = fa.GetValue(2);
  }
  M.destroy(fa); M.destroy(mesh); M.destroy(buf); M.destroy(dec);
  return { positions, normals, uvs, indices };
}

function plainVerts(b: Buffer, off: number, nv: number, vsize: number) {
  const positions = new Float32Array(nv * 3), normals = new Float32Array(nv * 3), uvs = new Float32Array(nv * 2);
  for (let i = 0; i < nv; i++) {
    const o = off + i * vsize;
    positions[i * 3] = b.readFloatLE(o); positions[i * 3 + 1] = b.readFloatLE(o + 4); positions[i * 3 + 2] = b.readFloatLE(o + 8);
    normals[i * 3] = b.readFloatLE(o + 12); normals[i * 3 + 1] = b.readFloatLE(o + 16); normals[i * 3 + 2] = b.readFloatLE(o + 20);
    uvs[i * 2] = b.readFloatLE(o + 24); uvs[i * 2 + 1] = b.readFloatLE(o + 28);
  }
  return { positions, normals, uvs };
}

function facesAt(b: Buffer, off: number, nf: number): Uint32Array {
  const f = new Uint32Array(nf * 3);
  for (let i = 0; i < nf * 3; i++) f[i] = b.readUInt32LE(off + i * 4);
  return f;
}

/** Find the "version x.yy" header inside a cache entry (Studio prefixes bodies with its own header). */
export function meshBody(buf: Uint8Array): Buffer | null {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const i = b.indexOf('version ', 0, 'latin1');
  return i >= 0 && i < 400 ? b.subarray(i) : null;
}

export async function parseMesh(b: Buffer): Promise<ParsedMesh> {
  const nl = b.indexOf(0x0a);
  const version = b.subarray(8, nl).toString('latin1').trim();
  let o = nl + 1;
  let m: Omit<ParsedMesh, 'version' | 'min' | 'max'>;
  if (version.startsWith('1.')) {
    // text: face count, then per vertex [x,y,z][nx,ny,nz][u,v,w]; version 1.00 stores positions at twice the size
    const text = b.subarray(nl + 1).toString('latin1');
    const lines = text.split('\n');
    const nf = parseInt(lines[0], 10);
    const nums = (lines[1] ?? '').match(/-?[\d.]+(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
    const nv = nf * 3, k = version === '1.00' ? 0.5 : 1;
    const positions = new Float32Array(nv * 3), normals = new Float32Array(nv * 3), uvs = new Float32Array(nv * 2);
    for (let i = 0; i < nv; i++) {
      const o = i * 9;
      positions[i * 3] = nums[o] * k; positions[i * 3 + 1] = nums[o + 1] * k; positions[i * 3 + 2] = nums[o + 2] * k;
      normals[i * 3] = nums[o + 3]; normals[i * 3 + 1] = nums[o + 4]; normals[i * 3 + 2] = nums[o + 5];
      // texture v grows upwards in version 1: stored v down, as 2.00 and later keep it
      uvs[i * 2] = nums[o + 6]; uvs[i * 2 + 1] = 1 - nums[o + 7];
    }
    m = { positions, normals, uvs, indices: Uint32Array.from({ length: nv }, (_, i) => i) };
  } else if (version.startsWith('2.')) {
    const vsize = b.readUInt8(o + 2), nv = b.readUInt32LE(o + 4), nf = b.readUInt32LE(o + 8);
    o += b.readUInt16LE(o);
    m = { ...plainVerts(b, o, nv, vsize), indices: facesAt(b, o + nv * vsize, nf) };
  } else if (version.startsWith('3.')) {
    const hs = b.readUInt16LE(o), vsize = b.readUInt8(o + 2), nlod = b.readUInt16LE(o + 6), nv = b.readUInt32LE(o + 8), nf = b.readUInt32LE(o + 12);
    o += hs;
    const v = plainVerts(b, o, nv, vsize); o += nv * vsize;
    let indices = facesAt(b, o, nf); o += nf * 12;
    if (nlod > 1) indices = indices.subarray(0, b.readUInt32LE(o + 4) * 3);
    m = { ...v, indices };
  } else if (version.startsWith('4.') || version.startsWith('5.')) {
    const hs = b.readUInt16LE(o), nv = b.readUInt32LE(o + 4), nf = b.readUInt32LE(o + 8), nlod = b.readUInt16LE(o + 12), nb = b.readUInt16LE(o + 14);
    o += hs;
    const v = plainVerts(b, o, nv, 40); o += nv * 40;
    if (nb > 0) o += nv * 8;
    let indices = facesAt(b, o, nf); o += nf * 12;
    if (nlod > 1) indices = indices.subarray(0, b.readUInt32LE(o + 4) * 3);
    m = { ...v, indices };
  } else if (version.startsWith('6.') || version.startsWith('7.')) {
    let core: { cv: number; data: Buffer } | null = null, lods: Buffer | null = null;
    while (o + 16 <= b.length) {
      const name = b.subarray(o, o + 8).toString('latin1').replace(/\0+$/, '');
      const cv = b.readUInt32LE(o + 8), size = b.readUInt32LE(o + 12);
      const data = b.subarray(o + 16, o + 16 + size);
      if (name === 'COREMESH') core = { cv, data };
      if (name === 'LODS') lods = data;
      o += 16 + size;
    }
    if (!core) throw new Error('mesh: нет COREMESH');
    if (core.cv === 1) {
      const d = core.data, nv = d.readUInt32LE(0);
      const v = plainVerts(d, 4, nv, 40);
      const nf = d.readUInt32LE(4 + nv * 40);
      m = { ...v, indices: facesAt(d, 8 + nv * 40, nf) };
    } else if (core.cv === 2) {
      const d = core.data, dsz = d.readUInt32LE(0), dd = d.subarray(4, 4 + dsz);
      m = await draco(dd.length ? dd : d);
    } else throw new Error('mesh: COREMESH v' + core.cv);
    // Draco reorders faces, so LOD0 is not a prefix of the index list there: keep every face (the coarser LODs sit
    // inside the fine one) rather than cut the mesh into an arbitrary part
    if (lods && lods.length >= 11 && core.cv !== 2) {
      const n = lods.readUInt32LE(3);
      if (n > 1) {
        const l1 = lods.readUInt32LE(7 + 4);
        if (l1 > 0 && l1 * 3 <= m.indices.length) m.indices = m.indices.subarray(0, l1 * 3);
      }
    }
  } else throw new Error('mesh: версия ' + version);
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], m.positions[i + k]); max[k] = Math.max(max[k], m.positions[i + k]); }
  return { version, ...m, min, max };
}
