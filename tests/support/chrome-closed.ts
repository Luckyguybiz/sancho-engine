// The picture's renderer started, one frame drawn, closed: what a build leaves behind after its picture stage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { testScene } from '@sancho/render/node/selftest';
import { exitWhenDone } from '@sancho/cli/exit';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-exit-'));
const { zone, state } = testScene();
fs.mkdirSync(path.join(dir, 'zones'), { recursive: true });
fs.writeFileSync(path.join(dir, 'library.json'), '{}');
fs.writeFileSync(path.join(dir, 'zones', `${zone.id}.json`), JSON.stringify(zone));
const r = await HeadlessRenderer.start({ library: dir, width: 135, height: 240 });
try { await r.render(state); } finally { await r.close(); fs.rmSync(dir, { recursive: true, force: true }); }
console.log('готово');
if (process.env.GUARD !== '0') exitWhenDone({ graceMs: 1000 });
