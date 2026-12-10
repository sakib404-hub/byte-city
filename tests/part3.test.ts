import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NightWatchEngine } from '../src/engine/nightWatchEngine.js';
import { compileRuleset, compileSingleRule } from '../src/rules/compiler.js';
import { evaluateRuleset } from '../src/rules/evaluator.js';
import { DecideResponse } from '../src/types/events.js';

interface Night0Delivery {
  wave: string;
  block?: number;
  event: Record<string, unknown>;
  status: number;
  body: DecideResponse;
}

interface Night0File {
  night: string;
  deliveries: Night0Delivery[];
}

test('Night 0 compiled ASTs match Rule Language §1.7 spec exactly', () => {
  const night0Path = path.resolve(process.cwd(), 'Night_Watch_Night_0.json');
  const night0 = JSON.parse(fs.readFileSync(night0Path, 'utf8')) as Night0File;

  const r1Rules = (night0.deliveries[0].event.config as { rules: Parameters<typeof compileRuleset>[0] }).rules;
  const r2Rules = night0.deliveries[4].event.rules as Parameters<typeof compileRuleset>[0];

  const compiledR1 = compileRuleset(r1Rules);
  const compiledR2 = compileRuleset(r2Rules);

  const expectedAto02When = {
    all: [
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
      { fact: 'counterparty.is_new', op: 'eq', value: true },
      {
        any: [
          { fact: 'event.amount', op: 'gte', value: 50000 },
          { fact: 'f.out_count_10m', op: 'gte', value: 1 },
        ],
      },
    ],
  };

  assert.deepEqual(compiledR1.sortedEnabledRules[0].when, expectedAto02When);
  assert.deepEqual(compiledR1.sortedEnabledRules[0].then, {
    decision: 'DECLINE',
    reason: 'ACCOUNT_TAKEOVER',
    freeze: true,
  });
  assert.equal(compiledR1.sortedEnabledRules[0].stop, true);

  // R-2 rewords R-ATO-02 completely and must produce the exact same AST
  assert.deepEqual(compiledR2.sortedEnabledRules[0].when, expectedAto02When);
  assert.deepEqual(compiledR2.sortedEnabledRules[0].then, {
    decision: 'DECLINE',
    reason: 'ACCOUNT_TAKEOVER',
    freeze: true,
  });
  assert.equal(compiledR2.sortedEnabledRules[0].stop, true);

  assert.deepEqual(compiledR2.sortedEnabledRules[1].when, {
    all: [
      { fact: 'f.failed_logins_45m', op: 'gte', value: 2 },
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
    ],
  });
  assert.deepEqual(compiledR2.sortedEnabledRules[1].then, {
    decision: 'HOLD',
    reason: 'ACCOUNT_TAKEOVER',
    freeze: false,
  });
  assert.equal(compiledR2.sortedEnabledRules[1].stop, false);
});

test('Full end-to-end replay of Night_Watch_Night_0.json including OOO wave matches byte-for-byte', async () => {
  const night0Path = path.resolve(process.cwd(), 'Night_Watch_Night_0.json');
  const night0 = JSON.parse(fs.readFileSync(night0Path, 'utf8')) as Night0File;
  const engine = new NightWatchEngine();

  let idx = 0;
  while (idx < night0.deliveries.length) {
    const d = night0.deliveries[idx];

    // Dispatch consecutive 'ooo' wave deliveries concurrently in delivery order (seq 4 before seq 3)
    if (d.wave === 'ooo') {
      const waveDeliveries: Night0Delivery[] = [];
      while (idx < night0.deliveries.length && night0.deliveries[idx].wave === 'ooo') {
        waveDeliveries.push(night0.deliveries[idx]);
        idx += 1;
      }

      const promises = waveDeliveries.map((wd, offset) =>
        new Promise<Awaited<ReturnType<typeof engine.handleDecide>>>((resolve, reject) => {
          setTimeout(() => {
            engine.handleDecide(wd.event).then(resolve, reject);
          }, offset * 30);
        })
      );

      const outcomes = await Promise.all(promises);
      for (let j = 0; j < waveDeliveries.length; j += 1) {
        assert.equal(outcomes[j].status, waveDeliveries[j].status);
        assert.deepEqual(outcomes[j].body, waveDeliveries[j].body);
      }
      continue;
    }

    const outcome = await engine.handleDecide(d.event);
    assert.equal(outcome.status, d.status);

    const actualBody = outcome.body as DecideResponse;
    const expectedBody = d.body;

    assert.equal(actualBody.decision, expectedBody.decision);
    assert.deepEqual(actualBody.reason_codes, expectedBody.reason_codes);
    assert.deepEqual(actualBody.matched_rules, expectedBody.matched_rules);
    assert.deepEqual(actualBody.actions, expectedBody.actions);
    if (expectedBody.balance_after !== undefined) {
      assert.equal(actualBody.balance_after, expectedBody.balance_after);
    }
    if (expectedBody.facts !== undefined) {
      assert.deepEqual(actualBody.facts, expectedBody.facts);
    }
    if (expectedBody.explanation !== undefined) {
      assert.equal(typeof actualBody.explanation, 'string');
      assert.ok(actualBody.explanation!.length > 0);
    }

    idx += 1;
  }
});

