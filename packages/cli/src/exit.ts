// A finished command leaves by itself (coordinator, 15 Nov: `sancho build` of granny-loud 1-12 wrote its journal and its
// draft and then held the run-heavy queue for minutes at 0% CPU with no child: the event loop kept two unix sockets, the
// stderr pipes of the headless Chrome the picture and the version probe started, whose crash reporter outlives Chrome
// and keeps their write ends open). After the command's last word the loop gets a few seconds to empty; if it does not,
// the command says what holds it and exits with its own code.

/** what keeps the event loop busy: the active handles (kind, file descriptor, address) and the other resources */
export function holders(): string {
  const out: string[] = [];
  const handles = ((process as unknown as { _getActiveHandles?: () => unknown[] })._getActiveHandles?.() ?? []) as Record<string, unknown>[];
  for (const h of handles) {
    if ((h as unknown) === process.stdout || (h as unknown) === process.stderr || (h as unknown) === process.stdin) continue;
    const kind = (h?.constructor as { name?: string } | undefined)?.name ?? typeof h;
    const inner = h?._handle as { fd?: number; constructor?: { name?: string } } | undefined;
    const fd = typeof inner?.fd === 'number' && inner.fd >= 0 ? ` fd ${inner.fd}` : '';
    const wrap = inner?.constructor?.name ? ` ${inner.constructor.name}` : '';
    const addr = typeof h.remoteAddress === 'string' ? ` ${h.remoteAddress}:${h.remotePort}` : typeof h.localPort === 'number' ? ` порт ${h.localPort}` : '';
    const pid = typeof h.pid === 'number' ? ` pid ${h.pid}` : '';
    out.push(`${kind}${wrap}${fd}${addr}${pid}`);
  }
  const rest = process.getActiveResourcesInfo().filter((k) => k !== 'Timeout' && k !== 'TTYWrap');
  if (!out.length && rest.length) out.push(...rest);
  return out.length ? out.join(', ') : 'ничего не видно';
}

/** let the loop empty after the command, else name what holds it and exit with the command's code (the timer itself
 *  never keeps the process: unref) */
export function exitWhenDone(o: { graceMs?: number; log?: (s: string) => void } = {}): void {
  const t = setTimeout(() => {
    (o.log ?? ((s: string) => console.error(s)))(`команда закончила работу, но процесс держат: ${holders()}; выхожу`);
    process.exit(process.exitCode ?? 0);
  }, o.graceMs ?? 5000);
  t.unref();
}
