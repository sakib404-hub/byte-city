import { parseISO } from 'date-fns';
import { computeBuiltInFact, resolveEventPath, toDhakaWallClock } from '../features/facts.js';
import { computeSlidingWindowFeature } from '../features/slidingWindow.js';
import { compileRuleset } from '../rules/compiler.js';
import { evaluateRuleset } from '../rules/evaluator.js';
import { BUILT_IN_FACTS, FEATURE_KEYWORDS } from '../rules/keywords.js';
import { DecideResponse, EventEnvelope, FactValue, FreezeAction, ReasonCode } from '../types/events.js';
import { RawRuleset } from '../types/rules.js';
import { SessionState } from '../types/session.js';
import { MONEY_IN_TYPES, MONEY_OUT_TYPES } from '../validation/validator.js';
import { SeqOutcome } from './reorderBuffer.js';

/**
 * Executes an in-order event against the session state:
 * - RULES_UPDATE hot-swapping (with 422 fallback)
 * - ANALYST_VERDICT hold release/capture + confirmed fraud payee tracking
 * - Money-In fast path
 * - 7-step Money-Out decision pipeline
 * - Non-money telemetry ACK + history recording
 */
export function processOrderedEvent(
  session: SessionState,
  event: EventEnvelope
): SeqOutcome {
  if (event.type === 'RULES_UPDATE') {
    return handleRulesUpdate(session, event);
  }

  if (event.type === 'ANALYST_VERDICT') {
    return handleAnalystVerdict(session, event);
  }

  if (MONEY_IN_TYPES.has(event.type)) {
    return handleMoneyIn(session, event);
  }

  if (MONEY_OUT_TYPES.has(event.type)) {
    return handleMoneyOut(session, event);
  }

  const response: DecideResponse = {
    decision: 'ACK',
    reason_codes: ['NONE'],
    matched_rules: [],
    actions: [],
  };
  recordHistory(session, event, response);
  return { status: 200, body: response };
}

function handleRulesUpdate(session: SessionState, event: EventEnvelope): SeqOutcome {
  try {
    const rawRules = event.rules as RawRuleset;
    session.activeRuleset = compileRuleset(rawRules);
    const response: DecideResponse = {
      decision: 'ACK',
      reason_codes: ['NONE'],
      matched_rules: [],
      actions: [],
    };
    recordHistory(session, event, response);
    return { status: 200, body: response };
  } catch {
    return { status: 422, body: { error: 'COMPILATION_FAILED' } };
  }
}

function handleAnalystVerdict(session: SessionState, event: EventEnvelope): SeqOutcome {
  const refSeq = event.ref_seq as number;
  const verdict = event.verdict as 'FRAUD' | 'LEGIT';

  // If verdict is FRAUD on an earlier processed TRANSFER, flag its payee regardless of transfer decision.
  if (verdict === 'FRAUD') {
    const refEntry = session.eventHistory.find((entry) => entry.seq === refSeq);
    if (refEntry && refEntry.event.type === 'TRANSFER') {
      const cp = refEntry.event.counterparty as { account_id?: unknown } | undefined;
      if (cp && typeof cp.account_id === 'string') {
        session.confirmedFraudPayees.add(cp.account_id);
      }
    }
  }

  const hold = session.holds.get(refSeq);
  if (hold && !hold.resolved) {
    hold.resolved = true;
    const sender = session.accounts.get(hold.accountId);
    if (verdict === 'FRAUD') {
      if (sender) {
        sender.availableBalance += hold.amount;
      }
    } else if (verdict === 'LEGIT') {
      if (hold.isInternalTransfer && hold.counterpartyAccountId) {
        const receiver = session.accounts.get(hold.counterpartyAccountId);
        if (receiver) {
          receiver.availableBalance += hold.amount;
        }
      }
    }
  }

  const response: DecideResponse = {
    decision: 'ACK',
    reason_codes: ['NONE'],
    matched_rules: [],
    actions: [],
  };
  recordHistory(session, event, response);
  return { status: 200, body: response };
}

function handleMoneyIn(session: SessionState, event: EventEnvelope): SeqOutcome {
  const accountId = event.account_id as string;
  const amount = event.amount as number;
  const account = session.accounts.get(accountId)!;
  account.availableBalance += amount;

  const response: DecideResponse = {
    decision: 'APPROVE',
    reason_codes: ['NONE'],
    matched_rules: [],
    actions: [],
    balance_after: account.availableBalance,
    explanation: `APPROVE ${event.type} of ${amount} Taka.`,
  };
  recordHistory(session, event, response);
  return { status: 200, body: response };
}