test('Rule compiler handles §1.7 constructs, enums, strict types, and unknown concepts without 422', () => {
  const ruleset = compileRuleset({
    version: 'R-TEST',
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: [
      {
        id: 'R-SCAM',
        priority: 10,
        enabled: true,
        text: 'If both the customer is aged 60 or more and the memo contains any of these, ignoring case: "Invest", "বিকাশ", hold it for the analysts as a social engineering scam, and keep checking the rest.',
      },
      {
        id: 'R-TYPE-MISMATCH',
        priority: 20,
        enabled: true,
        text: 'Approve it with no fraud reason when whether the payee is new equals the number 1. Once that matches, don\'t check any further rules.',
      },
      {
        id: 'R-UNKNOWN-FACT',
        priority: 30,
        enabled: true,
        text: 'If it is not the case that the risk score is more than 80, and the merchant\'s country is none of these: "BD", decline it as card testing, and don\'t check any further rules.',
      },
      {
        id: 'R-DEV-BIG',
        priority: 40,
        enabled: true,
        text: 'If the number of earlier transfers or MFS cash-outs of the same device whose amount is at least 10000 in the 60 minutes before this event is 2 or more, decline it as mule activity, freeze the account, and don\'t check any further rules.',
      },
      {
        id: 'R-EMPTY',
        priority: 50,
        enabled: true,
        text: 'If all of an empty list of conditions are met, which is always true, approve it with no fraud reason, and don\'t check any further rules.',
      },
    ],
  });

  // Unknown fact must NOT be projected into referencedFacts
  assert.equal(ruleset.referencedFacts.includes('unknown.risk_score'), false);
  assert.equal(ruleset.referencedFacts.includes('counterparty.is_new'), true);
  assert.equal(ruleset.referencedFacts.includes('f.dev_big_60m'), true);

  // R-SCAM matches 60+ and case-insensitive/NFC memo
  const res1 = evaluateRuleset(ruleset, {
    'event.customer.age_band': '60+',
    'event.memo': 'INVEST bonus',
    'counterparty.is_new': true,
    'event.merchant.country': 'BD',
    'f.dev_big_60m': 0,
  });
  assert.deepEqual(
    res1.matchedRules.map((r) => r.id),
    ['R-SCAM', 'R-EMPTY']
  );

  // R-TYPE-MISMATCH must NOT match when counterparty.is_new is boolean true compared to number 1
  assert.equal(
    evaluateRuleset(
      {
        version: 'T',
        default: { decision: 'APPROVE', reason: 'NONE' },
        sortedEnabledRules: [ruleset.sortedEnabledRules[1]],
        referencedFacts: ['counterparty.is_new'],
      },
      { 'counterparty.is_new': true }
    ).matchedRules.length,
    0
  );

  // R-UNKNOWN-FACT: unknown risk score > 80 is false, wrapped in not -> true; merchant.country="US" not_in ["BD"] -> true!
  const res2 = evaluateRuleset(ruleset, {
    'event.customer.age_band': '26-35',
    'event.memo': null,
    'counterparty.is_new': true,
    'event.merchant.country': 'US',
  });
  assert.equal(res2.decision, 'DECLINE');
  assert.deepEqual(res2.matchedRules.map((r) => r.id), ['R-UNKNOWN-FACT']);
  assert.deepEqual(res2.reasonCodes, ['CARD_TESTING']);

  // Verify R-DEV-BIG picked outer >= 2 instead of inner >= 10000
  const devBigRule = compileSingleRule({
    id: 'R-DEV-BIG',
    priority: 40,
    enabled: true,
    text: 'If the number of earlier transfers or MFS cash-outs of the same device whose amount is at least 10000 in the 60 minutes before this event is 2 or more, decline it as mule activity, freeze the account, and don\'t check any further rules.',
  });
  assert.deepEqual(devBigRule.when, {
    fact: 'f.dev_big_60m',
    op: 'gte',
    value: 2,
  });
});
