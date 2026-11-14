// Asset library archive for delivery (Google Drive, Windows node): sancho-assets-<hash>.zip, deterministic (sorted
// entries, fixed timestamps, deflate level 9), manifest.json first. <hash> is the first 12 hex of SHA256 of manifest.json,
// so the same library always gives the same file name and bytes. unpack() verifies every file against the manifest.
//
//   node packages/assets/src/pack.ts pack LIB OUTDIR      -> prints the archive path and its SHA256
//   node packages/assets/src/pack.ts verify LIB           -> checks every manifest entry on disk
//   node packages/assets/src/pack.ts unpack ZIP LIB       -> extracts and verifies

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { checkLibrary, type WarehouseCatalog } from './catalog-check.ts';
import { libraryDir, REPO_ROOT, storeLibrary } from './library-dir.ts';
import { dataGaps } from './project-data.ts';
import type { Manifest } from './contract.ts';

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const DOS_TIME = 0, DOS_DATE = (2026 - 1980) << 9 | 11 << 5 | 13; // 13 Nov 2026 00:00, fixed

export function readManifest(lib: string): Manifest {
  return JSON.parse(fs.readFileSync(path.join(lib, 'manifest.json'), 'utf8')) as Manifest;
}

/** Every manifest entry exists with the recorded size and SHA256. Returns the problems (empty when the library is whole). */
export function verifyLibrary(lib: string): string[] {
  const problems: string[] = [];
  for (const e of readManifest(lib).entries) {
    const f = path.join(lib, e.path);
    if (!fs.existsSync(f)) { problems.push(`нет файла ${e.path}`); continue; }
    const b = fs.readFileSync(f);
    if (b.length !== e.bytes || sha256(b) !== e.sha256) problems.push(`не совпадает ${e.path}`);
  }
  return problems;
}

