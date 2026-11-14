// The part of Electron 45's API the shell uses, typed here so `npm run typecheck` works in every worktree without
// downloading Electron (it lives in .cache/desktop-build, not in the workspace). Signatures follow electron.d.ts of
// 45.3.2; when the shell uses more of Electron, add it here from that file.

declare namespace Electron {
  interface Event { preventDefault(): void; readonly defaultPrevented?: boolean }

  interface CommandLine { appendSwitch(name: string, value?: string): void; hasSwitch(name: string): boolean }

  interface GPUDevice { vendorId: number; deviceId: number; active?: boolean; driverVersion?: string; driverVendor?: string }

  interface App {
    setName(name: string): void;
    getName(): string;
    getVersion(): string;
    setPath(name: 'userData' | 'sessionData' | 'logs' | 'temp' | 'crashDumps', path: string): void;
    getPath(name: 'home' | 'appData' | 'userData' | 'sessionData' | 'temp' | 'exe' | 'documents' | 'logs'): string;
    readonly commandLine: CommandLine;
    readonly isPackaged: boolean;
    requestSingleInstanceLock(): boolean;
    whenReady(): Promise<void>;
    isReady(): boolean;
    quit(): void;
    exit(code?: number): void;
    getGPUFeatureStatus(): Record<string, string>;
    getGPUInfo(infoType: 'basic' | 'complete'): Promise<{ gpuDevice?: GPUDevice[]; auxAttributes?: Record<string, unknown> }>;
    on(event: 'second-instance' | 'window-all-closed' | 'activate' | 'before-quit' | 'will-quit', listener: (...args: unknown[]) => void): this;
  }

  interface ConsoleMessageEvent extends Event { message: string; level: 'info' | 'warning' | 'error' | 'debug'; lineNumber: number; sourceId: string }
  interface RenderProcessGoneDetails { reason: string; exitCode: number }

  interface Debugger {
    attach(protocolVersion?: string): void;
    isAttached(): boolean;
    detach(): void;
    sendCommand(method: string, commandParams?: object, sessionId?: string): Promise<unknown>;
  }

  interface WebContents {
    executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
    loadURL(url: string): Promise<void>;
    setWindowOpenHandler(handler: (details: { url: string }) => { action: 'allow' | 'deny' }): void;
    on(event: 'console-message', listener: (event: ConsoleMessageEvent) => void): this;
    on(event: 'render-process-gone', listener: (event: Event, details: RenderProcessGoneDetails) => void): this;
    on(event: 'will-navigate', listener: (event: Event, url: string) => void): this;
    on(event: 'did-finish-load', listener: () => void): this;
    readonly debugger: Debugger;
    isDestroyed(): boolean;
    getURL(): string;
    readonly id: number;
    capturePage(rect?: { x: number; y: number; width: number; height: number }): Promise<NativeImage>;
  }

  interface NativeImage { toPNG(): Buffer; toJPEG(quality: number): Buffer; getSize(): { width: number; height: number }; isEmpty(): boolean }

  interface WebPreferences {
    preload?: string; session?: Session; partition?: string; contextIsolation?: boolean; nodeIntegration?: boolean; sandbox?: boolean;
    backgroundThrottling?: boolean; offscreen?: boolean; spellcheck?: boolean; webgl?: boolean;
  }

  interface BrowserWindowConstructorOptions {
    width?: number; height?: number; minWidth?: number; minHeight?: number; show?: boolean; title?: string; backgroundColor?: string;
    useContentSize?: boolean; enableLargerThanScreen?: boolean; paintWhenInitiallyHidden?: boolean; frame?: boolean; webPreferences?: WebPreferences;
  }

  class BrowserWindow {
    constructor(options?: BrowserWindowConstructorOptions);
    static getAllWindows(): BrowserWindow[];
    readonly webContents: WebContents;
    loadURL(url: string): Promise<void>;
    show(): void;
    focus(): void;
    restore(): void;
    isMinimized(): boolean;
    isDestroyed(): boolean;
    destroy(): void;
    close(): void;
    setContentSize(width: number, height: number): void;
    once(event: 'ready-to-show', listener: () => void): this;
    on(event: 'closed', listener: () => void): this;
  }

  interface Protocol {
    handle(scheme: string, handler: (request: Request) => Response | Promise<Response>): void;
    unhandle(scheme: string): void;
  }

  interface CustomScheme {
    scheme: string;
    privileges?: { standard?: boolean; secure?: boolean; bypassCSP?: boolean; allowServiceWorkers?: boolean; supportFetchAPI?: boolean; corsEnabled?: boolean; stream?: boolean; codeCache?: boolean };
  }

  interface ProtocolModule extends Protocol { registerSchemesAsPrivileged(customSchemes: CustomScheme[]): void }

  interface WebRequest { onCompleted(listener: (details: { url: string; statusCode: number; webContentsId?: number; method: string }) => void): void }
  interface Session { readonly protocol: Protocol; readonly webRequest: WebRequest; clearCache(): Promise<void> }
  interface SessionModule { fromPartition(partition: string, options?: { cache?: boolean }): Session; readonly defaultSession: Session }

  interface OpenDialogOptions {
    title?: string; defaultPath?: string; buttonLabel?: string; filters?: { name: string; extensions: string[] }[];
    properties?: ('openFile' | 'openDirectory' | 'multiSelections' | 'showHiddenFiles' | 'createDirectory' | 'promptToCreate')[];
  }
  interface Dialog {
    showOpenDialog(window: BrowserWindow, options: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
    showOpenDialog(options: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
    showErrorBox(title: string, content: string): void;
  }

  interface SafeStorage { isEncryptionAvailable(): boolean; encryptString(plainText: string): Buffer; decryptString(encrypted: Buffer): string }
  interface Shell { openPath(path: string): Promise<string>; openExternal(url: string): Promise<void>; showItemInFolder(fullPath: string): void }
}

declare module 'electron' {
  export const app: Electron.App;
  export const BrowserWindow: typeof Electron.BrowserWindow;
  export type BrowserWindow = Electron.BrowserWindow;
  export const protocol: Electron.ProtocolModule;
  export const session: Electron.SessionModule;
  export const dialog: Electron.Dialog;
  export const safeStorage: Electron.SafeStorage;
  export const shell: Electron.Shell;
}
