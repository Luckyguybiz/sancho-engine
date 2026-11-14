// @sancho/schema: the contracts every package shares. Plain JSON types, no code with side effects.
// SceneState and the asset records follow the render session's proposal (docs/adr/0001-scene-state.md); this package is
// their home, packages/assets re-exports from here once it switches over.

export * from './geometry.ts';
export * from './episode.ts';
export * from './scene-state.ts';
export * from './records.ts';
export * from './publish.ts';

export const SCHEMA_VERSION = 1;
export * from './corridors.ts';
