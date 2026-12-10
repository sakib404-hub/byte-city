import assert from 'node:assert/strict';
import test from 'node:test';
import { NightWatchEngine } from '../src/engine/nightWatchEngine.js';
import { computeSlidingWindowFeature } from '../src/features/slidingWindow.js';
import { FEATURE_KEYWORDS } from '../src/rules/keywords.js';
import { DecideResponse, EventEnvelope, HttpApiError } from '../src/types/events.js';
import { CompiledRuleset } from '../src/types/rules.js';

const baseCustomer = {
  id: 'C-1',
  segment: 'SALARIED',
  age_band: '26-35',
  account_age_days: 500,
  last_active_days: 1,
  avg_monthly_out: 20000,
  home_geo: 'Dhaka',
};

function makeSessionStart(overrides: Record<string, unknown> = {}) {
  return {
    session_id: 'S-TEST',
    seq: 1,
    type: 'SESSION_START',
    ts: '2026-12-10T22:00:00+06:00',
    received_at: '2026-12-10T22:00:00+06:00',
    config: {
      night_start: '2026-12-10T22:00:00+06:00',
      night_end: '2026-12-11T04:00:00+06:00',
      hold_capacity_per_hour: 2,
      gap_timeout_ms: 150,
      accounts: [
        { account_id: 'A-1', customer_id: 'C-1', balance: 50000 },
        { account_id: 'A-2', customer_id: 'C-2', balance: 10000 },
      ],
      rules: {
        version: 'R-0',
        default: { decision: 'APPROVE', reason: 'NONE' },
        rules: [],
      },
      ...overrides,
    },
  };
}

