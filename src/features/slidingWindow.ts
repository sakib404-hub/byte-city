import { parseISO } from 'date-fns';
import { EventEnvelope, EventType, FactValue } from '../types/events.js';
import { SessionState } from '../types/session.js';
import { wholeMinutesBetween } from './facts.js';

type JoinKeyKind =
  | 'account_id'
  | 'customer_id'
  | 'card_id'
  | 'device_id'
  | 'counterparty_account_id';

type AggSpec =
  | {
      kind: 'count';
      types: ReadonlySet<EventType>;
      key: JoinKeyKind;
      windowMins: number;
      includeCurrent: boolean;
      filter?: (ev: EventEnvelope) => boolean;
    }
  | {
      kind: 'sum';
      types: ReadonlySet<EventType>;
      key: JoinKeyKind;
      windowMins: number;
      includeCurrent: boolean;
      filter?: (ev: EventEnvelope) => boolean;
    }
  | {
      kind: 'max';
      types: ReadonlySet<EventType>;
      key: JoinKeyKind;
      windowMins: number;
      includeCurrent: boolean;
    }
  | {
      kind: 'distinct';
      types: ReadonlySet<EventType>;
      key: JoinKeyKind;
      windowMins: number;
      includeCurrent: boolean;
      extractValue: (ev: EventEnvelope) => unknown;
    }
  | {
      kind: 'latestField';
      types: ReadonlySet<EventType>;
      key: JoinKeyKind;
      extractField: (ev: EventEnvelope) => FactValue;
    }
  | {
      kind: 'minsSince';
      types: ReadonlySet<EventType>;
      key: JoinKeyKind;
      filter?: (ev: EventEnvelope) => boolean;
    };

const OUT_TYPES = new Set<EventType>(['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY']);
const TRANSFER_ONLY = new Set<EventType>(['TRANSFER']);
const MFS_ONLY = new Set<EventType>(['MFS_CASHOUT']);
const CARD_ONLY = new Set<EventType>(['CARD_TXN']);
const BILL_ONLY = new Set<EventType>(['BILL_PAY']);
const LOGIN_ONLY = new Set<EventType>(['LOGIN']);
const DEVICE_CHANGE_ONLY = new Set<EventType>(['DEVICE_CHANGE']);
const PASSWORD_RESET_ONLY = new Set<EventType>(['PASSWORD_RESET']);
const SIM_SWAP_ONLY = new Set<EventType>(['SIM_SWAP']);
const TRANSFER_OR_MFS = new Set<EventType>(['TRANSFER', 'MFS_CASHOUT']);
const TRANSFER_OR_LOGIN = new Set<EventType>(['TRANSFER', 'LOGIN']);

const isFailedLogin = (ev: EventEnvelope): boolean => ev.success === false;
const isSuccessfulLogin = (ev: EventEnvelope): boolean => ev.success === true;

