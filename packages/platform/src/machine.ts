// Machine profile: processor, memory, video cards and video memory, disk. Facts only: how many render windows and
// videos run at once is decided by the resource manager in pipeline from this profile (ARCHITECTURE, M7 and M9).
//
// Video memory: on Apple silicon the card shares the main memory (unified), Metal lets one process use about two
// thirds of it; on Windows the dedicated memory of each card from nvidia-smi or the registry (WMI AdapterRAM stops
// at 4 GB and would report an 8 GB RTX 3060 Ti as 4).

import os from 'node:os';
import { currentArch, currentOs, type Arch, type Os } from './os.ts';
import { diskSpace } from './paths.ts';
import { systemTool } from './programs.ts';

export interface Gpu {
  name: string;
  vendor: string;
  /** dedicated video memory, or the share of main memory a unified GPU may use */
  vramGB: number | null;
  unified: boolean;
  driver?: string;
  source: string;
}

export interface MachineProfile {
  os: Os;
  arch: Arch;
  osVersion: string;
  cpuModel: string;
  /** logical processors the process may use */
  cores: number;
  memGB: number;
  /** memory that can be taken now without swapping */
  availableGB: number;
  gpus: Gpu[];
  disk: { path: string; freeGB: number; totalGB: number } | null;
  /** short name of the class this machine falls into, for reports and presets */
  kind: MachineKind;
}

/** mac-16: a 16 GB Mac, one heavy task at a time; gpu-workstation: lots of memory and a dedicated card with 8 GB or
 *  more (the Windows PC with 80 GB and an RTX 3060 Ti); other: anything else, the manager measures as it goes. */
export type MachineKind = 'mac-16' | 'gpu-workstation' | 'other';

const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

/** Memory that can be taken without swapping. macOS frees inactive, purgeable and speculative pages on demand. */
export function availableGB(sys: Os = currentOs()): number {
  if (sys === 'mac') {
    const vm = systemTool('vm_stat', []);
    if (vm) return parseVmStat(vm);
  }
  return os.freemem() / 2 ** 30;
}

export function parseVmStat(vm: string): number {
  const page = Number(/page size of (\d+)/.exec(vm)?.[1] ?? 16384);
  const get = (k: string) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(vm)?.[1] ?? 0);
  return ((get('Pages free') + get('Pages inactive') + get('Pages purgeable') + get('Pages speculative')) * page) / 2 ** 30;
}

/** system_profiler SPDisplaysDataType -json on a Mac. */
export function parseMacDisplays(json: string, memGB: number): Gpu[] {
  const d = JSON.parse(json) as { SPDisplaysDataType?: Record<string, unknown>[] };
  return (d.SPDisplaysDataType ?? []).map((g) => {
    const name = String(g.sppci_model ?? g._name ?? 'видеокарта');
    const vendor = String(g.spdisplays_vendor ?? '').replace(/^sppci_vendor_/, '') || (name.startsWith('Apple') ? 'Apple' : '');
    const vram = String(g.spdisplays_vram ?? g.spdisplays_vram_shared ?? '');
    const m = /(\d+(?:\.\d+)?)\s*(GB|MB)/i.exec(vram);
    const dedicated = m ? Number(m[1]) / (m[2].toUpperCase() === 'MB' ? 1024 : 1) : null;
    const unified = !dedicated && /apple/i.test(vendor + name);
    return { name, vendor: vendor || 'Apple', vramGB: dedicated ?? (unified ? round(memGB * 2 / 3) : null), unified, source: 'system_profiler' };
  });
}

/** nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits */
export function parseNvidiaSmi(csv: string): Gpu[] {
  return csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [name, mem, driver] = l.split(',').map((s) => s.trim());
    return { name, vendor: 'NVIDIA', vramGB: Number.isFinite(Number(mem)) ? round(Number(mem) / 1024) : null, unified: false, driver, source: 'nvidia-smi' };
  });
}

