import {
  addMinutes,
  differenceInCalendarDays,
  differenceInMinutes,
  parse,
  parseISO,
} from 'date-fns';
import { EventEnvelope, FactValue } from '../types/events.js';
import { SessionState } from '../types/session.js';
import { MONEY_OUT_TYPES } from '../validation/validator.js';

const DHAKA_UTC_OFFSET_MINUTES = 6 * 60;

/**
 * Converts an ISO timestamp into a Date whose UTC fields reflect Dhaka time (UTC+06:00).
 */
export function toDhakaWallClock(tsIso: string): Date {
  return addMinutes(parseISO(tsIso), DHAKA_UTC_OFFSET_MINUTES);
}

/**
 * Extracts the Dhaka (UTC+06:00) hour (0-23) for an ISO timestamp.
 */
export function getDhakaHour(tsIso: string): number {
  return toDhakaWallClock(tsIso).getUTCHours();
}

/**
 * Computes whole minutes rounded down from earlierTs to laterTs using date-fns.
 */
export function wholeMinutesBetween(earlierTsIso: string, laterTsIso: string): number {
  return differenceInMinutes(parseISO(laterTsIso), parseISO(earlierTsIso));
}

/**
 * Resolves a dotted event.<path> reference from the current event payload.
 * Absent paths, nulls, objects, and arrays return null (missing).
 */
export function resolveEventPath(event: EventEnvelope, path: string): FactValue {
  const parts = path.split('.');
  let current: unknown = event;
  for (const part of parts) {
    if (
      current === null ||
      current === undefined ||
      typeof current !== 'object' ||
      Array.isArray(current)
    ) {
      return null;
    }
    current = (current as Record<string, unknown>)[part];
  }
  if (
    typeof current === 'string' ||
    typeof current === 'number' ||
    typeof current === 'boolean'
  ) {
    return current;
  }
  return null;
}

/**
 * Computes one of the 8 built-in facts defined in Night_Watch_Rule_Language.pdf §2.
 */
export function computeBuiltInFact(
  factName: string,
  event: EventEnvelope,
  session: SessionState
): FactValue {
  const isMoneyOut = MONEY_OUT_TYPES.has(event.type);

  switch (factName) {
    case 'account.balance': {
      if (!isMoneyOut || typeof event.account_id !== 'string') return null;
      return session.accounts.get(event.account_id)?.availableBalance ?? null;
    }
    case 'txn.hour': {
      if (!isMoneyOut) return null;
      return getDhakaHour(event.ts);
    }
    case 'txn.geo_is_home': {
      if (!isMoneyOut || typeof event.geo !== 'string') return null;
      const customer = event.customer as { home_geo?: unknown } | undefined;
      if (!customer || typeof customer.home_geo !== 'string') return null;
      return event.geo === customer.home_geo;
    }
    case 'txn.amount_pct_of_monthly_avg': {
      if (!isMoneyOut || typeof event.amount !== 'number') return null;
      const customer = event.customer as { avg_monthly_out?: unknown } | undefined;
      if (!customer || typeof customer.avg_monthly_out !== 'number') return null;
      return Math.floor((event.amount * 100) / Math.max(1, customer.avg_monthly_out));
    }
    case 'counterparty.is_new': {
      if (event.type !== 'TRANSFER') return null;
      const cp = event.counterparty as { first_seen?: unknown } | undefined;
      if (!cp) return null;
      return cp.first_seen === null;
    }
    case 'counterparty.first_seen_days': {
      if (event.type !== 'TRANSFER') return null;
      const cp = event.counterparty as { first_seen?: unknown } | undefined;
      if (!cp || typeof cp.first_seen !== 'string') return null;

      const dhakaEvent = toDhakaWallClock(event.ts);
      const eventCalendarDay = new Date(
        dhakaEvent.getUTCFullYear(),
        dhakaEvent.getUTCMonth(),
        dhakaEvent.getUTCDate()
      );
      const firstSeenDay = parse(cp.first_seen, 'yyyy-MM-dd', new Date());
      return differenceInCalendarDays(eventCalendarDay, firstSeenDay);
    }
    case 'counterparty.confirmed_fraud': {
      if (event.type !== 'TRANSFER') return null;
      const cp = event.counterparty as { account_id?: unknown } | undefined;
      if (!cp || typeof cp.account_id !== 'string') return null;
      return session.confirmedFraudPayees.has(cp.account_id);
    }
    case 'counterparty.mins_since_beneficiary_add': {
      if (event.type !== 'TRANSFER') return null;
      const customer = event.customer as { id?: unknown } | undefined;
      const cp = event.counterparty as { account_id?: unknown } | undefined;
      if (!customer || typeof customer.id !== 'string' || !cp || typeof cp.account_id !== 'string') {
        return null;
      }

      for (let i = session.eventHistory.length - 1; i >= 0; i -= 1) {
        const past = session.eventHistory[i].event;
        if (past.type !== 'BENEFICIARY_ADD') continue;
        const pastCustomer = past.customer as { id?: unknown } | undefined;
        const pastBeneficiary = past.beneficiary as { account_id?: unknown } | undefined;
        if (
          pastCustomer?.id === customer.id &&
          pastBeneficiary?.account_id === cp.account_id
        ) {
          return wholeMinutesBetween(past.ts, event.ts);
        }
      }
      return null;
    }
    default:
      return null;
  }
}
