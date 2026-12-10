import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

interface Night0Delivery {
  wave: string;
  event: Record<string, unknown>;
  status: number;
  body: {
    decision: string;
    reason_codes: string[];
    matched_rules: string[];
    actions: Array<{ type: string; account_id: string }>;
    balance_after?: number;
    facts?: Record<string, unknown>;
  };
}

async function postJson(url: string, body: unknown): Promise<{ status: number; json: unknown; ms: number }> {
  const start = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    json: text ? JSON.parse(text) : null,
    ms: Date.now() - start,
  };
}

async function main(): Promise<void> {
  const rawBaseUrl = process.argv[2] || process.env.NIGHT_WATCH_URL;
  if (!rawBaseUrl) {
    console.error('Usage: npm run verify:remote -- https://your-deployed-service.example.com');
    process.exit(1);
  }
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  const sessionSuffix = `VERIFY-${Date.now()}`;

  console.log(`1. Probing GET ${baseUrl}/health ...`);
  const healthStart = Date.now();
  const healthRes = await fetch(`${baseUrl}/health`);
  const healthBody = await healthRes.json();
  const healthMs = Date.now() - healthStart;
  assert.equal(healthRes.status, 200, `Expected 200 from /health, got ${healthRes.status}`);
  assert.deepEqual(healthBody, { status: 'ok' });
  console.log(`   OK (200 {"status":"ok"} in ${healthMs} ms)`);

  const night0Path = path.resolve(process.cwd(), 'Night_Watch_Night_0.json');
  const night0 = JSON.parse(fs.readFileSync(night0Path, 'utf8')) as {
    deliveries: Night0Delivery[];
  };

  console.log(`2. Replaying Night_Watch_Night_0.json against ${baseUrl}/decide (session=${sessionSuffix}) ...`);
  let idx = 0;
  while (idx < night0.deliveries.length) {
    const d = night0.deliveries[idx];

    if (d.wave === 'ooo') {
      const waveGroup: Night0Delivery[] = [];
      while (idx < night0.deliveries.length && night0.deliveries[idx].wave === 'ooo') {
        waveGroup.push(night0.deliveries[idx]);
        idx += 1;
      }

      const results = await Promise.all(
        waveGroup.map(
          (wd, offset) =>
            new Promise<{ status: number; json: unknown; ms: number }>((resolve, reject) => {
              setTimeout(() => {
                const cloned = { ...wd.event, session_id: sessionSuffix };
                postJson(`${baseUrl}/decide`, cloned).then(resolve, reject);
              }, offset * 30);
            })
        )
      );

      for (let j = 0; j < waveGroup.length; j += 1) {
        const expected = waveGroup[j];
        const actual = results[j];
        assert.equal(actual.status, expected.status);
        assert.ok(actual.ms < 8000, `Request exceeded 8s SLA (${actual.ms} ms)`);
        assert.deepEqual(actual.json, expected.body);
        console.log(`   seq ${String(expected.event.seq)} (ooo) -> ${actual.status} (${actual.ms} ms)`);
      }
      continue;
    }

    const cloned = { ...d.event, session_id: sessionSuffix };
    const res = await postJson(`${baseUrl}/decide`, cloned);
    assert.equal(res.status, d.status);
    assert.ok(res.ms < 8000, `Request exceeded 8s SLA (${res.ms} ms)`);

    const actualBody = res.json as Night0Delivery['body'];
    assert.equal(actualBody.decision, d.body.decision);
    assert.deepEqual(actualBody.reason_codes, d.body.reason_codes);
    assert.deepEqual(actualBody.matched_rules, d.body.matched_rules);
    assert.deepEqual(actualBody.actions, d.body.actions);
    if (d.body.balance_after !== undefined) {
      assert.equal(actualBody.balance_after, d.body.balance_after);
    }
    if (d.body.facts !== undefined) {
      assert.deepEqual(actualBody.facts, d.body.facts);
    }
    console.log(`   seq ${String(d.event.seq)} (${String(d.event.type)}) -> ${res.status} ${actualBody.decision} (${res.ms} ms)`);
    idx += 1;
  }

  console.log('ALL REMOTE CHECKS PASSED!');
}

main().catch((err) => {
  console.error('Remote verification failed:', err);
  process.exit(1);
});
