import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import app from '../src/app.js';
import { DecideResponse } from '../src/types/events.js';

interface HttpResult {
  status: number;
  body: unknown;
  elapsedMs: number;
}

function sendHttp(
  port: number,
  method: 'GET' | 'POST',
  route: string,
  payload?: unknown,
  rawString?: string
): Promise<HttpResult> {
  const start = Date.now();
  const bodyStr =
    rawString !== undefined
      ? rawString
      : payload !== undefined
        ? JSON.stringify(payload)
        : undefined;

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: route,
        method,
        headers:
          bodyStr !== undefined
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(bodyStr),
              }
            : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode ?? 0,
            body: text ? JSON.parse(text) : null,
            elapsedMs: Date.now() - start,
          });
        });
      }
    );
    req.on('error', reject);
    if (bodyStr !== undefined) {
      req.write(bodyStr);
    }
    req.end();
  });
}

test('HTTP E2E: Night_Watch_Night_0.json, 5-session 30-req rush hour stress, and HTTP error edge cases', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const port = address.port;

  try {
    // 1. Health probe
    const health = await sendHttp(port, 'GET', '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { status: 'ok' });

    // 2. Malformed JSON edge cases over HTTP vs empty JSON object {} (MISSING_FIELD)
    for (const bad of ['', '{broken', '[]', '123', 'null']) {
      const res = await sendHttp(port, 'POST', '/decide', undefined, bad);
      assert.equal(res.status, 400);
      assert.deepEqual(res.body, { error: 'MALFORMED_JSON' });
    }
    const emptyObjRes = await sendHttp(port, 'POST', '/decide', {});
    assert.equal(emptyObjRes.status, 400);
    assert.deepEqual(emptyObjRes.body, { error: 'MISSING_FIELD' });

    // 3. Full Night_Watch_Night_0.json replay over real HTTP POST /decide
    const night0Path = path.resolve(process.cwd(), 'Night_Watch_Night_0.json');
    const night0 = JSON.parse(fs.readFileSync(night0Path, 'utf8')) as {
      deliveries: Array<{ wave: string; event: Record<string, unknown>; status: number; body: DecideResponse }>;
    };

    let idx = 0;
    while (idx < night0.deliveries.length) {
      const d = night0.deliveries[idx];
      if (d.wave === 'ooo') {
        const waveGroup: typeof night0.deliveries = [];
        while (idx < night0.deliveries.length && night0.deliveries[idx].wave === 'ooo') {
          waveGroup.push(night0.deliveries[idx]);
          idx += 1;
        }
        const waveRes = await Promise.all(
          waveGroup.map(
            (wd, offset) =>
              new Promise<HttpResult>((resolve, reject) => {
                setTimeout(() => {
                  sendHttp(port, 'POST', '/decide', wd.event).then(resolve, reject);
                }, offset * 25);
              })
          )
        );
        for (let j = 0; j < waveGroup.length; j += 1) {
          assert.equal(waveRes[j].status, waveGroup[j].status);
          assert.deepEqual(waveRes[j].body, waveGroup[j].body);
          assert.ok(waveRes[j].elapsedMs < 8000);
        }
        continue;
      }

      const res = await sendHttp(port, 'POST', '/decide', d.event);
      assert.equal(res.status, d.status);
      assert.ok(res.elapsedMs < 8000);
      const actual = res.body as DecideResponse;
      assert.equal(actual.decision, d.body.decision);
      assert.deepEqual(actual.reason_codes, d.body.reason_codes);
      assert.deepEqual(actual.matched_rules, d.body.matched_rules);
      assert.deepEqual(actual.actions, d.body.actions);
      if (d.body.balance_after !== undefined) {
        assert.equal(actual.balance_after, d.body.balance_after);
      }
      if (d.body.facts !== undefined) {
        assert.deepEqual(actual.facts, d.body.facts);
      }
      idx += 1;
    }

    // 4. Multi-session isolation + 30-request rush hour stress test across 5 parallel nights
    const sessionCount = 5;
    const rushSize = 30;

    await Promise.all(
      Array.from({ length: sessionCount }, async (_, sIdx) => {
        const sid = `S-STRESS-${sIdx}`;
        const accId = `A-${sIdx}`;
        const cust = {
          id: `C-${sIdx}`,
          segment: 'SALARIED',
          age_band: '26-35',
          account_age_days: 300,
          last_active_days: 1,
          avg_monthly_out: 20000,
          home_geo: 'Dhaka',
        };

        // Start session with 100,000 Taka and a rule that holds >= 6000
        const startRes = await sendHttp(port, 'POST', '/decide', {
          session_id: sid,
          seq: 1,
          type: 'SESSION_START',
          ts: '2026-12-10T22:00:00+06:00',
          received_at: '2026-12-10T22:00:00+06:00',
          config: {
            night_start: '2026-12-10T22:00:00+06:00',
            night_end: '2026-12-11T04:00:00+06:00',
            hold_capacity_per_hour: 2,
            gap_timeout_ms: 150,
            accounts: [{ account_id: accId, customer_id: `C-${sIdx}`, balance: 50000 }],
            rules: {
              version: 'R-S1',
              default: { decision: 'APPROVE', reason: 'NONE' },
              rules: [
                {
                  id: 'R-AMT-HOLD',
                  priority: 10,
                  enabled: true,
                  text: 'If the amount is 6000 Taka or more, hold it for the analysts as an account takeover, and don\'t check any further rules.',
                },
              ],
            },
          },
        });
        assert.equal(startRes.status, 200);

        // Fire 30 concurrent 4000-Taka bill pays (scrambled delivery) -> 12 APPROVE (48000), 18 INSUFFICIENT_FUNDS
        const indices = Array.from({ length: rushSize }, (_, i) => i + 2);
        const scrambled = [...indices.filter((n) => n % 2 === 1), ...indices.filter((n) => n % 2 === 0)];

        const rushResponses = await Promise.all(
          scrambled.map((seq) =>
            sendHttp(port, 'POST', '/decide', {
              session_id: sid,
              seq,
              type: 'BILL_PAY',
              ts: `2026-12-10T22:05:${String(seq).padStart(2, '0')}+06:00`,
              received_at: `2026-12-10T22:05:${String(seq).padStart(2, '0')}+06:00`,
              customer: cust,
              account_id: accId,
              amount: 4000,
              biller_category: 'UTILITY',
            })
          )
        );

        let approved = 0;
        let insufficient = 0;
        for (const r of rushResponses) {
          assert.equal(r.status, 200);
          assert.ok(r.elapsedMs < 8000);
          const body = r.body as DecideResponse;
          if (body.decision === 'APPROVE') approved += 1;
          else if (body.reason_codes[0] === 'INSUFFICIENT_FUNDS') insufficient += 1;
        }
        assert.equal(approved, 12);
        assert.equal(insufficient, 18);

        // Verify UNKNOWN_ACCOUNT on INTERNAL transfer
        const badInternal = await sendHttp(port, 'POST', '/decide', {
          session_id: sid,
          seq: 32,
          type: 'TRANSFER',
          ts: '2026-12-10T22:10:00+06:00',
          received_at: '2026-12-10T22:10:00+06:00',
          customer: cust,
          account_id: accId,
          amount: 1000,
          rail: 'INTERNAL',
          device_id: 'D-1',
          geo: 'Dhaka',
          counterparty: { account_id: 'A-MISSING', bank: 'ByteCity', name: 'Ghost', first_seen: null },
        });
        assert.equal(badInternal.status, 400);
        assert.deepEqual(badInternal.body, { error: 'UNKNOWN_ACCOUNT' });

        // Test in-flight OOO duplicate & PAYLOAD_MISMATCH while seq 32 is missing
        const seq33Payload = {
          session_id: sid,
          seq: 33,
          type: 'SESSION_END',
          ts: '2026-12-10T22:15:00+06:00',
          received_at: '2026-12-10T22:15:00+06:00',
        };
        const p33a = sendHttp(port, 'POST', '/decide', seq33Payload);
        await new Promise((r) => setTimeout(r, 20));
        const p33b = sendHttp(port, 'POST', '/decide', seq33Payload);
        const p33Conflict = sendHttp(port, 'POST', '/decide', {
          ...seq33Payload,
          ts: '2026-12-10T22:16:00+06:00',
        });

        const [res33a, res33b, res33Conflict] = await Promise.all([p33a, p33b, p33Conflict]);
        assert.equal(res33a.status, 200);
        assert.equal(res33b.status, 200);
        assert.deepEqual(res33a.body, res33b.body);
        assert.equal(res33Conflict.status, 409);
        assert.deepEqual(res33Conflict.body, { error: 'PAYLOAD_MISMATCH' });
      })
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});
