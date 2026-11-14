// Render host of the installed program: hidden windows of the shell's own Chromium instead of an external Chrome over
// the DevTools Protocol. The same render page (packages/render, three.js on WebGPU) loads from the same local page
// server, so frames, the ID buffer and sheets come out as with Chrome; the version string "Chrome/<v> Electron/<v>"
// goes into render cache keys. Pages run with the Chromium switches of chrome.ts (sRGB, no throttling of hidden pages).

import { BrowserWindow, session } from 'electron';
import type { RenderHost, RenderPage } from '@sancho/render/node/host';

/** Product and version of the engine that makes the pixels (render cache keys, self-test). */
export function shellBrowser(): string {
  return `Chrome/${process.versions.chrome} Electron/${process.versions.electron}`;
}

/** Chromium switches the render pages need besides the GPU ones (same as chrome.ts gives the external Chrome). */
export const PAGE_SWITCHES: [string, string?][] = [
  ['force-color-profile', 'srgb'], ['hide-scrollbars'], ['mute-audio'], ['disable-background-timer-throttling'],
  ['disable-renderer-backgrounding'], ['disable-backgrounding-occluded-windows'],
];

const withTimeout = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what}: нет ответа за ${Math.round(ms / 1000)} с`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e instanceof Error ? e : new Error(String(e))); });
  });

let opened = 0;
let renderSession: Electron.Session | null = null;
/** console lines of each open page by webContents id, for HTTP errors of the page server (not console messages) */
const pageLines = new Map<number, string[]>();

const PROBE_HTML = '<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Проверка WebGPU</title></head><body></body></html>';

/** The session of render pages: in memory, apart from the main window's, with sancho://app/probe.html only (a secure
 *  page for the WebGPU check of the self-test; the API of the main window is not reachable from render pages). */
function pagesSession(): Electron.Session {
  if (renderSession) return renderSession;
  const s = session.fromPartition('render');
  // a 404 of a module (a file missing from the program) never reaches the console: put it there for error messages
  s.webRequest.onCompleted((d) => { if (d.statusCode >= 400 && d.webContentsId !== undefined) pageLines.get(d.webContentsId)?.push(`http ${d.statusCode}: ${d.url}`); });
  s.protocol.handle('sancho', (req: Request) => new URL(req.url).pathname === '/probe.html'
    ? new Response(PROBE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    : new Response('нет', { status: 404 }));
  return (renderSession = s);
}

/** Hidden windows as render pages. show: true makes them visible (debugging only). */
export function windowHost(o: { show?: boolean } = {}): RenderHost {
  return {
    name: 'electron',
    async open({ width, height }): Promise<RenderPage> {
      opened++;
      const win = new BrowserWindow({
        show: !!o.show, width, height, useContentSize: true, enableLargerThanScreen: true, paintWhenInitiallyHidden: true, frame: !!o.show,
        title: `Sancho Engine · рендер ${opened}`,
        webPreferences: {
          session: pagesSession(), backgroundThrottling: false, contextIsolation: true, nodeIntegration: false,
          sandbox: true, spellcheck: false, webgl: true,
        },
      });
      const lines: string[] = [];
      const push = (s: string) => { lines.push(s.slice(0, 2000)); if (lines.length > 400) lines.splice(0, 100); };
      win.webContents.on('console-message', (e) => push(`${e.level}: ${e.message}`));
      pageLines.set(win.webContents.id, lines);
      win.webContents.on('render-process-gone', (_e, d) => push(`exception: процесс страницы завершился (${d.reason}, код ${d.exitCode})`));
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      const dbg = win.webContents.debugger;
      const page: RenderPage = {
        async goto(url) {
          await withTimeout(win.loadURL(url), 60000, `загрузка ${url}`);
        },
        async evaluate<T>(expr: string, timeoutMs = 120000): Promise<T> {
          if (win.isDestroyed()) throw new Error('окно рендера закрыто');
          return withTimeout(win.webContents.executeJavaScript(expr, true) as Promise<T>, timeoutMs, 'страница рендера');
        },
        async capture(c) {
          // the protocol of the window itself: a CSS-sized picture at scale 1 on a Retina screen too, as with Chrome
          if (!dbg.isAttached()) dbg.attach('1.3');
          await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: c.width, height: c.height, deviceScaleFactor: 1, mobile: false });
          const shot = await dbg.sendCommand('Page.captureScreenshot', { format: c.format, ...(c.format === 'jpeg' ? { quality: c.quality ?? 86 } : {}), captureBeyondViewport: true }) as { data: string };
          return Buffer.from(shot.data, 'base64');
        },
        async close() {
          if (win.isDestroyed()) return;
          try { if (dbg.isAttached()) dbg.detach(); } catch { /* gone */ }
          pageLines.delete(win.webContents.id);
          win.destroy();
        },
        console: lines,
        browser: shellBrowser(),
      };
      return page;
    },
    version: async () => shellBrowser(),
    available: () => ({ ok: true, detail: shellBrowser() }),
  };
}
