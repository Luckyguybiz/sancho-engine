// Entry of the shell (package.json "main"). First the resolver that maps @sancho/* names to packages/*/src without
// node_modules (the installed program has no workspace links), for this thread and every worker thread, then the main
// process itself.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerSanchoResolver, resolverForWorkers } from './resolve.ts';

registerSanchoResolver(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'));
resolverForWorkers(); // pipeline's solve runs in worker threads: they need the same resolver
await import('./shell.ts');
