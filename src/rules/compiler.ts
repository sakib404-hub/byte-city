import {
  CompiledRule,
  CompiledRuleset,
  ConditionNode,
  RawRule,
  RawRuleset,
} from '../types/rules.js';
import { parseConditionText } from './conditionParser.js';
import { isProjectableFact } from './keywords.js';
import { parseLeafClause } from './leafParser.js';
import { parseRuleOutcomeAndSplit } from './outcomeParser.js';

/**
 * Deterministic English-to-AST compiler (Rule Language §1.7 & §2).
 * Unknown concepts or windows not defined in the Keyword Table compile to a
 * missing-fact leaf rather than throwing 422 COMPILATION_FAILED.
 */
export function compileRuleset(raw: RawRuleset): CompiledRuleset {
  const compiledRules: CompiledRule[] = [];

  for (const rule of raw.rules) {
    if (!rule.enabled) {
      continue;
    }
    compiledRules.push(compileSingleRule(rule));
  }

  // Sort by priority ASC, ties broken by id in ascending Unicode code-point order.
  compiledRules.sort((a, b) => {
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const referencedSet = new Set<string>();
  for (const rule of compiledRules) {
    collectReferencedFacts(rule.when, referencedSet);
  }

  return {
    version: raw.version,
    default: { ...raw.default },
    sortedEnabledRules: compiledRules,
    referencedFacts: Array.from(referencedSet),
  };
}

export function compileSingleRule(rule: RawRule): CompiledRule {
  const parsed = parseRuleOutcomeAndSplit(rule.text);
  const when = parseConditionText(parsed.conditionText, parseLeafClause);

  return {
    id: rule.id,
    priority: rule.priority,
    enabled: rule.enabled,
    when,
    then: {
      decision: parsed.decision,
      reason: parsed.reason,
      freeze: parsed.freeze,
    },
    stop: parsed.stop,
  };
}

function collectReferencedFacts(node: ConditionNode, out: Set<string>): void {
  if ('fact' in node) {
    if (isProjectableFact(node.fact)) {
      out.add(node.fact);
    }
    return;
  }
  if ('all' in node) {
    for (const child of node.all) {
      collectReferencedFacts(child, out);
    }
    return;
  }
  if ('any' in node) {
    for (const child of node.any) {
      collectReferencedFacts(child, out);
    }
    return;
  }
  if ('not' in node) {
    collectReferencedFacts(node.not, out);
  }
}
