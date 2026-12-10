import { FraudReasonCode } from './events.js';

export type RuleDecision = 'APPROVE' | 'HOLD' | 'DECLINE';

export type RuleOperator =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'not_in'
  | 'contains_any'
  | 'is_missing';

export type ConditionValue =
  | string
  | number
  | boolean
  | null
  | Array<string | number | boolean | null>;

export type ConditionNode =
  | {
      fact: string;
      op: RuleOperator;
      value: ConditionValue;
    }
  | {
      all: ConditionNode[];
    }
  | {
      any: ConditionNode[];
    }
  | {
      not: ConditionNode;
    };

export interface RawRule {
  id: string;
  priority: number;
  enabled: boolean;
  text: string;
}

export interface RawRuleset {
  version: string;
  default: {
    decision: RuleDecision;
    reason: FraudReasonCode;
  };
  rules: RawRule[];
}

export interface CompiledRule {
  id: string;
  priority: number;
  enabled: boolean;
  when: ConditionNode;
  then: {
    decision: RuleDecision;
    reason: FraudReasonCode;
    freeze: boolean;
  };
  stop: boolean;
}

export interface CompiledRuleset {
  version: string;
  default: {
    decision: RuleDecision;
    reason: FraudReasonCode;
  };
  /** Enabled rules sorted by priority ASC, then id ASC (Unicode code-point order). */
  sortedEnabledRules: CompiledRule[];
  /** Built-in facts and f.* features referenced by enabled rules. */
  referencedFacts: string[];
}