export function zip(files: { name: string; data: Uint8Array }[]): Buffer {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const comp = zlib.deflateRawSync(f.data, { level: 9 });
    const stored = comp.length >= f.data.length;
    const body = stored ? Buffer.from(f.data) : comp;
    const crc = crc32(f.data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(stored ? 0 : 8, 8);
    h.writeUInt16LE(DOS_TIME, 10); h.writeUInt16LE(DOS_DATE, 12); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(body.length, 18); h.writeUInt32LE(f.data.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    local.push(h, name, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(stored ? 0 : 8, 10);
    c.writeUInt16LE(DOS_TIME, 12); c.writeUInt16LE(DOS_DATE, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(f.data.length, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

export function unzip(buf: Buffer): { name: string; data: Buffer }[] {
  const out: { name: string; data: Buffer }[] = [];
  const endAt = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) throw new Error('zip: нет каталога');
  const n = buf.readUInt16LE(endAt + 10);
  let p = buf.readUInt32LE(endAt + 16);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const lnlen = buf.readUInt16LE(lo + 26), lelen = buf.readUInt16LE(lo + 28);
    const body = buf.subarray(lo + 30 + lnlen + lelen, lo + 30 + lnlen + lelen + csize);
    out.push({ name, data: method === 0 ? Buffer.from(body) : zlib.inflateRawSync(body) });
    p += 46 + nlen + elen + clen;
  }
  return out;
}

const KNOWN_GAPS = new URL('../known-gaps.json', import.meta.url);
const LOCK = new URL('../library.lock.json', import.meta.url);

/** The library's hash: the first 12 hex of its manifest's SHA-256, as in the archive name sancho-assets-<hash>.zip. */
export function libraryHash(lib: string): string { return sha256(fs.readFileSync(path.join(lib, 'manifest.json'))).slice(0, 12); }

/** The library this code version was made and tested with (packages/assets/library.lock.json, written by `pack.ts lock`). */
export function lockedLibrary(): string { return (JSON.parse(fs.readFileSync(LOCK, 'utf8')) as { library: string }).library; }

/** What the library lacks against its warehouse catalog (catalog/warehouse.json), minus the gaps listed with a reason in
 *  packages/assets/known-gaps.json. A library without the catalog is itself a gap. */
export function libraryGaps(lib: string): string[] {
  const cf = path.join(lib, 'catalog', 'warehouse.json');
  if (!fs.existsSync(cf)) return ['4.2: в библиотеке нет catalog/warehouse.json (сборка cli-hub.ts кладёт его туда)'];
  const known = new Set((JSON.parse(fs.readFileSync(KNOWN_GAPS, 'utf8')) as { gaps: { problem: string }[] }).gaps.map((g) => g.problem));
  // the warehouse catalog, and the project data a build reads (poses, cast, faces, sounds: ADR 0009)
  return [...checkLibrary(lib, JSON.parse(fs.readFileSync(cf, 'utf8')) as WarehouseCatalog), ...dataGaps(lib)].filter((p) => !known.has(p));
}

export function pack(lib: string, outDir: string): { file: string; sha256: string; entries: number; bytes: number } {
  const problems = verifyLibrary(lib);
  if (problems.length) throw new Error('библиотека не цела: ' + problems.slice(0, 5).join('; '));
  const gaps = libraryGaps(lib);
  if (gaps.length) throw new Error(`библиотека не сходится с каталогом склада (${gaps.length}): ${gaps.slice(0, 5).join('; ')}`);
  const manifestBytes = fs.readFileSync(path.join(lib, 'manifest.json'));
  const m = readManifest(lib);
  const files = [{ name: 'manifest.json', data: manifestBytes }, ...m.entries.map((e) => ({ name: e.path, data: fs.readFileSync(path.join(lib, e.path)) }))];
  const z = zip(files);
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `sancho-assets-${sha256(manifestBytes).slice(0, 12)}.zip`);
  fs.writeFileSync(file, z);
  return { file, sha256: sha256(z), entries: m.entries.length, bytes: z.length };
}

export function unpack(zipFile: string, lib: string): string[] {
  for (const f of unzip(fs.readFileSync(zipFile))) {
    const target = path.resolve(lib, f.name);
    const rel = path.relative(path.resolve(lib), target);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`zip: путь вне библиотеки ${f.name}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.data);
  }
  return verifyLibrary(lib);
}

if (import.meta.main) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'pack') console.log(JSON.stringify(pack(a, b)));
  else if (cmd === 'verify') { const p = [...verifyLibrary(a), ...libraryGaps(a)]; console.log(p.length ? p.join('\n') : 'библиотека цела и сходится с каталогом'); process.exitCode = p.length ? 1 : 0; }
  else if (cmd === 'unpack') { const p = unpack(a, b); console.log(p.length ? p.join('\n') : 'распаковано и проверено'); process.exitCode = p.length ? 1 : 0; }
  else if (cmd === 'lock') {
    // after a library change: keep it as .cache/libraries/<hash> (never overwritten) and record the hash with the code,
    // so a tree or an install with another library fails its self-test instead of using it
    const st = storeLibrary(a);
    fs.writeFileSync(LOCK, JSON.stringify({ _doc: 'Хеш библиотеки ассетов, с которой сделана и проверена эта версия кода (архив sancho-assets-<хеш>.zip, каталог .cache/libraries/<хеш>). Пишет pack.ts lock LIB после сборки библиотеки.', library: st.hash }, null, 1) + '\n');
    console.log(st.hash, st.dir, st.reused ? 'снимок уже был' : `снимок сделан ${st.cloned ? 'клоном' : 'копией'}, файлов ${st.files}`);
  } else if (cmd === 'install') {
    // an archive into .cache/libraries/<hash> of the checkout (or of ROOT), checked; prints the folder
    const root = b ?? REPO_ROOT;
    const tmp = path.join(root, '.cache', 'libraries', `install.part-${process.pid}`);
    fs.rmSync(tmp, { recursive: true, force: true });
    const p = unpack(a, tmp);
    if (p.length) { fs.rmSync(tmp, { recursive: true, force: true }); console.error(p.join('\n')); process.exit(1); }
    const dir = libraryDir({ root, hash: libraryHash(tmp) });
    if (fs.existsSync(path.join(dir, 'manifest.json'))) { fs.rmSync(tmp, { recursive: true, force: true }); if (verifyLibrary(dir).length) { console.error(`снимок ${dir} испорчен`); process.exit(1); } }
    else fs.renameSync(tmp, dir);
    console.log(dir);
  } else console.log('pack LIB OUTDIR | verify LIB | unpack ZIP LIB | lock LIB | install ZIP [ROOT]');
}
