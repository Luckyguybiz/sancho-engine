// Minimal Chrome DevTools Protocol client on Node's global WebSocket, no dependencies. launch() starts Chrome with its
// own throwaway profile and returns a page session. chromeHost() wraps it as the render host (host.ts) the rest of the
// code uses; the packaged program will register a hidden Electron window instead.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setDefaultRenderHost, type RenderHost, type RenderPage } from './host.ts';
import { programPath, spawnProgram, webgpuFlags } from '@sancho/platform';

export interface Page {
  send<T = unknown>(method: string, params?: object, ms?: number): Promise<T>;
  on(method: string, f: (p: Record<string, unknown>) => void): void;
  evaluate<T = unknown>(expr: string, timeoutMs?: number): Promise<T>;
  close(): Promise<void>;
  proc: ReturnType<typeof spawnProgram>;
  /** why the page can no longer be trusted, or null: its throwaway profile was removed under the running Chrome */
  lost(): string | null;
  console: string[];
  /** product and version, e.g. "HeadlessChrome/157.0.7465.12" */
  browser: string;
}

/** The switches Chrome starts with that can change a pixel (with the GPU switches of platform): the segment key hashes
 *  these, not this file, so a fix of the process plumbing here keeps the cache. */
export const CHROME_FLAGS: readonly string[] = [
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-extensions', '--disable-sync',
  '--force-color-profile=srgb',
];

