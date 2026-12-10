import assert from 'node:assert/strict';
import test from 'node:test';
import { compileSingleRule } from '../src/rules/compiler.js';
import { BUILT_IN_FACTS, FEATURE_KEYWORDS } from '../src/rules/keywords.js';

test('Compiler accurately maps all 49 sliding-window features (f.*) from natural English', () => {
  const cases: Array<[string, string, string, unknown]> = [
    [
      'f.agents_90m',
      'If the number of different MFS agents among earlier MFS cash-outs of the same account in the 90 minutes before this event (the current event also counts) is 3 or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      3,
    ],
    [
      'f.bills_20m',
      'If the number of earlier bill payments of the same account in the 20 minutes before this event is at least 4, decline it as card testing, and don\'t check any further rules.',
      'gte',
      4,
    ],
    [
      'f.card_30m',
      'If the number of earlier card payments of the same card in the 30 minutes before this event is more than 5, decline it as card testing, and don\'t check any further rules.',
      'gt',
      5,
    ],
    [
      'f.card_cnt_5m',
      'If the number of earlier card payments of the same card in the 5 minutes before this event is 3 or more, hold it for the analysts as card testing, and keep checking the rest.',
      'gte',
      3,
    ],
    [
      'f.card_count_10m',
      'If the number of earlier card payments of the same card in the 10 minutes before this event is 4 or more, hold it for the analysts as card testing, and keep checking the rest.',
      'gte',
      4,
    ],
    [
      'f.card_max_120m',
      'If the largest amount among earlier card payments of the same card in the 120 minutes before this event (current event also counts) is 25000 Taka or more, hold it for the analysts as card testing, and keep checking the rest.',
      'gte',
      25000,
    ],
    [
      'f.card_max_30m',
      'If the largest amount among earlier card payments of the same card in the 30 minutes before this event is less than 200 Taka, hold it for the analysts as card testing, and keep checking the rest.',
      'lt',
      200,
    ],
    [
      'f.card_txn_15m',
      'If the number of earlier card payments of the same card in the 15 minutes before this event is 4 or more, hold it for the analysts as card testing, and keep checking the rest.',
      'gte',
      4,
    ],
    [
      'f.cash_count_60m',
      'If the number of earlier MFS cash-outs of the same customer in the 60 minutes before this event is 3 or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      3,
    ],
    [
      'f.cash_max_45m',
      'If the largest amount among earlier MFS cash-outs of the same account in the 45 minutes before this event is 15000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      15000,
    ],
    [
      'f.cashouts_10m',
      'If the number of earlier MFS cash-outs of the same account in the 10 minutes before this event is 2 or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      2,
    ],
    [
      'f.cp_senders_30m',
      'If the number of different accounts among earlier transfers to the same payee account in the 30 minutes before this event (current event also counts) is 3 or more, decline it as mule activity, and don\'t check any further rules.',
      'gte',
      3,
    ],
    [
      'f.cust_amt_60m',
      'If the sum of amounts over earlier transfers or logins of the same customer in the 60 minutes before this event is 100000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      100000,
    ],
    [
      'f.dev_big_60m',
      'If the number of earlier transfers or MFS cash-outs of the same device whose amount is at least 10000 in the 60 minutes before this event is 2 or more, decline it as mule activity, and don\'t check any further rules.',
      'gte',
      2,
    ],
    [
      'f.dev_fail_30m',
      'If the number of earlier failed logins of the same device in the 30 minutes before this event is 3 or more, hold it for the analysts as account takeover, and keep checking the rest.',
      'gte',
      3,
    ],
    [
      'f.dev_people_60m',
      'If the number of different customers among earlier logins or transfers of the same device in the 60 minutes before this event is 2 or more, decline it as account takeover, and don\'t check any further rules.',
      'gte',
      2,
    ],
    [
      'f.devices_60m',
      'If the number of different devices among earlier logins of the same customer in the 60 minutes before this event is 3 or more, hold it for the analysts as account takeover, and keep checking the rest.',
      'gte',
      3,
    ],
    [
      'f.failed_25m',
      'If the customer has failed to log in 3 or more times in the 25 minutes before this event, hold it for the analysts as account takeover, and keep checking the rest.',
      'gte',
      3,
    ],
    [
      'f.failed_logins_20m',
      'If the customer has failed to log in 2 or more times in the 20 minutes before this event, hold it for the analysts as account takeover, and keep checking the rest.',
      'gte',
      2,
    ],
    [
      'f.failed_logins_30m',
      'If the customer has failed to log in 2 or more times in the 30 minutes before this event, hold it for the analysts as account takeover, and keep checking the rest.',
      'gte',
      2,
    ],
    [
      'f.failed_logins_45m',
      'If the customer has failed to log in 2 or more times in the 45 minutes before this event, hold it for the analysts as account takeover, and keep checking the rest.',
      'gte',
      2,
    ],
    [
      'f.failed_logins_60m',
      'If the customer has failed to log in 3 or more times in the 60 minutes before this event, hold it for the analysts as account takeover, and keep checking the rest.',
      'gte',
      3,
    ],
    [
      'f.last_memo',
      'If the memo of the latest earlier transfer of the same account contains any of these, ignoring case: "lottery", hold it for the analysts as a social engineering scam, and keep checking the rest.',
      'contains_any',
      ['lottery'],
    ],
    [
      'f.last_out_memo',
      'If the memo of the latest earlier transfer or MFS cash-out of the same account contains any of these, ignoring case: "agent", hold it for the analysts as mule activity, and keep checking the rest.',
      'contains_any',
      ['agent'],
    ],
    [
      'f.last_reset_method',
      'If the reset method of the customer\'s latest password reset equals "CALL_CENTER", hold it for the analysts as account takeover, and keep checking the rest.',
      'eq',
      'CALL_CENTER',
    ],
    [
      'f.mins_since_device_change',
      'If the customer\'s latest device change was 30 minutes ago or less, hold it for the analysts as account takeover, and keep checking the rest.',
      'lte',
      30,
    ],
    [
      'f.mins_since_fail',
      'If the customer\'s latest failed login was 15 minutes ago or less, hold it for the analysts as account takeover, and keep checking the rest.',
      'lte',
      15,
    ],
    [
      'f.mins_since_login',
      'If the customer\'s latest successful login was 5 minutes ago or less, approve it with no fraud reason, and keep checking the rest.',
      'lte',
      5,
    ],
    [
      'f.mins_since_out',
      'If the account\'s latest outgoing payment (transfer, MFS cash-out, card payment or bill payment) was 10 minutes ago or less, hold it for the analysts as mule activity, and keep checking the rest.',
      'lte',
      10,
    ],
    [
      'f.mins_since_reset',
      'If the customer\'s latest password reset was 45 minutes ago or less, hold it for the analysts as account takeover, and keep checking the rest.',
      'lte',
      45,
    ],
    [
      'f.mins_since_sim_swap',
      'If the customer\'s SIM was swapped 60 minutes ago or less, hold it for the analysts as account takeover, and keep checking the rest.',
      'lte',
      60,
    ],
    [
      'f.new_device',
      'If the new device after the customer\'s latest device change is missing or null, hold it for the analysts as account takeover, and keep checking the rest.',
      'is_missing',
      null,
    ],
    [
      'f.out_cnt_60m',
      'If the account has made 5 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 60 minutes before this event, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      5,
    ],
    [
      'f.out_count_10m',
      'If the account has made 2 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this event, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      2,
    ],
    [
      'f.out_count_15m',
      'If the account has made 2 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 15 minutes before this event, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      2,
    ],
    [
      'f.out_count_20m',
      'If the account has made 3 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 20 minutes before this event, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      3,
    ],
    [
      'f.out_count_25m',
      'If the account has made 3 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 25 minutes before this event, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      3,
    ],
    [
      'f.out_count_30m',
      'If the account has made 4 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 30 minutes before this event, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      4,
    ],
    [
      'f.out_new_sum_90m',
      'If the sum of amounts over earlier transfers to a payee never paid before in the 90 minutes before this event is 40000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      40000,
    ],
    [
      'f.out_sum_30m_inc',
      'If the sum of amounts over transfers, MFS cash-outs, card payments or bill payments of the same account in the 30 minutes before this event (the current event also counts) is 70000 Taka or more, decline it as mule activity, and don\'t check any further rules.',
      'gte',
      70000,
    ],
    [
      'f.out_sum_15m',
      'If the sum of amounts over earlier transfers, MFS cash-outs, card payments or bill payments of the same account in the 15 minutes before this event is 30000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      30000,
    ],
    [
      'f.out_sum_30m',
      'If the sum of amounts over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 30 minutes before this event is 50000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      50000,
    ],
    [
      'f.out_sum_60m',
      'If the sum of amounts over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 60 minutes before this event is 80000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      80000,
    ],
    [
      'f.out_sum_90m',
      'If the sum of amounts over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 90 minutes before this event is 90000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      90000,
    ],
    [
      'f.payers_60m',
      'If the number of different accounts among earlier transfers to the same payee account in the 60 minutes before this event is 4 or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      4,
    ],
    [
      'f.senders_15m',
      'If the number of different accounts among earlier transfers to the same payee account in the 15 minutes before this event (current event also counts) is 3 or more, hold it for the analysts as mule activity, and keep checking the rest.',
      'gte',
      3,
    ],
    [
      'f.senders_to_cp_60m',
      'If the number of different accounts among earlier transfers to the same payee account in the 60 minutes before this event (current event also counts) is 5 or more, decline it as mule activity, and don\'t check any further rules.',
      'gte',
      5,
    ],
    [
      'f.small_card_10m',
      'If the number of earlier card payments of the same card whose amount is at most 100 in the 10 minutes before this event is 3 or more, decline it as card testing, and don\'t check any further rules.',
      'gte',
      3,
    ],
    [
      'f.tr_max_60m',
      'If the largest amount among earlier transfers of the same account in the 60 minutes before this event is 35000 Taka or more, hold it for the analysts as dormant reactivation, and keep checking the rest.',
      'gte',
      35000,
    ],
  ];

  const covered = new Set(cases.map(([fact]) => fact));
  assert.equal(covered.size, FEATURE_KEYWORDS.size);
  for (const kw of FEATURE_KEYWORDS) {
    assert.ok(covered.has(kw), `Missing compiler test case for ${kw}`);
  }

  for (const [expectedFact, text, expectedOp, expectedVal] of cases) {
    const compiled = compileSingleRule({ id: `T-${expectedFact}`, priority: 1, enabled: true, text });
    assert.deepEqual(compiled.when, { fact: expectedFact, op: expectedOp, value: expectedVal });
  }
});

