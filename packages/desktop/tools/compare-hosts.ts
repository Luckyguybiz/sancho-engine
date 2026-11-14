// Proof that the program draws what the development renderer draws: the reference states of the hook (the same
// golden set tests/render-golden.test.ts uses against Studio) and the built-in self-test scene, rendered once through
// the external Chrome (render's default host) and once through hidden windows of the shell (Electron), compared byte
// for byte, by SSIM between the hosts and by SSIM of each host against the Studio capture.
//
//   node packages/desktop/tools/compare-hosts.ts [--app "/path/Sancho Engine.app"] [--out DIR]
//
// Without --app the shell of this tree runs; with --app an installed program does (its own Electron and code).

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodePng, encodePng, toRgb } from '@sancho/assets/png';
import { libraryDir } from '@sancho/assets/library-dir';
import { appRoot } from '@sancho/platform';
import { ssim, sideBySide } from '@sancho/render/image/ssim';
import { testScene } from '@sancho/render/node/selftest';
import { renderSpec, type RenderSpec, type RenderSpecResult } from '../src/render-spec.ts';
import { electronBinary } from './electron.ts';

const arg = (f: string) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : undefined; };
const ROOT = appRoot();
const out = path.resolve(arg('--out') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-compare-hosts-')));
const appArg = arg('--app');

const g = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'golden', 'hook-v18.json'), 'utf8')) as { fonts: Record<string, string>; accept?: string[]; pairs: { state: string; ref: string; min: number }[] };
const library = libraryDir({ root: ROOT });
if (!g.pairs.every((p) => fs.existsSync(path.join(library, p.state)) && fs.existsSync(path.join(ROOT, p.ref)))) throw new Error('нет библиотеки хука или снимков Studio в .cache (npm run assets:hook)');

// the built-in scene of the self-test, in a library of its own
const sceneLib = path.join(out, 'scene-lib');
fs.mkdirSync(path.join(sceneLib, 'zones'), { recursive: true });
const { zone, state } = testScene();
fs.writeFileSync(path.join(sceneLib, 'zones', 'selftest.json'), JSON.stringify(zone));
fs.writeFileSync(path.join(sceneLib, 'library.json'), '{}');
fs.writeFileSync(path.join(sceneLib, 'manifest.json'), '{"entries":[]}');
fs.writeFileSync(path.join(sceneLib, 'state-selftest.json'), JSON.stringify(state));

const specs = (host: string): RenderSpec[] => [
  { library, fonts: g.fonts, accept: g.accept ?? [], states: g.pairs.map((p) => p.state), out: path.join(out, host, 'hook') },
  { library: sceneLib, width: 270, height: 480, states: ['state-selftest.json'], out: path.join(out, host, 'scene') },
];

function electron(spec: RenderSpec): RenderSpecResult {
  const file = path.join(out, `spec-${path.basename(spec.out)}.json`);
  fs.writeFileSync(file, JSON.stringify(spec));
  const exe = appArg ? path.join(appArg, 'Contents', 'MacOS', 'Sancho Engine') : electronBinary();
  const args = appArg ? ['--render-spec', file] : [path.join(ROOT, 'packages', 'desktop'), '--render-spec', file];
  const r = spawnSync(exe, args, { encoding: 'utf8', timeout: 300000, env: { ...process.env, SANCHO_CONFIG_DIR: path.join(out, 'config') } });
  const res = path.join(spec.out, 'frames.json');
  if (!fs.existsSync(res)) throw new Error(`окно оболочки не отрисовало (код ${r.status}): ${(r.stderr ?? '').slice(-1200)}`);
  return JSON.parse(fs.readFileSync(res, 'utf8')) as RenderSpecResult;
}

const rows: string[] = [];
const report: Record<string, unknown>[] = [];
let allSame = true;
let chromeBrowser = '', shellBrowser = '';
for (const [i, sp] of specs('chrome').entries()) {
  const c = await renderSpec(sp);
  const e = electron(specs('electron')[i]);
  chromeBrowser = c.browser; shellBrowser = e.browser;
  for (const [k, fc] of c.frames.entries()) {
    const fe = e.frames[k];
    const a = toRgb(decodePng(fs.readFileSync(fc.png))), b = toRgb(decodePng(fs.readFileSync(fe.png)));
    let diff = 0, maxd = 0;
    for (let j = 0; j < a.data.length; j++) { const d = Math.abs(a.data[j] - b.data[j]); if (d) { diff++; maxd = Math.max(maxd, d); } }
    const between = ssim(a, b).ssim;
    const pair = g.pairs.find((p) => p.state === fc.state);
    const studio = pair ? toRgb(decodePng(fs.readFileSync(path.join(ROOT, pair.ref)))) : null;
    const vsC = studio ? ssim(studio, a).ssim : null, vsE = studio ? ssim(studio, b).ssim : null;
    const same = fc.sha256 === fe.sha256;
    allSame &&= same;
    if (k === 0) fs.writeFileSync(path.join(out, `chrome-vs-electron-${path.basename(sp.out)}.png`), encodePng(sideBySide(a, b), 6));
    const name = path.basename(fc.state, '.json');
    report.push({ state: fc.state, chrome: fc.sha256, electron: fe.sha256, identical: same, differingChannels: diff, maxDifference: maxd, ssimBetween: between, studioMin: pair?.min ?? null, ssimStudioChrome: vsC, ssimStudioElectron: vsE });
    const n = (x: number | null, d = 4) => (x === null ? '' : x.toFixed(d).replace('.', ','));
    rows.push(`| ${name} | ${same ? 'да' : 'нет'} | ${fc.sha256.slice(0, 12)} | ${fe.sha256.slice(0, 12)} | ${n(between)} | ${diff} (до ${maxd}) | ${n(vsC, 3)} | ${n(vsE, 3)} |`);
  }
}
const md = [
  `# Кадр окна программы против кадра Chrome`,
  '',
  `Chrome: ${chromeBrowser} · окно программы: ${shellBrowser}${appArg ? ` (установленная программа ${appArg})` : ' (оболочка из дерева)'}`,
  '',
  '| Состояние | Байты совпали | SHA256 Chrome | SHA256 окно | SSIM между ними | Разных каналов (макс. разница) | SSIM к Studio, Chrome | SSIM к Studio, окно |',
  '|---|---|---|---|---|---|---|---|',
  ...rows,
  '',
  allSame ? 'Все кадры совпали побайтно.' : 'Не все кадры совпали побайтно: см. SSIM и число разных каналов.',
  '',
].join('\n');
fs.writeFileSync(path.join(out, 'report.md'), md);
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ chrome: chromeBrowser, shell: shellBrowser, app: appArg ?? null, frames: report }, null, 1) + '\n');
console.log(md);
console.log(`отчёт: ${path.join(out, 'report.md')}`);
fs.rmSync(sceneLib, { recursive: true, force: true });
