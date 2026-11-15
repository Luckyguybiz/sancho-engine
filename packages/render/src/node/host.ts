// The one way the node side opens a page of the renderer or of a sheet: a host that shows a browser page with WebGPU.
// Today the installed Chrome over the DevTools protocol (chrome.ts); in the packaged program a hidden window of its
// own Chromium (Electron, the same three.js page), registered with setRenderHost. Nothing else talks to a browser.

export interface RenderPage {
  /** navigate and wait until the page has loaded */
  goto(url: string): Promise<void>;
  /** run an expression in the page, promises awaited, the value back as JSON */
  evaluate<T = unknown>(expr: string, timeoutMs?: number): Promise<T>;
  /** the whole page laid out at this CSS width and height, as an image */
  capture(o: { width: number; height: number; format: 'jpeg' | 'png'; quality?: number }): Promise<Buffer>;
  close(): Promise<void>;
  /** why the page can no longer be trusted, or null (its browser profile was removed under it): a frame taken from
   *  such a page is refused, so no segment or still of it reaches a cache */
  lost?(): string | null;
  /** console lines of the page, kept for error messages */
  readonly console: string[];
  /** product and version of the browser engine, e.g. "HeadlessChrome/157.0.8103.51" */
  readonly browser: string;
}

export interface RenderHost {
  readonly name: string;
  /** a page of this CSS size (the canvas of the renderer is sized by the page itself) */
  open(o: { width: number; height: number }): Promise<RenderPage>;
  /** product and version of the browser engine without keeping a page open (part of the render cache key) */
  version(): Promise<string>;
  /** whether the host can run here, and why not */
  available(): { ok: boolean; detail: string };
  /** the switches the engine starts with that can change a pixel (part of the render cache key; the process plumbing of
   *  the host is not, so a fix there keeps the segments) */
  flags?(): readonly string[];
}

let current: RenderHost | null = null;
let fallback: (() => RenderHost) | null = null;

/** The packaged program registers its own host (a hidden Electron window) before any render. */
export function setRenderHost(h: RenderHost): void { current = h; }

/** The default host when none is registered: set once by chrome.ts on import. */
export function setDefaultRenderHost(make: () => RenderHost): void { fallback = make; }

export function renderHost(): RenderHost {
  if (current) return current;
  if (!fallback) throw new Error('нет хоста страницы рендера: setRenderHost не вызван и chrome.ts не подключён');
  current = fallback();
  return current;
}
