import { DecideResponse, EventEnvelope } from '../types/events.js';
import { SessionState } from '../types/session.js';
import { MONEY_IN_TYPES, MONEY_OUT_TYPES } from '../validation/validator.js';

/**
 * Executes non-money telemetry, analyst verdicts, and the 7-step money pipeline
 * inside the session's serialized execution loop.
 */
export function processOrderedEvent(
  session: SessionState,
  event: EventEnvelope
): DecideResponse {
  if (MONEY_IN_TYPES.has(event.type)) {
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
      explanation: `APPROVE ${event.type} of ${amount} Taka`,
    };
    recordHistory(session, event, response);
    return response;
  }

  if (MONEY_OUT_TYPES.has(event.type)) {
    // TODO: Implement full 7-step money-out pipeline (Freeze Gate -> Liquidity Gate ->
    // AST Rule Evaluation -> Dhaka-Hour Hold Quota -> Freeze Trigger -> Ledger Commit).
    const accountId = event.account_id as string;
    const account = session.accounts.get(accountId)!;
    const response: DecideResponse = {
      decision: 'APPROVE',
      reason_codes: ['NONE'],
      matched_rules: [],
      actions: [],
      balance_after: account.availableBalance,
      facts: {},
      explanation: 'Stub money-out decision',
    };
    recordHistory(session, event, response);
    return response;
  }

  // TODO: Implement RULES_UPDATE compilation and ANALYST_VERDICT hold resolution.
  const response: DecideResponse = {
    decision: 'ACK',
    reason_codes: ['NONE'],
    matched_rules: [],
    actions: [],
  };
  recordHistory(session, event, response);
  return response;
}

function recordHistory(
  session: SessionState,
  event: EventEnvelope,
  response: DecideResponse
): void {
  session.eventHistory.push({
    seq: event.seq,
    tsMs: Date.parse(event.ts),
    event,
    response,
  });
}