const FEATURE_SPECS: Record<string, AggSpec> = {
  'f.agents_90m': {
    kind: 'distinct',
    types: MFS_ONLY,
    key: 'account_id',
    windowMins: 90,
    includeCurrent: true,
    extractValue: (ev) => ev.agent_id,
  },
  'f.bills_20m': {
    kind: 'count',
    types: BILL_ONLY,
    key: 'account_id',
    windowMins: 20,
    includeCurrent: false,
  },
  'f.card_30m': {
    kind: 'count',
    types: CARD_ONLY,
    key: 'card_id',
    windowMins: 30,
    includeCurrent: false,
  },
  'f.card_cnt_5m': {
    kind: 'count',
    types: CARD_ONLY,
    key: 'card_id',
    windowMins: 5,
    includeCurrent: false,
  },
  'f.card_count_10m': {
    kind: 'count',
    types: CARD_ONLY,
    key: 'card_id',
    windowMins: 10,
    includeCurrent: false,
  },
  'f.card_max_120m': {
    kind: 'max',
    types: CARD_ONLY,
    key: 'card_id',
    windowMins: 120,
    includeCurrent: true,
  },
  'f.card_max_30m': {
    kind: 'max',
    types: CARD_ONLY,
    key: 'card_id',
    windowMins: 30,
    includeCurrent: false,
  },
  'f.card_txn_15m': {
    kind: 'count',
    types: CARD_ONLY,
    key: 'card_id',
    windowMins: 15,
    includeCurrent: false,
  },
  'f.cash_count_60m': {
    kind: 'count',
    types: MFS_ONLY,
    key: 'customer_id',
    windowMins: 60,
    includeCurrent: false,
  },
  'f.cash_max_45m': {
    kind: 'max',
    types: MFS_ONLY,
    key: 'account_id',
    windowMins: 45,
    includeCurrent: false,
  },
  'f.cashouts_10m': {
    kind: 'count',
    types: MFS_ONLY,
    key: 'account_id',
    windowMins: 10,
    includeCurrent: false,
  },
  'f.cp_senders_30m': {
    kind: 'distinct',
    types: TRANSFER_ONLY,
    key: 'counterparty_account_id',
    windowMins: 30,
    includeCurrent: true,
    extractValue: (ev) => ev.account_id,
  },
  'f.cust_amt_60m': {
    kind: 'sum',
    types: TRANSFER_OR_LOGIN,
    key: 'customer_id',
    windowMins: 60,
    includeCurrent: false,
  },
  'f.dev_big_60m': {
    kind: 'count',
    types: TRANSFER_OR_MFS,
    key: 'device_id',
    windowMins: 60,
    includeCurrent: false,
    filter: (ev) => typeof ev.amount === 'number' && ev.amount >= 10000,
  },
  'f.dev_fail_30m': {
    kind: 'count',
    types: LOGIN_ONLY,
    key: 'device_id',
    windowMins: 30,
    includeCurrent: false,
    filter: isFailedLogin,
  },
  'f.dev_people_60m': {
    kind: 'distinct',
    types: TRANSFER_OR_LOGIN,
    key: 'device_id',
    windowMins: 60,
    includeCurrent: false,
    extractValue: (ev) => getJoinKeyValue(ev, 'customer_id'),
  },
  'f.devices_60m': {
    kind: 'distinct',
    types: LOGIN_ONLY,
    key: 'customer_id',
    windowMins: 60,
    includeCurrent: false,
    extractValue: (ev) => ev.device_id,
  },
  'f.failed_25m': {
    kind: 'count',
    types: LOGIN_ONLY,
    key: 'customer_id',
    windowMins: 25,
    includeCurrent: false,
    filter: isFailedLogin,
  },
  'f.failed_logins_20m': {
    kind: 'count',
    types: LOGIN_ONLY,
    key: 'customer_id',
    windowMins: 20,
    includeCurrent: false,
    filter: isFailedLogin,
  },
  'f.failed_logins_30m': {
    kind: 'count',
    types: LOGIN_ONLY,
    key: 'customer_id',
    windowMins: 30,
    includeCurrent: false,
    filter: isFailedLogin,
  },
  'f.failed_logins_45m': {
    kind: 'count',
    types: LOGIN_ONLY,
    key: 'customer_id',
    windowMins: 45,
    includeCurrent: false,
    filter: isFailedLogin,
  },
  'f.failed_logins_60m': {
    kind: 'count',
    types: LOGIN_ONLY,
    key: 'customer_id',
    windowMins: 60,
    includeCurrent: false,
    filter: isFailedLogin,
  },
  'f.last_memo': {
    kind: 'latestField',
    types: TRANSFER_ONLY,
    key: 'account_id',
    extractField: (ev) => (typeof ev.memo === 'string' ? ev.memo : null),
  },
  'f.last_out_memo': {
    kind: 'latestField',
    types: TRANSFER_OR_MFS,
    key: 'account_id',
    extractField: (ev) => (typeof ev.memo === 'string' ? ev.memo : null),
  },
  'f.last_reset_method': {
    kind: 'latestField',
    types: PASSWORD_RESET_ONLY,
    key: 'customer_id',
    extractField: (ev) => (typeof ev.method === 'string' ? ev.method : null),
  },
  'f.mins_since_device_change': {
    kind: 'minsSince',
    types: DEVICE_CHANGE_ONLY,
    key: 'customer_id',
  },
  'f.mins_since_fail': {
    kind: 'minsSince',
    types: LOGIN_ONLY,
    key: 'customer_id',
    filter: isFailedLogin,
  },
  'f.mins_since_login': {
    kind: 'minsSince',
    types: LOGIN_ONLY,
    key: 'customer_id',
    filter: isSuccessfulLogin,
  },
  'f.mins_since_out': {
    kind: 'minsSince',
    types: OUT_TYPES,
    key: 'account_id',
  },
  'f.mins_since_reset': {
    kind: 'minsSince',
    types: PASSWORD_RESET_ONLY,
    key: 'customer_id',
  },
  'f.mins_since_sim_swap': {
    kind: 'minsSince',
    types: SIM_SWAP_ONLY,
    key: 'customer_id',
  },
  'f.new_device': {
    kind: 'latestField',
    types: DEVICE_CHANGE_ONLY,
    key: 'customer_id',
    extractField: (ev) => (typeof ev.new_device_id === 'string' ? ev.new_device_id : null),
  },
  'f.out_cnt_60m': {
    kind: 'count',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 60,
    includeCurrent: false,
  },
  'f.out_count_10m': {
    kind: 'count',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 10,
    includeCurrent: false,
  },
  'f.out_count_15m': {
    kind: 'count',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 15,
    includeCurrent: false,
  },
  'f.out_count_20m': {
    kind: 'count',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 20,
    includeCurrent: false,
  },
  'f.out_count_25m': {
    kind: 'count',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 25,
    includeCurrent: false,
  },
  'f.out_count_30m': {
    kind: 'count',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 30,
    includeCurrent: false,
  },
  'f.out_new_sum_90m': {
    kind: 'sum',
    types: TRANSFER_ONLY,
    key: 'account_id',
    windowMins: 90,
    includeCurrent: false,
    filter: (ev) => {
      const cp = ev.counterparty as { first_seen?: unknown } | undefined;
      return cp !== undefined && (cp.first_seen === null || cp.first_seen === undefined);
    },
  },
  'f.out_sum_30m_inc': {
    kind: 'sum',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 30,
    includeCurrent: true,
  },
  'f.out_sum_15m': {
    kind: 'sum',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 15,
    includeCurrent: false,
  },
  'f.out_sum_30m': {
    kind: 'sum',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 30,
    includeCurrent: false,
  },
  'f.out_sum_60m': {
    kind: 'sum',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 60,
    includeCurrent: false,
  },
  'f.out_sum_90m': {
    kind: 'sum',
    types: OUT_TYPES,
    key: 'account_id',
    windowMins: 90,
    includeCurrent: false,
  },
  'f.payers_60m': {
    kind: 'distinct',
    types: TRANSFER_ONLY,
    key: 'counterparty_account_id',
    windowMins: 60,
    includeCurrent: false,
    extractValue: (ev) => ev.account_id,
  },
  'f.senders_15m': {
    kind: 'distinct',
    types: TRANSFER_ONLY,
    key: 'counterparty_account_id',
    windowMins: 15,
    includeCurrent: true,
    extractValue: (ev) => ev.account_id,
  },
  'f.senders_to_cp_60m': {
    kind: 'distinct',
    types: TRANSFER_ONLY,
    key: 'counterparty_account_id',
    windowMins: 60,
    includeCurrent: true,
    extractValue: (ev) => ev.account_id,
  },
  'f.small_card_10m': {
    kind: 'count',
    types: CARD_ONLY,
    key: 'card_id',
    windowMins: 10,
    includeCurrent: false,
    filter: (ev) => typeof ev.amount === 'number' && ev.amount <= 100,
  },
  'f.tr_max_60m': {
    kind: 'max',
    types: TRANSFER_ONLY,
    key: 'account_id',
    windowMins: 60,
    includeCurrent: false,
  },
};

