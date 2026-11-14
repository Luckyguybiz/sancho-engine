// Builds the installers of the program: .dmg for macOS arm64, NSIS .exe for Windows x64 (both on the Mac).
//   1. stage: a clean app folder in .cache/desktop-dist/<target>/app with what the program runs and nothing else:
//      package.json files and src/ of the packages (no tests, tools, Python), the interface, the self-test reference,
//      three and draco3d, build.json (version, commit, Electron, Chromium, target, time). Only committed code goes in:
//      the stage refuses a tree with uncommitted changes in packages/ unless --dirty is given (then the stamp says so).
//   2. electron-builder 26.18.0 from .cache/desktop-build with the vendor folder of the target as Resources/vendor.
//
//   node packages/desktop/tools/dist.ts --target mac-arm64|win-x64 [--dirty] [--keep-unpacked]
//
// Unsigned (ADR 0005): Gatekeeper and SmartScreen ask once. On a Mac the Windows .exe keeps Electron's icon and
// version resources (no rcedit without Windows).

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { appRoot, target as currentTarget, type BuildStamp } from '@sancho/platform';
import { checkVendor } from '../src/vendor-check.ts';
import { buildDir, electronDist, electronVersion } from './electron.ts';
import { targetDir } from './vendor.ts';

const ROOT = appRoot();
const ELECTRON = '45.3.2';
const CHROME = '156.0.8078.100';
const NODE = '24.22.2';

const arg = (f: string) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : undefined; };
const t = arg('--target') ?? currentTarget();
if (!['mac-arm64', 'win-x64'].includes(t)) throw new Error(`цель ${t}: умею mac-arm64 и win-x64`);
const git = (...a: string[]) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' }).trim();

export const distRoot = (tt: string) => path.join(ROOT, '.cache', 'desktop-dist', tt);

/** What of a package goes into the program: package.json, src/ and the data files its code reads. */
function packageFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) { if (!/^(test|tests|tools|studio|build|node_modules|__pycache__)$/.test(e.name) && !e.name.startsWith('.')) walk(r); continue; }
      if (/\.(py|pyc|luau|md)$/.test(e.name) || e.name.startsWith('.')) continue;
      out.push(r);
    }
  };
  walk('');
  return out;
}

function copyTree(from: string, to: string): number {
  let n = 0;
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) { fs.mkdirSync(b, { recursive: true }); n += copyTree(a, b); }
    else if (e.isFile()) { fs.copyFileSync(a, b); n++; }
  }
  return n;
}

