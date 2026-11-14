// Self-test of a machine for the own renderer: the code version, Node, Chrome, WebGPU adapter in headless Chrome, a
// built-in test scene rendered twice (same bytes), ffmpeg with the hardware encoder, and, when the asset library is
// there, its hash against the one this code version was made with, the warehouse catalog, the reference frame against
// Studio. Prints a Russian report; exit code 0 only when everything required passed (DEFECTS E12).
//
//   node packages/render/src/node/selftest.ts [--library DIR] [--json]

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SceneState, ZoneChunk } from '@sancho/schema';
import { decodePng, toRgb } from '@sancho/assets/png';
import { libraryGaps, libraryHash, lockedLibrary, verifyLibrary } from '@sancho/assets/pack';
import { ssim } from '../image/ssim.ts';
import './chrome.ts';
import { renderHost } from './host.ts';
import { Encoder, ffmpegVersion } from './encode.ts';
import { HeadlessRenderer } from './headless.ts';
import { machineInfo } from './platform.ts';
import { budget } from './resources.ts';

export interface Check { name: string; ok: boolean; required: boolean; detail: string }

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

/** package.json version and the commit: from Git in a checkout, from the VERSION stamp in a release archive
 *  (git archive fills it through export-subst). */
export function codeVersion(root = REPO): { version: string; commit: string | null } {
  const version = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version?: string }).version ?? '?';
  if (fs.existsSync(path.join(root, '.git'))) {
    try { return { version, commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() }; } catch { /* no git on this machine */ }
  }
  const stamp = fs.existsSync(path.join(root, 'VERSION')) ? fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim() : '';
  return { version, commit: stamp && !stamp.includes('$Format') ? stamp.split(/\s+/)[0] : null };
}

const I: [number, number, number, number, number, number, number, number, number] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const part = (x: number, y: number, z: number, sx: number, sy: number, sz: number, color: [number, number, number], material = 'Plastic') =>
  ({ shape: 'box' as const, cf: [x, y, z, ...I] as unknown as ZoneChunk['parts'][number]['cf'], size: [sx, sy, sz] as const, color, material, transparency: 0, reflectance: 0, castShadow: true });

/** A tiny scene that needs no asset library: ground, three blocks, a neon bar, a price tag, sun and sky colour. */
export function testScene(): { zone: ZoneChunk; state: SceneState } {
  const zone: ZoneChunk = {
    id: 'selftest', source: { place: 'built-in' }, bounds: { min: [-20, -1, -20], max: [20, 10, 20] },
    parts: [part(0, -0.5, 0, 40, 1, 40, [104, 166, 65], 'Grass'), part(-4, 2, -6, 3, 4, 3, [196, 40, 28]), part(0, 1.5, -8, 3, 3, 3, [13, 105, 172], 'SmoothPlastic'),
      part(4, 2.5, -6, 2, 5, 2, [245, 205, 48], 'Metal'), part(0, 6, -10, 8, 0.4, 0.4, [255, 0, 191], 'Neon')],
  };
  const state: SceneState = {
    version: 1, t: 0, frame: 0, fps: 30, shot: 'selftest', zone: 'selftest',
    camera: { cf: [0, 4, 6, 1, 0, 0, 0, 0.9805807, 0.1961161, 0, -0.1961161, 0.9805807], fovY: 60 },
    actors: [], props: [], fx: [],
    labels: [{ id: 'tag', text: '$100', cf: [0, 5.2, -6, ...I] as unknown as SceneState['labels'][number]['cf'], size: [2, 0.6, 0.1], style: { font: 'GothamBlack', fg: [28, 26, 24], bg: [250, 244, 222], stroke: { px: 9, color: [40, 32, 26] }, pixelsPerStud: 132, lit: false }, faces: ['Front'], visible: true }],
    light: { preset: 'selftest', sunDirection: [-0.45, 0.88, 0.11], brightness: 3, ambient: [150, 140, 130], outdoorAmbient: [170, 160, 145], exposure: 0, envDiffuse: 0.5, envSpecular: 0.3, shadowSoftness: 0.3, clockTime: 14, colorCorrection: [], bloom: { intensity: 0.3, size: 24, threshold: 1.4 } },
  };
  return { zone, state };
}

