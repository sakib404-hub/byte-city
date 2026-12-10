import assert from 'node:assert/strict';
import test from 'node:test';
import { AsyncMutex } from '../src/engine/mutex.js';
import { computeBuiltInFact, resolveEventPath } from '../src/features/facts.js';
import { EventEnvelope, HttpApiError } from '../src/types/events.js';
import { SessionState } from '../src/types/session.js';
import { validateEventRequest } from '../src/validation/validator.js';

const baseCustomer = {
  id: 'C-113',
  segment: 'SALARIED',
  age_band: '26-35',
  account_age_days: 1460,
  last_active_days: 1,
  avg_monthly_out: 30000,
  home_geo: 'Rajshahi',
};

function makeTransfer(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    session_id: 'S-014',
    seq: 6,
    type: 'TRANSFER',
    ts: '2026-12-10T23:20:00+06:00',
    received_at: '2026-12-10T23:20:03+06:00',
    customer: { ...baseCustomer },
    account_id: 'A-113',
    amount: 15000,
    rail: 'NPSB',
    device_id: 'D-ff02',
    geo: 'Dhaka',
    counterparty: {
      account_id: 'X-771',
      bank: 'Eastern Bank',
      name: 'Rakib Traders',
      first_seen: null,
    },
    ...overrides,
  };
}

function makeMockSession(): SessionState {
  return {
    sessionId: 'S-014',
    nightStartMs: Date.parse('2026-12-10T22:30:00+06:00'),
    nightEndMs: Date.parse('2026-12-11T04:00:00+06:00'),
    holdCapacityPerHour: 5,
    gapTimeoutMs: 1500,
    activeRuleset: {
      version: 'R-1',
      default: { decision: 'APPROVE', reason: 'NONE' },
      sortedEnabledRules: [],
      referencedFacts: [],
    },
    nextExpectedSeq: 2,
    pendingBuffer: new Map(),
    gapTimer: null,
    processedCache: new Map(),
    accounts: new Map([
      [
        'A-113',
        {
          accountId: 'A-113',
          customerId: 'C-113',
          availableBalance: 80000,
          isFrozen: false,
        },
      ],
    ]),
    holds: new Map(),
    confirmedFraudPayees: new Set(['X-BAD']),
    hourlyHoldCounts: new Map(),
    eventHistory: [
      {
        seq: 2,
        tsMs: Date.parse('2026-12-10T23:00:00+06:00'),
        event: {
          session_id: 'S-014',
          seq: 2,
          type: 'BENEFICIARY_ADD',
          ts: '2026-12-10T23:00:00+06:00',
          received_at: '2026-12-10T23:00:01+06:00',
          customer: { ...baseCustomer },
          beneficiary: {
            account_id: 'X-771',
            bank: 'Eastern Bank',
            name: 'Rakib Traders',
          },
        },
        response: {
          decision: 'ACK',
          reason_codes: ['NONE'],
          matched_rules: [],
          actions: [],
        },
      },
    ],
    mutex: new AsyncMutex(),
  };
}

function expectApiError(fn: () => unknown, status: number, code: string): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof HttpApiError);
    assert.equal(err.status, status);
    assert.equal(err.code, code);
    return true;
  });
}

test('Zod validator handles valid payloads, extra fields, optional memo, and >32-bit integers', () => {
  const transfer = validateEventRequest(
    makeTransfer({
      amount: 5_000_000_000,
      memo: '',
      undocumented_extra: 'ignored',
    })
  );
  assert.equal(transfer.amount, 5_000_000_000);
  assert.equal(transfer.memo, '');

  const noMemo = validateEventRequest(makeTransfer());
  assert.equal(noMemo.type, 'TRANSFER');

  const nullMemo = validateEventRequest(makeTransfer({ memo: null }));
  assert.equal(nullMemo.memo, null);

  const zeroAvg = validateEventRequest(
    makeTransfer({ customer: { ...baseCustomer, avg_monthly_out: 0 } })
  );
  assert.equal((zeroAvg.customer as { avg_monthly_out: number }).avg_monthly_out, 0);
});

