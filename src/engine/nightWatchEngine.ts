import { EventEnvelope, HttpApiError, SessionConfig } from '../types/events.js';
import { AccountState, SessionState } from '../types/session.js';
import { canonicalizeJson } from '../validation/canonical.js';
import { isMoneyEvent, validateEventRequest } from '../validation/validator.js';
import { AsyncMutex } from './mutex.js';
import { processOrderedEvent } from './ledger.js';
import { SeqOutcome, SequenceReorderBuffer } from './reorderBuffer.js';

/**
 * Top-level stateful Night Watch orchestrator maintaining isolated per-night
 * SessionState instances in memory.
 */
export class NightWatchEngine {
  private readonly sessions = new Map<string, SessionState>();
  private readonly reorderBuffer = new SequenceReorderBuffer();

  public async handleDecide(rawBody: unknown): Promise<SeqOutcome> {
    const event = validateEventRequest(rawBody);
    const canonicalPayload = canonicalizeJson(rawBody);

    if (event.type === 'SESSION_START') {
      return this.handleSessionStart(event, canonicalPayload);
    }

    const session = this.sessions.get(event.session_id);
    if (!session) {
      throw new HttpApiError(400, 'UNKNOWN_SESSION', `Unknown session: ${event.session_id}`);
    }

    if (isMoneyEvent(event.type)) {
      const accountId = event.account_id as string | undefined;
      if (!accountId || !session.accounts.has(accountId)) {
        throw new HttpApiError(400, 'UNKNOWN_ACCOUNT', `Unknown account: ${String(accountId)}`);
      }
      if (event.type === 'TRANSFER') {
        const cp = event.counterparty as { account_id?: string } | undefined;
        if (event.rail === 'INTERNAL' && (!cp?.account_id || !session.accounts.has(cp.account_id))) {
          throw new HttpApiError(
            400,
            'UNKNOWN_ACCOUNT',
            `Unknown INTERNAL counterparty account: ${String(cp?.account_id)}`
          );
        }
      }
    }

    return this.reorderBuffer.enqueueAndWait(session, event, canonicalPayload, async (ev, canon) => {
      const body = processOrderedEvent(session, ev);
      const outcome: SeqOutcome = { status: 200, body };
      session.processedCache.set(ev.seq, {
        canonicalPayload: canon,
        status: outcome.status,
        body: outcome.body,
      });
      return outcome;
    });
  }

  private handleSessionStart(event: EventEnvelope, canonicalPayload: string): SeqOutcome {
    const existing = this.sessions.get(event.session_id);
    if (existing) {
      const cached = existing.processedCache.get(event.seq);
      if (cached) {
        if (cached.canonicalPayload !== canonicalPayload) {
          throw new HttpApiError(409, 'PAYLOAD_MISMATCH');
        }
        return { status: cached.status, body: cached.body };
      }
      throw new HttpApiError(409, 'STALE_SEQ');
    }

    const config = event.config as SessionConfig | undefined;
    if (!config) {
      throw new HttpApiError(400, 'MISSING_FIELD', 'Missing config on SESSION_START');
    }

    const accounts = new Map<string, AccountState>();
    for (const acc of config.accounts) {
      accounts.set(acc.account_id, {
        accountId: acc.account_id,
        customerId: acc.customer_id,
        availableBalance: acc.balance,
        isFrozen: false,
      });
    }

    // TODO: Compile config.rules via compileRuleset() and handle 422 fallback semantics.
    const session: SessionState = {
      sessionId: event.session_id,
      nightStartMs: Date.parse(config.night_start),
      nightEndMs: Date.parse(config.night_end),
      holdCapacityPerHour: config.hold_capacity_per_hour,
      gapTimeoutMs: config.gap_timeout_ms,
      activeRuleset: {
        version: config.rules.version,
        default: { ...config.rules.default },
        sortedEnabledRules: [],
        referencedFacts: [],
      },
      nextExpectedSeq: 2,
      pendingBuffer: new Map(),
      gapTimer: null,
      processedCache: new Map(),
      accounts,
      holds: new Map(),
      confirmedFraudPayees: new Set(),
      hourlyHoldCounts: new Map(),
      eventHistory: [],
      mutex: new AsyncMutex(),
    };

    const ackBody = {
      decision: 'ACK' as const,
      reason_codes: ['NONE' as const],
      matched_rules: [],
      actions: [],
    };
    const outcome: SeqOutcome = { status: 200, body: ackBody };

    session.processedCache.set(event.seq, {
      canonicalPayload,
      status: outcome.status,
      body: outcome.body,
    });
    session.eventHistory.push({
      seq: event.seq,
      tsMs: Date.parse(event.ts),
      event,
      response: ackBody,
    });

    this.sessions.set(event.session_id, session);
    return outcome;
  }
}
