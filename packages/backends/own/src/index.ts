// RenderBackend on the own renderer (three.js WebGPU in headless Chrome). The interface follows docs/ARCHITECTURE.md
// (capabilities, prepare, render, optional idBuffer); it lives here until the backends get a shared contract module,
// and backends/studio implements the same shape.

import type { CharacterAsset, SceneState, ZoneChunk } from '@sancho/schema';
import { HeadlessRenderer, type Frame } from '@sancho/render/node/headless';
import type { Tune } from '@sancho/render/browser/world';

export interface BackendCapabilities {
  id: string;
  headless: boolean;
  maxFps: number;
  width: number;
  height: number;
  deterministic: boolean;   // same state gives the same bytes
  idBuffer: boolean;
  gpu: Record<string, string>;
}

export interface RenderOptions {
  onFrame?: (index: number, frame: Frame) => void | Promise<void>;
  signal?: AbortSignal;
}

export interface RenderBackend {
  capabilities(): Promise<BackendCapabilities>;
  prepare(assets: { zones?: ZoneChunk[]; characters?: CharacterAsset[] }): Promise<void>;
  render(states: SceneState[], options?: RenderOptions): Promise<Frame[]>;
  idBuffer?(state: SceneState): Promise<Uint32Array>;
  close(): Promise<void>;
}

/** mode final (default): a frame that lacks an asset rejects with 4.2; accept: exact known gaps a check allows */
export interface OwnOptions { library: string; width?: number; height?: number; tune?: Partial<Tune>; fonts?: Record<string, string>; mode?: 'final' | 'preview'; accept?: string[] }

export class OwnBackend implements RenderBackend {
  private r: HeadlessRenderer | null = null;
  private readonly opts: OwnOptions;

  constructor(opts: OwnOptions) {
    this.opts = { fonts: { SanchoBlack: 'fonts/Montserrat-Black.ttf', SanchoBold: 'fonts/Montserrat-Bold.ttf' }, ...opts };
  }

  private async renderer(): Promise<HeadlessRenderer> {
    this.r ??= await HeadlessRenderer.start(this.opts);
    return this.r;
  }

  async capabilities(): Promise<BackendCapabilities> {
    const r = await this.renderer();
    return { id: 'own', headless: true, maxFps: 60, width: r.width, height: r.height, deterministic: true, idBuffer: true, gpu: r.info };
  }

  /** Per pixel the index of the object drawn there (0 the world): actors' heads, hats and bodies, labels, props, effects. */
  async idBuffer(state: SceneState): Promise<Uint32Array> {
    return (await (await this.renderer()).renderIds(state)).ids;
  }

  async prepare(assets: { zones?: ZoneChunk[]; characters?: CharacterAsset[] }): Promise<void> {
    const r = await this.renderer();
    for (const c of assets.characters ?? []) await r.character(c);
    for (const z of assets.zones ?? []) await r.zone(z);
  }

  /** Frames in order, one at a time per page: the page is the unit of parallelism (several backends = several workers). */
  async render(states: SceneState[], options: RenderOptions = {}): Promise<Frame[]> {
    const r = await this.renderer();
    const out: Frame[] = [];
    for (let i = 0; i < states.length; i++) {
      if (options.signal?.aborted) throw new Error('рендер прерван');
      const f = await r.render(states[i]);
      if (options.onFrame) await options.onFrame(i, f);
      else out.push(f);
    }
    return out;
  }

  async close(): Promise<void> {
    await this.r?.close();
    this.r = null;
  }
}

export { renderStills, type StillPick, type StillsOptions, type StillsResult } from './stills.ts';
export type { Box, ActorBoxes, FrameBoxes } from '@sancho/render/node/boxes';
