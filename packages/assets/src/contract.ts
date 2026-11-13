// SceneState and the asset library records live in packages/schema (docs/adr/0001-scene-state.md). This file re-exports
// the parts the renderer and the asset tools use, so browser code fetches only these modules.
export * from '@sancho/schema/scene-state';
export * from '@sancho/schema/records';
export type { CFrame, RGB, Vec2, Vec3 } from '@sancho/schema/geometry';
