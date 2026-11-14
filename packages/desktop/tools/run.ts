// Starts the shell from the source tree with the pinned Electron of .cache/desktop-build (tools/setup.ts installs it).
//   node packages/desktop/tools/run.ts [--selftest] [--workspace DIR] [--config-dir DIR] [--no-golden] [--write-reference]

import { spawn } from 'node:child_process';
import path from 'node:path';
import { electronBinary } from './electron.ts';

const app = path.resolve(import.meta.dirname, '..');
const child = spawn(electronBinary(), [app, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, ELECTRON_ENABLE_LOGGING: process.env.ELECTRON_ENABLE_LOGGING ?? '' } });
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
