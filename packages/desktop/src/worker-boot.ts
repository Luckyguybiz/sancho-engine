// First module of every worker thread of the program (resolve.ts resolverForWorkers): the @sancho/* resolver of this
// thread, the same mapping the main process has (module hooks are not inherited by workers).

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerSanchoResolver } from './resolve.ts';

registerSanchoResolver(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'));
