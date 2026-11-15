// Local page server for the renderer (127.0.0.1 only): the render page with an import map, browser TypeScript with
// types stripped on the fly (Node's own stripper, no bundler), three.js from node_modules, the asset library, and a
// frame sink the page posts raw RGBA rows to.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RENDER_SRC = path.resolve(HERE, '..');                   // packages/render/src
export const ASSETS_SRC = path.resolve(HERE, '../../../assets/src');  // packages/assets/src
export const SCHEMA_SRC = path.resolve(HERE, '../../../schema/src');  // packages/schema/src
export const THREE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.resolve('three'))), '..');

const MIME: Record<string, string> = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/javascript', '.json': 'application/json', '.png': 'image/png',
  '.html': 'text/html; charset=utf-8', '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
};

export type FrameSink = (id: string, data: Buffer, w: number, h: number) => void;

export interface PageServer { url: string; port: number; token: string; close(): Promise<void>; onFrame(f: FrameSink): void }

function page(): string {
  const imports = {
    three: '/vendor/three/build/three.webgpu.js',
    'three/webgpu': '/vendor/three/build/three.webgpu.js',
    'three/tsl': '/vendor/three/build/three.tsl.js',
    'three/addons/': '/vendor/three/examples/jsm/',
    '@sancho/assets/': '/pkg/assets/',
    '@sancho/schema/': '/pkg/schema/',
    '@sancho/render/': '/src/',
  };
  return `<!doctype html><html><head><meta charset="utf-8"><title>sancho-render</title>
<style>html,body{margin:0;background:#000}canvas{display:block}</style>
<script type="importmap">${JSON.stringify({ imports })}</script></head>
<body><script type="module" src="/src/browser/main.ts"></script></body></html>`;
}

/** Every module of our own code the render page loads: from its entry along the imports the browser receives (types
 *  stripped as serveTs strips them, resolved by the import map above), so the segment key hashes exactly the sources
 *  whose edit can change a pixel (audit К-5: a list of folders missed assets/r6 and assets/cframe). three is versioned
 *  apart; an import the map does not know is an error, never a module the key silently leaves out. */
export function pageModules(entry = path.join(RENDER_SRC, 'browser', 'main.ts')): string[] {
  const roots: [string, string][] = [['@sancho/assets/', ASSETS_SRC], ['@sancho/schema/', SCHEMA_SRC], ['@sancho/render/', RENDER_SRC]];
  const file = (p: string) => (fs.existsSync(p) && fs.statSync(p).isFile() ? p : fs.existsSync(p + '.ts') ? p + '.ts' : null);
  const seen = new Set<string>();
  const todo = [entry];
  for (let f = todo.pop(); f; f = todo.pop()) {
    if (seen.has(f)) continue;
    seen.add(f);
    const code = stripTypeScriptTypes(fs.readFileSync(f, 'utf8'), { mode: 'strip' });
    for (const m of code.matchAll(/(?:^|[;\s])(?:import|export)\s*(?:[\w*{}\s,$]+?\s*from\s*)?['"]([^'"\n]+)['"]|\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g)) {
      const spec = m[1] ?? m[2];
      if (spec === 'three' || spec.startsWith('three/')) continue;
      const root = roots.find(([p]) => spec.startsWith(p));
      const target = spec.startsWith('.') ? file(path.resolve(path.dirname(f), spec)) : root ? file(path.join(root[1], spec.slice(root[0].length))) : null;
      if (!target) throw new Error(`страница рендера импортирует ${spec} (${path.relative(RENDER_SRC, f)}), а карта импортов его не знает`);
      todo.push(target);
    }
  }
  return [...seen].sort();
}

const stripped = new Map<string, { mtime: number; code: string }>();

function serveTs(file: string): string {
  const st = fs.statSync(file);
  const c = stripped.get(file);
  if (c && c.mtime === st.mtimeMs) return c.code;
  const code = stripTypeScriptTypes(fs.readFileSync(file, 'utf8'), { mode: 'strip' });
  stripped.set(file, { mtime: st.mtimeMs, code });
  return code;
}

function inside(root: string, rel: string): string | null {
  if (rel.includes('\\') || rel.includes('\0')) return null;
  const f = path.resolve(root, '.' + path.posix.normalize('/' + rel));
  const r = path.relative(root, f);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) ? f : null;
}

export async function startServer(opts: { library: string; extra?: Record<string, string> }): Promise<PageServer> {
  let sink: FrameSink = () => {};
  // only our own page talks to this server: exact Host, same-origin requests, and a per-run token on frame uploads
  const token = randomBytes(16).toString('hex');
  let host = '';
  const mounts: [string, string][] = [
    ['/src/', RENDER_SRC], ['/pkg/assets/', ASSETS_SRC], ['/pkg/schema/', SCHEMA_SRC], ['/vendor/three/', THREE_ROOT], ['/lib/', path.resolve(opts.library)],
    ...Object.entries(opts.extra ?? {}).map(([k, v]) => [k, path.resolve(v)] as [string, string]),
  ];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    const origin = req.headers.origin;
    if (req.headers.host !== host || (origin && origin !== `http://${host}`)) { res.writeHead(403).end(); return; }
    if (req.method === 'POST' && u.pathname.startsWith('/frame/')) {
      if (req.headers['x-sancho-token'] !== token) { res.writeHead(403).end(); req.resume(); return; }
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        try {
          sink(decodeURIComponent(u.pathname.slice(7)), Buffer.concat(chunks), Number(u.searchParams.get('w')), Number(u.searchParams.get('h')));
          res.writeHead(204).end();
        } catch (e) {
          res.writeHead(500).end(String(e));
        }
      });
      return;
    }
    if (u.pathname === '/' || u.pathname === '/index.html') {
      res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' }).end(page());
      return;
    }
    for (const [prefix, root] of mounts) {
      if (!u.pathname.startsWith(prefix)) continue;
      let f = inside(root, decodeURIComponent(u.pathname.slice(prefix.length)));
      if (f && !fs.existsSync(f) && fs.existsSync(f + '.ts')) f += '.ts';
      if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile()) break;
      const ext = path.extname(f);
      const headers = { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': 'no-store' };
      if (ext === '.ts') { res.writeHead(200, headers).end(serveTs(f)); return; }
      res.writeHead(200, headers);
      fs.createReadStream(f).pipe(res);
      return;
    }
    res.writeHead(404).end('нет ' + u.pathname);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  host = `127.0.0.1:${port}`;
  return {
    url: `http://127.0.0.1:${port}`, port, token,
    onFrame(f) { sink = f; },
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
