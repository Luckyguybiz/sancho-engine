// Resolves @sancho/<package>/<path> straight to packages/<dir>/src/<path>.ts from each package.json "exports", without
// node_modules. The installed program has no workspace links (an installer cannot carry them on Windows), and Node
// strips TypeScript types only outside node_modules, so the shell maps the names itself. Same mapping in a source tree,
// so development runs exactly what gets installed.

import fs from 'node:fs';
import { createRequire, registerHooks, syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

type Exports = Record<string, string>;

/** name -> [package folder, exports] for every package under packages/ and packages/backends/. */
export function packageMap(root: string): Map<string, { dir: string; exports: Exports }> {
  const map = new Map<string, { dir: string; exports: Exports }>();
  for (const base of ['packages', path.join('packages', 'backends')]) {
    const d = path.join(root, base);
    if (!fs.existsSync(d)) continue;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const pj = path.join(d, e.name, 'package.json');
      if (!e.isDirectory() || !fs.existsSync(pj)) continue;
      const j = JSON.parse(fs.readFileSync(pj, 'utf8')) as { name?: string; exports?: Exports | string };
      if (!j.name?.startsWith('@sancho/') || !j.exports) continue;
      map.set(j.name, { dir: path.join(d, e.name), exports: typeof j.exports === 'string' ? { '.': j.exports } : j.exports });
    }
  }
  return map;
}

/** File of a bare specifier like @sancho/render/node/headless, or null when it is not ours or not exported. */
export function resolveSancho(spec: string, map: ReturnType<typeof packageMap>): string | null {
  const m = /^(@sancho\/[^/]+)(?:\/(.+))?$/.exec(spec);
  if (!m) return null;
  const pkg = map.get(m[1]);
  if (!pkg) return null;
  const sub = m[2] ? `./${m[2]}` : '.';
  if (pkg.exports[sub]) return path.join(pkg.dir, pkg.exports[sub]);
  for (const [k, v] of Object.entries(pkg.exports)) {
    if (!k.endsWith('*')) continue;
    const prefix = k.slice(0, -1);
    if (sub.startsWith(prefix)) return path.join(pkg.dir, v.replace('*', sub.slice(prefix.length)));
  }
  return null;
}

let registered = false;

/** Installs the resolver for this thread (main process or a worker). */
export function registerSanchoResolver(root: string): void {
  if (registered) return;
  registered = true;
  const map = packageMap(root);
  registerHooks({
    resolve(spec, ctx, next) {
      const f = resolveSancho(spec, map);
      if (f) return { url: pathToFileURL(f).href, shortCircuit: true };
      return next(spec, ctx);
    },
  });
}

/** The boot file a worker thread imports first: the resolver of that thread (worker-boot.ts). */
export const WORKER_BOOT = new URL('./worker-boot.ts', import.meta.url).href;

let workersPatched = false;

/**
 * Module hooks belong to one thread: a worker started by a package (pipeline's solve-worker) would not find @sancho/*
 * in the installed program, which has no node_modules links (in a source tree the links hide this). Every Worker of
 * this process therefore imports WORKER_BOOT before its own module: worker_threads.Worker is wrapped and the ESM view
 * of the builtin is synced (syncBuiltinESMExports), so `import { Worker } from 'node:worker_threads'` gets the wrapper.
 */
export function resolverForWorkers(): void {
  if (workersPatched) return;
  workersPatched = true;
  const wt = createRequire(import.meta.url)('node:worker_threads') as typeof import('node:worker_threads');
  const Base = wt.Worker;
  class SanchoWorker extends Base {
    constructor(file: string | URL, o: import('node:worker_threads').WorkerOptions = {}) {
      super(file, { ...o, execArgv: ['--import', WORKER_BOOT, ...(o.execArgv ?? process.execArgv)] });
    }
  }
  (wt as { Worker: typeof Base }).Worker = SanchoWorker;
  syncBuiltinESMExports();
}
