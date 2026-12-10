import assert from 'node:assert/strict';
import { FEATURE_KEYWORDS, BUILT_IN_FACTS } from '../src/rules/keywords.js';

interface DecidedBody {
  decision: string;
  reason_codes: string[];
  matched_rules: string[];
  actions: Array<{ type: string; account_id: string }>;
  balance_after?: number;
  facts?: Record<string, string | number | boolean | null>;
}

async function postDecide(
  baseUrl: string,
  payload: Record<string, unknown>
): Promise<{ status: number; body: DecidedBody; ms: number }> {
  const start = Date.now();
  const res = await fetch(`${baseUrl}/decide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as DecidedBody;
  return { status: res.status, body, ms: Date.now() - start };
}

async function main(): Promise<void> {
  const rawUrl = process.argv[2] || 'https://night-watch-6dnp.onrender.com';
  const baseUrl = rawUrl.replace(/\/+$/, '');
  const sid = `FF-LIVE-${Date.now()}`;

  const customer = {
    id: 'C-1',
    segment: 'SALARIED',
    age_band: '26-35',
    account_age_days: 500,
    last_active_days: 1,
    avg_monthly_out: 25000,
    home_geo: 'Dhaka',
  };

  // Ruleset 1: Covers all 8 built-in facts + account/customer/device/transfer/mfs/card features
  const rules1 = {
    version: 'FF-R1',
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: [
      {
        id: 'R-BUILTIN',
        priority: 10,
        enabled: true,
        text: 'If all of these: what the customer could still spend is less than 0, the hour a clock in Dhaka showed when the event happened is less than 0, whether geo is exactly customer\'s home geo is false, the amount as a percentage of the customer\'s average monthly outgoing amount is at least 999999, it\'s a transfer to a payee they have never paid before, how many days ago, counted on a calendar in Dhaka, the customer first paid this payee is less than 0, the bank\'s analysts have confirmed this payee as a fraudster, and the customer added this payee as a beneficiary 0 minutes ago or less, hold it for the analysts as account takeover, and keep checking the rest.',
      },
      {
        id: 'R-CARD-MFS',
        priority: 20,
        enabled: true,
        text: 'If all of these: the number of different MFS agents among earlier MFS cash-outs of the same account in the 90 minutes before this event (the current event also counts) is at least 99, the number of earlier bill payments of the same account in the 20 minutes before this event is at least 99, the number of earlier card payments of the same card in the 5 minutes before this event is at least 99, the number of earlier card payments of the same card in the 10 minutes before this event is at least 99, the number of earlier card payments of the same card in the 15 minutes before this event is at least 99, the number of earlier card payments of the same card in the 30 minutes before this event is at least 99, the largest amount among earlier card payments of the same card in the 30 minutes before this event is at least 999999, the largest amount among earlier card payments of the same card in the 120 minutes before this event (current event also counts) is at least 999999, the number of earlier card payments of the same card whose amount is at most 100 in the 10 minutes before this event is at least 99, the number of earlier MFS cash-outs of the same customer in the 60 minutes before this event is at least 99, the number of earlier MFS cash-outs of the same account in the 10 minutes before this event is at least 99, and the largest amount among earlier MFS cash-outs of the same account in the 45 minutes before this event is at least 999999, hold it for the analysts as card testing, and keep checking the rest.',
      },
      {
        id: 'R-TIMINGS-MEMO',
        priority: 30,
        enabled: true,
        text: 'If all of these: the memo of the latest earlier transfer of the same account contains any of these, ignoring case: "zzz_never", the memo of the latest earlier transfer or MFS cash-out of the same account contains any of these, ignoring case: "zzz_never", the reset method of the customer\'s latest password reset equals "NEVER", the new device after the customer\'s latest device change equals "NEVER", the customer\'s latest device change was 0 minutes ago or less, the customer\'s latest failed login was 0 minutes ago or less, the customer\'s latest successful login was 0 minutes ago or less, the account\'s latest outgoing payment (transfer, MFS cash-out, card payment or bill payment) was 0 minutes ago or less, the customer\'s latest password reset was 0 minutes ago or less, and the customer\'s SIM was swapped 0 minutes ago or less, hold it for the analysts as account takeover, and keep checking the rest.',
      },
    ],
  };

  // Ruleset 2: Covers remaining f.* features (logins, device, outgoing sums/counts, counterparty senders, tr_max)
  const rules2 = {
    version: 'FF-R2',
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: [
      {
        id: 'R-COUNTS-SUMS',
        priority: 10,
        enabled: true,
        text: 'If all of these: the number of different accounts among earlier transfers to the same payee account in the 15 minutes before this event (current event also counts) is at least 99, the number of different accounts among earlier transfers to the same payee account in the 30 minutes before this event (current event also counts) is at least 99, the number of different accounts among earlier transfers to the same payee account in the 60 minutes before this event is at least 99, the number of different accounts among earlier transfers to the same payee account in the 60 minutes before this event (current event also counts) is at least 99, the sum of amounts over earlier transfers or logins of the same customer in the 60 minutes before this event is at least 999999, the number of earlier transfers or MFS cash-outs of the same device whose amount is at least 10000 in the 60 minutes before this event is at least 99, the number of earlier failed logins of the same device in the 30 minutes before this event is at least 99, the number of different customers among earlier logins or transfers of the same device in the 60 minutes before this event is at least 99, and the number of different devices among earlier logins of the same customer in the 60 minutes before this event is at least 99, hold it for the analysts as mule activity, and keep checking the rest.',
      },
      {
        id: 'R-OUT-FAILED',
        priority: 20,
        enabled: true,
        text: 'If all of these: the customer has failed to log in 99 or more times in the 20 minutes before this event, the customer has failed to log in 99 or more times in the 25 minutes before this event, the customer has failed to log in 99 or more times in the 30 minutes before this event, the customer has failed to log in 99 or more times in the 45 minutes before this event, the customer has failed to log in 99 or more times in the 60 minutes before this event, the account has made 99 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this event, the account has made 99 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 15 minutes before this event, the account has made 99 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 20 minutes before this event, the account has made 99 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 25 minutes before this event, the account has made 99 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 30 minutes before this event, the account has made 99 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 60 minutes before this event, the sum of amounts over earlier transfers to a payee never paid before in the 90 minutes before this event is at least 999999, the sum of amounts over transfers, MFS cash-outs, card payments or bill payments of the same account in the 30 minutes before this event (the current event also counts) is at least 999999, the sum of amounts over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 15 minutes before this event is at least 999999, the sum of amounts over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 30 minutes before this event is at least 999999, the sum of amounts over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 60 minutes before this event is at least 999999, the sum of amounts over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 90 minutes before this event is at least 999999, and the largest amount among earlier transfers of the same account in the 60 minutes before this event is at least 999999, hold it for the analysts as mule activity, and keep checking the rest.',
      },
    ],
  };

  const testedFactKeys = new Set<string>();
  const recordFacts = (facts?: Record<string, string | number | boolean | null>) => {
    if (!facts) return;
    for (const k of Object.keys(facts)) testedFactKeys.add(k);
  };

  console.log(`Testing all 8 built-in facts & 49 features live at ${baseUrl} (session=${sid})`);

  // seq 1: SESSION_START
  let res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 1,
    type: 'SESSION_START',
    ts: '2026-12-10T21:00:00+06:00',
    received_at: '2026-12-10T21:00:00+06:00',
    config: {
      night_start: '2026-12-10T21:00:00+06:00',
      night_end: '2026-12-11T04:00:00+06:00',
      hold_capacity_per_hour: 5,
      gap_timeout_ms: 1500,
      accounts: [
        { account_id: 'A-1', customer_id: 'C-1', balance: 200000 },
        { account_id: 'A-2', customer_id: 'C-2', balance: 50000 },
      ],
      rules: rules1,
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.decision, 'ACK');

  // seq 2..7: Telemetry
  const telemetry: Array<Record<string, unknown>> = [
    { seq: 2, type: 'LOGIN', ts: '2026-12-10T21:05:00+06:00', customer, device_id: 'D-1', geo: 'Dhaka', success: false },
    { seq: 3, type: 'LOGIN', ts: '2026-12-10T21:10:00+06:00', customer, device_id: 'D-2', geo: 'Dhaka', success: true },
    { seq: 4, type: 'DEVICE_CHANGE', ts: '2026-12-10T21:15:00+06:00', customer, old_device_id: 'D-1', new_device_id: 'D-2' },
    { seq: 5, type: 'PASSWORD_RESET', ts: '2026-12-10T21:20:00+06:00', customer, device_id: 'D-2', method: 'CALL_CENTER' },
    { seq: 6, type: 'SIM_SWAP', ts: '2026-12-10T21:25:00+06:00', customer },
    {
      seq: 7,
      type: 'BENEFICIARY_ADD',
      ts: '2026-12-10T21:30:00+06:00',
      customer,
      beneficiary: { account_id: 'X-1', bank: 'BankA', name: 'Payee 1' },
    },
  ];
  for (const ev of telemetry) {
    res = await postDecide(baseUrl, { session_id: sid, received_at: ev.ts, ...ev });
    assert.equal(res.status, 200);
    assert.equal(res.body.decision, 'ACK');
  }

  // seq 8: TRANSFER 15000 to new payee X-1
  res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 8,
    type: 'TRANSFER',
    ts: '2026-12-10T21:35:00+06:00',
    received_at: '2026-12-10T21:35:01+06:00',
    customer,
    account_id: 'A-1',
    amount: 15000,
    rail: 'NPSB',
    device_id: 'D-2',
    geo: 'Dhaka',
    counterparty: { account_id: 'X-1', bank: 'BankA', name: 'Payee 1', first_seen: null },
    memo: 'invest',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.decision, 'APPROVE');
  assert.equal(res.body.balance_after, 185000);

  // seq 9: ANALYST_VERDICT FRAUD on seq 8 -> flags X-1 as confirmed_fraud
  res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 9,
    type: 'ANALYST_VERDICT',
    ts: '2026-12-10T21:36:00+06:00',
    received_at: '2026-12-10T21:36:01+06:00',
    ref_seq: 8,
    verdict: 'FRAUD',
  });
  assert.equal(res.status, 200);

  // seq 10: MFS_CASHOUT 4000 via AG-1
  res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 10,
    type: 'MFS_CASHOUT',
    ts: '2026-12-10T21:40:00+06:00',
    received_at: '2026-12-10T21:40:01+06:00',
    customer,
    account_id: 'A-1',
    amount: 4000,
    agent_id: 'AG-1',
    geo: 'Dhaka',
    memo: 'agent cash',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.balance_after, 181000);

  // seq 11: CARD_TXN 80 on CARD-1
  res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 11,
    type: 'CARD_TXN',
    ts: '2026-12-10T21:45:00+06:00',
    received_at: '2026-12-10T21:45:01+06:00',
    customer,
    account_id: 'A-1',
    amount: 80,
    card_id: 'CARD-1',
    merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' },
    entry_mode: 'ONLINE',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.balance_after, 180920);

  // seq 12: BILL_PAY 1200
  res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 12,
    type: 'BILL_PAY',
    ts: '2026-12-10T21:50:00+06:00',
    received_at: '2026-12-10T21:50:01+06:00',
    customer,
    account_id: 'A-1',
    amount: 1200,
    biller_category: 'ELECTRICITY',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.balance_after, 179720);

  // seq 13: Probe TRANSFER -> verifies all 8 built-in facts + mins_since/memo/new_device/reset_method
  res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 13,
    type: 'TRANSFER',
    ts: '2026-12-10T22:00:00+06:00',
    received_at: '2026-12-10T22:00:01+06:00',
    customer,
    account_id: 'A-1',
    amount: 5000,
    rail: 'NPSB',
    device_id: 'D-2',
    geo: 'Dhaka',
    counterparty: { account_id: 'X-1', bank: 'BankA', name: 'Payee 1', first_seen: '2026-12-05' },
  });
  assert.equal(res.status, 200);
  const f13 = res.body.facts!;
  recordFacts(f13);
  assert.equal(f13['account.balance'], 179720);
  assert.equal(f13['txn.hour'], 22);
  assert.equal(f13['txn.geo_is_home'], true);
  assert.equal(f13['txn.amount_pct_of_monthly_avg'], 20);
  assert.equal(f13['counterparty.is_new'], false);
  assert.equal(f13['counterparty.first_seen_days'], 5);
  assert.equal(f13['counterparty.confirmed_fraud'], true);
  assert.equal(f13['counterparty.mins_since_beneficiary_add'], 30);
  assert.equal(f13['f.last_memo'], 'invest');
  assert.equal(f13['f.last_out_memo'], 'agent cash');
  assert.equal(f13['f.last_reset_method'], 'CALL_CENTER');
  assert.equal(f13['f.new_device'], 'D-2');
  assert.equal(f13['f.mins_since_device_change'], 45);
  assert.equal(f13['f.mins_since_fail'], 55);
  assert.equal(f13['f.mins_since_login'], 50);
  assert.equal(f13['f.mins_since_out'], 10);
  assert.equal(f13['f.mins_since_reset'], 40);
  assert.equal(f13['f.mins_since_sim_swap'], 35);
  assert.equal(f13['f.bills_20m'], 1);
  // TRANSFER has no card_id -> card_* features must be null
  assert.equal(f13['f.card_cnt_5m'], null);
  console.log('   seq 13 probe TRANSFER passed (all 8 built-in facts + timing/memo features verified)');

  // seq 14: Probe CARD_TXN -> verifies card_* features
  res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 14,
    type: 'CARD_TXN',
    ts: '2026-12-10T22:02:00+06:00',
    received_at: '2026-12-10T22:02:01+06:00',
    customer,
    account_id: 'A-1',
    amount: 500,
    card_id: 'CARD-1',
    merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' },
    entry_mode: 'POS',
  });
  assert.equal(res.status, 200);
  const f14 = res.body.facts!;
  recordFacts(f14);
  assert.equal(f14['f.card_cnt_5m'], 0);
  assert.equal(f14['f.card_count_10m'], 0);
  assert.equal(f14['f.card_txn_15m'], 0);
  assert.equal(f14['f.card_30m'], 1);
  assert.equal(f14['f.card_max_30m'], 80);
  assert.equal(f14['f.card_max_120m'], 500); // inclusive!
  assert.equal(f14['f.small_card_10m'], 0);
  console.log('   seq 14 probe CARD_TXN passed (card_* inclusive/exclusive features verified)');

  // seq 15: Probe MFS_CASHOUT -> verifies agents_90m (inclusive = 2), cash_count_60m, cashouts_10m, cash_max_45m
  res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 15,
    type: 'MFS_CASHOUT',
    ts: '2026-12-10T22:04:00+06:00',
    received_at: '2026-12-10T22:04:01+06:00',
    customer,
    account_id: 'A-1',
    amount: 2000,
    agent_id: 'AG-2',
    geo: 'Dhaka',
  });
  assert.equal(res.status, 200);
  const f15 = res.body.facts!;
  recordFacts(f15);
  assert.equal(f15['f.agents_90m'], 2);
  assert.equal(f15['f.cash_count_60m'], 1);
  assert.equal(f15['f.cashouts_10m'], 0);
  assert.equal(f15['f.cash_max_45m'], 4000);
  console.log('   seq 15 probe MFS_CASHOUT passed (MFS features verified)');

  // seq 16: RULES_UPDATE -> hot-swaps to Ruleset 2
  res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 16,
    type: 'RULES_UPDATE',
    ts: '2026-12-10T22:05:00+06:00',
    received_at: '2026-12-10T22:05:00+06:00',
    rules: rules2,
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.decision, 'ACK');

  // seq 17: Probe TRANSFER -> verifies remaining f.* features across pre-RULES_UPDATE history!
  res = await postDecide(baseUrl, {
    session_id: sid,
    seq: 17,
    type: 'TRANSFER',
    ts: '2026-12-10T22:06:00+06:00',
    received_at: '2026-12-10T22:06:01+06:00',
    customer,
    account_id: 'A-1',
    amount: 1000,
    rail: 'INTERNAL',
    device_id: 'D-2',
    geo: 'Dhaka',
    counterparty: { account_id: 'A-2', bank: 'ByteCity', name: 'Account 2', first_seen: null },
  });
  assert.equal(res.status, 200);
  const f17 = res.body.facts!;
  recordFacts(f17);
  assert.equal(f17['f.cp_senders_30m'], 1);
  assert.equal(f17['f.senders_15m'], 1);
  assert.equal(f17['f.senders_to_cp_60m'], 1);
  assert.equal(f17['f.payers_60m'], 0);
  assert.equal(f17['f.cust_amt_60m'], 20000);
  assert.equal(f17['f.dev_big_60m'], 1);
  assert.equal(f17['f.dev_fail_30m'], 0);
  assert.equal(f17['f.dev_people_60m'], 1);
  assert.equal(f17['f.devices_60m'], 1);
  assert.equal(f17['f.failed_25m'], 0);
  assert.equal(f17['f.failed_logins_20m'], 0);
  assert.equal(f17['f.failed_logins_30m'], 0);
  assert.equal(f17['f.failed_logins_45m'], 0);
  assert.equal(f17['f.failed_logins_60m'], 0);
  assert.equal(f17['f.out_count_10m'], 3);
  assert.equal(f17['f.out_count_15m'], 3);
  assert.equal(f17['f.out_count_20m'], 4);
  assert.equal(f17['f.out_count_25m'], 5);
  assert.equal(f17['f.out_count_30m'], 6);
  assert.equal(f17['f.out_cnt_60m'], 7);
  assert.equal(f17['f.out_new_sum_90m'], 15000);
  assert.equal(f17['f.out_sum_15m'], 7500);
  assert.equal(f17['f.out_sum_30m'], 12780);
  assert.equal(f17['f.out_sum_30m_inc'], 13780);
  assert.equal(f17['f.out_sum_60m'], 27780);
  assert.equal(f17['f.out_sum_90m'], 27780);
  assert.equal(f17['f.tr_max_60m'], 15000);
  console.log('   seq 17 probe TRANSFER passed (all remaining 27 features verified)');

  // Verify 100% coverage of all 8 built-in facts and all 49 f.* features!
  for (const bi of BUILT_IN_FACTS) {
    assert.ok(testedFactKeys.has(bi), `Live probe missed built-in fact: ${bi}`);
  }
  for (const feat of FEATURE_KEYWORDS) {
    assert.ok(testedFactKeys.has(feat), `Live probe missed feature: ${feat}`);
  }

  console.log(`SUCCESS: All ${BUILT_IN_FACTS.size} built-in facts and all ${FEATURE_KEYWORDS.size} f.* features verified live on ${baseUrl}!`);
}

main().catch((err) => {
  console.error('Live Facts & Features verification failed:', err);
  process.exit(1);
});
