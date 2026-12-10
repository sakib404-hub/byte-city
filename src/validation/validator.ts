import { isValid, parse } from 'date-fns';
import { z } from 'zod';
import { EventEnvelope, EventType, HttpApiError } from '../types/events.js';

export const VALID_EVENT_TYPES = new Set<EventType>([
  'SESSION_START',
  'RULES_UPDATE',
  'SESSION_END',
  'LOGIN',
  'SIM_SWAP',
  'DEVICE_CHANGE',
  'PASSWORD_RESET',
  'BENEFICIARY_ADD',
  'TRANSFER',
  'MFS_CASHOUT',
  'CARD_TXN',
  'BILL_PAY',
  'SALARY_CREDIT',
  'REMITTANCE_IN',
  'ANALYST_VERDICT',
]);

export const MONEY_IN_TYPES = new Set<EventType>(['SALARY_CREDIT', 'REMITTANCE_IN']);

export const MONEY_OUT_TYPES = new Set<EventType>([
  'TRANSFER',
  'MFS_CASHOUT',
  'CARD_TXN',
  'BILL_PAY',
]);

export function isMoneyEvent(type: EventType): boolean {
  return MONEY_IN_TYPES.has(type) || MONEY_OUT_TYPES.has(type);
}

const wholeIntSchema = z
  .number()
  .refine((n) => Number.isFinite(n) && Number.isInteger(n), {
    message: 'Expected a whole integer',
  });

const nonNegativeIntSchema = wholeIntSchema.refine((n) => n >= 0, {
  message: 'Expected a non-negative integer',
});

const positiveIntSchema = wholeIntSchema.refine((n) => n > 0, {
  message: 'Expected a positive integer',
});

const nonEmptyStringSchema = z.string().min(1);

const ISO_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/;
const YYYY_MM_DD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const isoTimestampSchema = z.string().refine((val) => {
  if (!ISO_TIMESTAMP_REGEX.test(val)) return false;
  const parsed = parse(val.slice(0, 19), "yyyy-MM-dd'T'HH:mm:ss", new Date());
  if (!isValid(parsed)) return false;
  if (val.endsWith('Z')) return true;
  const offsetMatch = /([+-])(\d{2}):(\d{2})$/.exec(val);
  if (!offsetMatch) return false;
  const offH = Number(offsetMatch[2]);
  const offM = Number(offsetMatch[3]);
  return offH <= 23 && offM <= 59;
}, 'Invalid ISO-8601 timestamp');

const dateOnlySchema = z.string().refine((val) => {
  if (!YYYY_MM_DD_REGEX.test(val)) return false;
  const parsed = parse(val, 'yyyy-MM-dd', new Date());
  return isValid(parsed);
}, 'Invalid YYYY-MM-DD date');

const customerSchema = z.looseObject({
  id: nonEmptyStringSchema,
  segment: z.enum([
    'STUDENT',
    'SALARIED',
    'BUSINESS',
    'ELDERLY',
    'EXPAT_FAMILY',
    'GENERAL',
  ]),
  age_band: z.enum(['18-25', '26-35', '36-45', '46-59', '60+']),
  account_age_days: nonNegativeIntSchema,
  last_active_days: nonNegativeIntSchema,
  avg_monthly_out: nonNegativeIntSchema,
  home_geo: nonEmptyStringSchema,
});

const counterpartySchema = z.looseObject({
  account_id: nonEmptyStringSchema,
  bank: nonEmptyStringSchema,
  name: nonEmptyStringSchema,
  // Key is required; value may be YYYY-MM-DD or null.
  first_seen: z.union([dateOnlySchema, z.null()]),
});

const beneficiarySchema = z.looseObject({
  account_id: nonEmptyStringSchema,
  bank: nonEmptyStringSchema,
  name: nonEmptyStringSchema,
});

const merchantSchema = z.looseObject({
  id: nonEmptyStringSchema,
  category: nonEmptyStringSchema,
  country: nonEmptyStringSchema,
});

const fraudReasonSchema = z.enum([
  'ACCOUNT_TAKEOVER',
  'MULE_ACTIVITY',
  'SOCIAL_ENGINEERING_SCAM',
  'CARD_TESTING',
  'DORMANT_REACTIVATION',
  'NONE',
]);

const rulesetSchema = z.looseObject({
  version: nonEmptyStringSchema,
  default: z.looseObject({
    decision: z.enum(['APPROVE', 'HOLD', 'DECLINE']),
    reason: fraudReasonSchema,
  }),
  rules: z.array(
    z.looseObject({
      id: nonEmptyStringSchema,
      priority: wholeIntSchema,
      enabled: z.boolean(),
      text: z.string(),
    })
  ),
});

const sessionConfigSchema = z.looseObject({
  night_start: isoTimestampSchema,
  night_end: isoTimestampSchema,
  hold_capacity_per_hour: nonNegativeIntSchema,
  gap_timeout_ms: nonNegativeIntSchema,
  accounts: z.array(
    z.looseObject({
      account_id: nonEmptyStringSchema,
      customer_id: nonEmptyStringSchema,
      balance: nonNegativeIntSchema,
    })
  ),
  rules: rulesetSchema,
});

