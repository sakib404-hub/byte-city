import { FactValue } from '../types/events.js';
import { CompiledRule, CompiledRuleset, ConditionNode } from '../types/rules.js';

export interface RuleEvaluationResult {
  matchedRules: CompiledRule[];
  decision: 'APPROVE' | 'HOLD' | 'DECLINE';
  reasonCodes: string[];
  shouldFreeze: boolean;
}

/**
 * Evaluates a CompiledRuleset against precomputed fact values using strict JSON
 * type semantics (Rule Language §1.3 & §1.4).
 */
export function evaluateRuleset(
  ruleset: CompiledRuleset,
  facts: Record<string, FactValue>
): RuleEvaluationResult {
  const matchedRules: CompiledRule[] = [];

  for (const rule of ruleset.sortedEnabledRules) {
    if (evaluateCondition(rule.when, facts)) {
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

  // TODO: Confirm multi-rule decision precedence if multiple stop:false rules match.
  const lastMatched = matchedRules[matchedRules.length - 1];
  const reasonCodes = matchedRules.map((r) => r.then.reason);
  const shouldFreeze =
    lastMatched.then.decision === 'DECLINE' &&
    matchedRules.some((r) => r.then.decision === 'DECLINE' && r.then.freeze);

  return {
    matchedRules,
    decision: lastMatched.then.decision,
    reasonCodes,
    shouldFreeze,
  };
}

export function evaluateCondition(
  node: ConditionNode,
  facts: Record<string, FactValue>
): boolean {
  if ('all' in node) {
    return node.all.every((child) => evaluateCondition(child, facts));
  }
  if ('any' in node) {
    return node.any.some((child) => evaluateCondition(child, facts));
  }
  if ('not' in node) {
    return !evaluateCondition(node.not, facts);
  }

  const factVal = node.fact in facts ? facts[node.fact] : null;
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