export async function launch(opts: { headless?: boolean; args?: string[]; width?: number; height?: number } = {}): Promise<Page> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'sancho-chrome-'));
  const portFile = path.join(dir, 'DevToolsActivePort');
  const proc = spawnProgram('chrome', [
    opts.headless === false ? null : '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, ...CHROME_FLAGS,
    `--window-size=${opts.width ?? 1080},${opts.height ?? 1920}`, ...webgpuFlags(), ...(opts.args ?? []), 'about:blank',
  ].filter((x): x is string => !!x), { stdio: ['ignore', 'ignore', 'pipe'] });
  track(proc);
  let err = '';
  proc.stderr!.on('data', (c: Buffer) => { err += c; if (err.length > 20000) err = err.slice(-10000); });
  let port = '';
  for (let i = 0; i < 300 && !port; i++) {
    try { port = fs.readFileSync(portFile, 'utf8').split('\n')[0]; } catch { /* not yet */ }
    if (!port) await new Promise((r) => setTimeout(r, 50));
  }
  if (!port) { proc.kill(); proc.stderr?.destroy(); throw new Error('Chrome не запустился: ' + err.slice(-400)); }
  // the errors are read only until Chrome is up: its crashpad handler outlives it and holds this pipe, which kept node
  // from exiting for minutes after close (app's v9 build, 15 Nov)
  proc.stderr?.destroy();
  const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const browser = ((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { Browser?: string }).Browser ?? '';
  const ws = new WebSocket(list.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const handlers = new Map<string, ((p: Record<string, unknown>) => void)[]>();
  ws.onmessage = (m) => {
    const msg = JSON.parse(typeof m.data === 'string' ? m.data : Buffer.from(m.data as ArrayBuffer).toString());
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id)!; pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
    } else if (msg.method) for (const f of handlers.get(msg.method) ?? []) f(msg.params);
  };
  const fail = (why: string) => { for (const p of pending.values()) p.reject(new Error(why)); pending.clear(); };
  ws.onclose = () => fail('Chrome закрыл соединение');
  proc.once('exit', (code, sig) => { fail(`Chrome завершился (${sig ?? code})`); try { ws.close(); } catch { /* closed */ } });
  const send = <T>(method: string, params: object = {}, ms = COMMAND_MS) => new Promise<T>((resolve, reject) => {
    const i = ++id;
    const timer = setTimeout(() => {
      if (!pending.has(i)) return;
      pending.delete(i);
      reject(new Error(`Chrome не ответил за ${Math.round(ms / 1000)} с на ${method}: браузер остановлен`));
      proc.kill('SIGKILL');
    }, ms);
    pending.set(i, { resolve: (v) => { clearTimeout(timer); resolve(v as T); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const on = (method: string, f: (p: Record<string, unknown>) => void) => { handlers.set(method, [...(handlers.get(method) ?? []), f]); };
  const consoleLines: string[] = [];
  on('Runtime.consoleAPICalled', (p) => {
    const args = (p.args as { value?: unknown; description?: string }[]).map((a) => a.value ?? a.description).join(' ');
    consoleLines.push(`${p.type}: ${args}`.slice(0, 2000));
    if (consoleLines.length > 400) consoleLines.splice(0, 100);
  });
  on('Runtime.exceptionThrown', (p) => consoleLines.push('exception: ' + JSON.stringify(p.exceptionDetails).slice(0, 2000)));
  const evaluate = async <T>(expr: string, timeoutMs = 120000): Promise<T> => {
    // Chrome's own timeout stops running script only, not a promise that never settles: the command deadline covers that
    const r = await send<{ result: { value: T }; exceptionDetails?: { exception?: { description?: string }; text: string } }>('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: timeoutMs }, timeoutMs + 30000);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const close = async () => {
    try { ws.close(); } catch { /* closed */ }
    if (proc.exitCode === null && proc.signalCode === null) {
      // the profile is removed once Chrome is gone (it writes there until it exits)
      const gone = new Promise<void>((r) => proc.once('exit', () => r()));
      proc.kill();
      await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))]);
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    }
    // no pipe of Chrome's stays open in node (a helper that outlives Chrome may still hold the other end)
    proc.stderr?.destroy(); proc.stdout?.destroy();
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  };
  await send('Page.enable');
  await send('Runtime.enable');
  // a cleaner that wipes the temporary folder takes the profile from under a running Chrome (15 Nov: frames drawn after
  // that are not to be trusted); close() removes the profile itself, so the check is only for a page still in use
  // a running Chrome writes into its profile and makes the folder again at once, so "the folder is there" proves
  // nothing: the profile is the folder Chrome started with (its inode), and once gone it stays gone (19 Nov: under a
  // loaded machine the check came after Chrome had made the folder anew and said the profile was in place)
  const profile = (() => { try { return fs.statSync(dir).ino; } catch { return -1; } })();
  let wasLost = false;
  const lost = () => {
    if (!wasLost) { try { wasLost = fs.statSync(dir).ino !== profile; } catch { wasLost = true; } }
    return wasLost ? `профиль Chrome ${dir} пропал во время работы: его удалили снаружи (чистка временной папки). Кадры этой страницы не приняты, запусти рендер заново` : null;
  };
  return { send, on, evaluate, close, proc, lost, console: consoleLines, browser };
}

/** Every Chrome this process started and has not seen exit: killed when the process ends, so a test stopped by its
 *  timeout or a failed run leaves no browser behind (it kept node --test waiting, 14 Nov). */
const live = new Set<ReturnType<typeof spawnProgram>>();
let exitHook = false;
function track(p: ReturnType<typeof spawnProgram>): void {
  live.add(p);
  p.once('exit', () => live.delete(p));
  if (!exitHook) { exitHook = true; process.once('exit', () => { for (const c of live) c.kill('SIGKILL'); }); }
}

/** How long one DevTools command may take before Chrome counts as hung: then the call fails and the browser is
 *  stopped, so every waiting call fails too and the caller's finally runs. */
const COMMAND_MS = 120000;

let versionOnce: Promise<string> | null = null;
/** Chrome's product and version (part of the render cache key): from a short launch, kept on the disk by the program
 *  file's size and time, so a launch happens once per Chrome update. (Night of 4 Dec 2026: every --cache-plan, every
 *  headroom check and every Blender scene started a Chrome with its GPU process, 16 processes a time, beside a Blender
 *  render that crawled at 3.7 s a frame; the string is the same, so no key and no picture changes.) */
function chromeVersion(): Promise<string> {
  versionOnce ??= (async () => {
    let sig = '';
    try { const exe = programPath('chrome'), st = fs.statSync(exe); sig = `${exe}|${st.size}|${Math.round(st.mtimeMs)}`; } catch { /* asked from Chrome */ }
    const memo = path.join(os.tmpdir(), 'sancho-chrome-version.json');
    if (sig) {
      try { const m = JSON.parse(fs.readFileSync(memo, 'utf8')) as { sig?: string; browser?: string }; if (m.sig === sig && m.browser) return m.browser; } catch { /* not kept yet */ }
    }
    const p = await launch({ width: 64, height: 64 });
    let browser = '';
    try { browser = p.browser; } finally { await p.close(); }
    if (sig && browser) {
      try { const tmp = `${memo}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ sig, browser })); fs.renameSync(tmp, memo); } catch { /* asked again next time */ }
    }
    return browser;
  })();
  return versionOnce;
}

/** The installed Chrome as the render host: a throwaway profile per page, the DevTools protocol underneath. */
export function chromeHost(): RenderHost {
  return {
    name: 'chrome',
    async open(o): Promise<RenderPage> {
      const p = await launch(o);
      return {
        async goto(url) {
          const loaded = new Promise<void>((r) => p.on('Page.loadEventFired', () => r()));
          await p.send('Page.navigate', { url });
          await loaded;
        },
        evaluate: (expr, timeoutMs) => p.evaluate(expr, timeoutMs),
        async capture(c) {
          await p.send('Emulation.setDeviceMetricsOverride', { width: c.width, height: c.height, deviceScaleFactor: 1, mobile: false });
          const shot = await p.send<{ data: string }>('Page.captureScreenshot', { format: c.format, ...(c.format === 'jpeg' ? { quality: c.quality ?? 86 } : {}), captureBeyondViewport: true });
          return Buffer.from(shot.data, 'base64');
        },
        close: () => p.close(),
        lost: () => p.lost(),
        console: p.console,
        browser: p.browser,
      };
    },
    version: chromeVersion,
    flags: () => [...CHROME_FLAGS, ...webgpuFlags()],
    available() {
      try { return { ok: true, detail: programPath('chrome') }; } catch (e) { return { ok: false, detail: (e as Error).message }; }
    },
  };
}

setDefaultRenderHost(chromeHost);
