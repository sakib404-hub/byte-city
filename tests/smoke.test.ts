import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import app from '../src/app.js';

function requestJson(
  port: number,
  method: 'GET' | 'POST',
  path: string,
  rawBody?: string
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers:
          rawBody !== undefined
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(rawBody),
              }
            : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) });
        });
      }
    );
    req.on('error', reject);
    if (rawBody !== undefined) {
      req.write(rawBody);
    }
    req.end();
  });
}

test('GET /health returns 200 ok and POST /decide validates basic errors', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');

  try {
    const health = await requestJson(address.port, 'GET', '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { status: 'ok' });

    const root = await requestJson(address.port, 'GET', '/');
    assert.equal(root.status, 200);

    const missing = await requestJson(address.port, 'GET', '/nonexistent');
    assert.equal(missing.status, 404);

    const badJson = await requestJson(address.port, 'POST', '/decide', '{not valid');
    assert.equal(badJson.status, 400);
    assert.deepEqual(badJson.body, { error: 'MALFORMED_JSON' });

    const unknownSession = await requestJson(
      address.port,
      'POST',
      '/decide',
      JSON.stringify({
        session_id: 'S-UNKNOWN',
        seq: 2,
        type: 'SESSION_END',
        ts: '2026-12-10T22:35:00+06:00',
        received_at: '2026-12-10T22:35:00+06:00',
      })
    );
    assert.equal(unknownSession.status, 400);
    assert.deepEqual(unknownSession.body, { error: 'UNKNOWN_SESSION' });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});
