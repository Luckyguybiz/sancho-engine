// electron-builder drops top-level examples/ folders of packages in node_modules; the render page loads three's addons
// (bloom, FXAA, loaders) from three/examples/jsm, so they stay in the program. Referenced by tools/dist.ts.
module.exports = (file) => /[\\/]node_modules[\\/]three[\\/]examples([\\/]|$)/.test(file);