test('Zod validator returns exact 400 error codes', () => {
  expectApiError(() => validateEventRequest(null), 400, 'MALFORMED_JSON');
  expectApiError(() => validateEventRequest([]), 400, 'MALFORMED_JSON');
  expectApiError(() => validateEventRequest('string'), 400, 'MALFORMED_JSON');

  expectApiError(() => validateEventRequest(makeTransfer({ type: 'FLY_TO_MOON' })), 400, 'UNKNOWN_TYPE');

  const missingType = makeTransfer();
  delete missingType.type;
  expectApiError(() => validateEventRequest(missingType), 400, 'MISSING_FIELD');

  const missingFirstSeen = makeTransfer({
    counterparty: { account_id: 'X-771', bank: 'Eastern Bank', name: 'Rakib Traders' },
  });
  expectApiError(() => validateEventRequest(missingFirstSeen), 400, 'MISSING_FIELD');

  expectApiError(() => validateEventRequest(makeTransfer({ rail: null })), 400, 'MISSING_FIELD');
  expectApiError(() => validateEventRequest(makeTransfer({ amount: 0 })), 400, 'INVALID_FIELD');
  expectApiError(() => validateEventRequest(makeTransfer({ amount: -10 })), 400, 'INVALID_FIELD');
  expectApiError(() => validateEventRequest(makeTransfer({ amount: 12.5 })), 400, 'INVALID_FIELD');
  expectApiError(() => validateEventRequest(makeTransfer({ rail: 'SWIFT' })), 400, 'INVALID_FIELD');
  expectApiError(
    () => validateEventRequest(makeTransfer({ ts: '2026-02-30T23:20:00+06:00' })),
    400,
    'INVALID_FIELD'
  );
  expectApiError(
    () =>
      validateEventRequest(
        makeTransfer({
          counterparty: {
            account_id: 'X-771',
            bank: 'Eastern Bank',
            name: 'Rakib Traders',
            first_seen: '2026-02-30',
          },
        })
      ),
    400,
    'INVALID_FIELD'
  );
});

test('Built-in facts and event path resolution use date-fns accurately', () => {
  const session = makeMockSession();
  const transfer = validateEventRequest(
    makeTransfer({
      ts: '2026-12-10T23:19:59+06:00',
      counterparty: {
        account_id: 'X-771',
        bank: 'Eastern Bank',
        name: 'Rakib Traders',
        first_seen: '2026-12-05',
      },
      memo: '',
    })
  );

  assert.equal(computeBuiltInFact('account.balance', transfer, session), 80000);
  assert.equal(computeBuiltInFact('txn.hour', transfer, session), 23);
  assert.equal(computeBuiltInFact('txn.geo_is_home', transfer, session), false);
  assert.equal(computeBuiltInFact('txn.amount_pct_of_monthly_avg', transfer, session), 50);
  assert.equal(computeBuiltInFact('counterparty.is_new', transfer, session), false);
  assert.equal(computeBuiltInFact('counterparty.first_seen_days', transfer, session), 5);
  assert.equal(computeBuiltInFact('counterparty.confirmed_fraud', transfer, session), false);
  // 23:00:00 -> 23:19:59 is 19 full minutes rounded down
  assert.equal(computeBuiltInFact('counterparty.mins_since_beneficiary_add', transfer, session), 19);

  // Dhaka calendar boundary check: 2026-12-11T01:00:00+06:00 is Dec 11 in Dhaka (even though Dec 10 in UTC)
  const earlyMorningTransfer = validateEventRequest(
    makeTransfer({
      ts: '2026-12-11T01:00:00+06:00',
      counterparty: {
        account_id: 'X-BAD',
        bank: 'Eastern Bank',
        name: 'Bad Co',
        first_seen: '2026-12-09',
      },
    })
  );
  assert.equal(computeBuiltInFact('txn.hour', earlyMorningTransfer, session), 1);
  assert.equal(computeBuiltInFact('counterparty.first_seen_days', earlyMorningTransfer, session), 2);
  assert.equal(computeBuiltInFact('counterparty.confirmed_fraud', earlyMorningTransfer, session), true);

  // CARD_TXN has no geo or counterparty facts
  const cardTxn = validateEventRequest({
    session_id: 'S-014',
    seq: 7,
    type: 'CARD_TXN',
    ts: '2026-12-10T23:25:00+06:00',
    received_at: '2026-12-10T23:25:01+06:00',
    customer: { ...baseCustomer, avg_monthly_out: 0 },
    account_id: 'A-113',
    amount: 500,
    card_id: 'CARD-1',
    merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' },
    entry_mode: 'POS',
  }) as EventEnvelope;
  assert.equal(computeBuiltInFact('txn.geo_is_home', cardTxn, session), null);
  assert.equal(computeBuiltInFact('counterparty.is_new', cardTxn, session), null);
  assert.equal(computeBuiltInFact('txn.amount_pct_of_monthly_avg', cardTxn, session), 50000);

  // event.<path> resolution
  assert.equal(resolveEventPath(transfer, 'memo'), '');
  assert.equal(resolveEventPath(transfer, 'customer.segment'), 'SALARIED');
  assert.equal(resolveEventPath(transfer, 'merchant.category'), null);
  assert.equal(resolveEventPath(transfer, 'customer'), null);
});