test('Compiler accurately maps all 8 built-in facts, enums, strict types, and undefined windows', () => {
  const builtInCases: Array<[string, string, string, unknown]> = [
    [
      'account.balance',
      'If what the customer could still spend is less than 1000 Taka, hold it for the analysts as dormant reactivation, and keep checking the rest.',
      'lt',
      1000,
    ],
    [
      'txn.hour',
      'If the hour a clock in Dhaka showed when the event happened is 2 or less, hold it for the analysts as account takeover, and keep checking the rest.',
      'lte',
      2,
    ],
    [
      'txn.geo_is_home',
      'If whether geo is exactly customer\'s home geo is false, hold it for the analysts as account takeover, and keep checking the rest.',
      'eq',
      false,
    ],
    [
      'txn.amount_pct_of_monthly_avg',
      'If the amount as a percentage of the customer\'s average monthly outgoing amount is 200 or more, hold it for the analysts as dormant reactivation, and keep checking the rest.',
      'gte',
      200,
    ],
    [
      'counterparty.is_new',
      'If it\'s a transfer to a payee they have never paid before, hold it for the analysts as mule activity, and keep checking the rest.',
      'eq',
      true,
    ],
    [
      'counterparty.first_seen_days',
      'If how many days ago, counted on a calendar in Dhaka, the customer first paid this payee is 7 or less, hold it for the analysts as mule activity, and keep checking the rest.',
      'lte',
      7,
    ],
    [
      'counterparty.confirmed_fraud',
      'If the bank\'s analysts have confirmed this payee as a fraudster, decline it as mule activity, freeze the account, and don\'t check any further rules.',
      'eq',
      true,
    ],
    [
      'counterparty.mins_since_beneficiary_add',
      'If the customer added this payee as a beneficiary 15 minutes ago or less, hold it for the analysts as account takeover, and keep checking the rest.',
      'lte',
      15,
    ],
  ];

  const coveredBuiltIn = new Set(builtInCases.map(([f]) => f));
  assert.equal(coveredBuiltIn.size, BUILT_IN_FACTS.size);

  for (const [expectedFact, text, expectedOp, expectedVal] of builtInCases) {
    const compiled = compileSingleRule({ id: `B-${expectedFact}`, priority: 1, enabled: true, text });
    assert.deepEqual(compiled.when, { fact: expectedFact, op: expectedOp, value: expectedVal });
  }

  // Strict string vs number tag + enums
  const strRule = compileSingleRule({
    id: 'R-STR',
    priority: 1,
    enabled: true,
    text: 'If the amount equals the string "7000", approve it with no fraud reason, and keep checking the rest.',
  });
  assert.deepEqual(strRule.when, { fact: 'event.amount', op: 'eq', value: '7000' });

  const enumRule = compileSingleRule({
    id: 'R-ENUM',
    priority: 1,
    enabled: true,
    text: 'If both the customer is elderly and the transfer was sent by RTGS, hold it for the analysts as a social engineering scam, and keep checking the rest.',
  });
  assert.deepEqual(enumRule.when, {
    all: [
      { fact: 'event.customer.segment', op: 'eq', value: 'ELDERLY' },
      { fact: 'event.rail', op: 'eq', value: 'RTGS' },
    ],
  });

  // Undefined window (10m failed logins does not exist in §2) compiles to unknown.* instead of throwing 422
  const unknownWinRule = compileSingleRule({
    id: 'R-UNK-WIN',
    priority: 1,
    enabled: true,
    text: 'If the customer has failed to log in 2 or more times in the 10 minutes before this event, hold it for the analysts as account takeover, and keep checking the rest.',
  });
  assert.deepEqual(unknownWinRule.when, {
    fact: 'unknown.failed_logins_10m',
    op: 'gte',
    value: 2,
  });

  // Subjects containing "is" or "was" inside the fact phrase itself
  const embeddedVerbRules = [
    compileSingleRule({
      id: 'R-EMB-1',
      priority: 1,
      enabled: true,
      text: 'If whether the payee is new is true, hold it for the analysts as mule activity, and keep checking the rest.',
    }),
    compileSingleRule({
      id: 'R-EMB-2',
      priority: 1,
      enabled: true,
      text: 'If how the password was reset is "SMS_OTP", approve it with no fraud reason, and keep checking the rest.',
    }),
    compileSingleRule({
      id: 'R-EMB-3',
      priority: 1,
      enabled: true,
      text: 'If days since the customer\'s account was opened is 7 or less, hold it for the analysts as dormant reactivation, and keep checking the rest.',
    }),
  ];
  assert.deepEqual(embeddedVerbRules[0].when, { fact: 'counterparty.is_new', op: 'eq', value: true });
  assert.deepEqual(embeddedVerbRules[1].when, { fact: 'event.method', op: 'eq', value: 'SMS_OTP' });
  assert.deepEqual(embeddedVerbRules[2].when, {
    fact: 'event.customer.account_age_days',
    op: 'lte',
    value: 7,
  });
});
