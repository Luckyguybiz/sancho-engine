// @sancho/platform: folders, program lookup (the installed program never takes a system copy), GPU switches per
// system, machine profile from real tool output of both systems, key stores, settings.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  KNOWN_SECRETS, MissingProgramError, cloneTree, configDir, encryptedFileStore, exe, gpuSwitches, hardwareEncoder, isPackaged, locate, loadSettings, machineKind,
  machineProfile, memoryStore, parseMacDisplays, parseNvidiaSmi, parseRegistryAdapters, parseVmStat, profileLine, redactor, saveSettings, target,
  vendorDir, webgpuFlags, workspaceDir, writeFileAtomic, type Cipher, type MachineProfile,
} from '@sancho/platform';

const FIX = path.join(import.meta.dirname, 'fixtures');
const fixture = (f: string) => fs.readFileSync(path.join(FIX, f), 'utf8');

/** Runs f with some environment variables set, then puts them back. */
function withEnv<T>(vars: Record<string, string | undefined>, f: () => T): T {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  try { return f(); } finally { for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-platform-test-'));

test('names of executables and targets per system', () => {
  assert.equal(exe('ffmpeg', 'win'), 'ffmpeg.exe');
  assert.equal(exe('ffmpeg.exe', 'win'), 'ffmpeg.exe');
  assert.equal(exe('ffmpeg', 'mac'), 'ffmpeg');
  assert.equal(target('win', 'x64'), 'win-x64');
  assert.equal(target('mac', 'arm64'), 'mac-arm64');
});

test('a source tree takes bundled programs from .cache/vendor/<target>, the installed program from Resources/vendor', () => {
  withEnv({ SANCHO_PACKAGED: '0', SANCHO_VENDOR: undefined }, () => {
    assert.equal(isPackaged(), false);
    assert.ok(vendorDir().endsWith(path.join('.cache', 'vendor', target())), vendorDir());
  });
  withEnv({ SANCHO_PACKAGED: '1', SANCHO_VENDOR: undefined }, () => {
    assert.equal(isPackaged(), true);
    assert.equal(path.basename(vendorDir()), 'vendor');
    assert.ok(!vendorDir().includes('.cache'), vendorDir());
  });
});

test('the installed program never falls back to a system ffmpeg or Chrome', () => {
  const empty = tmp();
  try {
    withEnv({ SANCHO_PACKAGED: '1', SANCHO_VENDOR: empty, SANCHO_FFMPEG: undefined, SANCHO_CHROME: undefined }, () => {
      assert.throws(() => locate('ffmpeg'), (e: unknown) => e instanceof MissingProgramError && /установка повреждена/.test(e.message));
      assert.throws(() => locate('chrome'), (e: unknown) => e instanceof MissingProgramError && /встроенном Chromium/.test(e.message));
      assert.throws(() => locate('whisper'), MissingProgramError);
    });
  } finally { fs.rmSync(empty, { recursive: true, force: true }); }
});

test('a bundled program is found before the system one, and an explicit path before both', () => {
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, 'bin'));
    const bundled = path.join(dir, 'bin', exe('ffmpeg'));
    fs.writeFileSync(bundled, '');
    withEnv({ SANCHO_PACKAGED: '1', SANCHO_VENDOR: dir, SANCHO_FFMPEG: undefined }, () => {
      assert.deepEqual(locate('ffmpeg'), { name: 'ffmpeg', path: bundled, source: 'bundled' });
    });
    const own = path.join(dir, 'my-ffmpeg');
    fs.writeFileSync(own, '');
    withEnv({ SANCHO_PACKAGED: '1', SANCHO_VENDOR: dir, SANCHO_FFMPEG: own }, () => {
      assert.equal(locate('ffmpeg').source, 'env');
    });
    withEnv({ SANCHO_FFMPEG: path.join(dir, 'missing') }, () => {
      assert.throws(() => locate('ffmpeg'), /такого файла нет/);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('hardware encoder per system from the encoder list of ffmpeg', () => {
  const list = ' V....D h264_videotoolbox    VideoToolbox H.264 Encoder\n V....D h264_nvenc   NVIDIA NVENC H.264 encoder\n V....D libx264 ';
  assert.equal(hardwareEncoder('mac', list), 'h264_videotoolbox');
  assert.equal(hardwareEncoder('win', list), 'h264_nvenc');
  assert.equal(hardwareEncoder('win', ' V....D libx264 '), null);
  assert.equal(hardwareEncoder('win', ' V....D h264_qsv   Intel '), 'h264_qsv');
});

test('GPU switches: Metal on the Mac, Direct3D on Windows, one list for Chrome and the shell', () => {
  assert.ok(webgpuFlags('mac').includes('--use-angle=metal'));
  assert.ok(!webgpuFlags('win').includes('--use-angle=metal'));
  assert.ok(webgpuFlags('win').includes('--use-angle=d3d11'));
  assert.ok(webgpuFlags('win').includes('--use-webgpu-power-preference=default-high-performance'));
  assert.ok(webgpuFlags('win').includes('--force_high_performance_gpu'), 'на Windows рендер всегда на дискретной карте');
  for (const sys of ['mac', 'win', 'linux'] as const) {
    assert.ok(webgpuFlags(sys).includes('--enable-unsafe-webgpu'));
    assert.deepEqual(webgpuFlags(sys), gpuSwitches(sys).map(([k, v]) => (v === undefined ? `--${k}` : `--${k}=${v}`)));
    assert.ok(gpuSwitches(sys, { developer: true }).some(([k]) => k === 'enable-webgpu-developer-features'));
  }
});

test('memory a Mac can give without swapping, from vm_stat', () => {
  const gb = parseVmStat(fixture('mac-vm_stat.txt'));
  assert.ok(gb > 0 && gb < 64, String(gb));
  assert.equal(parseVmStat('Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:  65536.\nPages inactive:  65536.\n'), 2);
});

test('video cards: Apple silicon shares memory, an RTX 3060 Ti has 8 GB from nvidia-smi or the registry', () => {
  const mac = parseMacDisplays(fixture('mac-displays.json'), 16);
  assert.equal(mac.length, 1);
  assert.equal(mac[0].name, 'Apple M1 Pro');
  assert.equal(mac[0].unified, true);
  assert.equal(mac[0].vramGB, 10.7);
  const smi = parseNvidiaSmi(fixture('win-nvidia-smi.txt'));
  assert.deepEqual(smi, [{ name: 'NVIDIA GeForce RTX 3060 Ti', vendor: 'NVIDIA', vramGB: 8, unified: false, driver: '566.36', source: 'nvidia-smi' }]);
  const reg = parseRegistryAdapters(fixture('win-reg-adapters.txt'));
  assert.equal(reg.length, 2);
  assert.equal(reg[0].name, 'NVIDIA GeForce RTX 3060 Ti');
  assert.equal(reg[0].vramGB, 8);
  assert.equal(reg[0].vendor, 'NVIDIA');
  assert.equal(reg[1].vramGB, null);
});

test('machine classes: the 16 GB Mac and the 80 GB Windows PC with an RTX 3060 Ti', () => {
  const mac = JSON.parse(fixture('mac-m1pro-16.json')) as MachineProfile;
  const win = JSON.parse(fixture('win-3060ti-80.json')) as MachineProfile;
  assert.equal(machineKind(mac), 'mac-16');
  assert.equal(machineKind(win), 'gpu-workstation');
  assert.equal(machineKind({ ...win, gpus: [] }), 'other');
  assert.match(profileLine(win), /Windows x64 · .* · 16 ядер · 80 ГБ .* RTX 3060 Ti 8 ГБ/);
  assert.match(profileLine(mac), /10,7 ГБ общей/);
});

test('profile of this machine has cores, memory and the disk of the asked folder', () => {
  const p = machineProfile({ dir: os.tmpdir(), gpus: [] });
  assert.ok(p.cores >= 1 && p.memGB > 0 && p.availableGB >= 0);
  assert.ok(p.disk && p.disk.freeGB >= 0 && p.disk.totalGB > 0);
  assert.ok(['mac-16', 'gpu-workstation', 'other'].includes(p.kind));
});

/** A stand-in for safeStorage: reversible, and the plain value never appears in the file. */
const fakeCipher = (available = true): Cipher => ({
  name: 'test', available: () => available,
  encrypt: (s) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ 0x5a)),
  decrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)).toString('utf8'),
});