export async function selftest(o: { library?: string } = {}): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, required: boolean, detail: string) => checks.push({ name, ok, required, detail });
  const v = codeVersion();
  add('Версия кода', !!v.commit, true, v.commit ? `${v.version}, коммит ${v.commit}` : `${v.version}, коммит неизвестен: нет Git и штампа VERSION, ставь из архива выпуска`);
  const major = Number(process.versions.node.split('.')[0]);
  add('Node 24 и новее', major >= 24, true, `Node ${process.versions.node}`);
  const m = machineInfo();
  const host = renderHost(), ha = host.available();
  add('Страница рендера', ha.ok, true, `${host.name}: ${ha.ok ? ha.detail : `${ha.detail}; поставь Chrome или укажи путь в SANCHO_CHROME`}`);
  add('ffmpeg', m.ffmpeg, true, m.ffmpeg ? `аппаратный кодек: ${m.hwEncoder ?? 'нет, будет libx264'}` : 'не найден; поставь ffmpeg или укажи SANCHO_FFMPEG');
  const b = budget({ dir: os.tmpdir() });
  add('Ресурсы машины', b.workers > 0, false, `рабочих рендера сейчас: ${b.workers} (${b.reason})`);
  if (!ha.ok) return checks;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-selftest-'));
  try {
    const { zone, state } = testScene();
    fs.mkdirSync(path.join(tmp, 'zones'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'zones', 'selftest.json'), JSON.stringify(zone));
    fs.writeFileSync(path.join(tmp, 'library.json'), '{}');
    let r: HeadlessRenderer | null = null;
    try {
      r = await HeadlessRenderer.start({ library: tmp, width: 270, height: 480 });
      add('WebGPU в Chrome без окна', r.info.backend === 'webgpu', true, `${r.info.vendor ?? ''} ${r.info.architecture ?? ''} ${r.info.description ?? ''}`.trim() || 'адаптер есть');
      const f1 = await r.render(state), f2 = await r.render(state);
      const h1 = createHash('sha256').update(f1.rgba).digest('hex'), h2 = createHash('sha256').update(f2.rgba).digest('hex');
      let distinct = 0;
      const seen = new Set<number>();
      for (let i = 0; i < f1.rgba.length; i += 4 * 97) { const k = (f1.rgba[i] << 16) | (f1.rgba[i + 1] << 8) | f1.rgba[i + 2]; if (!seen.has(k)) { seen.add(k); distinct++; } }
      add('Тестовая сцена рисуется', distinct > 20, true, `${distinct} разных цветов в выборке, кадр ${f2.timing.totalMs.toFixed(0)} мс`);
      add('Детерминизм', h1 === h2, true, h1 === h2 ? `хеш ${h1.slice(0, 12)}` : 'два рендера дали разные байты');
      add('Окружение', true, false, `${os.platform()} ${os.arch()}, Node ${process.versions.node}, ${renderHost().name} ${await renderHost().version()}, ${m.ffmpeg ? ffmpegVersion() : 'без ffmpeg'}`);
      if (m.ffmpeg) {
        const enc = new Encoder({ out: path.join(tmp, 'test.mp4'), width: 270, height: 480, fps: 30 });
        try {
          for (let i = 0; i < 10; i++) await enc.write(f1.rgba);
          const e = await enc.finish();
          add('Кодирование', e.frames === 10, true, `${e.codec}, ${e.frames} кадров`);
        } catch (err) {
          add('Кодирование', false, true, String((err as Error).message).slice(0, 200));
        }
      }
    } catch (e) {
      add('WebGPU в Chrome без окна', false, true, String((e as Error).message).slice(0, 300));
    } finally {
      await r?.close();
    }
    const lib = o.library;
    if (lib && fs.existsSync(path.join(lib, 'manifest.json'))) {
      const problems = verifyLibrary(lib);
      add('Библиотека ассетов', problems.length === 0, true, problems.length ? problems.slice(0, 3).join('; ') : 'все файлы сходятся с манифестом');
      const have = libraryHash(lib), want = lockedLibrary();
      add('Библиотека от этой версии кода', have === want, true, have === want ? `хеш ${have}` : `хеш ${have}, а код сделан с ${want}: поставь архив sancho-assets-${want}.zip`);
      const gaps = libraryGaps(lib);
      add('Библиотека против каталога склада', gaps.length === 0, true, gaps.length ? `${gaps.length}: ${gaps.slice(0, 3).join('; ')}` : 'зоны, метки, роли, наряды, лица и предметы на месте');
      const golden = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../tests/golden/hook-v18.json');
      if (fs.existsSync(golden)) {
        const g = JSON.parse(fs.readFileSync(golden, 'utf8')) as { pairs: { state: string; ref: string; min: number }[]; accept?: string[] };
        const p = g.pairs[0];
        const ref = path.resolve(path.dirname(golden), '../..', p.ref);
        if (fs.existsSync(path.join(lib, p.state)) && fs.existsSync(ref)) {
          const rr = await HeadlessRenderer.start({ library: lib, accept: g.accept });
          try {
            const f = await rr.render(JSON.parse(fs.readFileSync(path.join(lib, p.state), 'utf8')) as SceneState);
            const s = ssim(toRgb(decodePng(fs.readFileSync(ref))), toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba })).ssim;
            add('Эталонный кадр против Studio', s >= p.min, false, `SSIM ${s.toFixed(3)} (порог ${p.min})`);
          } finally { await rr.close(); }
        }
      }
    } else add('Библиотека ассетов', false, false, 'не найдена; распакуй sancho-assets-<хеш>.zip (install.sh или install.ps1 делают это сами)');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return checks;
}

if (import.meta.main) {
  const i = process.argv.indexOf('--library');
  const library = i >= 0 ? process.argv[i + 1] : process.env.SANCHO_LIBRARY;
  const checks = await selftest({ library });
  if (process.argv.includes('--json')) console.log(JSON.stringify(checks, null, 1));
  else for (const c of checks) console.log(`${c.ok ? 'да ' : c.required ? 'НЕТ' : 'нет'} · ${c.name} · ${c.detail}`);
  process.exitCode = checks.every((c) => c.ok || !c.required) ? 0 : 1;
}