/** reg query of the display adapter class with /s: DriverDesc and HardwareInformation.qwMemorySize per adapter key. */
export function parseRegistryAdapters(text: string): Gpu[] {
  const out: Gpu[] = [];
  let cur: { name?: string; mem?: number; driver?: string } | null = null;
  const flush = () => { if (cur?.name) out.push({ name: cur.name, vendor: vendorOf(cur.name), vramGB: cur.mem ? round(cur.mem / 2 ** 30) : null, unified: false, driver: cur.driver, source: 'registry' }); };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^HKEY_/i.test(line)) { flush(); cur = /\\\d{4}$/.test(line) ? {} : null; continue; }
    if (!cur) continue;
    const m = /^(\S+)\s+REG_\w+\s+(.*)$/.exec(line);
    if (!m) continue;
    if (m[1] === 'DriverDesc') cur.name = m[2].trim();
    else if (m[1] === 'DriverVersion') cur.driver = m[2].trim();
    else if (m[1] === 'HardwareInformation.qwMemorySize') cur.mem = Number(BigInt(m[2].trim()));
  }
  flush();
  return out;
}

function vendorOf(name: string): string {
  return /nvidia|geforce|rtx|gtx/i.test(name) ? 'NVIDIA' : /amd|radeon/i.test(name) ? 'AMD' : /intel/i.test(name) ? 'Intel' : /apple/i.test(name) ? 'Apple' : '';
}

const ADAPTER_CLASS = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';

/** Video cards of this machine. Slow on the first call on a Mac (system_profiler, about a second): call once. */
export function gpus(sys: Os = currentOs(), memGB = os.totalmem() / 2 ** 30): Gpu[] {
  if (sys === 'mac') {
    const j = systemTool('system_profiler', ['SPDisplaysDataType', '-json'], { timeoutMs: 20000 });
    if (j) try { return parseMacDisplays(j, memGB); } catch { /* fall through */ }
    return [];
  }
  if (sys === 'win') {
    const smi = systemTool('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits']);
    const nv = smi ? parseNvidiaSmi(smi) : [];
    const reg = systemTool('reg', ['query', ADAPTER_CLASS, '/s'], { partial: true });
    const others = reg ? parseRegistryAdapters(reg).filter((g) => !nv.some((n) => n.name === g.name || (g.vendor === 'NVIDIA' && n.vendor === 'NVIDIA'))) : [];
    return [...nv, ...others];
  }
  const smi = systemTool('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits']);
  return smi ? parseNvidiaSmi(smi) : [];
}

export function machineKind(p: { os: Os; memGB: number; gpus: Gpu[] }): MachineKind {
  const card = Math.max(0, ...p.gpus.filter((g) => !g.unified).map((g) => g.vramGB ?? 0));
  if (p.memGB >= 48 && card >= 8) return 'gpu-workstation';
  if (p.os === 'mac' && p.memGB <= 17) return 'mac-16';
  return 'other';
}

let gpuCache: Gpu[] | null = null;

/** Profile of this machine; disk is measured for the given folder (the working folder). */
export function machineProfile(o: { dir?: string; gpus?: Gpu[] } = {}): MachineProfile {
  const sys = currentOs();
  const memGB = os.totalmem() / 2 ** 30;
  const cards = o.gpus ?? (gpuCache ??= gpus(sys, memGB));
  const disk = o.dir ? diskSpace(o.dir) : null;
  const cpu = os.cpus()[0]?.model?.trim() ?? os.arch();
  const p = {
    os: sys, arch: currentArch(), osVersion: `${os.type()} ${os.release()}`, cpuModel: cpu, cores: os.availableParallelism(),
    memGB: round(memGB), availableGB: round(availableGB(sys)), gpus: cards,
    disk: disk && o.dir ? { path: o.dir, freeGB: round(disk.freeGB), totalGB: round(disk.totalGB) } : null,
  };
  return { ...p, kind: machineKind(p) };
}

/** One line for reports: «macOS arm64 · Apple M1 Pro · 10 ядер · 16 ГБ (свободно 5,2) · Apple M1 Pro 10,7 ГБ общей». */
export function profileLine(p: MachineProfile): string {
  const n = (x: number) => String(x).replace('.', ',');
  const cards = p.gpus.map((g) => `${g.name}${g.vramGB ? ` ${n(g.vramGB)} ГБ${g.unified ? ' общей' : ''}` : ''}`).join(', ') || 'видеокарта не определена';
  const disk = p.disk ? ` · диск ${n(p.disk.freeGB)} из ${n(Math.round(p.disk.totalGB))} ГБ свободно` : '';
  return `${p.os === 'mac' ? 'macOS' : p.os === 'win' ? 'Windows' : 'Linux'} ${p.arch} · ${p.cpuModel} · ${p.cores} ядер · ${n(p.memGB)} ГБ (свободно ${n(p.availableGB)}) · ${cards}${disk}`;
}
