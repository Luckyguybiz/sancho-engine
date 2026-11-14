// Bundled programs and models of the installed program (packages/desktop/vendor.json): download, check SHA256, unpack
// or build into .cache/vendor/<target> (the vendorDir() of a source tree, shared by worktrees through the .cache link),
// write its own vendor.json with the hash of every installed file and a list of licences. The installer copies that
// folder to Resources/vendor as it is.
//
//   node packages/desktop/tools/vendor.ts fetch [--target mac-arm64|win-x64] [--keep-downloads]
//   node packages/desktop/tools/vendor.ts check [--target ...]
//
// The Mac whisper-cli is built from the pinned source (cmake, Metal with the shader library embedded, static): run the
// fetch through `workspace.py run-heavy` on the project Mac.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { appRoot, target as currentTarget } from '@sancho/platform';
import { checkVendor } from '../src/vendor-check.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SPEC = path.join(HERE, '..', 'vendor.json');

export interface Item {
  id: string; version: string; url: string; sha256: string; bytes: number;
  /** zip (default) or conda (a zip of zstd tarballs: pkg-*.tar.zst and info-*.tar.zst) */
  format?: 'zip' | 'conda';
  extract?: Record<string, string>; build?: 'cmake'; produces?: string; to?: string;
}
interface Spec { shared: Record<string, Omit<Item, 'id'>>; targets: Record<string, (Item | string)[]> }

export function spec(): Spec { return JSON.parse(fs.readFileSync(SPEC, 'utf8')) as Spec; }

/** Items of a target with the shared ones filled in. */
export function itemsOf(target: string, s = spec()): Item[] {
  const list = s.targets[target];
  if (!list) throw new Error(`в vendor.json нет цели ${target} (есть ${Object.keys(s.targets).join(', ')})`);
  return list.map((x) => (typeof x === 'string' ? { id: x, ...s.shared[x] } : x));
}

export const cacheRoot = () => path.join(appRoot(), '.cache', 'vendor');
export const targetDir = (t: string) => path.join(cacheRoot(), t);

const sha256File = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');

