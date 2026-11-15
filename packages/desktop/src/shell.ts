// Main process of the program. Sets the Chromium switches (WebGPU on Metal or Direct3D 12, sRGB, no throttling of
// hidden pages), registers the hidden-window render host, serves the interface and the API over sancho://app/ (no
// port), opens the main window. With --selftest it opens no window: runs the self-test, writes the report, prints it
// and exits with 0 (passed) or 1.
//
//   Sancho Engine [--selftest] [--workspace DIR] [--config-dir DIR] [--no-golden] [--write-reference] [--show-pages]
//   Sancho Engine --screenshot FILE [--route SECTION] [--size WxH] [--screenshot-wait MS] [--script JS]   (a picture of the window, for the proofs)
//   Sancho Engine --render-spec FILE   (states of a spec rendered in hidden windows, for tools/compare-hosts.ts)
//   Sancho Engine --build ID [--shots A-B] [--draft] [--workspace DIR] [--report FILE]   (the build button without a window)

import { app, BrowserWindow, dialog, protocol, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  configDir, currentOs, encryptedFileStore, gpuSwitches, hasProgram, keychainStore, locate, loadSettings, logsDir, writeFileAtomic,
  type Cipher, type SecretStore,
} from '@sancho/platform';
import { setRenderHost } from '@sancho/render/node/host';
import { appHandler, selftestNow, type ShellBridge } from './api.ts';
import { PAGE_SWITCHES, windowHost } from './pages.ts';
import { reportText, writeReport } from './report.ts';
import { runSelftest } from './selftest.ts';
import { initWorkspace } from './workspace.ts';

const argv = process.argv;
const flag = (f: string) => argv.includes(f);
const value = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };

const selftestMode = flag('--selftest');
// no window either: render the states of a spec file in hidden windows and quit (tools/compare-hosts.ts)
const renderMode = value('--render-spec');
// no window: build a video with the button's own call and print its stages (the same path the screen takes)
const buildMode = value('--build');
const headless = selftestMode || !!renderMode || !!buildMode;
if (value('--config-dir')) process.env.SANCHO_CONFIG_DIR = path.resolve(value('--config-dir')!);
// pipeline finds the working folder through platform's workspaceDir(): the one of the command line, not the settings'
if (value('--workspace')) process.env.SANCHO_WORKSPACE = path.resolve(value('--workspace')!);
// the folder of the operator's publish files for this run (the «Выкладка» screen), instead of the remembered one
if (value('--publishing')) process.env.SANCHO_PUBLISHING = path.resolve(value('--publishing')!);

app.setName('Sancho Engine');
// Chromium's own profile (caches, GPU shader cache) lives with our settings; a self-test run gets a throwaway one so it
// can run beside an open program
const chromiumDir = headless ? fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-shell-selftest-')) : path.join(configDir(), 'chromium');
app.setPath('userData', chromiumDir);
app.setPath('sessionData', chromiumDir);
for (const [k, v] of [...gpuSwitches(currentOs(), { developer: true }), ...PAGE_SWITCHES]) app.commandLine.appendSwitch(k, v);

protocol.registerSchemesAsPrivileged([{ scheme: 'sancho', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: false } }]);

// render (encode.ts) still finds ffmpeg through SANCHO_FFMPEG until it moves to @sancho/platform: point it at the bundle
for (const [p, env] of [['ffmpeg', 'SANCHO_FFMPEG'], ['ffprobe', 'SANCHO_FFPROBE']] as const) {
  if (!process.env[env] && hasProgram(p)) process.env[env] = locate(p).path;
}

// the asset library of the working folder for render's libraryDir() (installed programs have no .cache/libraries)
{
  let ws: string | undefined;
  try { ws = value('--workspace') ?? loadSettings().workspace; } catch { ws = undefined; }
  if (!process.env.SANCHO_LIBRARY && ws && fs.existsSync(path.join(ws, 'library', 'manifest.json'))) process.env.SANCHO_LIBRARY = path.join(ws, 'library');
  // render segments of the program's builds live in the working folder's cache (pipeline segmentsDir)
  if (!process.env.SANCHO_SEGMENTS && ws) process.env.SANCHO_SEGMENTS = path.join(ws, 'cache', 'segments');
}

let mainWindow: BrowserWindow | null = null;

const safeStorageCipher: Cipher = {
  name: currentOs() === 'win' ? 'DPAPI Windows (safeStorage)' : 'safeStorage',
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (s) => safeStorage.encryptString(s),
  decrypt: (b) => safeStorage.decryptString(b),
};

