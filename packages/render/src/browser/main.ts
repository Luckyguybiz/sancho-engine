// Page entry for headless rendering: window.sancho.init() builds the World, frame() renders one SceneState and posts
// the RGBA rows to the local driver. The app's live preview uses World directly with present().

import type { CharacterAsset, SceneState, ZoneChunk } from '@sancho/assets/contract';
import { World, type Tune } from './world.ts';

interface InitOptions { width: number; height: number; library: string; tune?: Partial<Tune>; fonts?: Record<string, string>; hide?: string[]; preview?: boolean }

let world: World | null = null;

/** Fonts one after another, in the given order: a missing one is always the first missing (the error does not depend on
 *  which request the network answered first). */
async function loadFonts(fonts: Record<string, string>): Promise<void> {
  for (const [family, url] of Object.entries(fonts)) {
    const f = new FontFace(family, `url(${url})`);
    try { await f.load(); } catch { throw new Error(`4.2: нет шрифта ${family} (${url}) в библиотеке`); }
    (document.fonts as unknown as { add(f: FontFace): void }).add(f);
  }
}

const api = {
  async init(o: InitOptions) {
    if (!navigator.gpu) throw new Error('WebGPU недоступен в этом браузере');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('WebGPU: нет адаптера');
    const info = adapter.info;
    if (o.fonts) await loadFonts(o.fonts);
    const canvas = document.createElement('canvas');
    canvas.width = o.width; canvas.height = o.height;
    document.body.appendChild(canvas);
    world = new World(canvas, o);
    await world.init();
    return { vendor: info.vendor, architecture: info.architecture, description: info.description, backend: (world.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2' };
  },
  async zone(z: ZoneChunk) {
    const t0 = performance.now();
    await world!.loadZone(z);
    return { ms: performance.now() - t0, missing: [...world!.lib.missing] };
  },
  character(c: CharacterAsset) { world!.addCharacter(c); },
  async frame(state: SceneState, id: string, postUrl: string, token: string) {
    const t0 = performance.now();
    await world!.setState(state);
    const t1 = performance.now();
    const r = await world!.render();
    const t2 = performance.now();
    const res = await fetch(`${postUrl}/${encodeURIComponent(id)}?w=${r.width}&h=${r.height}`, { method: 'POST', headers: { 'x-sancho-token': token }, body: r.pixels as unknown as BodyInit });
    if (!res.ok) throw new Error(`кадр ${id}: приёмник ответил ${res.status}`);
    return { setupMs: t1 - t0, gpuMs: r.gpuMs, renderMs: t2 - t1, postMs: performance.now() - t2, missing: r.missing };
  },
  /** ID buffer of a state: 24-bit colour per object, posted like a frame; returns the legend */
  async ids(state: SceneState, id: string, postUrl: string, token: string) {
    await world!.setState(state);
    const r = await world!.renderIds();
    const res = await fetch(`${postUrl}/${encodeURIComponent(id)}?w=${r.width}&h=${r.height}`, { method: 'POST', headers: { 'x-sancho-token': token }, body: r.pixels as unknown as BodyInit });
    if (!res.ok) throw new Error(`ID-кадр ${id}: приёмник ответил ${res.status}`);
    return { legend: r.legend };
  },
  tune(t: Partial<Tune>) { world?.setTune(t); },
  hide(names: string[]) { world?.setHidden(names); },
};

(window as unknown as { sancho: typeof api }).sancho = api;
document.title = 'sancho-render ready';
