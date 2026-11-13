// glTF 2.0 / GLB reader for Studio's "Export as glTF": nodes by name with their world transform, triangle meshes
// (POSITION, NORMAL, TEXCOORD_0, indices), base colour and the embedded base colour image. Enough to bring catalog
// meshes (hair, accessories), MeshParts and tessellated unions into the library.

export interface GltfPrimitive {
  positions: Float32Array;   // world space (node transforms applied)
  normals: Float32Array | null;
  uvs: Float32Array | null;
  indices: Uint32Array;
  color: [number, number, number, number];
  image: { mime: string; data: Uint8Array } | null;
}

export interface GltfNode { name: string; path: string[]; matrix: number[]; primitives: GltfPrimitive[] }

interface Json {
  scene?: number; scenes?: { nodes?: number[] }[];
  nodes?: { name?: string; children?: number[]; mesh?: number; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  buffers?: { byteLength: number; uri?: string }[];
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: { index: number } } }[];
  textures?: { source?: number }[];
  images?: { bufferView?: number; mimeType?: string; uri?: string }[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function parseGlb(buf: Uint8Array, external: (uri: string) => Uint8Array = () => { throw new Error('glTF: внешние буферы не поддерживаются'); }): GltfNode[] {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  let json: Json, bin: Buffer | null = null;
  if (b.readUInt32LE(0) === 0x46546c67) { // 'glTF'
    let o = 12;
    json = {} as Json;
    while (o < b.length) {
      const len = b.readUInt32LE(o), type = b.readUInt32LE(o + 4);
      const data = b.subarray(o + 8, o + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
      else if (type === 0x004e4942) bin = data;
      o += 8 + len;
    }
  } else json = JSON.parse(b.toString('utf8'));
  const buffers = (json.buffers ?? []).map((x, i) => (x.uri ? Buffer.from(x.uri.startsWith('data:') ? Buffer.from(x.uri.split(',')[1], 'base64') : external(x.uri)) : i === 0 && bin ? bin : Buffer.alloc(0)));
  const view = (i: number): Buffer => { const v = json.bufferViews![i]; return buffers[v.buffer].subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); };
  const accessor = (i: number): { data: number[]; n: number; comps: number } => {
    const a = json.accessors![i];
    const comps = COMPONENTS[a.type];
    const out = new Array<number>(a.count * comps).fill(0);
    if (a.bufferView === undefined) return { data: out, n: a.count, comps };
    const v = json.bufferViews![a.bufferView];
    const src = view(a.bufferView).subarray(a.byteOffset ?? 0);
    const size = ({ 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 } as Record<number, number>)[a.componentType];
    const stride = v.byteStride ?? size * comps;
    for (let k = 0; k < a.count; k++) for (let c = 0; c < comps; c++) {
      const o = k * stride + c * size;
      let x: number;
      switch (a.componentType) {
        case 5126: x = src.readFloatLE(o); break;
        case 5125: x = src.readUInt32LE(o); break;
        case 5123: x = src.readUInt16LE(o); if (a.normalized) x /= 65535; break;
        case 5121: x = src[o]; if (a.normalized) x /= 255; break;
        case 5122: x = src.readInt16LE(o); if (a.normalized) x = Math.max(x / 32767, -1); break;
        default: x = src.readInt8(o); if (a.normalized) x = Math.max(x / 127, -1);
      }
      out[k * comps + c] = x;
    }
    return { data: out, n: a.count, comps };
  };
  const nodes: GltfNode[] = [];
  const visit = (ni: number, parent: number[], names: string[]) => {
    const n = json.nodes![ni];
    const m = mul(parent, local(n));
    const path = [...names, n.name ?? `node${ni}`];
    if (n.mesh !== undefined) {
      const prims: GltfPrimitive[] = [];
      for (const p of json.meshes![n.mesh].primitives) {
        if (p.mode !== undefined && p.mode !== 4) continue;
        const pos = accessor(p.attributes.POSITION);
        const positions = new Float32Array(pos.n * 3);
        for (let k = 0; k < pos.n; k++) {
          const [x, y, z] = [pos.data[k * 3], pos.data[k * 3 + 1], pos.data[k * 3 + 2]];
          positions[k * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
          positions[k * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
          positions[k * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        }
        let normals: Float32Array | null = null;
        if (p.attributes.NORMAL !== undefined) {
          const nr = accessor(p.attributes.NORMAL);
          normals = new Float32Array(nr.n * 3);
          for (let k = 0; k < nr.n; k++) {
            const [x, y, z] = [nr.data[k * 3], nr.data[k * 3 + 1], nr.data[k * 3 + 2]];
            const nx = m[0] * x + m[4] * y + m[8] * z, ny = m[1] * x + m[5] * y + m[9] * z, nz = m[2] * x + m[6] * y + m[10] * z;
            const l = Math.hypot(nx, ny, nz) || 1;
            normals[k * 3] = nx / l; normals[k * 3 + 1] = ny / l; normals[k * 3 + 2] = nz / l;
          }
        }
        const uvs = p.attributes.TEXCOORD_0 !== undefined ? Float32Array.from(accessor(p.attributes.TEXCOORD_0).data) : null;
        const indices = p.indices !== undefined ? Uint32Array.from(accessor(p.indices).data) : Uint32Array.from({ length: pos.n }, (_, k) => k);
        const mat = p.material !== undefined ? json.materials?.[p.material] : undefined;
        const f = mat?.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
        let image: GltfPrimitive['image'] = null;
        const ti = mat?.pbrMetallicRoughness?.baseColorTexture?.index;
        const src = ti !== undefined ? json.textures?.[ti]?.source : undefined;
        if (src !== undefined) {
          const im = json.images![src];
          if (im.bufferView !== undefined) image = { mime: im.mimeType ?? 'image/png', data: new Uint8Array(view(im.bufferView)) };
          else if (im.uri) image = { mime: im.uri.endsWith('.jpg') || im.uri.endsWith('.jpeg') ? 'image/jpeg' : 'image/png', data: im.uri.startsWith('data:') ? Buffer.from(im.uri.split(',')[1], 'base64') : external(im.uri) };
        }
        prims.push({ positions, normals, uvs, indices, color: [f[0], f[1], f[2], f[3] ?? 1], image });
      }
      nodes.push({ name: n.name ?? `node${ni}`, path, matrix: m, primitives: prims });
    }
    for (const c of n.children ?? []) visit(c, m, path);
  };
  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? (json.nodes ?? []).map((_, i) => i);
  for (const r of roots) visit(r, IDENTITY, []);
  return nodes;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function local(n: { matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }): number[] {
  if (n.matrix) return n.matrix;
  const [tx, ty, tz] = n.translation ?? [0, 0, 0], [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = n.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

function mul(a: number[], b: number[]): number[] {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}

/** Build a minimal GLB (for tests and for writing merged library meshes). */
export function writeGlb(nodes: { name: string; positions: Float32Array; indices: Uint32Array; translation?: number[] }[]): Buffer {
  const parts: Buffer[] = [];
  const bufferViews: object[] = [], accessors: object[] = [], meshes: object[] = [], gnodes: object[] = [];
  let off = 0;
  for (const n of nodes) {
    const pb = Buffer.from(n.positions.buffer, n.positions.byteOffset, n.positions.byteLength), ib = Buffer.from(n.indices.buffer, n.indices.byteOffset, n.indices.byteLength);
    bufferViews.push({ buffer: 0, byteOffset: off, byteLength: pb.length }); parts.push(pb); off += pb.length;
    bufferViews.push({ buffer: 0, byteOffset: off, byteLength: ib.length }); parts.push(ib); off += ib.length;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < n.positions.length; k += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], n.positions[k + c]); mx[c] = Math.max(mx[c], n.positions[k + c]); }
    accessors.push({ bufferView: bufferViews.length - 2, componentType: 5126, count: n.positions.length / 3, type: 'VEC3', min: mn, max: mx });
    accessors.push({ bufferView: bufferViews.length - 1, componentType: 5125, count: n.indices.length, type: 'SCALAR' });
    meshes.push({ primitives: [{ attributes: { POSITION: accessors.length - 2 }, indices: accessors.length - 1 }] });
    gnodes.push({ name: n.name, mesh: meshes.length - 1, ...(n.translation ? { translation: n.translation } : {}) });
  }
  const binBuf = Buffer.concat(parts);
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: gnodes.map((_, i) => i) }], nodes: gnodes, meshes, accessors, bufferViews, buffers: [{ byteLength: binBuf.length }] }));
  const pad = (x: Buffer, c: number) => Buffer.concat([x, Buffer.alloc((4 - (x.length % 4)) % 4, c)]);
  const j = pad(json, 0x20), bb = pad(binBuf, 0);
  const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + j.length + 8 + bb.length, 8);
  const ch = (len: number, type: number) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.writeUInt32LE(type, 4); return h; };
  return Buffer.concat([head, ch(j.length, 0x4e4f534a), j, ch(bb.length, 0x004e4942), bb]);
}