const envelopeSchema = z.looseObject({
  session_id: nonEmptyStringSchema,
  seq: positiveIntSchema,
  type: z.string(),
  ts: isoTimestampSchema,
  received_at: isoTimestampSchema,
});

const eventPayloadSchemas: Record<EventType, z.ZodType> = {
  SESSION_START: z.looseObject({ config: sessionConfigSchema }),
  RULES_UPDATE: z.looseObject({ rules: rulesetSchema }),
  SESSION_END: z.looseObject({}),
  LOGIN: z.looseObject({
    customer: customerSchema,
    device_id: nonEmptyStringSchema,
    geo: nonEmptyStringSchema,
    success: z.boolean(),
  }),
  SIM_SWAP: z.looseObject({
    customer: customerSchema,
  }),
  DEVICE_CHANGE: z.looseObject({
    customer: customerSchema,
    old_device_id: nonEmptyStringSchema,
    new_device_id: nonEmptyStringSchema,
  }),
  PASSWORD_RESET: z.looseObject({
    customer: customerSchema,
    device_id: nonEmptyStringSchema,
    method: nonEmptyStringSchema,
  }),
  BENEFICIARY_ADD: z.looseObject({
    customer: customerSchema,
    beneficiary: beneficiarySchema,
  }),
  TRANSFER: z.looseObject({
    customer: customerSchema,
    account_id: nonEmptyStringSchema,
    amount: positiveIntSchema,
    rail: z.enum(['NPSB', 'BEFTN', 'RTGS', 'INTERNAL']),
    device_id: nonEmptyStringSchema,
    geo: nonEmptyStringSchema,
    counterparty: counterpartySchema,
    memo: z.string().nullable().optional(),
  }),
  MFS_CASHOUT: z.looseObject({
    customer: customerSchema,
    account_id: nonEmptyStringSchema,
    amount: positiveIntSchema,
    agent_id: nonEmptyStringSchema,
    geo: nonEmptyStringSchema,
    memo: z.string().nullable().optional(),
  }),
  CARD_TXN: z.looseObject({
    customer: customerSchema,
    account_id: nonEmptyStringSchema,
    amount: positiveIntSchema,
    card_id: nonEmptyStringSchema,
    merchant: merchantSchema,
    entry_mode: z.enum(['ONLINE', 'POS']),
  }),
  BILL_PAY: z.looseObject({
    customer: customerSchema,
    account_id: nonEmptyStringSchema,
    amount: positiveIntSchema,
    biller_category: nonEmptyStringSchema,
  }),
  SALARY_CREDIT: z.looseObject({
    customer: customerSchema,
    account_id: nonEmptyStringSchema,
    amount: positiveIntSchema,
    source: nonEmptyStringSchema,
  }),
  REMITTANCE_IN: z.looseObject({
    customer: customerSchema,
    account_id: nonEmptyStringSchema,
    amount: positiveIntSchema,
    source_country: nonEmptyStringSchema,
  }),
  ANALYST_VERDICT: z.looseObject({
    ref_seq: positiveIntSchema,
    verdict: z.enum(['FRAUD', 'LEGIT']),
  }),
};

function getValueAtPath(root: unknown, path: readonly PropertyKey[]): unknown {
  let current: unknown = root;
  for (const segment of path) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<PropertyKey, unknown>)[segment];
  }
  return current;
}

function parseWithExactError(schema: z.ZodType, raw: Record<string, unknown>): void {
  const result = schema.safeParse(raw);
  if (result.success) {
    return;
  }

  for (const issue of result.error.issues) {
    const value = getValueAtPath(raw, issue.path);
    if (value === undefined || value === null) {
      const pathStr = issue.path.map(String).join('.');
      throw new HttpApiError(400, 'MISSING_FIELD', `Missing or null field: ${pathStr}`);
    }
  }

  const firstIssue = result.error.issues[0];
  const pathStr = firstIssue.path.map(String).join('.');
  throw new HttpApiError(
    400,
    'INVALID_FIELD',
    `Invalid field${pathStr ? ` (${pathStr})` : ''}: ${firstIssue.message}`
  );
}

/**
 * Validates any incoming POST /decide payload against the Night Watch schema
 * using Zod and date-fns, throwing the exact 400 error code required.
 */
export function validateEventRequest(body: unknown): EventEnvelope {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpApiError(400, 'MALFORMED_JSON');
  }

  const record = body as Record<string, unknown>;

  if (!('type' in record) || record.type === null || record.type === undefined) {
    throw new HttpApiError(400, 'MISSING_FIELD', 'Missing required field: type');
  }
  if (typeof record.type !== 'string') {
    throw new HttpApiError(400, 'INVALID_FIELD', 'Field type must be a string');
  }
  if (!VALID_EVENT_TYPES.has(record.type as EventType)) {
    throw new HttpApiError(400, 'UNKNOWN_TYPE', `Unknown event type: ${record.type}`);
  }

  parseWithExactError(envelopeSchema, record);
  parseWithExactError(eventPayloadSchemas[record.type as EventType], record);

  return record as EventEnvelope;
}
