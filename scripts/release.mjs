#!/usr/bin/env node
// Packs the committed state of the repository into a versioned zip and uploads it to Google Drive.
// Delivery to the Windows PC goes through this archive (owner decision, 13 Nov 2026): no GitHub push.
//
//   node scripts/release.mjs            pack + upload + verify
//   node scripts/release.mjs --dry-run  pack only, nothing leaves the machine
//
// Only tracked files are packed (git archive), so node_modules, caches and local config never get in.
// rclone remote and config come from env (defaults are the owner's Mac setup); tokens are never printed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, statSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dry = process.argv.includes('--dry-run');
const RCLONE_CONFIG = process.env.SANCHO_RCLONE_CONFIG || join(homedir(), '.config/rclone/mac-archive.conf');
const REMOTE = process.env.SANCHO_RCLONE_REMOTE || 'mac_archive:Sancho Engine/releases';
const ROOT_FOLDER = process.env.SANCHO_DRIVE_ROOT_FOLDER_ID || '1uUT1mEExzpLLa7MnAPf89uURGWXz5Tz8';

const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const rclone = (...a) =>
  execFileSync('rclone', ['--config', RCLONE_CONFIG, '--drive-root-folder-id', ROOT_FOLDER, ...a], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });

const dirty = git('status', '--porcelain').split('\n').filter(Boolean);
if (dirty.length) {
  // Several sessions work in this checkout; their uncommitted files are simply not part of the release.
  console.warn(`Внимание: ${dirty.length} незакоммиченных путей в архив не войдут (пакуется только HEAD).`);
}
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const commit = git('rev-parse', '--short', 'HEAD');
const date = git('log', '-1', '--format=%cI');
const name = `sancho-engine-${version}-${commit}.zip`;
const outDir = join(root, 'out', 'releases');
mkdirSync(outDir, { recursive: true });
const file = join(outDir, name);

// Guard: nothing that looks like a secret may be tracked.
const tracked = git('ls-files').split('\n');
// File names that are secrets by kind; source and test files that merely mention the word are fine,
// their contents are scanned by tests/regressions/no-secrets.test.ts on every test run.
const suspicious = tracked.filter((f) =>
  /(^|\/)(\.env(\..*)?|[^/]*\.token|[^/]*\.pem|[^/]*\.key|credentials(\.[^/]*)?|secrets?\.(json|ya?ml|env|txt)|service\.env|config\.local\.json)$/i.test(f));
if (suspicious.length) {
  console.error('В репозитории отслеживаются файлы, похожие на секреты, архив не собран:\n' + suspicious.join('\n'));
  process.exit(3);
}

execFileSync('git', ['archive', '--format=zip', `--prefix=sancho-engine/`, '-o', file, 'HEAD'], { cwd: root });
const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
const size = statSync(file).size;
// Asset library (zones, characters, textures, meshes) ships as its own deterministic archive:
// the same library gives the same bytes and the same name, so it is uploaded only when it changed.
// The library this code is locked to, kept by hash and never rewritten (packages/assets/src/library-dir.ts).
const lockedHash = (() => {
  try { return JSON.parse(execFileSync('git', ['show', 'HEAD:packages/assets/library.lock.json'], { cwd: root, encoding: 'utf8' })).library; }
  catch { return null; }
})();
const ASSETS_LIB = process.env.SANCHO_ASSETS_LIB || (lockedHash ? join(root, '.cache', 'libraries', lockedHash) : join(root, '.cache', 'library'));
if (lockedHash && !process.env.SANCHO_ASSETS_LIB && !existsSync(join(ASSETS_LIB, 'manifest.json'))) {
  console.error(`Нет библиотеки ассетов ${lockedHash}, на которую закрыт код (${ASSETS_LIB}). Выпуск без неё не собирается.`);
  process.exit(7);
}
const packer = join(root, 'packages', 'assets', 'src', 'pack.ts');
let assets = null;
let assetsFile = null;
if (existsSync(join(ASSETS_LIB, 'manifest.json')) && existsSync(packer)) {
  const a = JSON.parse(
    execFileSync('node', ['--no-warnings', packer, 'pack', ASSETS_LIB, outDir], { cwd: root, encoding: 'utf8' }),
  );
  assetsFile = a.file;
  assets = { file: basename(a.file), sha256: a.sha256, bytes: a.bytes, entries: a.entries };
  // The code is released only with the library it was built and tested against (DEFECTS E12).
  const lockPath = join(root, 'packages', 'assets', 'library.lock.json');
  const packedHash = (assets.file.match(/^sancho-assets-([0-9a-f]+)\.zip$/) || [])[1];
  if (existsSync(lockPath)) {
    const locked = JSON.parse(execFileSync('git', ['show', 'HEAD:packages/assets/library.lock.json'], { cwd: root, encoding: 'utf8' })).library;
    if (!packedHash || locked !== packedHash) {
      console.error(`Библиотека ассетов (${packedHash}) не та, с которой проверен код (library.lock.json в HEAD: ${locked}). ` +
        'Собери библиотеку заново или обнови замок командой pack.ts lock и закоммить.');
      process.exit(6);
    }
    assets.locked = locked;
  }
  console.log(`Ассеты: ${assets.file}\n${assets.bytes} байт, файлов ${assets.entries}, sha256 ${assets.sha256}`);
} else {
  console.log('Ассеты: библиотеки нет, в выпуске только код.');
}
const manifestPath = join(outDir, 'RELEASES.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { releases: [] };
manifest.releases = manifest.releases.filter((r) => r.file !== name);
manifest.releases.unshift({ file: name, version, commit, committed_at: date, sha256, bytes: size, ...(assets ? { assets } : {}) });
manifest.latest = name;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(join(outDir, 'LATEST.txt'), `${name}\nsha256 ${sha256}\n`);
console.log(`Архив: ${file}\n${size} байт, sha256 ${sha256}`);

if (dry) {
  console.log('Пробный запуск: на Диск ничего не отправлено.');
  process.exit(0);
}
rclone('copyto', file, `${REMOTE}/${name}`);
rclone('copyto', manifestPath, `${REMOTE}/RELEASES.json`);
rclone('copyto', join(outDir, 'LATEST.txt'), `${REMOTE}/LATEST.txt`);
const windowsDoc = join(root, 'docs', 'WINDOWS.md');
if (existsSync(windowsDoc)) rclone('copyto', windowsDoc, `${REMOTE}/УСТАНОВКА-WINDOWS.md`);
const remoteSum = rclone('hashsum', 'sha256', `${REMOTE}/${name}`).trim().split(/\s+/)[0];
if (remoteSum !== sha256) {
  console.error(`Сверка не прошла: на Диске ${remoteSum}, локально ${sha256}`);
  process.exit(4);
}
console.log(`На Диске: ${REMOTE}/${name}, сверка SHA256 совпала.`);
if (assets) {
  const present = rclone('lsf', REMOTE, '--include', assets.file).trim();
  if (!present) rclone('copyto', assetsFile, `${REMOTE}/${assets.file}`);
  const sum = rclone('hashsum', 'sha256', `${REMOTE}/${assets.file}`).trim().split(/\s+/)[0];
  if (sum !== assets.sha256) {
    console.error(`Сверка ассетов не прошла: на Диске ${sum}, локально ${assets.sha256}`);
    process.exit(5);
  }
  console.log(`На Диске: ${REMOTE}/${assets.file}, ${present ? 'уже лежал' : 'загружен'}, сверка SHA256 совпала.`);
}
