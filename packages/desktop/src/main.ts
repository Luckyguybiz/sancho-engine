// Entry of the shell (package.json "main"). First the resolver that maps @sancho/* names to packages/*/src without
// node_modules (the installed program has no workspace links), then the main process itself.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerSanchoResolver } from './resolve.ts';

registerSanchoResolver(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'));
await import('./shell.ts');
