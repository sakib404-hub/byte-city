import { DecideResponse, ErrorResponse, EventEnvelope } from './events.js';
import { CompiledRuleset } from './rules.js';
import { AsyncMutex } from '../engine/mutex.js';

export interface AccountState {
  accountId: string;
  customerId: string;
  availableBalance: number;
  isFrozen: boolean;
}

export interface HoldRecord {
  seq: number;
  accountId: string;
  amount: number;
  isInternalTransfer: boolean;
  counterpartyAccountId?: string;
  resolved: boolean;
}

export interface CachedResponse {
  canonicalPayload: string;
  status: 200 | 422;
  body: DecideResponse | ErrorResponse;
}

export interface StoredEvent {
  seq: number;
  tsMs: number;
  event: EventEnvelope;
  response: DecideResponse;
}

export interface PendingSeqEntry {
  seq: number;
  canonicalPayload: string;
  event: EventEnvelope;
  promise: Promise<{ status: 200 | 422; body: DecideResponse | ErrorResponse }>;
  resolve: (result: { status: 200 | 422; body: DecideResponse | ErrorResponse }) => void;
  reject: (err: unknown) => void;
}

export interface SessionState {
  sessionId: string;
  nightStartMs: number;
  nightEndMs: number;
  holdCapacityPerHour: number;
  gapTimeoutMs: number;
  activeRuleset: CompiledRuleset;
  nextExpectedSeq: number;
  pendingBuffer: Map<number, PendingSeqEntry>;
  gapTimer: NodeJS.Timeout | null;
  processedCache: Map<number, CachedResponse>;
  accounts: Map<string, AccountState>;
  holds: Map<number, HoldRecord>;
  confirmedFraudPayees: Set<string>;
  hourlyHoldCounts: Map<string, number>;
  eventHistory: StoredEvent[];
  mutex: AsyncMutex;
}
