// Self-test of the installed program, at first start and by the button (DEFECTS E12): versions, the bundled programs,
// WebGPU in a hidden window, the reference frame of the built-in scene (and the Studio reference of the hook when the
// library and its captures are there), encoding a short clip with the hardware encoder and with x264, recognition of
// a short phrase by the bundled whisper.cpp, the machine profile, the working folder, the asset library, where a build
// takes its data (the library or the old places), the key store.
// The result is shown on screen and written to logs/selftest-<time>.json and .txt.

import { app } from 'electron';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng, toRgb, type Image } from '@sancho/assets/png';
import {
  appRoot, buildStamp, codeVersion, currentOs, isPackaged, locate, machineProfile, profileLine, runProgram, target, tryProgram,
  vendorDir, type SecretStore,
} from '@sancho/platform';
import { libraryDir } from '@sancho/assets/library-dir';
import { lockedLibrary } from '@sancho/assets/pack';
import { ssim } from '@sancho/render/image/ssim';
import { Encoder, countFrames } from '@sancho/render/node/encode';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { renderHost } from '@sancho/render/node/host';
import { testScene } from '@sancho/render/node/selftest';
import type { Check, Report } from './report.ts';
import { checkVendor } from './vendor-check.ts';
import { buildData } from './build-job.ts';
import { workspaceState } from './workspace.ts';

export type { Check, Report } from './report.ts';

export interface SelftestOptions {
  workspace?: string | null;
  secrets?: { store: SecretStore | null; problem?: string };
  /** also the Studio reference frames of the hook from the source tree (.cache), when they are there */
  golden?: boolean;
  /** write the reference picture of the built-in scene for this target instead of comparing with it */
  writeReference?: boolean;
  onCheck?: (c: Check) => void;
}

// fileURLToPath, not URL.pathname: the installed program lives under «Sancho Engine.app» and «Programs\Sancho Engine»
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REFERENCE_DIR = path.resolve(HERE, '..', 'selftest');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const n1 = (x: number) => x.toFixed(1).replace('.', ',');
const nf = (x: number, d: number) => x.toFixed(d).replace('.', ',');

/** Reference picture of the built-in scene: one per target, the Mac one as a looser fallback for another GPU. */
export function referencePath(t = target()): string { return path.join(REFERENCE_DIR, `scene-${t}.png`); }
export const SAME_TARGET_MIN = 0.98;
/** Without a reference of its own (a new system or card) the picture is compared with the Mac one only for gross
 *  breakage: another GPU vendor draws shadow edges and filtering a little differently. */
export const OTHER_GPU_MIN = 0.85;

async function adapterProbe(): Promise<Record<string, unknown> | null> {
  const page = await renderHost().open({ width: 64, height: 64 });
  try {
    await page.goto('sancho://app/probe.html');
    return await page.evaluate<Record<string, unknown> | null>(`(async () => {
      if (!navigator.gpu) return null;
      const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!a) return null;
      const i = a.info || {};
      return { vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description, backend: i.backend ?? null,
        type: i.type ?? null, fallback: !!(a.isFallbackAdapter ?? i.isFallbackAdapter), maxBufferMB: Math.round(a.limits.maxBufferSize / 1048576),
        features: [...a.features].length };
    })()`, 30000);
  } finally {
    await page.close();
  }
}

/** The backend WebGPU must run on here: Metal on the Mac, Direct3D 12 on Windows. */
export function expectedBackend(sys = currentOs()): string { return sys === 'mac' ? 'metal' : sys === 'win' ? 'd3d12' : 'vulkan'; }