function getJoinKeyValue(event: EventEnvelope, key: JoinKeyKind): string | null {
  switch (key) {
    case 'account_id':
      return typeof event.account_id === 'string' ? event.account_id : null;
    case 'customer_id': {
      const cust = event.customer as { id?: unknown } | undefined;
      return cust && typeof cust.id === 'string' ? cust.id : null;
    }
    case 'card_id':
      return typeof event.card_id === 'string' ? event.card_id : null;
    case 'device_id':
      return typeof event.device_id === 'string' ? event.device_id : null;
    case 'counterparty_account_id': {
      const cp = event.counterparty as { account_id?: unknown } | undefined;
      return cp && typeof cp.account_id === 'string' ? cp.account_id : null;
    }
  }
}

function typedDistinctKey(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return `${typeof val}:${String(val)}`;
  }
  return null;
}

/**
 * Computes any of the 49 sliding-window features (f.*) defined in
 * Night_Watch_Rule_Language.pdf §2 across [t - W, t] in seq-ordered history.
 */
export function computeSlidingWindowFeature(
  featureName: string,
  currentEvent: EventEnvelope,
  session: SessionState
): FactValue {
  const spec = FEATURE_SPECS[featureName];
  if (!spec) {
    return null;
  }

  // §1.6 item 3: If the current event lacks the feature's join key, the feature is missing.
  const currentKey = getJoinKeyValue(currentEvent, spec.key);
  if (currentKey === null) {
    return null;
  }

  const currentTsMs = parseISO(currentEvent.ts).getTime();

  if (spec.kind === 'latestField') {
    for (let i = session.eventHistory.length - 1; i >= 0; i -= 1) {
      const past = session.eventHistory[i].event;
      if (!spec.types.has(past.type)) continue;
      if (getJoinKeyValue(past, spec.key) !== currentKey) continue;
      return spec.extractField(past);
    }
    return null;
  }

  if (spec.kind === 'minsSince') {
    for (let i = session.eventHistory.length - 1; i >= 0; i -= 1) {
      const past = session.eventHistory[i].event;
      if (!spec.types.has(past.type)) continue;
      if (getJoinKeyValue(past, spec.key) !== currentKey) continue;
      if (spec.filter && !spec.filter(past)) continue;
      return wholeMinutesBetween(past.ts, currentEvent.ts);
    }
    return null;
  }

  const windowStartMs = currentTsMs - spec.windowMins * 60_000;

  const iterateMatching = (onMatch: (ev: EventEnvelope) => void): void => {
    for (let i = session.eventHistory.length - 1; i >= 0; i -= 1) {
      const entry = session.eventHistory[i];
      if (entry.tsMs < windowStartMs) {
        // History is strictly seq-ordered and ts is strictly increasing with seq.
        break;
      }
      if (entry.tsMs > currentTsMs) continue;
      const past = entry.event;
      if (!spec.types.has(past.type)) continue;
      if (getJoinKeyValue(past, spec.key) !== currentKey) continue;
      onMatch(past);
    }
    if (spec.includeCurrent && spec.types.has(currentEvent.type)) {
      onMatch(currentEvent);
    }
  };

  if (spec.kind === 'count') {
    let count = 0;
    iterateMatching((ev) => {
      if (!spec.filter || spec.filter(ev)) {
        count += 1;
      }
    });
    return count;
  }

  if (spec.kind === 'sum') {
    let sum = 0;
    iterateMatching((ev) => {
      if (spec.filter && !spec.filter(ev)) return;
      if (typeof ev.amount === 'number') {
        sum += ev.amount;
      }
    });
    return sum;
  }

  if (spec.kind === 'max') {
    let maxVal: number | null = null;
    iterateMatching((ev) => {
      if (typeof ev.amount === 'number') {
        if (maxVal === null || ev.amount > maxVal) {
          maxVal = ev.amount;
        }
      }
    });
    return maxVal;
  }

  // spec.kind === 'distinct'
  const seen = new Set<string>();
  iterateMatching((ev) => {
    const key = typedDistinctKey(spec.extractValue(ev));
    if (key !== null) {
      seen.add(key);
    }
  });
  return seen.size;
}