/** Glob of vendor.json: * is any run of characters, slashes included. */
export function globToRe(g: string): RegExp {
  return new RegExp('^' + g.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
}

async function download(it: Item): Promise<string> {
  const dir = path.join(cacheRoot(), 'downloads');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${it.sha256.slice(0, 12)}-${path.basename(new URL(it.url).pathname)}`);
  if (fs.existsSync(file) && sha256File(file) === it.sha256) return file;
  const tmp = file + '.part';
  console.log(`загрузка ${it.id}: ${it.url} (${(it.bytes / 2 ** 20).toFixed(1)} МБ)`);
  const res = await fetch(it.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`${it.id}: ${res.status} ${res.statusText} при загрузке ${it.url}`);
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), fs.createWriteStream(tmp));
  const got = sha256File(tmp), size = fs.statSync(tmp).size;
  if (got !== it.sha256 || size !== it.bytes) { fs.rmSync(tmp, { force: true }); throw new Error(`${it.id}: SHA256 ${got} (${size} байт) вместо ${it.sha256} (${it.bytes}): файл не тот, не ставлю`); }
  fs.renameSync(tmp, file);
  return file;
}

function place(src: string | Buffer, dest: string, exec: boolean): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.rmSync(dest, { force: true });
  if (typeof src === 'string') {
    try { fs.linkSync(src, dest); } catch { fs.copyFileSync(src, dest); }
  } else fs.writeFileSync(dest, src);
  if (exec) fs.chmodSync(dest, 0o755);
}

/** Files of a ustar or pax tar (regular files only; pax and GNU long names honoured). */
export function untar(buf: Buffer): { name: string; data: Buffer }[] {
  const out: { name: string; data: Buffer }[] = [];
  let p = 0, longName: string | null = null;
  while (p + 512 <= buf.length) {
    const h = buf.subarray(p, p + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a: number, n: number) => h.toString('utf8', a, a + n).replace(/\0.*$/s, '');
    const size = parseInt(str(124, 12).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const name = longName ?? ((str(345, 155) ? str(345, 155) + '/' : '') + str(0, 100));
    const body = buf.subarray(p + 512, p + 512 + size);
    longName = null;
    if (type === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8')); if (m) longName = m[1]; }
    else if (type === 'L') longName = body.toString('utf8').replace(/\0.*$/s, '');
    else if (type === '0' || type === '7') out.push({ name, data: Buffer.from(body) });
    p += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

/** Zip reader with ZIP64 sizes (a .conda is ZIP64 even when small; assets' unzip reads plain zips only). */
export function unzip64(buf: Buffer): { name: string; data: Buffer }[] {
  const endAt = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) throw new Error('zip: нет каталога');
  const n = buf.readUInt16LE(endAt + 10);
  let p = buf.readUInt32LE(endAt + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    let csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24), lo = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    for (let x = p + 46 + nlen; x < p + 46 + nlen + elen;) {
      const id = buf.readUInt16LE(x), len = buf.readUInt16LE(x + 2);
      if (id === 1) { // ZIP64: the fields that were 0xFFFFFFFF, in this order
        let q = x + 4;
        if (usize === 0xffffffff) { usize = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (lo === 0xffffffff) { lo = Number(buf.readBigUInt64LE(q)); }
      }
      x += 4 + len;
    }
    const body = buf.subarray(lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28), lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28) + csize);
    const data = method === 0 ? Buffer.from(body) : zlib.inflateRawSync(body);
    if (data.length !== usize) throw new Error(`zip: ${name} ${data.length} байт вместо ${usize}`);
    out.push({ name, data });
    p += 46 + nlen + elen + clen;
  }
  return out;
}

/** Entries of a downloaded archive: a zip, or the package tarballs inside a .conda. */
function archiveEntries(it: Item, file: string): { name: string; data: Buffer }[] {
  const zipped = unzip64(fs.readFileSync(file)).filter((e) => !e.name.endsWith('/'));
  if (it.format !== 'conda') return zipped;
  return zipped.filter((e) => /^(pkg|info)-.*\.tar\.zst$/.test(e.name)).flatMap((e) => untar(zlib.zstdDecompressSync(e.data)));
}

function extract(it: Item, zipFile: string, out: string): string[] {
  const entries = archiveEntries(it, zipFile);
  const placed: string[] = [];
  for (const [pattern, to] of Object.entries(it.extract ?? {})) {
    const re = globToRe(pattern);
    const hits = entries.filter((e) => re.test(e.name));
    if (!hits.length) throw new Error(`${it.id}: в архиве нет ${pattern}`);
    for (const e of hits) {
      const rel = to.endsWith('/') ? to + path.posix.basename(e.name) : to;
      place(e.data, path.join(out, rel), /^bin\//.test(rel) && !rel.endsWith('.dll'));
      placed.push(rel);
    }
  }
  return placed;
}

function run(cmd: string, args: string[], cwd: string): void {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: код ${r.status}`);
}