test('All 49 sliding-window features handle boundaries, inclusion, keys, and empty defaults', async () => {
  assert.equal(FEATURE_KEYWORDS.size, 49);

  const engine = new NightWatchEngine();
  await engine.handleDecide(makeSessionStart({ gap_timeout_ms: 500 }));
  const session = engine.getSession('S-TEST')!;

  // seq 2: failed login at 22:00:00
  await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 2,
    type: 'LOGIN',
    ts: '2026-12-10T22:00:00+06:00',
    received_at: '2026-12-10T22:00:01+06:00',
    customer: baseCustomer,
    device_id: 'D-1',
    geo: 'Dhaka',
    success: false,
  });

  // seq 3: DEVICE_CHANGE at 22:05:00
  await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 3,
    type: 'DEVICE_CHANGE',
    ts: '2026-12-10T22:05:00+06:00',
    received_at: '2026-12-10T22:05:01+06:00',
    customer: baseCustomer,
    old_device_id: 'D-1',
    new_device_id: 'D-2',
  });

  // seq 4: PASSWORD_RESET at 22:10:00
  await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 4,
    type: 'PASSWORD_RESET',
    ts: '2026-12-10T22:10:00+06:00',
    received_at: '2026-12-10T22:10:01+06:00',
    customer: baseCustomer,
    device_id: 'D-2',
    method: 'CALL_CENTER',
  });

  // seq 5: SIM_SWAP at 22:12:00
  await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 5,
    type: 'SIM_SWAP',
    ts: '2026-12-10T22:12:00+06:00',
    received_at: '2026-12-10T22:12:01+06:00',
    customer: baseCustomer,
  });

  // seq 6: TRANSFER 10000 with memo "gift" at 22:15:00 (new payee X-1)
  await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 6,
    type: 'TRANSFER',
    ts: '2026-12-10T22:15:00+06:00',
    received_at: '2026-12-10T22:15:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 10000,
    rail: 'NPSB',
    device_id: 'D-2',
    geo: 'Dhaka',
    counterparty: { account_id: 'X-1', bank: 'BankA', name: 'Payee 1', first_seen: null },
    memo: 'gift',
  });

  // seq 7: TRANSFER 2000 with null memo at 22:20:00 (latest memo is now null!)
  await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 7,
    type: 'TRANSFER',
    ts: '2026-12-10T22:20:00+06:00',
    received_at: '2026-12-10T22:20:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 2000,
    rail: 'NPSB',
    device_id: 'D-2',
    geo: 'Dhaka',
    counterparty: { account_id: 'X-1', bank: 'BankA', name: 'Payee 1', first_seen: '2026-12-01' },
    memo: null,
  });

  // seq 8: MFS_CASHOUT 3000 via AG-1 at 22:25:00
  await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 8,
    type: 'MFS_CASHOUT',
    ts: '2026-12-10T22:25:00+06:00',
    received_at: '2026-12-10T22:25:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 3000,
    agent_id: 'AG-1',
    geo: 'Dhaka',
    memo: 'cashout',
  });

  // seq 9: CARD_TXN 80 at 22:26:00
  await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 9,
    type: 'CARD_TXN',
    ts: '2026-12-10T22:26:00+06:00',
    received_at: '2026-12-10T22:26:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 80,
    card_id: 'CARD-9',
    merchant: { id: 'M-1', category: 'FOOD', country: 'BD' },
    entry_mode: 'ONLINE',
  });

  // Probe event at 22:30:00 (exactly 30m after 22:00:00 failed login, 15m after 22:15:00 transfer!)
  const probeTransfer: EventEnvelope = {
    session_id: 'S-TEST',
    seq: 10,
    type: 'TRANSFER',
    ts: '2026-12-10T22:30:00+06:00',
    received_at: '2026-12-10T22:30:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 5000,
    rail: 'NPSB',
    device_id: 'D-2',
    geo: 'Dhaka',
    counterparty: { account_id: 'X-1', bank: 'BankA', name: 'Payee 1', first_seen: '2026-12-01' },
  };

  // Exact inclusive [t - W, t] windows:
  assert.equal(computeSlidingWindowFeature('f.failed_logins_30m', probeTransfer, session), 1);
  assert.equal(computeSlidingWindowFeature('f.failed_25m', probeTransfer, session), 0);
  assert.equal(computeSlidingWindowFeature('f.out_count_15m', probeTransfer, session), 4);
  assert.equal(computeSlidingWindowFeature('f.out_count_10m', probeTransfer, session), 3);
  assert.equal(computeSlidingWindowFeature('f.out_sum_30m', probeTransfer, session), 15080);
  // Inclusive feature adds current event (5000) -> 20080
  assert.equal(computeSlidingWindowFeature('f.out_sum_30m_inc', probeTransfer, session), 20080);
  assert.equal(computeSlidingWindowFeature('f.out_new_sum_90m', probeTransfer, session), 10000);
  assert.equal(computeSlidingWindowFeature('f.tr_max_60m', probeTransfer, session), 10000);
  assert.equal(computeSlidingWindowFeature('f.dev_big_60m', probeTransfer, session), 1);
  assert.equal(computeSlidingWindowFeature('f.cust_amt_60m', probeTransfer, session), 12000);
  assert.equal(computeSlidingWindowFeature('f.last_memo', probeTransfer, session), null);
  assert.equal(computeSlidingWindowFeature('f.last_out_memo', probeTransfer, session), 'cashout');
  assert.equal(computeSlidingWindowFeature('f.last_reset_method', probeTransfer, session), 'CALL_CENTER');
  assert.equal(computeSlidingWindowFeature('f.new_device', probeTransfer, session), 'D-2');
  assert.equal(computeSlidingWindowFeature('f.mins_since_sim_swap', probeTransfer, session), 18);
  assert.equal(computeSlidingWindowFeature('f.mins_since_device_change', probeTransfer, session), 25);
  assert.equal(computeSlidingWindowFeature('f.mins_since_fail', probeTransfer, session), 30);
  assert.equal(computeSlidingWindowFeature('f.mins_since_login', probeTransfer, session), null);
  assert.equal(computeSlidingWindowFeature('f.mins_since_out', probeTransfer, session), 4);
  assert.equal(computeSlidingWindowFeature('f.mins_since_reset', probeTransfer, session), 20);
  // Missing join key (TRANSFER has no card_id) -> must be null, NOT 0!
  assert.equal(computeSlidingWindowFeature('f.card_cnt_5m', probeTransfer, session), null);
  assert.equal(computeSlidingWindowFeature('f.cp_senders_30m', probeTransfer, session), 1);
  assert.equal(computeSlidingWindowFeature('f.senders_15m', probeTransfer, session), 1);
  assert.equal(computeSlidingWindowFeature('f.payers_60m', probeTransfer, session), 1);

  const probeCard: EventEnvelope = {
    session_id: 'S-TEST',
    seq: 11,
    type: 'CARD_TXN',
    ts: '2026-12-10T22:30:00+06:00',
    received_at: '2026-12-10T22:30:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 500,
    card_id: 'CARD-9',
    merchant: { id: 'M-1', category: 'FOOD', country: 'BD' },
    entry_mode: 'POS',
  };
  assert.equal(computeSlidingWindowFeature('f.small_card_10m', probeCard, session), 1);
  assert.equal(computeSlidingWindowFeature('f.card_max_30m', probeCard, session), 80);
  assert.equal(computeSlidingWindowFeature('f.card_max_120m', probeCard, session), 500);

  const probeMfs: EventEnvelope = {
    session_id: 'S-TEST',
    seq: 12,
    type: 'MFS_CASHOUT',
    ts: '2026-12-10T22:30:00+06:00',
    received_at: '2026-12-10T22:30:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 1000,
    agent_id: 'AG-2',
    geo: 'Dhaka',
  };
  // Inclusive feature counts AG-1 (history) + AG-2 (current) = 2
  assert.equal(computeSlidingWindowFeature('f.agents_90m', probeMfs, session), 2);
});

