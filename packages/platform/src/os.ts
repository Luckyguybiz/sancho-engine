// Which system and processor this is. The rest of the product asks platform, never process.platform itself.

export type Os = 'mac' | 'win' | 'linux';
export type Arch = 'arm64' | 'x64';

export function currentOs(): Os {
  return process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux';
}

export function currentArch(): Arch {
  return process.arch === 'arm64' ? 'arm64' : 'x64';
}

/** Folder name of a target in bundled resources and vendor downloads: mac-arm64, win-x64. */
export function target(sys: Os = currentOs(), arch: Arch = currentArch()): string {
  return `${sys}-${arch}`;
}

/** Executable file name on a system: ffmpeg.exe on Windows, ffmpeg elsewhere. */
export function exe(name: string, sys: Os = currentOs()): string {
  return sys === 'win' && !name.endsWith('.exe') ? `${name}.exe` : name;
}

/** Russian name of the system for reports. */
export function osTitle(sys: Os = currentOs()): string {
  return sys === 'mac' ? 'macOS' : sys === 'win' ? 'Windows' : 'Linux';
}
