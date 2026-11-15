// «Голос»: the requests of the screen on a working folder made here, with a stub voice instead of the service: the
// state, a record, the pace, the sound by byte ranges, and what is refused (another episode, an approval too early).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { StubVoice, systemTools } from '@sancho/media';
import { studioApi, type StudioContext } from '../src/api.ts';
import { setVoiceProvider } from '../src/screens/voice.ts';

const EP = 'scripts-2026-11-13/mom-yells';
const LINES = ['Mom yelled at the bus.', 'Then she shrank, fast.', 'I put her in my pocket.', 'She kept on yelling.', 'Nobody heard a thing.', 'Dad looked for her all day.'];

function workspace(): string {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-app-voice-'));
  const ep = path.join(ws, 'episodes', EP);
  fs.mkdirSync(path.join(ep, 'engine'), { recursive: true });
  const locked = `# locked v1\n\n${LINES.map((l, i) => `${i + 1}. ${l}`).join('\n')}\n`;
  fs.writeFileSync(path.join(ep, 'script-locked-v1.md'), locked);
  fs.writeFileSync(path.join(ep, 'script-locked-v1.sha256'), `${createHash('sha256').update(locked).digest('hex')}  script-locked-v1.md\n`);
  fs.writeFileSync(path.join(ep, 'script.json'), JSON.stringify({ title: 'Mom Yells', phrases: LINES.map((text, i) => ({ n: i + 1, text })) }));
  return ws;
}
const context = (ws: string): StudioContext => ({ workspace: () => ws, now: () => Date.parse('2026-11-15T12:00:00Z'), reference: () => null, publishingDir: () => null, setPublishingDir: () => {}, pickFolder: async () => null, openPath: async () => {} });
const call = (ctx: StudioContext, route: string, init?: RequestInit) => studioApi(new Request(`sancho://app/api/app/${route}`, init), route.split('?')[0], ctx);
const post = (ctx: StudioContext, route: string, body: unknown) => call(ctx, route, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const q = `id=${encodeURIComponent(EP)}`;

test('«Голос»: the state of an episode, a record with the spend counted, the pace in its own thread, the sound by ranges', { skip: !systemTools().has('ffmpeg') && 'нет ffmpeg' }, async () => {
  const ws = workspace(), ctx = context(ws), stub = new StubVoice();
  setVoiceProvider(stub);
  try {
    assert.equal((await call(ctx, 'voice/state?id=no/such')).status, 404);
    assert.equal((await call(ctx, 'voice/state')).status, 404);
    const s0 = await (await call(ctx, `voice/state?${q}`)).json() as { step: string; next: string; blocks: { name: string; recorded: boolean }[]; chars: { all: number }; journal: unknown[] };
    assert.equal(s0.step, 'none'); assert.equal(s0.next, 'записать'); assert.ok(s0.blocks.length >= 1 && s0.blocks.every((b) => !b.recorded));
    assert.equal((await call(ctx, `voice/sound?${q}`)).status, 404);
    // an approval before there is anything to approve says what to do first
    const early = await post(ctx, 'voice/approve', { id: EP, by: 'координатор' });
    assert.equal(early.status, 409); assert.match(((await early.json()) as { error: string }).error, /выровнять темп/);
    assert.equal((await post(ctx, 'voice/retake', { id: EP })).status, 400);

    const rec = await (await post(ctx, 'voice/record', { id: EP })).json() as { generated: string[]; spend: { total: number; budget: number } };
    assert.deepEqual(rec.generated, s0.blocks.map((b) => b.name));
    assert.equal(rec.spend.total, s0.chars.all); assert.equal(rec.spend.budget, 6000);
    assert.equal(stub.calls.length, s0.blocks.length);
    const pace = await post(ctx, 'voice/pace', { id: EP });
    assert.equal(pace.status, 200);
    const s1 = await (await call(ctx, `voice/state?${q}`)).json() as { step: string; lines: unknown[]; track: { pacedS: number }; journal: { op: string; by: string }[]; spend: { total: number } };
    assert.equal(s1.step, 'paced'); assert.equal(s1.lines.length, LINES.length); assert.ok(s1.track.pacedS > 1);
    assert.deepEqual(s1.journal.map((j) => j.op), ['выровнять темп', 'записать']); // newest first
    assert.equal(s1.journal[0].by, 'окно программы');
    const part = await call(ctx, `voice/sound?${q}`, { headers: { range: 'bytes=0-43' } });
    assert.equal(part.status, 206); assert.equal(Buffer.from(await part.arrayBuffer()).subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal((await post(ctx, 'voice/nothing', { id: EP })).status, 404);
  } finally { setVoiceProvider(undefined); fs.rmSync(ws, { recursive: true, force: true }); }
});
