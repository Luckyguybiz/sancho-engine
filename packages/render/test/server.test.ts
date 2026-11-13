import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { startServer } from '../src/node/server.ts';

function req(port: number, opts: { path: string; method?: string; host?: string; origin?: string; token?: string; body?: Buffer }): Promise<number> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: opts.path, method: opts.method ?? 'GET',
      headers: { host: opts.host ?? `127.0.0.1:${port}`, ...(opts.origin ? { origin: opts.origin } : {}), ...(opts.token ? { 'x-sancho-token': opts.token } : {}) } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    r.on('error', reject);
    r.end(opts.body);
  });
}

test('page server: only its own host and origin, token on frames, no paths outside the mounts', async () => {
  const s = await startServer({ library: import.meta.dirname });
  let got = 0;
  s.onFrame(() => { got++; });
  try {
    assert.equal(await req(s.port, { path: '/' }), 200);
    assert.equal(await req(s.port, { path: '/', host: 'evil.example:80' }), 403, 'DNS rebinding');
    assert.equal(await req(s.port, { path: '/', origin: 'http://evil.example' }), 403, 'cross-origin');
    assert.equal(await req(s.port, { path: '/frame/a?w=1&h=1', method: 'POST', body: Buffer.alloc(4) }), 403, 'no token');
    assert.equal(await req(s.port, { path: '/frame/a?w=1&h=1', method: 'POST', token: s.token, body: Buffer.alloc(4) }), 204);
    assert.equal(got, 1);
    assert.equal(await req(s.port, { path: '/lib/..%2f..%2fpackage.json' }), 404, 'traversal');
    assert.equal(await req(s.port, { path: '/lib/%5c..%5cpackage.json' }), 404, 'backslash');
  } finally {
    await s.close();
  }
});
