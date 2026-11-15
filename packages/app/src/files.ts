// A file of the working folder for the page: a video with byte ranges (the player seeks by them), nothing outside the
// folders it is allowed to read. Fetch API in and out, so it runs in the shell's scheme handler and in plain Node.

import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

const TYPES: Record<string, string> = { '.mp4': 'video/mp4', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json' };

/** the real path of rel under root, or null when it leaves root (.., an absolute path, a link out) or is not a file */
export function insideFile(root: string, rel: string): string | null {
  if (!rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) return null;
  const f = path.join(root, rel);
  try {
    const real = fs.realpathSync(f), base = fs.realpathSync(root);
    return real.startsWith(base + path.sep) && fs.statSync(real).isFile() ? real : null;
  } catch { return null; }
}

/** the whole file, or the bytes a Range header asks for (206); 416 for a range outside the file */
export function fileResponse(req: Request, file: string): Response {
  const size = fs.statSync(file).size;
  const headers: Record<string, string> = { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
  const range = req.headers.get('range');
  const body = (start: number, end: number) => (req.method === 'HEAD' || end < start ? null : (Readable.toWeb(fs.createReadStream(file, { start, end })) as unknown as ReadableStream));
  if (!range) return new Response(body(0, size - 1), { status: 200, headers: { ...headers, 'content-length': String(size) } });
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  let start = 0, end = size - 1;
  if (!m || (m[1] === '' && m[2] === '')) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
  if (m[1] === '') start = Math.max(0, size - Number(m[2])); // the last N bytes
  else { start = Number(m[1]); if (m[2] !== '') end = Math.min(end, Number(m[2])); }
  if (start > end || start >= size) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
  return new Response(body(start, end), { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) } });
}