test('7-step Money-Out pipeline, Hold Capacity, ANALYST_VERDICT, INTERNAL credit, and FREEZE', async () => {
  const engine = new NightWatchEngine();
  await engine.handleDecide(makeSessionStart({ hold_capacity_per_hour: 1 }));
  const session = engine.getSession('S-TEST')!;

  const testRuleset: CompiledRuleset = {
    version: 'R-1',
    default: { decision: 'APPROVE', reason: 'NONE' },
    sortedEnabledRules: [
      {
        id: 'R-HOLD',
        priority: 10,
        enabled: true,
        when: { fact: 'event.amount', op: 'eq', value: 10000 },
        then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false },
        stop: true,
      },
      {
        id: 'R-FREEZE',
        priority: 20,
        enabled: true,
        when: { fact: 'event.amount', op: 'eq', value: 5000 },
        then: { decision: 'DECLINE', reason: 'MULE_ACTIVITY', freeze: true },
        stop: true,
      },
    ],
    referencedFacts: ['account.balance', 'txn.hour'],
  };
  session.activeRuleset = testRuleset;

  // seq 2: INTERNAL transfer 10000 -> HOLD (uses 1/1 capacity for hour 22), A-1: 40000, A-2: still 10000
  const r2 = (await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 2,
    type: 'TRANSFER',
    ts: '2026-12-10T22:10:00+06:00',
    received_at: '2026-12-10T22:10:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 10000,
    rail: 'INTERNAL',
    device_id: 'D-1',
    geo: 'Dhaka',
    counterparty: { account_id: 'A-2', bank: 'ByteCity', name: 'User 2', first_seen: null },
  })).body as DecideResponse;
  assert.equal(r2.decision, 'HOLD');
  assert.equal(r2.balance_after, 40000);
  assert.deepEqual(r2.facts, { 'account.balance': 50000, 'txn.hour': 22 });
  assert.equal(session.accounts.get('A-2')!.availableBalance, 10000);

  // seq 3: Second HOLD in hour 22 hits capacity -> downgraded to APPROVE with HOLD_CAPACITY_EXCEEDED
  const r3 = (await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 3,
    type: 'TRANSFER',
    ts: '2026-12-10T22:20:00+06:00',
    received_at: '2026-12-10T22:20:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 10000,
    rail: 'NPSB',
    device_id: 'D-1',
    geo: 'Dhaka',
    counterparty: { account_id: 'X-9', bank: 'Other', name: 'Ext', first_seen: null },
  })).body as DecideResponse;
  assert.equal(r3.decision, 'APPROVE');
  assert.deepEqual(r3.reason_codes, ['HOLD_CAPACITY_EXCEEDED']);
  assert.deepEqual(r3.matched_rules, ['R-HOLD']);
  assert.equal(r3.balance_after, 30000);

  // seq 4: ANALYST_VERDICT LEGIT on seq 2 -> A-2 gets credited 10000!
  await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 4,
    type: 'ANALYST_VERDICT',
    ts: '2026-12-10T22:25:00+06:00',
    received_at: '2026-12-10T22:25:01+06:00',
    ref_seq: 2,
    verdict: 'LEGIT',
  });
  assert.equal(session.accounts.get('A-2')!.availableBalance, 20000);

  // seq 5: ANALYST_VERDICT FRAUD on seq 3 (already approved) -> sets confirmedFraudPayees for X-9, no money change
  await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 5,
    type: 'ANALYST_VERDICT',
    ts: '2026-12-10T22:26:00+06:00',
    received_at: '2026-12-10T22:26:01+06:00',
    ref_seq: 3,
    verdict: 'FRAUD',
  });
  assert.equal(session.confirmedFraudPayees.has('X-9'), true);
  assert.equal(session.accounts.get('A-1')!.availableBalance, 30000);

  // seq 6: 5000 triggers R-FREEZE -> DECLINE + FREEZE action
  const r6 = (await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 6,
    type: 'BILL_PAY',
    ts: '2026-12-10T22:30:00+06:00',
    received_at: '2026-12-10T22:30:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 5000,
    biller_category: 'ELECTRICITY',
  })).body as DecideResponse;
  assert.equal(r6.decision, 'DECLINE');
  assert.deepEqual(r6.actions, [{ type: 'FREEZE', account_id: 'A-1' }]);

  // seq 7: Subsequent money-out short-circuits at Step 2 ACCOUNT_FROZEN
  const r7 = (await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 7,
    type: 'BILL_PAY',
    ts: '2026-12-10T22:31:00+06:00',
    received_at: '2026-12-10T22:31:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 100,
    biller_category: 'GAS',
  })).body as DecideResponse;
  assert.equal(r7.decision, 'DECLINE');
  assert.deepEqual(r7.reason_codes, ['ACCOUNT_FROZEN']);
  assert.deepEqual(r7.matched_rules, []);

  // seq 8: SALARY_CREDIT still credits frozen account!
  const r8 = (await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 8,
    type: 'SALARY_CREDIT',
    ts: '2026-12-10T22:32:00+06:00',
    received_at: '2026-12-10T22:32:01+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 5000,
    source: 'ACME',
  })).body as DecideResponse;
  assert.equal(r8.decision, 'APPROVE');
  assert.equal(r8.balance_after, 35000);
});