test('encrypted key file: round trip, no plain value in the file, refuses without the system cipher', () => {
  const dir = tmp();
  try {
    const file = path.join(dir, 'secrets.json');
    const s = encryptedFileStore(file, fakeCipher());
    const key = 'elevenlabs-api-key';
    assert.ok(key in KNOWN_SECRETS);
    assert.equal(s.has(key), false);
    s.set(key, 'test-value-1234567890');
    assert.equal(s.get(key), 'test-value-1234567890');
    assert.ok(!fs.readFileSync(file, 'utf8').includes('test-value'), 'значение лежит в файле открыто');
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(s.names(), [key]);
    assert.throws(() => encryptedFileStore(file, fakeCipher(false)).get(key), /недоступно/);
    assert.throws(() => encryptedFileStore(path.join(dir, 'b.json'), fakeCipher(false)).set(key, 'x-value-123'), /недоступно/);
    assert.throws(() => s.set('Bad Name', 'v'), /не подходит/);
    assert.throws(() => s.set(key, 'a"b'), /кавычку/);
    assert.equal(s.delete(key), true);
    assert.equal(s.has(key), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('logs never carry a key: the redactor masks every stored value', () => {
  const s = memoryStore({ 'elevenlabs-api-key': 'sk_live_abcdef123456' });
  const r = redactor(s);
  assert.equal(r('POST https://api/voice key=sk_live_abcdef123456 ok'), 'POST https://api/voice key=*** ok');
});

test('settings: no working folder is an error with a hint, never a path of another machine', () => {
  const dir = tmp();
  try {
    withEnv({ SANCHO_CONFIG_DIR: dir, SANCHO_WORKSPACE: undefined }, () => {
      assert.equal(configDir(), dir);
      assert.deepEqual(loadSettings(), { version: 1 });
      assert.throws(() => workspaceDir(), /рабочая папка не выбрана/);
      saveSettings({ version: 1, workspace: path.join(dir, 'ws') });
      assert.equal(workspaceDir(), path.join(dir, 'ws'));
    });
    withEnv({ SANCHO_CONFIG_DIR: dir, SANCHO_WORKSPACE: path.join(dir, 'other') }, () => assert.equal(workspaceDir(), path.join(dir, 'other')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('atomic write leaves no temporary file', () => {
  const dir = tmp();
  try {
    const f = path.join(dir, 'a', 'b.json');
    writeFileAtomic(f, '{"x":1}');
    writeFileAtomic(f, '{"x":2}');
    assert.equal(fs.readFileSync(f, 'utf8'), '{"x":2}');
    assert.deepEqual(fs.readdirSync(path.dirname(f)), ['b.json']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a folder tree is cloned whole into a new place (APFS clone on a Mac), never over an existing one', () => {
  const dir = tmp();
  try {
    const src = path.join(dir, 'lib');
    fs.mkdirSync(path.join(src, 'zones', 'a'), { recursive: true });
    fs.writeFileSync(path.join(src, 'manifest.json'), '{"entries":[]}');
    fs.writeFileSync(path.join(src, 'zones', 'a', 'z.bin'), Buffer.alloc(70000, 7));
    const r = cloneTree(src, path.join(dir, 'snap', 'abc'));
    if (process.platform === 'darwin') assert.equal(r.cloned, true, 'на Mac клон APFS');
    assert.deepEqual(fs.readFileSync(path.join(dir, 'snap', 'abc', 'zones', 'a', 'z.bin')), Buffer.alloc(70000, 7));
    fs.writeFileSync(path.join(dir, 'snap', 'abc', 'manifest.json'), '{"changed":1}');
    assert.equal(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'), '{"entries":[]}', 'правка клона не трогает источник');
    assert.throws(() => cloneTree(src, path.join(dir, 'snap', 'abc')), /уже есть/);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'snap')), ['abc'], 'временных папок не осталось');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('heavy slot: one at a time across processes, released on exit, a dead holder does not block, nesting is free', async () => {
  const { heavySlot, slotHolder, lockDir } = await import('@sancho/platform');
  const { spawn, spawnSync } = await import('node:child_process');
  const dir = tmp();
  const old = process.env.SANCHO_LOCK_DIR;
  process.env.SANCHO_LOCK_DIR = dir;
  try {
    assert.equal(lockDir(), dir);
    const a = await heavySlot('сборка', { gb: 0 });
    assert.equal(slotHolder()?.name, 'сборка');
    const inner = await heavySlot('рендер плана', { waitMs: 100 });
    inner.release();
    assert.equal(slotHolder()?.pid, process.pid, 'вложенное освобождение не снимает внешний слот');
    // another process waits while this one holds the slot
    const script = "import('@sancho/platform').then(async (p) => { const s = await p.heavySlot('другой', { waitMs: 200, pollMs: 20 }).catch((e) => { console.log('WAIT ' + e.message); process.exit(3); }); console.log('GOT'); s.release(); })";
    const blocked = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { ...process.env, SANCHO_LOCK_DIR: dir } });
    assert.equal(blocked.status, 3, blocked.stdout + blocked.stderr);
    assert.match(blocked.stdout, /не дождалась.*«сборка»/);
    a.release();
    assert.equal(slotHolder(), null);
    // a process that takes the slot and exits without releasing leaves nothing behind
    const quit = spawnSync(process.execPath, ['-e', "import('@sancho/platform').then(async (p) => { await p.heavySlot('уходит'); process.exit(0); })"], { encoding: 'utf8', env: { ...process.env, SANCHO_LOCK_DIR: dir } });
    assert.equal(quit.status, 0, quit.stderr);
    assert.equal(slotHolder(), null, 'выход процесса снял слот');
    // a process killed while holding it: its slot file stays, the next taker sees the pid dead and goes on
    const child = spawn(process.execPath, ['-e', "import('@sancho/platform').then(async (p) => { await p.heavySlot('упал'); console.log('HELD'); setInterval(() => {}, 1000); })"], { env: { ...process.env, SANCHO_LOCK_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((r) => child.stdout!.on('data', (c: Buffer) => { if (String(c).includes('HELD')) r(); }));
    child.kill('SIGKILL');
    await new Promise((r) => child.on('exit', r));
    assert.ok(fs.existsSync(path.join(dir, 'heavy.lock')), 'файл остался после падения');
    const b = await heavySlot('после падения', { waitMs: 2000, pollMs: 20 });
    assert.equal(slotHolder()?.name, 'после падения');
    b.release();
    // a half-written slot file older than the grace period is left over, not a holder
    fs.writeFileSync(path.join(dir, 'heavy.lock'), '{"pid":');
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(dir, 'heavy.lock'), past, past);
    (await heavySlot('после обрывка', { waitMs: 1000, pollMs: 20 })).release();
    if (process.platform !== 'win32') assert.equal(fs.statSync(dir).mode & 0o777, 0o700, 'папка замков только для своего пользователя');
    // a wait is stopped by its signal (the button «Остановить»): it ends with the signal's reason and holds nothing
    const stop = new AbortController();
    const heard: string[] = [];
    const waiting = heavySlot('ждёт память', { gb: 1e9, pollMs: 10, signal: stop.signal, onWait: (why) => heard.push(why) });
    setTimeout(() => stop.abort(new Error('сборка остановлена')), 60);
    await assert.rejects(waiting, /сборка остановлена/);
    assert.match(heard[0], /^ждёт память: свободно [\d.]+ ГБ, задаче ждёт память нужно/);
    assert.equal(slotHolder(), null, 'остановленное ожидание слот не взяло');
    await assert.rejects(heavySlot('уже остановлена', { signal: AbortSignal.abort() }), /остановлена, пока ждала/);
  } finally {
    if (old === undefined) delete process.env.SANCHO_LOCK_DIR; else process.env.SANCHO_LOCK_DIR = old;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('heavy slots: SANCHO_HEAVY_SLOTS lets that many jobs at once, the next one waits; one slot when it is not set', async () => {
  const { heavySlot, heavySlots, slotHolder } = await import('@sancho/platform');
  const { spawnSync, spawn } = await import('node:child_process');
  const dir = tmp();
  const old = process.env.SANCHO_LOCK_DIR, oldN = process.env.SANCHO_HEAVY_SLOTS;
  process.env.SANCHO_LOCK_DIR = dir;
  try {
    delete process.env.SANCHO_HEAVY_SLOTS;
    assert.equal(heavySlots(), 1);
    process.env.SANCHO_HEAVY_SLOTS = '2';
    assert.equal(heavySlots(), 2);
    const a = await heavySlot('первый рендер');
    // a second process takes the second slot and holds it; a third one waits for either
    const hold = "import('@sancho/platform').then(async (p) => { await p.heavySlot('второй рендер', { waitMs: 2000, pollMs: 20 }); console.log('GOT'); setTimeout(() => process.exit(0), 1500); })";
    const second = spawn(process.execPath, ['-e', hold], { env: { ...process.env, SANCHO_LOCK_DIR: dir, SANCHO_HEAVY_SLOTS: '2' }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((resolve, reject) => { let out = ''; second.stdout.on('data', (c) => { out += c; if (out.includes('GOT')) resolve(); }); second.on('exit', () => reject(new Error('the second job did not get its slot'))); setTimeout(() => reject(new Error('the second job waited')), 5000); });
    const wait = "import('@sancho/platform').then(async (p) => { await p.heavySlot('третий', { waitMs: 200, pollMs: 20 }).catch((e) => { console.log('WAIT ' + e.message); process.exit(3); }); console.log('GOT'); process.exit(0); })";
    const third = spawnSync(process.execPath, ['-e', wait], { encoding: 'utf8', env: { ...process.env, SANCHO_LOCK_DIR: dir, SANCHO_HEAVY_SLOTS: '2' } });
    assert.equal(third.status, 3, third.stdout + third.stderr);
    // a job that knows of one slot only waits for the first slot's holder, whatever the others allow
    const one = spawnSync(process.execPath, ['-e', wait], { encoding: 'utf8', env: { ...process.env, SANCHO_LOCK_DIR: dir, SANCHO_HEAVY_SLOTS: '1' } });
    assert.equal(one.status, 3, one.stdout + one.stderr);
    a.release();
    await new Promise((r) => second.on('exit', r));
    assert.equal(slotHolder(), null, 'both slots are free again');
  } finally {
    if (old === undefined) delete process.env.SANCHO_LOCK_DIR; else process.env.SANCHO_LOCK_DIR = old;
    if (oldN === undefined) delete process.env.SANCHO_HEAVY_SLOTS; else process.env.SANCHO_HEAVY_SLOTS = oldN;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