let store: SecretStore | null = null;
function secrets(): { store: SecretStore | null; problem?: string } {
  try {
    store ??= currentOs() === 'mac' ? keychainStore() : encryptedFileStore(path.join(configDir(), 'secrets.json'), safeStorageCipher);
    if (store.kind === 'encrypted-file' && !safeStorage.isEncryptionAvailable()) return { store: null, problem: 'шифрование системы недоступно (safeStorage)' };
    return { store };
  } catch (e) {
    return { store: null, problem: (e as Error).message };
  }
}

const open = (o: Electron.OpenDialogOptions) => (mainWindow ? dialog.showOpenDialog(mainWindow, o) : dialog.showOpenDialog(o));

const bridge: ShellBridge = {
  async pickFolder(o) {
    const r = await open({ title: o.title, defaultPath: o.defaultPath, properties: ['openDirectory', ...(o.create ? ['createDirectory' as const] : [])] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  },
  async pickFile(o) {
    const r = await open({ title: o.title, defaultPath: o.defaultPath, filters: o.filters, properties: ['openFile'] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  },
  async openPath(p) {
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
  },
  secrets,
};

function logError(where: string, e: unknown): void {
  const line = `${new Date().toISOString()} ${where}: ${(e as Error)?.stack ?? String(e)}\n`;
  try { fs.mkdirSync(logsDir(), { recursive: true }); fs.appendFileSync(path.join(logsDir(), 'shell.log'), line); } catch { /* no log folder */ }
  console.error(line);
}
process.on('uncaughtException', (e) => logError('uncaughtException', e));
process.on('unhandledRejection', (e) => logError('unhandledRejection', e));

/** --size 1440x900: the window of a screenshot (default 1440x900, a narrow one checks the 390 px layout) */
function windowSize(): { width: number; height: number } {
  const m = /^(\d{3,4})x(\d{3,4})$/.exec(value('--size') ?? '');
  return m ? { width: Number(m[1]), height: Number(m[2]) } : { width: 1440, height: 900 };
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...windowSize(), minWidth: 380, minHeight: 560, show: false, title: 'Sancho Engine', backgroundColor: '#ffffff',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('sancho://app/')) e.preventDefault(); });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { mainWindow = null; });
  // --route videos, --route "watch?id=<video>": the section the window opens on (the address after #)
  const route = value('--route');
  void win.loadURL(`sancho://app/index.html${route ? `#${route.replace(/^#/, '')}` : ''}`);
  return win;
}

async function selftestRun(): Promise<number> {
  const ws = value('--workspace') ?? loadSettings().workspace ?? null;
  if (value('--workspace')) initWorkspace(value('--workspace')!); // a folder given on the command line is laid out like the first start does
  const r = await runSelftest({
    workspace: ws, secrets: secrets(), golden: !flag('--no-golden'), writeReference: flag('--write-reference'),
    onCheck: (c) => process.stdout.write(`${c.ok ? 'да ' : c.required ? 'НЕТ' : 'нет'} · ${c.name} · ${c.detail}\n`),
  });
  const files = writeReport(r);
  if (value('--report')) writeFileAtomic(path.resolve(value('--report')!), JSON.stringify(r, null, 1) + '\n');
  process.stdout.write(`${reportText(r).split('\n')[0]}\nотчёт: ${files.text}\n`);
  return r.ok ? 0 : 1;
}

if (!headless && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });
  app.on('window-all-closed', () => { if (!headless) app.quit(); });
  app.whenReady().then(async () => {
    setRenderHost(windowHost({ show: flag('--show-pages') }));
    protocol.handle('sancho', appHandler(bridge));
    if (buildMode) {
      let code = 1;
      try {
        const { jobView, startBuild, stopBuild, watchBuild } = await import('./build-job.ts');
        const range = value('--shots')?.split('-').map(Number);
        const t0 = Date.now();
        watchBuild((e) => { if (e.status !== 'progress' || (e.done ?? 0) % 60 === 0 || e.done === e.total) process.stdout.write(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} с · ${e.stage} · ${e.status}${e.total ? ` ${e.done}/${e.total}` : ''}${e.seconds !== undefined ? ` · ${e.seconds.toFixed(1)} с` : ''}${e.out ? ` · ${e.out}` : ''}${e.note ? ` · ${e.note}` : ''}${e.error ? ` · ${e.error}` : ''}\n`); });
        const job = await startBuild(buildMode, { draft: flag('--draft'), shots: range && range.length === 2 ? [range[0], range[1]] : undefined });
        // --stop-after S: the button «Остановить» pressed after S seconds (a check of the stop through the whole chain:
        // the build's signal, the heavy slot, the renderer); the run then counts as passed when the build ends stopped
        const stopAfter = Number(value('--stop-after') ?? NaN);
        const stopper = Number.isFinite(stopAfter) ? setTimeout(() => { process.stdout.write(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} с · Остановить: ${stopBuild() ? 'нажата' : 'нечего останавливать'}\n`); }, stopAfter * 1000) : null;
        await job.done;
        if (stopper) clearTimeout(stopper);
        if (value('--report')) writeFileAtomic(path.resolve(value('--report')!), JSON.stringify(jobView(job), null, 1) + '\n');
        process.stdout.write(job.state === 'done' ? `готово: ${job.result?.release ?? job.result?.draft ?? job.result?.dir}${job.result?.gates ? ` · ворота ${job.result.gates.pass ? 'пройдены' : 'не пройдены'} ${JSON.stringify(job.result.gates.counts)}` : ''}\n` : `сборка остановилась: ${job.error}\n`);
        code = job.state === 'done' || (Number.isFinite(stopAfter) && job.state === 'stopped') ? 0 : 1;
        if (job.state === 'stopped') process.stdout.write(`остановлена через ${((Date.parse(job.finished!) - Date.parse(job.started)) / 1000).toFixed(1)} с после начала: ${job.error}\n`);
      } catch (e) { logError('build', e); }
      fs.rmSync(chromiumDir, { recursive: true, force: true });
      app.exit(code);
      return;
    }
    if (renderMode) {
      let code = 1;
      try {
        const { renderSpec } = await import('./render-spec.ts');
        const r = await renderSpec(JSON.parse(fs.readFileSync(renderMode, 'utf8')));
        process.stdout.write(`${r.host} ${r.browser}: ${r.frames.length} кадров\n`);
        code = 0;
      } catch (e) { logError('render-spec', e); }
      fs.rmSync(chromiumDir, { recursive: true, force: true });
      app.exit(code);
      return;
    }
    if (selftestMode) {
      let code = 1;
      try { code = await selftestRun(); } catch (e) { logError('selftest', e); }
      fs.rmSync(chromiumDir, { recursive: true, force: true });
      app.exit(code);
      return;
    }
    mainWindow = createMainWindow();
    const shot = value('--screenshot');
    if (shot) {
      // the screenshot mode never outlives a minute past its wait, whatever the page does
      setTimeout(() => { process.stderr.write('снимок не закончился вовремя: выход\n'); app.exit(4); }, Number(value('--screenshot-wait') ?? 4000) + 60_000).unref();
      // development check of the interface: wait for the page and the first self-test, save the window, quit
      const win = mainWindow;
      const wait = Number(value('--screenshot-wait') ?? 4000);
      win.webContents.on('did-finish-load', () => setTimeout(async () => {
        if (value('--view')) await win.webContents.executeJavaScript(`document.querySelector('[data-view="${value('--view')!.replace(/[^a-z]/g, '')}"]')?.click()`);
        // --script "…": a step of the check before the picture (seek the viewer to a moment, open a tab)
        if (value('--script')) await win.webContents.executeJavaScript(value('--script')!).catch((e: unknown) => logError('screenshot-script', e));
        setTimeout(async () => {
          const img = await win.webContents.capturePage();
          writeFileAtomic(path.resolve(shot), img.toPNG());
          // --expect "…": what must hold on the page for the picture to count (a layout that collapsed still gives a
          // picture); the picture is kept either way, the exit code says the condition failed
          // a page that stopped answering (a renderer busy with a long video) never settles the call: 10 s, then it
          // counts as not held, and the program exits either way (15 Nov: the viewer's picture hung a proof run)
          const expect = value('--expect');
          const asked = expect ? win.webContents.executeJavaScript(`Boolean(${expect})`).catch((e: unknown) => { logError('screenshot-expect', e); return false; }) : Promise.resolve(true);
          const held = await Promise.race([asked, new Promise<'silent'>((r) => setTimeout(() => r('silent'), 10_000))]);
          if (held !== true) process.stderr.write(held === 'silent' ? `страница не ответила на условие снимка за 10 с: ${expect}\n` : `условие снимка не выполнено: ${expect}\n`);
          app.exit(held === true ? 0 : 3);
        }, 1500);
      }, wait));
    }
    // the first start runs the self-test by itself once a working folder is chosen; the window shows its progress
    if (loadSettings().workspace && !loadSettings().selftest) void selftestNow(bridge).catch((e) => logError('selftest', e));
  }).catch((e) => { logError('start', e); app.exit(1); });
}
