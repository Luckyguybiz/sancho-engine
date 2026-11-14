// Key store (DEFECTS E10): API keys live in the system's protected store, never in files of the product, Git, logs or
// the browser page. On macOS the login Keychain (the same items the older tools read, e.g. elevenlabs-api-key); on
// Windows a file of values encrypted by the system for this user (Electron safeStorage, DPAPI), handed in by the shell.
// The product asks has() for screens and get() only where a value goes straight to the service.

import fs from 'node:fs';
import path from 'node:path';
import { currentOs } from './os.ts';
import { writeFileAtomic } from './paths.ts';
import { systemTool } from './programs.ts';

/** Keys the product knows, with what they are for (shown on screens instead of the value). */
export const KNOWN_SECRETS: Record<string, string> = {
  'elevenlabs-api-key': 'ключ ElevenLabs (озвучка)',
};

export interface SecretStore {
  readonly kind: 'keychain' | 'encrypted-file' | 'memory';
  /** where the values live, for the self-test report (never a value) */
  readonly where: string;
  has(name: string): boolean;
  get(name: string): string | null;
  set(name: string, value: string): void;
  delete(name: string): boolean;
  /** names of the known keys that are set */
  names(): string[];
}

const NAME = /^[a-z0-9][a-z0-9._-]{1,63}$/;
function checkName(name: string): void {
  if (!NAME.test(name)) throw new Error(`имя ключа «${name}» не подходит: латиница в нижнем регистре, цифры, точка, дефис`);
}
function checkValue(value: string): void {
  if (!value || /[\r\n\0"\\]/.test(value)) throw new Error('значение ключа пустое или содержит перевод строки, кавычку или обратную косую черту');
}

/** macOS login Keychain through the system `security` tool. Values go in through its standard input, never through
 *  the command line (which other processes can read). */
export function keychainStore(account = 'sancho'): SecretStore {
  const get = (name: string) => {
    checkName(name);
    const v = systemTool('security', ['find-generic-password', '-s', name, '-w']);
    return v === null ? null : v.replace(/\n$/, '');
  };
  return {
    kind: 'keychain',
    where: 'связка ключей macOS (login)',
    has: (name) => get(name) !== null,
    get,
    set(name, value) {
      checkName(name); checkValue(value);
      const out = systemTool('security', ['-i'], { input: `add-generic-password -U -s "${name}" -a "${account}" -w "${value}"\n` });
      if (out === null || get(name) !== value) throw new Error(`ключ ${name} не записался в связку ключей`);
    },
    delete(name) {
      checkName(name);
      return systemTool('security', ['delete-generic-password', '-s', name]) !== null;
    },
    names: () => Object.keys(KNOWN_SECRETS).filter((n) => get(n) !== null),
  };
}

/** What encrypts the values of a file store: Electron safeStorage in the shell (DPAPI on Windows, a Keychain key on
 *  macOS). Nothing here falls back to plain text: without a cipher the store refuses to write. */
export interface Cipher {
  readonly name: string;
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

/** Values encrypted one by one in a JSON file readable only by the user (mode 600 where the system has modes). */
export function encryptedFileStore(file: string, cipher: Cipher): SecretStore {
  const read = (): Record<string, string> => {
    if (!fs.existsSync(file)) return {};
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: number; items?: Record<string, string> };
    if (j.version !== 1) throw new Error(`хранилище ключей ${file}: неизвестная версия ${j.version}`);
    return j.items ?? {};
  };
  const write = (items: Record<string, string>) => {
    writeFileAtomic(file, JSON.stringify({ version: 1, cipher: cipher.name, items }, null, 1));
    if (currentOs() !== 'win') fs.chmodSync(file, 0o600);
  };
  const get = (name: string) => {
    checkName(name);
    const b = read()[name];
    if (!b) return null;
    if (!cipher.available()) throw new Error(`шифрование системы (${cipher.name}) недоступно: ключ ${name} не прочитать`);
    return cipher.decrypt(Buffer.from(b, 'base64'));
  };
  return {
    kind: 'encrypted-file',
    where: `${path.basename(file)}, шифрование ${cipher.name}`,
    has: (name) => { checkName(name); return !!read()[name]; },
    get,
    set(name, value) {
      checkName(name); checkValue(value);
      if (!cipher.available()) throw new Error(`шифрование системы (${cipher.name}) недоступно: ключ не записан`);
      write({ ...read(), [name]: cipher.encrypt(value).toString('base64') });
    },
    delete(name) {
      checkName(name);
      const items = read();
      if (!(name in items)) return false;
      delete items[name];
      write(items);
      return true;
    },
    names: () => Object.keys(read()).filter((n) => n in KNOWN_SECRETS),
  };
}

/** In-memory store for tests. */
export function memoryStore(init: Record<string, string> = {}): SecretStore {
  const m = new Map(Object.entries(init));
  return {
    kind: 'memory', where: 'память процесса',
    has: (n) => m.has(n), get: (n) => m.get(n) ?? null,
    set: (n, v) => { checkName(n); checkValue(v); m.set(n, v); },
    delete: (n) => m.delete(n), names: () => [...m.keys()],
  };
}

/** Masks every value of the store in a text before it reaches a log or a screen. */
export function redactor(store: SecretStore): (text: string) => string {
  const values = store.names().map((n) => { try { return store.get(n); } catch { return null; } }).filter((v): v is string => !!v && v.length >= 6);
  return (text) => values.reduce((t, v) => t.split(v).join('***'), text);
}