export async function runSelftest(o: SelftestOptions = {}): Promise<Report> {
  const t0 = performance.now();
  const checks: Check[] = [];
  const step = async (id: string, name: string, required: boolean, f: () => Promise<{ ok: boolean; detail: string; required?: boolean }>) => {
    const s = performance.now();
    let c: Check;
    try { const r = await f(); c = { id, name, ok: r.ok, required: r.required ?? required, detail: r.detail, ms: Math.round(performance.now() - s) }; }
    catch (e) { c = { id, name, ok: false, required, detail: String((e as Error).message ?? e).slice(0, 400), ms: Math.round(performance.now() - s) }; }
    checks.push(c);
    o.onCheck?.(c);
    return c;
  };
  const v = codeVersion();
  const host = renderHost();
  const build = {
    product: 'Sancho Engine', version: v.version, commit: v.commit, packaged: isPackaged(), electron: process.versions.electron ?? '', chrome: process.versions.chrome ?? '',
    node: process.versions.node, target: target(), host: `${host.name} ${await host.version()}`,
  };

  await step('version', 'Версия программы', true, async () => {
    const stamp = buildStamp();
    return { ok: !!v.commit, detail: `${v.version}, коммит ${v.commit ?? 'неизвестен'} (${v.from === 'build' ? `сборка ${stamp?.builtAt.slice(0, 10)}` : v.from === 'git' ? 'дерево Git' : v.from}), Electron ${build.electron}, Chromium ${build.chrome}, Node ${build.node}` };
  });

  await step('programs', 'Программы в комплекте', true, async () => {
    const parts: string[] = [];
    let ok = true;
    for (const p of ['ffmpeg', 'ffprobe', 'whisper'] as const) {
      try {
        const l = locate(p);
        if (isPackaged() && l.source !== 'bundled') { ok = false; parts.push(`${p}: не из комплекта (${l.path})`); }
        else parts.push(`${p}: ${l.source === 'bundled' ? 'комплект' : l.source === 'env' ? 'путь из настройки' : 'система (только в дереве)'}`);
      } catch (e) { ok = false; parts.push((e as Error).message); }
    }
    const bad = fs.existsSync(path.join(vendorDir(), 'vendor.json')) ? checkVendor(vendorDir()) : [isPackaged() ? 'нет списка комплекта vendor.json' : ''];
    if (bad.some(Boolean)) { ok = ok && !isPackaged(); parts.push(`сверка комплекта: ${bad.filter(Boolean).slice(0, 3).join('; ')}`); }
    try { parts.push(runProgram('ffmpeg', ['-hide_banner', '-version']).split('\n')[0].replace(/\s+Copyright.*$/, '')); } catch { /* reported above */ }
    return { ok, detail: parts.join(' · ') };
  });

  await step('webgpu', 'WebGPU в скрытом окне', true, async () => {
    const status = app.getGPUFeatureStatus() as Record<string, string>;
    const a = await adapterProbe();
    if (!a) return { ok: false, detail: `адаптера нет (webgpu: ${status.webgpu ?? '?'})` };
    const want = expectedBackend();
    const backend = String(a.backend ?? '');
    const ok = !a.fallback && (!backend || backend === want);
    return { ok, detail: `${a.vendor ?? ''} ${a.architecture ?? ''} ${a.description ?? ''}`.trim() + ` · бэкенд ${backend || 'не сообщён'}${backend && backend !== want ? ` (нужен ${want})` : ''} · буфер до ${a.maxBufferMB} МБ${a.fallback ? ' · программный адаптер' : ''}` };
  });

  let sceneFrame: { rgba: Uint8Array; width: number; height: number } | null = null;
  await step('frame', 'Эталонный кадр встроенной сцены', true, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-selftest-'));
    try {
      const { zone, state } = testScene();
      fs.mkdirSync(path.join(tmp, 'zones'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'zones', 'selftest.json'), JSON.stringify(zone));
      fs.writeFileSync(path.join(tmp, 'library.json'), '{}');
      fs.writeFileSync(path.join(tmp, 'manifest.json'), '{"entries":[]}');
      const r = await HeadlessRenderer.start({ library: tmp, width: 270, height: 480 });
      let f1, f2;
      try { f1 = await r.render(state); f2 = await r.render(state); } finally { await r.close(); }
      const r2 = await HeadlessRenderer.start({ library: tmp, width: 270, height: 480 });
      let f3;
      try { f3 = await r2.render(state); } finally { await r2.close(); }
      sceneFrame = f1;
      const same = sha(f1.rgba) === sha(f2.rgba) && sha(f1.rgba) === sha(f3.rgba);
      const img: Image = { width: f1.width, height: f1.height, channels: 4, data: Buffer.from(f1.rgba) };
      const own = referencePath();
      if (o.writeReference) {
        fs.mkdirSync(path.dirname(own), { recursive: true });
        fs.writeFileSync(own, encodePng(img, 9));
        return { ok: same, detail: `эталон записан: ${path.basename(own)}; детерминизм ${same ? 'есть' : 'НЕТ'}` };
      }
      const ref = fs.existsSync(own) ? own : referencePath('mac-arm64');
      if (!fs.existsSync(ref)) return { ok: false, detail: 'нет эталона встроенной сцены в комплекте' };
      const min = ref === own ? SAME_TARGET_MIN : OTHER_GPU_MIN;
      const s = ssim(toRgb(decodePng(fs.readFileSync(ref))), toRgb(img)).ssim;
      return { ok: same && s >= min, detail: `SSIM ${nf(s, 4)} к ${path.basename(ref)} (порог ${nf(min, 2)}${ref === own ? '' : `: своего эталона у ${target()} нет, сравнение с Mac только на грубую поломку; снять: --selftest --write-reference`}) · детерминизм ${same ? `есть (3 кадра в 2 окнах, ${sha(f1.rgba).slice(0, 12)})` : 'НЕТ: кадры различаются'} · кадр ${f2.timing.totalMs.toFixed(0)} мс` };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  if (o.golden !== false) {
    const g = goldenSet();
    if (g) await step('golden', 'Кадр хука против Studio', false, async () => {
      const r = await HeadlessRenderer.start({ library: g.library, fonts: g.fonts, accept: g.accept });
      try {
        const scores: string[] = [];
        let ok = true;
        for (const p of g.pairs) {
          const f = await r.render(JSON.parse(fs.readFileSync(path.join(g.library, p.state), 'utf8')));
          const s = ssim(toRgb(decodePng(fs.readFileSync(p.ref))), toRgb({ width: f.width, height: f.height, channels: 4, data: Buffer.from(f.rgba) })).ssim;
          scores.push(`${nf(s, 3)} (порог ${nf(p.min, 3)})`);
          ok &&= s >= p.min;
        }
        return { ok, detail: `SSIM ${scores.join(', ')}` };
      } finally { await r.close(); }
    });
  }

  await step('encode', 'Кодирование короткого ролика', true, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-encode-'));
    try {
      const frame = sceneFrame ?? { rgba: new Uint8Array(270 * 480 * 4).fill(128), width: 270, height: 480 };
      const parts: string[] = [];
      let ok = true;
      const hwWanted = currentOs() === 'mac' || machineProfile({ gpus: undefined }).gpus.some((x) => x.vendor === 'NVIDIA');
      for (const hw of [true, false]) {
        const out = path.join(tmp, hw ? 'hw.mp4' : 'x264.mp4');
        const e = new Encoder({ out, width: frame.width, height: frame.height, fps: 30, quality: hw ? 'draft' : 'final', hardware: hw });
        try {
          for (let i = 0; i < 60; i++) await e.write(frame.rgba);
          const r = await e.finish();
          const n = countFrames(out);
          const good = n === 60 && (!hw || r.codec !== 'libx264' || !hwWanted);
          ok &&= good || (hw && !hwWanted);
          parts.push(`${r.codec}: ${n} кадров${hw && r.codec === 'libx264' ? (hwWanted ? ' (аппаратного кодека нет)' : ' (аппаратного кодека на этой машине нет)') : ''}`);
        } catch (err) {
          e.kill();
          if (hw && !hwWanted) parts.push(`аппаратный: нет (${(err as Error).message.slice(0, 120)})`);
          else { ok = false; parts.push(`${hw ? 'аппаратный' : 'libx264'}: ${(err as Error).message.slice(0, 200)}`); }
        }
      }
      return { ok, detail: parts.join(' · ') };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await step('speech', 'Распознавание короткой фразы', true, async () => {
    const model = path.join(vendorDir(), 'models', 'ggml-small-q5_1.bin');
    const sample = path.join(vendorDir(), 'samples', 'jfk.wav');
    if (!fs.existsSync(model) || !fs.existsSync(sample)) return { ok: false, detail: `нет модели или образца речи в ${vendorDir()}` };
    const threads = String(Math.max(2, Math.min(8, os.availableParallelism() - 2)));
    const r = tryProgram('whisper', ['-m', model, '-f', sample, '-l', 'en', '-t', threads, '-nt', '-np'], { timeoutMs: 180000 });
    const text = r.stdout.replace(/\s+/g, ' ').trim();
    const ok = r.status === 0 && /ask not what your country can do for you/i.test(text);
    return { ok, detail: ok ? `«${text.slice(0, 110)}»` : `код ${r.status}: ${(text || r.stderr).slice(-300)}` };
  });

  const ws = o.workspace ?? null;
  const machine = machineProfile({ dir: ws ?? os.tmpdir() });
  await step('machine', 'Профиль машины', false, async () => {
    const gpu = await app.getGPUInfo('basic') as { gpuDevice?: { vendorId: number; deviceId: number; active?: boolean; driverVersion?: string }[] };
    const active = gpu.gpuDevice?.find((d) => d.active) ?? gpu.gpuDevice?.[0];
    const low = machine.availableGB < 3;
    return { ok: !low, detail: `${profileLine(machine)} · класс ${machine.kind}${active ? ` · активная карта ${active.vendorId.toString(16)}:${active.deviceId.toString(16)}${active.driverVersion ? `, драйвер ${active.driverVersion}` : ''}` : ''}${low ? ' · свободной памяти мало, тяжёлые задачи пойдут по одной' : ''}` };
  });

  await step('workspace', 'Рабочая папка', false, async () => {
    if (!ws) return { ok: false, detail: 'не выбрана: выбери её на экране первого запуска' };
    const s = workspaceState(ws);
    return { ok: s.ok, detail: `${ws} · свободно ${s.freeGB === null ? '?' : n1(s.freeGB)} ГБ · эпизодов ${s.episodes}${s.problems.length ? ' · ' + s.problems.join('; ') : ''}` };
  });

  await step('library', 'Библиотека ассетов', false, async () => {
    if (!ws) return { ok: false, detail: 'нет рабочей папки' };
    const l = workspaceState(ws).library;
    if (!l.installed) return { ok: false, detail: `не установлена: поставь архив sancho-assets-${l.locked}.zip` };
    return { ok: l.problems.length === 0 && l.matchesCode, detail: `хеш ${l.hash}${l.matchesCode ? ', совпадает с версией кода' : `, а код сделан с ${l.locked}`}${l.problems.length ? ` · ${l.problems.length} файлов не сходятся с манифестом` : ''}` };
  });

  await step('build-data', 'Данные сборки', false, async () => buildData(ws));

  await step('secrets', 'Хранилище ключей', true, async () => {
    const s = o.secrets?.store;
    if (!s) return { ok: false, detail: o.secrets?.problem ?? 'хранилище недоступно' };
    const names = s.names();
    return { ok: true, detail: `${s.where} · ключи: ${names.length ? names.join(', ') : 'пока нет'}` };
  });

  const report: Report = {
    at: new Date().toISOString(), ok: checks.every((c) => c.ok || !c.required), seconds: Math.round((performance.now() - t0) / 100) / 10,
    build, machine: { ...machine, profile: profileLine(machine) }, checks,
  };
  return report;
}

interface Golden { library: string; fonts: Record<string, string>; accept: string[]; pairs: { state: string; ref: string; min: number }[] }

/** The hook's Studio references from the source tree (tests/golden/hook-v18.json and its .cache data), or null. */
export function goldenSet(root = appRoot()): Golden | null {
  const f = path.join(root, 'tests', 'golden', 'hook-v18.json');
  if (!fs.existsSync(f)) return null;
  const g = JSON.parse(fs.readFileSync(f, 'utf8')) as { fonts: Record<string, string>; accept?: string[]; pairs: { state: string; ref: string; min: number }[] };
  // the library the code is locked to (.cache/libraries/<hash>), as tests/render-golden.test.ts takes it
  const library = libraryDir({ root, hash: lockedLibrary() });
  const pairs = g.pairs.map((p) => ({ ...p, ref: path.join(root, p.ref) }));
  if (!pairs.every((p) => fs.existsSync(path.join(library, p.state)) && fs.existsSync(p.ref))) return null;
  return { library, fonts: g.fonts, accept: g.accept ?? [], pairs };
}