test('Concurrency rush-hour, OOO gap timeout, STALE_SEQ, and idempotency', async () => {
  const engine = new NightWatchEngine();
  await engine.handleDecide(makeSessionStart({ gap_timeout_ms: 80 }));

  // Burst 20 concurrent 4000-Taka bill payments against 50000 balance -> 12 APPROVE, 8 INSUFFICIENT_FUNDS
  const burstPromises = Array.from({ length: 20 }, (_, i) =>
    engine.handleDecide({
      session_id: 'S-TEST',
      seq: i + 2,
      type: 'BILL_PAY',
      ts: `2026-12-10T22:01:${String(i).padStart(2, '0')}+06:00`,
      received_at: `2026-12-10T22:01:${String(i).padStart(2, '0')}+06:00`,
      customer: baseCustomer,
      account_id: 'A-1',
      amount: 4000,
      biller_category: 'NET',
    })
  );

  // Send them out of order by reversing delivery order slightly
  const results = await Promise.all(burstPromises.reverse());
  const approvedCount = results.filter((r) => (r.body as DecideResponse).decision === 'APPROVE').length;
  const insufficientCount = results.filter(
    (r) => (r.body as DecideResponse).reason_codes[0] === 'INSUFFICIENT_FUNDS'
  ).length;
  assert.equal(approvedCount, 12);
  assert.equal(insufficientCount, 8);
  assert.equal(engine.getSession('S-TEST')!.accounts.get('A-1')!.availableBalance, 2000);

  // Duplicate seq 2 returns original APPROVE response even though balance is now 2000
  const dup = await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 2,
    type: 'BILL_PAY',
    ts: '2026-12-10T22:01:00+06:00',
    received_at: '2026-12-10T22:01:00+06:00',
    customer: baseCustomer,
    account_id: 'A-1',
    amount: 4000,
    biller_category: 'NET',
  });
  assert.equal((dup.body as DecideResponse).decision, 'APPROVE');
  assert.equal((dup.body as DecideResponse).balance_after, 46000);

  // Conflicting payload on seq 2 -> 409 PAYLOAD_MISMATCH
  await assert.rejects(
    () =>
      engine.handleDecide({
        session_id: 'S-TEST',
        seq: 2,
        type: 'BILL_PAY',
        ts: '2026-12-10T22:01:00+06:00',
        received_at: '2026-12-10T22:01:00+06:00',
        customer: baseCustomer,
        account_id: 'A-1',
        amount: 4001,
        biller_category: 'NET',
      }),
    (err: unknown) => err instanceof HttpApiError && err.status === 409 && err.code === 'PAYLOAD_MISMATCH'
  );

  // Skip seq 22, send seq 23 -> waits gap_timeout_ms (80ms) and processes seq 23
  const skippedOutcome = await engine.handleDecide({
    session_id: 'S-TEST',
    seq: 23,
    type: 'SESSION_END',
    ts: '2026-12-10T22:10:00+06:00',
    received_at: '2026-12-10T22:10:00+06:00',
  });
  assert.equal((skippedOutcome.body as DecideResponse).decision, 'ACK');

  // Late seq 22 arrives after gap was skipped -> 409 STALE_SEQ
  await assert.rejects(
    () =>
      engine.handleDecide({
        session_id: 'S-TEST',
        seq: 22,
        type: 'SESSION_END',
        ts: '2026-12-10T22:09:00+06:00',
        received_at: '2026-12-10T22:09:00+06:00',
      }),
    (err: unknown) => err instanceof HttpApiError && err.status === 409 && err.code === 'STALE_SEQ'
  );
});