/** whisper.cpp from source on the Mac: static, Metal with the shader library inside the binary, portable CPU flags. */
function buildWhisper(it: Item, tarball: string, out: string): string[] {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-whisper-'));
  try {
    run('tar', ['-xzf', tarball, '-C', work], work);
    const src = path.join(work, fs.readdirSync(work).find((d) => d.startsWith('whisper.cpp'))!);
    run('cmake', ['-S', src, '-B', path.join(work, 'build'), '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_SHARED_LIBS=OFF', '-DGGML_METAL=ON',
      '-DGGML_METAL_EMBED_LIBRARY=ON', '-DGGML_NATIVE=OFF', '-DWHISPER_BUILD_TESTS=OFF', '-DWHISPER_BUILD_SERVER=OFF', '-DWHISPER_SDL2=OFF',
      '-DCMAKE_OSX_DEPLOYMENT_TARGET=12.0', '-DGGML_BLAS=OFF'], work);
    run('cmake', ['--build', path.join(work, 'build'), '--config', 'Release', '-j', String(Math.max(2, Math.min(6, os.availableParallelism() - 2))), '--target', 'whisper-cli'], work);
    const bin = path.join(work, 'build', 'bin', 'whisper-cli');
    if (!fs.existsSync(bin)) throw new Error('whisper-cli не собрался');
    place(fs.readFileSync(bin), path.join(out, it.produces ?? 'bin/whisper-cli'), true);
    place(fs.readFileSync(path.join(src, 'LICENSE')), path.join(out, 'licenses', 'whisper.cpp-LICENSE.txt'), false);
    return [it.produces ?? 'bin/whisper-cli', 'licenses/whisper.cpp-LICENSE.txt'];
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

const LICENCES: Record<string, string> = {
  ffmpeg: 'FFmpeg, GNU GPL v3 (сборка с --enable-gpl --enable-version3, libx264). Исходники: https://ffmpeg.org/download.html',
  ffprobe: 'FFmpeg, GNU GPL v3. Исходники: https://ffmpeg.org/download.html',
  whisper: 'whisper.cpp, MIT. https://github.com/ggml-org/whisper.cpp',
  'whisper-model': 'Веса Whisper (OpenAI), MIT, в формате ggml из https://huggingface.co/ggerganov/whisper.cpp',
  'speech-sample': 'Речь Дж. Ф. Кеннеди 1961 года, общественное достояние; образец из whisper.cpp',
  'vc-runtime': 'Среда Microsoft Visual C++ (распространяемые файлы Microsoft, лицензия в vc-runtime-LICENSE.txt); пакет conda-forge vc14_runtime',
};

export async function fetchTarget(t: string, o: { keepDownloads?: boolean } = {}): Promise<void> {
  const out = targetDir(t);
  const installed: { id: string; version: string; source: string; sha256?: string; files: Record<string, string> }[] = [];
  const before = fs.existsSync(path.join(out, 'vendor.json')) ? (JSON.parse(fs.readFileSync(path.join(out, 'vendor.json'), 'utf8')) as { items: typeof installed }).items : [];
  for (const it of itemsOf(t)) {
    // already installed from the same download and unchanged: nothing to fetch again
    const had = before.find((b) => b.id === it.id && b.sha256 === it.sha256);
    if (had && Object.entries(had.files).every(([rel, h]) => fs.existsSync(path.join(out, rel)) && sha256File(path.join(out, rel)) === h)) {
      installed.push(had);
      console.log(`  ${it.id}: на месте`);
      continue;
    }
    const dl = await download(it);
    let files: string[];
    if (it.build === 'cmake') {
      if (t !== currentTarget()) throw new Error(`${it.id} для ${t} собирается только на этой системе`);
      const have = path.join(out, it.produces ?? 'bin/whisper-cli');
      files = fs.existsSync(have) ? [it.produces ?? 'bin/whisper-cli', 'licenses/whisper.cpp-LICENSE.txt'] : buildWhisper(it, dl, out);
    } else if (it.extract) files = extract(it, dl, out);
    else { place(dl, path.join(out, it.to!), false); files = [it.to!]; }
    installed.push({ id: it.id, version: it.version, source: it.url, sha256: it.sha256, files: Object.fromEntries(files.filter((f) => fs.existsSync(path.join(out, f))).map((f) => [f, sha256File(path.join(out, f))])) });
    const keep = o.keepDownloads || !(it.extract || it.build);
    if (!keep) fs.rmSync(dl, { force: true });
    console.log(`  ${it.id}: ${files.length} файл(ов)`);
  }
  fs.mkdirSync(path.join(out, 'licenses'), { recursive: true });
  fs.writeFileSync(path.join(out, 'licenses', 'THIRD-PARTY.txt'), ['Сторонние компоненты Sancho Engine, которые лежат в комплекте программы:', '',
    ...installed.map((i) => `${i.id} · ${i.version}\n  ${LICENCES[i.id] ?? ''}\n  источник: ${i.source}`),
    '', 'Оболочка Electron (MIT) и Chromium: лицензии в файлах LICENSE и LICENSES.chromium.html рядом с программой.', ''].join('\n'));
  fs.writeFileSync(path.join(out, 'vendor.json'), JSON.stringify({ target: t, items: installed }, null, 1) + '\n');
  console.log(`готово: ${out}`);
}

if (import.meta.main) {
  const [cmd] = process.argv.slice(2);
  const i = process.argv.indexOf('--target');
  const t = i >= 0 ? process.argv[i + 1] : currentTarget();
  if (cmd === 'fetch') await fetchTarget(t, { keepDownloads: process.argv.includes('--keep-downloads') });
  else if (cmd === 'check') {
    const bad = checkVendor(targetDir(t));
    console.log(bad.length ? bad.join('\n') : `${t}: все файлы на месте`);
    process.exitCode = bad.length ? 1 : 0;
  } else {
    console.log('node packages/desktop/tools/vendor.ts fetch|check [--target mac-arm64|win-x64] [--keep-downloads]');
    process.exitCode = 2;
  }
}