function handleMoneyOut(session: SessionState, event: EventEnvelope): SeqOutcome {
  const accountId = event.account_id as string;
  const amount = event.amount as number;
  const account = session.accounts.get(accountId)!;

  // Step 2: Freeze Gate
  if (account.isFrozen) {
    const response: DecideResponse = {
      decision: 'DECLINE',
      reason_codes: ['ACCOUNT_FROZEN'],
      matched_rules: [],
      actions: [],
      balance_after: account.availableBalance,
      explanation: `DECLINE ${event.type} of ${amount} Taka: account ${accountId} is frozen (ACCOUNT_FROZEN).`,
    };
    recordHistory(session, event, response);
    return { status: 200, body: response };
  }

  // Step 3: Liquidity Gate
  if (account.availableBalance < amount) {
    const response: DecideResponse = {
      decision: 'DECLINE',
      reason_codes: ['INSUFFICIENT_FUNDS'],
      matched_rules: [],
      actions: [],
      balance_after: account.availableBalance,
      explanation: `DECLINE ${event.type} of ${amount} Taka: available balance ${account.availableBalance} is below ${amount} (INSUFFICIENT_FUNDS).`,
    };
    recordHistory(session, event, response);
    return { status: 200, body: response };
  }

  // Step 4: Rule Engine & Fact Projection
  const projectedFacts: Record<string, FactValue> = {};
  for (const factName of session.activeRuleset.referencedFacts) {
    projectedFacts[factName] = computeKnownFact(factName, event, session);
  }

  const factResolver = (factName: string): FactValue => {
    if (factName in projectedFacts) {
      return projectedFacts[factName];
    }
    if (factName.startsWith('event.')) {
      return resolveEventPath(event, factName.slice('event.'.length));
    }
    if (BUILT_IN_FACTS.has(factName) || FEATURE_KEYWORDS.has(factName)) {
      return computeKnownFact(factName, event, session);
    }
    return null;
  };

  const evalResult = evaluateRuleset(session.activeRuleset, factResolver);
  let decision = evalResult.decision;
  let reasonCodes: ReasonCode[] = [...evalResult.reasonCodes];
  const matchedRuleIds = evalResult.matchedRules.map((r) => r.id);

  // Step 5: Dhaka-Hour Hold Quota Check
  let holdQuotaExceeded = false;
  if (decision === 'HOLD') {
    const dhaka = toDhakaWallClock(event.ts);
    const hourKey = `${dhaka.getUTCFullYear()}-${dhaka.getUTCMonth() + 1}-${dhaka.getUTCDate()}-${dhaka.getUTCHours()}`;
    const used = session.hourlyHoldCounts.get(hourKey) ?? 0;

    if (used >= session.holdCapacityPerHour) {
      decision = 'APPROVE';
      reasonCodes = ['HOLD_CAPACITY_EXCEEDED'];
      holdQuotaExceeded = true;
    } else {
      session.hourlyHoldCounts.set(hourKey, used + 1);
    }
  }

  // Step 6: Freeze Trigger
  const actions: FreezeAction[] = [];
  if (decision === 'DECLINE' && evalResult.shouldFreeze) {
    account.isFrozen = true;
    actions.push({ type: 'FREEZE', account_id: accountId });
  }

  // Step 7: Apply Money Effect & Store
  const isInternalTransfer = event.type === 'TRANSFER' && event.rail === 'INTERNAL';
  const counterpartyAccountId =
    event.type === 'TRANSFER'
      ? (event.counterparty as { account_id?: string } | undefined)?.account_id
      : undefined;

  if (decision === 'APPROVE') {
    account.availableBalance -= amount;
    if (isInternalTransfer && counterpartyAccountId) {
      const receiver = session.accounts.get(counterpartyAccountId);
      if (receiver) {
        receiver.availableBalance += amount;
      }
    }
  } else if (decision === 'HOLD') {
    account.availableBalance -= amount;
    session.holds.set(event.seq, {
      seq: event.seq,
      accountId,
      amount,
      isInternalTransfer,
      counterpartyAccountId,
      resolved: false,
    });
  }

  const explanation = buildExplanation(
    decision,
    matchedRuleIds,
    reasonCodes,
    projectedFacts,
    holdQuotaExceeded,
    actions.length > 0
  );

  const response: DecideResponse = {
    decision,
    reason_codes: reasonCodes,
    matched_rules: matchedRuleIds,
    actions,
    balance_after: account.availableBalance,
    facts: projectedFacts,
    explanation,
  };
  recordHistory(session, event, response);
  return { status: 200, body: response };
}

function computeKnownFact(
  factName: string,
  event: EventEnvelope,
  session: SessionState
): FactValue {
  if (BUILT_IN_FACTS.has(factName)) {
    return computeBuiltInFact(factName, event, session);
  }
  if (FEATURE_KEYWORDS.has(factName)) {
    return computeSlidingWindowFeature(factName, event, session);
  }
  return null;
}

function buildExplanation(
  decision: string,
  matchedRuleIds: string[],
  reasonCodes: ReasonCode[],
  facts: Record<string, FactValue>,
  holdQuotaExceeded: boolean,
  frozeAccount: boolean
): string {
  const ruleText = matchedRuleIds.length > 0 ? `by ${matchedRuleIds.join(', ')}` : 'by default rule';
  const reasonText = `(${reasonCodes.join(', ')})`;
  const factEntries = Object.entries(facts)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(', ');
  const extras: string[] = [];
  if (holdQuotaExceeded) extras.push('hold capacity exceeded');
  if (frozeAccount) extras.push('account frozen');
  const extraText = extras.length > 0 ? ` [${extras.join('; ')}]` : '';
  return `${decision} ${ruleText} ${reasonText}${extraText}${factEntries ? `; facts: ${factEntries}` : ''}.`;
}

function recordHistory(
  session: SessionState,
  event: EventEnvelope,
  response: DecideResponse
): void {
  session.eventHistory.push({
    seq: event.seq,
    tsMs: parseISO(event.ts).getTime(),
    event,
    response,
  });
}
