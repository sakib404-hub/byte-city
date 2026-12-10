export type EventType =
  | 'SESSION_START'
  | 'RULES_UPDATE'
  | 'SESSION_END'
  | 'LOGIN'
  | 'SIM_SWAP'
  | 'DEVICE_CHANGE'
  | 'PASSWORD_RESET'
  | 'BENEFICIARY_ADD'
  | 'TRANSFER'
  | 'MFS_CASHOUT'
  | 'CARD_TXN'
  | 'BILL_PAY'
  | 'SALARY_CREDIT'
  | 'REMITTANCE_IN'
  | 'ANALYST_VERDICT';

export type CustomerSegment =
  | 'STUDENT'
  | 'SALARIED'
  | 'BUSINESS'
  | 'ELDERLY'
  | 'EXPAT_FAMILY'
  | 'GENERAL';

export type AgeBand = '18-25' | '26-35' | '36-45' | '46-59' | '60+';
export type TransferRail = 'NPSB' | 'BEFTN' | 'RTGS' | 'INTERNAL';
export type CardEntryMode = 'ONLINE' | 'POS';
export type AnalystVerdict = 'FRAUD' | 'LEGIT';

export type Decision = 'APPROVE' | 'HOLD' | 'DECLINE' | 'ACK';

export type FraudReasonCode =
  | 'ACCOUNT_TAKEOVER'
  | 'MULE_ACTIVITY'
  | 'SOCIAL_ENGINEERING_SCAM'
  | 'CARD_TESTING'
  | 'DORMANT_REACTIVATION'
  | 'NONE';

export type SystemReasonCode =
  | 'ACCOUNT_FROZEN'
  | 'INSUFFICIENT_FUNDS'
  | 'HOLD_CAPACITY_EXCEEDED';

export type ReasonCode = FraudReasonCode | SystemReasonCode;

export type ErrorCode =
  | 'MALFORMED_JSON'
  | 'MISSING_FIELD'
  | 'INVALID_FIELD'
  | 'UNKNOWN_TYPE'
  | 'UNKNOWN_SESSION'
  | 'UNKNOWN_ACCOUNT'
  | 'PAYLOAD_MISMATCH'
  | 'STALE_SEQ'
  | 'COMPILATION_FAILED';

export interface CustomerBlock {
  id: string;
  segment: CustomerSegment;
  age_band: AgeBand;
  account_age_days: number;
  last_active_days: number;
  avg_monthly_out: number;
  home_geo: string;
}

export interface CounterpartyBlock {
  account_id: string;
  bank: string;
  name: string;
  first_seen: string | null;
}

export interface BeneficiaryBlock {
  account_id: string;
  bank: string;
  name: string;
}

export interface MerchantBlock {
  id: string;
  category: string;
  country: string;
}

export interface AccountConfig {
  account_id: string;
  customer_id: string;
  balance: number;
}

export interface SessionConfig {
  night_start: string;
  night_end: string;
  hold_capacity_per_hour: number;
  gap_timeout_ms: number;
  accounts: AccountConfig[];
  rules: {
    version: string;
    default: {
      decision: 'APPROVE' | 'HOLD' | 'DECLINE';
      reason: FraudReasonCode;
    };
    rules: Array<{
      id: string;
      priority: number;
      enabled: boolean;
      text: string;
    }>;
  };
}

export interface EventEnvelope {
  session_id: string;
  seq: number;
  type: EventType;
  ts: string;
  received_at: string;
  [key: string]: unknown;
}

export interface FreezeAction {
  type: 'FREEZE';
  account_id: string;
}

export type FactValue = string | number | boolean | null;

export interface DecideResponse {
  decision: Decision;
  reason_codes: ReasonCode[];
  matched_rules: string[];
  actions: FreezeAction[];
  balance_after?: number;
  facts?: Record<string, FactValue>;
  explanation?: string;
}

export interface ErrorResponse {
  error: ErrorCode;
}

export class HttpApiError extends Error {
  public readonly status: 400 | 409 | 422;
  public readonly code: ErrorCode;

  constructor(status: 400 | 409 | 422, code: ErrorCode, message?: string) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}
