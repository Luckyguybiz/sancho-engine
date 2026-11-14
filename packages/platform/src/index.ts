// @sancho/platform: everything that differs between macOS and Windows (audit В3). Folders, bundled programs and the
// only place that starts them, machine profile, key store, settings, code version. The render page host interface
// lives in render (packages/render/src/node/host.ts); the shell registers its window host there.

export * from './os.ts';
export * from './paths.ts';
export * from './programs.ts';
export * from './machine.ts';
export * from './secrets.ts';
export * from './settings.ts';
export * from './studio.ts';
export * from './version.ts';
export * from './slot.ts';
