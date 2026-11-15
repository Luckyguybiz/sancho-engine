// The requests of the «Голос» screen, /api/app/voice/<route>: each calls the operation of the voice step in
// @sancho/media (the command line and an agent call the same ones); nothing is decided here. The sound goes to the
// page by byte ranges and only from the episode's own voice folder.
import path from 'node:path';
import { keychainStore, currentOs } from '@sancho/platform';
import { voiceState, voiceRecord, voiceRetake, voicePaceInThread, voiceCheckInThread, voiceApprove, voiceJournal, VOICE_DIR, type KeyStore, type VoiceProvider } from '@sancho/media';
import type { StudioContext } from '../api.ts';
import { json, fail, body } from '../api.ts';
import { fileResponse, insideFile } from '../files.ts';
import { episodeDirOf } from '../videos.ts';

/** the key store: the shell's (ctx.secret, both systems), else the login Keychain on the Mac, else none */
function keys(ctx: StudioContext): KeyStore | null {
  const secret = (ctx as StudioContext & { secret?: (name: string) => Promise<string | null> }).secret;
  if (secret) return { get: (name) => secret(name) };
  if (currentOs() !== 'mac') return null;
  const store = keychainStore();
  return { get: async (name) => store.get(name) };
}

let provider: VoiceProvider | undefined;
/** a voice provider instead of the service (tests) */
export function setVoiceProvider(p: VoiceProvider | undefined): void { provider = p; }

// one operation of the voice step at a time per episode: a second click, window or agent gets a plain answer
const running = new Map<string, string>();
async function once<T>(dir: string, name: string, run: () => Promise<T> | T): Promise<T> {
  const now = running.get(dir);
  if (now) throw Object.assign(new Error(`уже идёт: ${now}. Дождись конца.`), { status: 409 });
  running.set(dir, name);
  try { return await run(); } finally { running.delete(dir); }
}

export async function handle(req: Request, route: string, ctx: StudioContext): Promise<Response> {
  const ws = ctx.workspace();
  if (!ws) return fail(409, 'сначала выбери рабочую папку');
  const q = new URL(req.url).searchParams, get = req.method === 'GET', post = req.method === 'POST';
  const b = post ? await body<{ id?: string; block?: string; by?: string }>(req) : {};
  const id = (get ? q.get('id') : b.id) ?? '';
  const ep = id ? episodeDirOf(ws, id) : null;
  if (!ep || !ep.script) return fail(404, id ? `нет ролика со сценарием: ${id}` : 'ролик не выбран');
  const dir = ep.dir, k = keys(ctx);
  try {
    if (route === 'state' && get) {
      const s = await voiceState(dir, k ? { keys: k } : {});
      return json(200, { ...s, running: running.get(dir) ?? null, journal: voiceJournal(dir).slice(-8).reverse() });
    }
    if (route === 'sound' && get) {
      const f = insideFile(dir, path.join(VOICE_DIR, 'paced', 'voice-paced.wav'));
      return f ? fileResponse(req, f) : fail(404, 'дорожки ещё нет: сначала «выровнять темп»');
    }
    if (!post) return fail(404, `нет такого запроса: ${route}`);
    // the window signs as the app's operations do (desktop: no name of the operator in the shell yet)
    const by = (b.by ?? '').trim() || 'человек';
    const voice = () => { if (!provider && !k) throw new Error('ключа ElevenLabs нет в хранилище программы: добавь его на экране «Система»'); return provider ? { provider } : { keys: k! }; };
    if (route === 'record') return json(200, await once(dir, 'записать', () => voiceRecord(dir, { ...voice(), by })));
    if (route === 'retake') { if (!b.block) return fail(400, 'не назван блок'); return json(200, await once(dir, `повторить блок ${b.block}`, () => voiceRetake(dir, [b.block!], { ...voice(), by }))); }
    if (route === 'pace') return json(200, await once(dir, 'выровнять темп', () => voicePaceInThread(dir, { by })));
    if (route === 'check') return json(200, await once(dir, 'сверить слова', () => voiceCheckInThread(dir, { by })));
    if (route === 'approve') return json(200, await once(dir, 'утвердить', () => voiceApprove(dir, { by })));
    return fail(404, `нет такого запроса: ${route}`);
  } catch (e) {
    const status = (e as { status?: number }).status;
    return fail(status ?? 409, (e as Error).message);
  }
}
