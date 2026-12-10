import { FraudReasonCode } from '../types/events.js';
import { RuleDecision } from '../types/rules.js';

export interface ParsedRuleParts {
  conditionText: string;
  decision: RuleDecision;
  reason: FraudReasonCode;
  freeze: boolean;
  stop: boolean;
}

const REASON_PATTERNS: Array<{ pattern: RegExp; reason: FraudReasonCode }> = [
  { pattern: /\baccount takeover\b/i, reason: 'ACCOUNT_TAKEOVER' },
  { pattern: /\bmule activity\b/i, reason: 'MULE_ACTIVITY' },
  { pattern: /\bsocial engineering scam\b/i, reason: 'SOCIAL_ENGINEERING_SCAM' },
  { pattern: /\bcard testing\b/i, reason: 'CARD_TESTING' },
  { pattern: /\bdormant reactivation\b/i, reason: 'DORMANT_REACTIVATION' },
  { pattern: /\bno fraud reason\b/i, reason: 'NONE' },
];

/**
 * Masks double-quoted string literals so outcome/connector keywords inside
 * quoted memo/name values never affect rule parsing.
 */
export function maskQuotedStrings(text: string): { masked: string; literals: string[] } {
  const literals: string[] = [];
  const masked = text.replace(/"((?:[^"\\]|\\.)*)"/g, (_match, inner: string) => {
    const idx = literals.length;
    literals.push(inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
    return `__Q${idx}__`;
  });
  return { masked, literals };
}

export function unmaskText(text: string, literals: string[]): string {
  return text.replace(/__Q(\d+)__/g, (_m, idxStr: string) => {
    const val = literals[Number(idxStr)] ?? '';
    return `"${val}"`;
  });
}

/**
 * Extracts decision, reason, freeze, stop, and the isolated condition text
 * from a natural-English rule following Night_Watch_Rule_Language.pdf §1.7.
 */
export function parseRuleOutcomeAndSplit(rawText: string): ParsedRuleParts {
  const { masked, literals } = maskQuotedStrings(rawText.trim());

  // 1. Extract stop flag (always explicitly stated per §1.7).
  let stop: boolean | null = null;
  if (/\bdon['’]?t check any further rules\b|\bdo not check any further rules\b/i.test(masked)) {
    stop = true;
  } else if (/\bkeep checking the rest\b/i.test(masked)) {
    stop = false;
  }
  if (stop === null) {
    throw new Error(`Could not determine stop flag in rule: ${rawText}`);
  }

  // 2. Extract freeze flag (only valid on DECLINE rules).
  const freeze = /\bfreeze the account\b/i.test(masked);

  // 3. Extract decision.
  let decision: RuleDecision | null = null;
  if (/\bdecline(?:\s+it|\s+the\s+\w+)?\b/i.test(masked)) {
    decision = 'DECLINE';
  } else if (/\bhold(?:\s+it|\s+the\s+\w+)?\b/i.test(masked)) {
    decision = 'HOLD';
  } else if (/\bapprove(?:\s+it|\s+the\s+\w+)?\b/i.test(masked)) {
    decision = 'APPROVE';
  }
  if (decision === null) {
    throw new Error(`Could not determine decision in rule: ${rawText}`);
  }

  // 4. Extract reason code.
  let reason: FraudReasonCode | null = null;
  for (const entry of REASON_PATTERNS) {
    if (entry.pattern.test(masked)) {
      reason = entry.reason;
      break;
    }
  }
  if (reason === null) {
    throw new Error(`Could not determine reason code in rule: ${rawText}`);
  }

  // 5. Isolate condition text (supports condition-first and outcome-first phrasings).
  const conditionMasked = isolateConditionText(masked);
  const conditionText = unmaskText(conditionMasked, literals).trim();
  if (!conditionText) {
    throw new Error(`Empty condition extracted from rule: ${rawText}`);
  }

  return {
    conditionText,
    decision,
    reason,
    freeze: decision === 'DECLINE' ? freeze : false,
    stop,
  };
}

function isolateConditionText(masked: string): string {
  // Remove trailing stop sentence if present ("Once that matches, don't check any further rules." etc.)
  let working = masked
    .replace(
      /[.,;]?\s*(?:once\s+(?:that|it)\s+matches\s*,?\s*)?(?:and\s+)?(?:don['’]?t|do\s+not)\s+check\s+any\s+further\s+rules\.?\s*$/i,
      ''
    )
    .replace(
      /[.,;]?\s*(?:once\s+(?:that|it)\s+matches\s*,?\s*)?(?:and\s+)?keep\s+checking\s+the\s+rest\.?\s*$/i,
      ''
    )
    .trim();

  // Case A: Outcome-first ("Decline it as ... when/if <COND>")
  const outcomeFirstMatch = working.match(
    /^(?:then\s+)?(?:approve|hold|decline)\b[\s\S]*?\b(?:when|if)\b\s+([\s\S]+)$/i
  );
  if (outcomeFirstMatch) {
    return outcomeFirstMatch[1].replace(/[.\s]+$/, '').trim();
  }

  // Case B: Condition-first ("If <COND>, then <OUTCOME>" or "When <COND>, <OUTCOME>")
  working = working.replace(/^(?:if|when)\s+/i, '').trim();

  // Strip outcome clause at the end (", then approve/hold/decline ..." or ", approve/hold/decline ..." or ". Approve/hold/decline ...")
  const outcomeSuffixRegex =
    /(?:,\s*then\s+|,\s+|\.\s+)(?:approve|hold|decline)\s+(?:it|this|the\s+\w+)[\s\S]*$/i;
  if (outcomeSuffixRegex.test(working)) {
    working = working.replace(outcomeSuffixRegex, '').trim();
  }

  return working.replace(/[.\s]+$/, '').trim();
}
