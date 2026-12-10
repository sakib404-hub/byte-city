import { FactValue, ReasonCode } from '../types/events.js';
import { CompiledRule, CompiledRuleset, ConditionNode, RuleDecision } from '../types/rules.js';

export interface RuleEvaluationResult {
  matchedRules: CompiledRule[];
  decision: RuleDecision;
  reasonCodes: ReasonCode[];
  shouldFreeze: boolean;
}

const DECISION_SEVERITY: Record<RuleDecision, number> = {
  APPROVE: 0,
  HOLD: 1,
  DECLINE: 2,
};

/**
 * Evaluates a CompiledRuleset against fact values using strict JSON
 * type semantics (Rule Language §1.3 & §1.4).
 */
export function evaluateRuleset(
  ruleset: CompiledRuleset,
  factsOrResolver: Record<string, FactValue> | ((factName: string) => FactValue)
): RuleEvaluationResult {
  const resolveFact =
    typeof factsOrResolver === 'function'
      ? factsOrResolver
      : (name: string) => (name in factsOrResolver ? factsOrResolver[name] : null);

  const matchedRules: CompiledRule[] = [];

  for (const rule of ruleset.sortedEnabledRules) {
    if (evaluateCondition(rule.when, resolveFact)) {
      matchedRules.push(rule);
      if (rule.stop) {
        break;
      }
    }
  }

  if (matchedRules.length === 0) {
    return {
      matchedRules: [],
      decision: ruleset.default.decision,
      reasonCodes: [ruleset.default.reason],
      shouldFreeze: false,
    };
  }

  let decision: RuleDecision = matchedRules[0].then.decision;
  for (let i = 1; i < matchedRules.length; i += 1) {
    const candidate = matchedRules[i].then.decision;
    if (DECISION_SEVERITY[candidate] > DECISION_SEVERITY[decision]) {
      decision = candidate;
    }
  }

  const seenReasons = new Set<ReasonCode>();
  const nonNoneReasons: ReasonCode[] = [];
  for (const rule of matchedRules) {
    if (rule.then.reason !== 'NONE' && !seenReasons.has(rule.then.reason)) {
      seenReasons.add(rule.then.reason);
      nonNoneReasons.push(rule.then.reason);
    }
  }
  const reasonCodes: ReasonCode[] = nonNoneReasons.length > 0 ? nonNoneReasons : ['NONE'];

  const shouldFreeze =
    decision === 'DECLINE' &&
    matchedRules.some((r) => r.then.decision === 'DECLINE' && r.then.freeze);

  return {
    matchedRules,
    decision,
    reasonCodes,
    shouldFreeze,
  };
}

export function evaluateCondition(
  node: ConditionNode,
  factsOrResolver: Record<string, FactValue> | ((factName: string) => FactValue)
): boolean {
  const resolveFact =
    typeof factsOrResolver === 'function'
      ? factsOrResolver
      : (name: string) => (name in factsOrResolver ? factsOrResolver[name] : null);

  if ('all' in node) {
    return node.all.every((child) => evaluateCondition(child, resolveFact));
  }
  if ('any' in node) {
    return node.any.some((child) => evaluateCondition(child, resolveFact));
  }
  if ('not' in node) {
    return !evaluateCondition(node.not, resolveFact);
  }

  const factVal = resolveFact(node.fact);
  if (node.op === 'is_missing') {
    return factVal === null || factVal === undefined;
  }

  // Missing, null, or undefined facts evaluate to false for EVERY other operator (including neq, not_in).
  if (factVal === null || factVal === undefined) {
    return false;
  }

  switch (node.op) {
    case 'eq':
      return typeof factVal === typeof node.value && factVal === node.value;
    case 'neq':
      return typeof factVal === typeof node.value && factVal !== node.value;
    case 'gt':
      return typeof factVal === 'number' && typeof node.value === 'number' && factVal > node.value;
    case 'gte':
      return typeof factVal === 'number' && typeof node.value === 'number' && factVal >= node.value;
    case 'lt':
      return typeof factVal === 'number' && typeof node.value === 'number' && factVal < node.value;
    case 'lte':
      return typeof factVal === 'number' && typeof node.value === 'number' && factVal <= node.value;
    case 'in':
      return (
        Array.isArray(node.value) &&
        node.value.some((item) => typeof item === typeof factVal && item === factVal)
      );
    case 'not_in':
      return (
        Array.isArray(node.value) &&
        !node.value.some((item) => typeof item === typeof factVal && item === factVal)
      );
    case 'contains_any': {
      if (typeof factVal !== 'string' || !Array.isArray(node.value)) {
        return false;
      }
      const haystack = factVal.normalize('NFC').toLowerCase();
      return node.value.some(
        (needle) =>
          typeof needle === 'string' &&
          haystack.includes(needle.normalize('NFC').toLowerCase())
      );
    }
    default:
      return false;
  }
}