export function stage(tt: string, o: { dirty?: boolean } = {}): string {
  const dirtyFiles = git('status', '--porcelain', '--untracked-files=no', '--', 'packages');
  if (dirtyFiles && !o.dirty) throw new Error(`в packages/ есть незакоммиченные правки, программа собирается только из коммита (или --dirty):\n${dirtyFiles}`);
  const app = path.join(distRoot(tt), 'app');
  fs.rmSync(app, { recursive: true, force: true });
  fs.mkdirSync(app, { recursive: true });
  const pkgs = ['packages', path.join('packages', 'backends')].flatMap((b) => fs.readdirSync(path.join(ROOT, b), { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(ROOT, b, e.name, 'package.json'))).map((e) => path.join(b, e.name)));
  let files = 0;
  for (const p of pkgs) {
    for (const f of packageFiles(path.join(ROOT, p))) {
      const to = path.join(app, p, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(ROOT, p, f), to);
      files++;
    }
  }
  for (const dep of ['three', 'draco3d']) {
    fs.mkdirSync(path.join(app, 'node_modules', dep), { recursive: true });
    files += copyTree(path.join(ROOT, 'node_modules', dep), path.join(app, 'node_modules', dep));
  }
  const root = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string };
  const deps = Object.fromEntries(['three', 'draco3d'].map((d) => [d, (JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', d, 'package.json'), 'utf8')) as { version: string }).version]));
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({
    name: 'sancho-engine', productName: 'Sancho Engine', version: root.version.replace(/-dev$/, ''), private: true, type: 'module',
    description: 'Sancho Engine: студия сюжетных роликов', author: 'Sancho', main: 'packages/desktop/src/main.ts', dependencies: deps,
  }, null, 1) + '\n');
  const commit = git('rev-parse', '--short', 'HEAD') + (dirtyFiles ? '-dirty' : '');
  const stamp: BuildStamp = { product: 'Sancho Engine', version: root.version, commit, electron: ELECTRON, chrome: CHROME, node: NODE, target: tt, builtAt: new Date().toISOString() };
  fs.writeFileSync(path.join(app, 'build.json'), JSON.stringify(stamp, null, 1) + '\n');
  console.log(`папка программы: ${app} (${files} файлов, коммит ${commit})`);
  return app;
}

function countFiles(dir: string): number {
  return (fs.readdirSync(dir, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter((e) => e.isFile()).length;
}

/** Files of the staged app folder the built program lacks (electron-builder filters node_modules on its own). */
export function missingInProgram(staged: string, built: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(staged, { recursive: true, withFileTypes: true }) as fs.Dirent[]) {
    if (!e.isFile()) continue;
    const rel = path.relative(staged, path.join(e.parentPath, e.name));
    if (/(^|[\\/])(README|readme|CHANGELOG|LICENSE)[^\\/]*$|\.d\.ts$|\.map$/.test(rel)) continue;
    if (!fs.existsSync(path.join(built, rel))) out.push(rel);
  }
  return out;
}

function builderConfig(tt: string, app: string): Record<string, unknown> {
  const vendor = targetDir(tt);
  const bad = checkVendor(vendor);
  if (bad.length) throw new Error(`комплект ${tt} не цел (${vendor}): ${bad.slice(0, 5).join('; ')}. node packages/desktop/tools/vendor.ts fetch --target ${tt}`);
  const version = (JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')) as { version: string }).version;
  return {
    appId: 'engine.sancho.studio', productName: 'Sancho Engine', copyright: 'Sancho',
    directories: { app, output: path.join(distRoot(tt), 'out'), buildResources: path.join(ROOT, 'packages', 'desktop', 'build') },
    electronVersion: ELECTRON,
    ...(tt === currentTarget() ? { electronDist: electronDist() } : {}),
    asar: false, npmRebuild: false, nodeGypRebuild: false, buildDependenciesFromSource: false,
    onNodeModuleFile: path.join(ROOT, 'packages', 'desktop', 'build', 'keep-node-module-file.cjs'),
    files: ['**/*', '!**/*.map'],
    extraResources: [{ from: vendor, to: 'vendor', filter: ['**/*'] }],
    publish: null,
    mac: {
      target: [{ target: 'dmg', arch: ['arm64'] }], category: 'public.app-category.video', identity: null, hardenedRuntime: false, gatekeeperAssess: false,
      minimumSystemVersion: '12.0', artifactName: `Sancho-Engine-${version}-mac-arm64.\${ext}`,
    },
    dmg: { title: `Sancho Engine ${version}`, writeUpdateInfo: false, format: 'ULFO' },
    win: { target: [{ target: 'nsis', arch: ['x64'] }], signAndEditExecutable: false, requestedExecutionLevel: 'asInvoker', artifactName: `Sancho-Engine-Setup-${version}-win-x64.\${ext}` },
    nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, differentialPackage: false, shortcutName: 'Sancho Engine', uninstallDisplayName: 'Sancho Engine', warningsAsErrors: false },
  };
}

if (import.meta.main) {
  if (electronVersion() !== ELECTRON) throw new Error(`в .cache/desktop-build Electron ${electronVersion()}, а сборка закреплена на ${ELECTRON}: node packages/desktop/tools/setup.ts`);
  const app = stage(t, { dirty: process.argv.includes('--dirty') });
  const cfgFile = path.join(distRoot(t), 'builder.json');
  fs.writeFileSync(cfgFile, JSON.stringify(builderConfig(t, app), null, 1));
  fs.rmSync(path.join(distRoot(t), 'out'), { recursive: true, force: true });
  const cli = path.join(buildDir(), 'node_modules', 'electron-builder', 'cli.js');
  const flags = t === 'mac-arm64' ? ['--mac', '--arm64'] : ['--win', '--x64'];
  const r = spawnSync(process.execPath, [cli, '--config', cfgFile, ...flags, '--publish', 'never'], {
    cwd: app, stdio: 'inherit',
    // 7z of the NSIS installer is -mx=9 unless this is set: level 5 keeps the shared heavy-task queue for minutes instead
    // of twenty (the program is mostly compressed binaries and a quantised model, so the installer grows only a little)
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false', ELECTRON_BUILDER_CACHE: path.join(buildDir(), 'cache'), ELECTRON_BUILDER_COMPRESSION_LEVEL: process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL ?? '5' },
  });
  if (r.status !== 0) throw new Error(`electron-builder: код ${r.status}`);
  const out = path.join(distRoot(t), 'out');
  const unpacked = fs.readdirSync(out).map((d) => path.join(out, d)).find((d) => fs.statSync(d).isDirectory() && /unpacked$|mac-arm64$/.test(d));
  if (unpacked) {
    const res = t === 'mac-arm64' ? path.join(unpacked, 'Sancho Engine.app', 'Contents', 'Resources') : path.join(unpacked, 'resources');
    const missing = missingInProgram(app, path.join(res, 'app'));
    if (missing.length) throw new Error(`в собранной программе не хватает файлов папки программы (${missing.length}): ${missing.slice(0, 8).join(', ')}`);
    console.log(`собранная программа содержит все ${countFiles(app)} файлов папки программы`);
  }
  if (!process.argv.includes('--keep-unpacked')) for (const d of fs.readdirSync(out)) if (/unpacked$|^mac(-arm64)?$/.test(d)) fs.rmSync(path.join(out, d), { recursive: true, force: true });
  fs.rmSync(app, { recursive: true, force: true });
  for (const f of fs.readdirSync(out)) console.log(`${path.join(out, f)}  ${(fs.statSync(path.join(out, f)).size / 2 ** 20).toFixed(1)} МБ`);
}
