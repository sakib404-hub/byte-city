import { ConditionNode, RuleOperator } from '../types/rules.js';
import { maskQuotedStrings, unmaskText } from './outcomeParser.js';

interface ExtractedOpAndValue {
  subject: string;
  op: RuleOperator;
  rawValue: string;
}

const EVENT_TYPE_ALIASES: Array<[RegExp, string]> = [
  [/\bincoming\s+remittances?\b|\bremittances?\b/i, 'REMITTANCE_IN'],
  [/\bsalary\s+credits?\b/i, 'SALARY_CREDIT'],
  [/\banalyst\s+verdicts?\b/i, 'ANALYST_VERDICT'],
  [/\bbeneficiary\s+adds?\b|\badding\s+a\s+beneficiary\b/i, 'BENEFICIARY_ADD'],
  [/\bdevice\s+changes?\b/i, 'DEVICE_CHANGE'],
  [/\bpassword\s+resets?\b/i, 'PASSWORD_RESET'],
  [/\bsim\s+swaps?\b/i, 'SIM_SWAP'],
  [/\bmfs\s+cash-?outs?\b|\bcash-?outs?\b/i, 'MFS_CASHOUT'],
  [/\bcard\s+payments?\b|\bcard\s+transactions?\b/i, 'CARD_TXN'],
  [/\bbill\s+payments?\b/i, 'BILL_PAY'],
  [/\blog-?ins?\b|\blogging\s+in\b/i, 'LOGIN'],
  [/\btransfers?\b/i, 'TRANSFER'],
];

const SEGMENT_ALIASES: Array<[RegExp, string]> = [
  [/\bstudents?\b/i, 'STUDENT'],
  [/\bsalaried\b/i, 'SALARIED'],
  [/\bbusiness(?:es)?\b/i, 'BUSINESS'],
  [/\belderly\b/i, 'ELDERLY'],
  [/\bexpat(?:riate)?\s+famil(?:y|ies)\b/i, 'EXPAT_FAMILY'],
  [/\bgeneral\b/i, 'GENERAL'],
];

const AGE_BAND_ALIASES: Array<[RegExp, string]> = [
  [/\b(?:aged\s+)?18\s*(?:to|-)\s*25\b/i, '18-25'],
  [/\b(?:aged\s+)?26\s*(?:to|-)\s*35\b/i, '26-35'],
  [/\b(?:aged\s+)?36\s*(?:to|-)\s*45\b/i, '36-45'],
  [/\b(?:aged\s+)?46\s*(?:to|-)\s*59\b/i, '46-59'],
  [/\b(?:aged\s+)?60\s*(?:\+|or\s+more|or\s+older)\b/i, '60+'],
];

const RAIL_ALIASES: Array<[RegExp, string]> = [
  [/\bnpsb\b/i, 'NPSB'],
  [/\bbeftn\b/i, 'BEFTN'],
  [/\brtgs\b/i, 'RTGS'],
  [/\binternal\b/i, 'INTERNAL'],
];

const ENTRY_MODE_ALIASES: Array<[RegExp, string]> = [
  [/\bonline\b/i, 'ONLINE'],
  [/\b(?:point\s+of\s+sale|pos)\b/i, 'POS'],
];

const VERDICT_ALIASES: Array<[RegExp, string]> = [
  [/\bfraud\b/i, 'FRAUD'],
  [/\blegit(?:imate)?\b/i, 'LEGIT'],
];

/**
 * Parses an atomic natural-English leaf clause into { fact, op, value }.
 * Unknown/un-tabled concepts map to "unknown.<slug>" rather than throwing 422.
 */
export function parseLeafClause(rawLeaf: string): ConditionNode {
  const leaf = rawLeaf.trim().replace(/[.\s]+$/, '');

  // Handle explicit age band predicates like "the customer is aged 60 or more" / "customer is aged 18 to 25"
  if (
    /\b(?:aged|age\s+band)\b/i.test(leaf) &&
    !/\b(?:is\s+one\s+of|is\s+none\s+of|is\s+missing)\b/i.test(leaf)
  ) {
    for (const [re, band] of AGE_BAND_ALIASES) {
      if (re.test(leaf)) {
        const op: RuleOperator = /\b(?:is\s+not|isn['’]t|other\s+than)\b/i.test(leaf) ? 'neq' : 'eq';
        return { fact: 'event.customer.age_band', op, value: band };
      }
    }
  }

  const extracted = extractOperatorAndValue(leaf);
  if (!extracted) {
    return parseImplicitLeaf(leaf);
  }

  const fact = resolveFactWithContext(extracted.subject, extracted.rawValue);
  if (extracted.op === 'is_missing') {
    return { fact, op: 'is_missing', value: null };
  }

  if (extracted.op === 'in' || extracted.op === 'not_in' || extracted.op === 'contains_any') {
    const arr = parseListValue(extracted.rawValue, fact, extracted.op === 'contains_any');
    return { fact, op: extracted.op, value: arr };
  }

  const value = parseScalarValue(extracted.rawValue, fact);
  return { fact, op: extracted.op, value };
}

function resolveFactWithContext(subject: string, rawValue: string): string {
  const direct = resolveFactName(subject);
  if (!direct.startsWith('unknown.')) {
    return direct;
  }

  const subj = subject.trim().toLowerCase();
  const rhs = rawValue.trim();

  // "the customer is elderly" / "the customer is a student"
  if (/^(?:the\s+)?customer$/.test(subj) && SEGMENT_ALIASES.some(([re]) => re.test(rhs))) {
    return 'event.customer.segment';
  }
  // "the transfer was sent by RTGS" / "it is sent by NPSB"
  if (/^(?:the\s+transfer|it|this)$/.test(subj) && RAIL_ALIASES.some(([re]) => re.test(rhs))) {
    return 'event.rail';
  }
  // "the card was used online" / "the card payment was made at a point of sale"
  if (/\bcard\b/.test(subj) && ENTRY_MODE_ALIASES.some(([re]) => re.test(rhs))) {
    return 'event.entry_mode';
  }
  // "this event is a transfer" / "the event is a card payment"
  if (/^(?:this\s+event|the\s+event|this|it)$/.test(subj) && EVENT_TYPE_ALIASES.some(([re]) => re.test(rhs))) {
    return 'event.type';
  }
  // "the payee is new"
  if (/^(?:the\s+)?payee$/.test(subj) && /\bnew\b/i.test(rhs)) {
    return 'counterparty.is_new';
  }

  return direct;
}

function extractOperatorAndValue(leaf: string): ExtractedOpAndValue | null {
  const { masked, literals } = maskQuotedStrings(leaf);
  const restore = (s: string) => unmaskText(s, literals).trim();

  // 1. is_missing
  const missingMatch = masked.match(
    /^([\s\S]+?)\s+(?:is\s+missing\s+or\s+null|is\s+null\s+or\s+missing|is\s+missing)\s*$/i
  );
  if (missingMatch) {
    return { subject: restore(missingMatch[1]), op: 'is_missing', rawValue: '' };
  }

  // 2. Empty list/string operators (§1.7)
  const emptyContains = masked.match(
    /^([\s\S]+?)\s+contains\s+any\s+of\s+an\s+empty\s+list[\s\S]*$/i
  );
  if (emptyContains) {
    return { subject: restore(emptyContains[1]), op: 'contains_any', rawValue: '[]' };
  }
  const emptyNotIn = masked.match(
    /^([\s\S]+?)\s+(?:is\s+)?none\s+of\s+an\s+empty\s+list[\s\S]*$/i
  );
  if (emptyNotIn) {
    return { subject: restore(emptyNotIn[1]), op: 'not_in', rawValue: '[]' };
  }
  const emptyIn = masked.match(
    /^([\s\S]+?)\s+(?:is\s+)?one\s+of\s+an\s+empty\s+list[\s\S]*$/i
  );
  if (emptyIn) {
    return { subject: restore(emptyIn[1]), op: 'in', rawValue: '[]' };
  }

  // 3. contains_any
  const containsMatch = masked.match(
    /^([\s\S]+?)\s+contains\s+any\s+of(?:\s+these|\s+the\s+following)?(?:\s*,\s*ignoring\s+case)?\s*:?\s*([\s\S]+)$/i
  );
  if (containsMatch) {
    return {
      subject: restore(containsMatch[1]),
      op: 'contains_any',
      rawValue: restore(containsMatch[2]),
    };
  }

  // 4. not_in / in
  const notInMatch = masked.match(
    /^([\s\S]+?)\s+(?:is\s+none\s+of|is\s+not\s+one\s+of)(?:\s+these|\s+the\s+following)?\s*:?\s*([\s\S]+)$/i
  );
  if (notInMatch) {
    return {
      subject: restore(notInMatch[1]),
      op: 'not_in',
      rawValue: restore(notInMatch[2]),
    };
  }
  const inMatch = masked.match(
    /^([\s\S]+?)\s+is\s+one\s+of(?:\s+these|\s+the\s+following)?\s*:?\s*([\s\S]+)$/i
  );
  if (inMatch) {
    return {
      subject: restore(inMatch[1]),
      op: 'in',
      rawValue: restore(inMatch[2]),
    };
  }

  // 5. neq
  const neqMatch = masked.match(
    /^([\s\S]+?)\s+(?:is\s+not\s+equal\s+to|is\s+something\s+other\s+than|equals\s+something\s+other\s+than|is\s+not|isn['’]t)\s+([\s\S]+)$/i
  );
  if (neqMatch) {
    return {
      subject: restore(neqMatch[1]),
      op: 'neq',
      rawValue: restore(neqMatch[2]),
    };
  }

  // 6. Numeric comparisons (match last occurrence to avoid inner filter numbers like ">= 10000")
  const numericPatterns: Array<{ re: RegExp; op: RuleOperator }> = [
    {
      re: /\b(?:is\s+|was\s+|made\s+|sent\s+)?at\s+least\s+(-?\d+)\b(?:\s+(?:Taka|minutes?(?:\s+ago)?|times?|days?|percent))?/i,
      op: 'gte',
    },
    {
      re: /\b(?:is\s+|was\s+)?(?:no\s+more\s+than|at\s+most)\s+(-?\d+)\b(?:\s+(?:Taka|minutes?(?:\s+ago)?|times?|days?|percent))?/i,
      op: 'lte',
    },
    {
      re: /\b(?:is\s+|was\s+)?(-?\d+)\s+(?:(?:Taka|minutes?(?:\s+ago)?|times?|days?|percent)\s+)?or\s+more\b/i,
      op: 'gte',
    },
    {
      re: /\b(?:is\s+|was\s+)?(-?\d+)\s+(?:(?:Taka|minutes?(?:\s+ago)?|times?|days?|percent)\s+)?or\s+(?:less|fewer)\b/i,
      op: 'lte',
    },
    {
      re: /\b(?:is\s+|was\s+)?(?:more\s+than|greater\s+than)\s+(-?\d+)\b(?:\s+(?:Taka|minutes?(?:\s+ago)?|times?|days?|percent))?/i,
      op: 'gt',
    },
    {
      re: /\b(?:is\s+|was\s+)?(?:less\s+than|fewer\s+than)\s+(-?\d+)\b(?:\s+(?:Taka|minutes?(?:\s+ago)?|times?|days?|percent))?/i,
      op: 'lt',
    },
  ];

  let bestMatch: { index: number; len: number; num: string; op: RuleOperator } | null = null;
  for (const { re, op } of numericPatterns) {
    const globalRe = new RegExp(re.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = globalRe.exec(masked)) !== null) {
      const prefixWindow = masked.slice(Math.max(0, m.index - 10), m.index);
      if (/\baged\s+$/i.test(prefixWindow)) continue;
      if (!bestMatch || m.index > bestMatch.index) {
        bestMatch = { index: m.index, len: m[0].length, num: m[1], op };
      }
    }
  }
  if (bestMatch) {
    const before = masked.slice(0, bestMatch.index).trim();
    const after = masked.slice(bestMatch.index + bestMatch.len).trim();
    const combinedSubject = [before, after].filter(Boolean).join(' ');
    return {
      subject: restore(combinedSubject),
      op: bestMatch.op,
      rawValue: bestMatch.num,
    };
  }

  // 7. Explicit equality
  const eqExplicit = masked.match(
    /^([\s\S]+?)\s+(?:is\s+equal\s+to|equals)\s+([\s\S]+)$/i
  );
  if (eqExplicit) {
    return {
      subject: restore(eqExplicit[1]),
      op: 'eq',
      rawValue: restore(eqExplicit[2]),
    };
  }

  const eqIsWas = masked.match(/^([\s\S]+)\s+(?:is|was)\s+([\s\S]+)$/i);
  if (eqIsWas) {
    const rhs = restore(eqIsWas[2]);
    if (
      !/^(?:a\s+transfer\s+to\s+a\s+payee|confirmed\s+(?:as\s+a\s+)?fraudster|exactly\s+customer)/i.test(
        rhs
      )
    ) {
      return {
        subject: restore(eqIsWas[1]),
        op: 'eq',
        rawValue: rhs,
      };
    }
  }

  return null;
}

function parseImplicitLeaf(leaf: string): ConditionNode {
  if (/\bnever\s+paid\s+before\b|\bnew\s+payee\b|\bpayee\s+is\s+new\b/i.test(leaf)) {
    return { fact: 'counterparty.is_new', op: 'eq', value: true };
  }
  if (/\bconfirmed\s+(?:this\s+payee\s+as\s+a\s+fraudster|fraud(?:ster)?)\b/i.test(leaf)) {
    return { fact: 'counterparty.confirmed_fraud', op: 'eq', value: true };
  }
  if (/\blogin\s+(?:failed|did\s+not\s+work|did\s+not\s+succeed)\b/i.test(leaf)) {
    return { fact: 'event.success', op: 'eq', value: false };
  }
  if (/\blogin\s+(?:worked|succeeded)\b/i.test(leaf)) {
    return { fact: 'event.success', op: 'eq', value: true };
  }
  if (/\bhome\s+(?:city|district|geo|location)\b/i.test(leaf)) {
    return { fact: 'txn.geo_is_home', op: 'eq', value: true };
  }
  for (const [re, rail] of RAIL_ALIASES) {
    if (/\b(?:sent\s+by|via|over|rail)\b/i.test(leaf) && re.test(leaf)) {
      return { fact: 'event.rail', op: 'eq', value: rail };
    }
  }
  for (const [re, mode] of ENTRY_MODE_ALIASES) {
    if (/\b(?:card|used)\b/i.test(leaf) && re.test(leaf)) {
      return { fact: 'event.entry_mode', op: 'eq', value: mode };
    }
  }
  if (/\b(?:this|the)\s+event\s+is\b|\bit(?:'s|\s+is)\s+a\b/i.test(leaf)) {
    for (const [re, evType] of EVENT_TYPE_ALIASES) {
      if (re.test(leaf)) {
        return { fact: 'event.type', op: 'eq', value: evType };
      }
    }
  }
  return { fact: `unknown.${slugify(leaf)}`, op: 'eq', value: true };
}

function parseListValue(
  raw: string,
  fact: string,
  asStringsOnly: boolean
): Array<string | number | boolean | null> {
  const trimmed = raw.trim();
  if (trimmed === '[]') return [];

  const { masked, literals } = maskQuotedStrings(trimmed);
  const tokens = masked
    .split(/\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+/i)
    .map((t) => unmaskText(t, literals).trim())
    .filter((t) => t.length > 0);

  return tokens.map((tok) => {
    const val = parseScalarValue(tok, fact);
    if (asStringsOnly && typeof val !== 'string') {
      return String(val);
    }
    return val;
  });
}

function parseScalarValue(raw: string, fact: string): string | number | boolean | null {
  const s = raw.trim().replace(/[.\s]+$/, '');

  // Explicit type tags (§1.7)
  const numTag = s.match(/^the\s+number\s+(-?\d+)$/i);
  if (numTag) return Number(numTag[1]);

  const strTag = s.match(/^the\s+string\s+"((?:[^"\\]|\\.)*)"$/i);
  if (strTag) return strTag[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');

  const boolTag = s.match(/^the\s+boolean\s+(true|false)$/i);
  if (boolTag) return boolTag[1].toLowerCase() === 'true';

  const quoted = s.match(/^"((?:[^"\\]|\\.)*)"$/);
  if (quoted) return quoted[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');

  if (/^true$/i.test(s)) return true;
  if (/^false$/i.test(s)) return false;
  if (/^null$/i.test(s)) return null;

  const num = s.match(/^(-?\d+)(?:\s+(?:Taka|minutes?|days?|times?|percent))?$/i);
  if (num) return Number(num[1]);

  if (fact === 'event.type') {
    for (const [re, code] of EVENT_TYPE_ALIASES) {
      if (re.test(s)) return code;
    }
  }
  if (fact === 'event.rail') {
    for (const [re, code] of RAIL_ALIASES) {
      if (re.test(s)) return code;
    }
  }
  if (fact === 'event.customer.segment') {
    for (const [re, code] of SEGMENT_ALIASES) {
      if (re.test(s)) return code;
    }
  }
  if (fact === 'event.customer.age_band') {
    for (const [re, code] of AGE_BAND_ALIASES) {
      if (re.test(s)) return code;
    }
  }
  if (fact === 'event.entry_mode') {
    for (const [re, code] of ENTRY_MODE_ALIASES) {
      if (re.test(s)) return code;
    }
  }
  if (fact === 'event.verdict') {
    for (const [re, code] of VERDICT_ALIASES) {
      if (re.test(s)) return code;
    }
  }
  if (fact === 'counterparty.is_new' && /\bnew\b/i.test(s)) {
    return true;
  }

  return s;
}

/**
 * Resolves a natural-English fact/feature phrase to its exact Keyword Table name,
 * or "unknown.<slug>" if not defined in Night_Watch_Rule_Language.pdf §2.
 */
export function resolveFactName(rawSubject: string): string {
  const s = rawSubject.trim().toLowerCase();

  const windowMatch =
    s.match(/\b(?:in|over|during|within)\s+the\s+(?:last\s+|past\s+|previous\s+|preceding\s+)?(\d+)\s+minutes?\b/) ??
    s.match(/\b(?:last|past|previous|preceding)\s+(\d+)\s+minutes?\b/);
  const win = windowMatch ? Number(windowMatch[1]) : null;
  const inclusiveMentioned =
    /\b(?:current\s+event\s+(?:also\s+)?counts|including\s+(?:this|the\s+current)\s+(?:event|one|transfer|payment|cash-?out)|this\s+(?:event|one|transfer|payment|cash-?out)\s+also\s+counts)\b/.test(
      s
    );
  const isAllFourOutgoing =
    /\boutgoing\s+payments?\b/.test(s) ||
    (/\btransfers?\b/.test(s) && /\bcash-?outs?\b/.test(s) && /\bcard\b/.test(s) && /\bbill\b/.test(s));

  if (win !== null) {
    if (
      /\bdifferent\b|\bdistinct\b|\bnumber\s+of\s+(?:different\s+)?(?:values\s+of\s+)?(?:mfs\s+)?agents?\b/.test(
        s
      ) &&
      /\bmfs\s+cash-?outs?\b|\bagent/.test(s)
    ) {
      return win === 90 ? 'f.agents_90m' : `unknown.agents_${win}m`;
    }
    if (/\bdifferent\b|\bdistinct\b/.test(s) && /\bcustomers?\b/.test(s) && /\bdevice\b/.test(s)) {
      return win === 60 ? 'f.dev_people_60m' : `unknown.dev_people_${win}m`;
    }
    if (/\bdifferent\b|\bdistinct\b/.test(s) && /\bdevices?\b/.test(s) && /\bcustomer\b/.test(s)) {
      return win === 60 ? 'f.devices_60m' : `unknown.devices_${win}m`;
    }
    if (
      /\bdifferent\b|\bdistinct\b/.test(s) &&
      /\b(?:accounts?|senders?|payers?)\b/.test(s) &&
      /\b(?:payee|counterparty)\b/.test(s)
    ) {
      if (win === 15) return 'f.senders_15m';
      if (win === 30) return 'f.cp_senders_30m';
      if (win === 60) return inclusiveMentioned ? 'f.senders_to_cp_60m' : 'f.payers_60m';
      return `unknown.cp_senders_${win}m`;
    }

    if (/\b(?:largest|max(?:imum)?)\b/.test(s) && /\bcard\b/.test(s)) {
      if (win === 30) return 'f.card_max_30m';
      if (win === 120) return 'f.card_max_120m';
      return `unknown.card_max_${win}m`;
    }
    if (/\b(?:largest|max(?:imum)?)\b/.test(s) && /\b(?:mfs|cash-?out)\b/.test(s)) {
      return win === 45 ? 'f.cash_max_45m' : `unknown.cash_max_${win}m`;
    }
    if (/\b(?:largest|max(?:imum)?)\b/.test(s) && /\btransfer/.test(s)) {
      return win === 60 ? 'f.tr_max_60m' : `unknown.tr_max_${win}m`;
    }

    if (/\bsum\b|\btotal\s+amount\b/.test(s)) {
      if (/\bnever\s+paid\b|\bfirst[-_\s]?seen\b|\bnew\s+payee\b/.test(s)) {
        return win === 90 ? 'f.out_new_sum_90m' : `unknown.out_new_sum_${win}m`;
      }
      if (/\blogins?\b/.test(s) && /\bcustomer\b/.test(s)) {
        return win === 60 ? 'f.cust_amt_60m' : `unknown.cust_amt_${win}m`;
      }
      if (isAllFourOutgoing || /\bcard\s+payments?\b/.test(s)) {
        if (win === 15) return 'f.out_sum_15m';
        if (win === 30) return inclusiveMentioned ? 'f.out_sum_30m_inc' : 'f.out_sum_30m';
        if (win === 60) return 'f.out_sum_60m';
        if (win === 90) return 'f.out_sum_90m';
        return `unknown.out_sum_${win}m`;
      }
    }

    if (isAllFourOutgoing) {
      if (win === 10) return 'f.out_count_10m';
      if (win === 15) return 'f.out_count_15m';
      if (win === 20) return 'f.out_count_20m';
      if (win === 25) return 'f.out_count_25m';
      if (win === 30) return 'f.out_count_30m';
      if (win === 60) return 'f.out_cnt_60m';
      return `unknown.out_count_${win}m`;
    }

    if (/\bcard\b/.test(s) && /\b(?:at\s+most\s+100|100\s+or\s+less|small)\b/.test(s)) {
      return win === 10 ? 'f.small_card_10m' : `unknown.small_card_${win}m`;
    }
    if (/\bcard\s+(?:payments?|transactions?)\b/.test(s)) {
      if (win === 5) return 'f.card_cnt_5m';
      if (win === 10) return 'f.card_count_10m';
      if (win === 15) return 'f.card_txn_15m';
      if (win === 30) return 'f.card_30m';
      return `unknown.card_count_${win}m`;
    }

    if (/\bbill\s+payments?\b/.test(s)) {
      return win === 20 ? 'f.bills_20m' : `unknown.bills_${win}m`;
    }

    if (/\bdevice\b/.test(s) && /\b(?:at\s+least\s+10000|10000\s+or\s+more|10000)\b/.test(s)) {
      return win === 60 ? 'f.dev_big_60m' : `unknown.dev_big_${win}m`;
    }

    if (/\bfailed\b/.test(s) && /\blog\s*in|login\b/.test(s)) {
      if (/\bsame\s+device\b|\bthis\s+device\b|\bfrom\s+the\s+device\b|\bof\s+the\s+(?:same\s+)?device\b/.test(s)) {
        return win === 30 ? 'f.dev_fail_30m' : `unknown.dev_fail_${win}m`;
      }
      if (win === 20) return 'f.failed_logins_20m';
      if (win === 25) return 'f.failed_25m';
      if (win === 30) return 'f.failed_logins_30m';
      if (win === 45) return 'f.failed_logins_45m';
      if (win === 60) return 'f.failed_logins_60m';
      return `unknown.failed_logins_${win}m`;
    }

    if (/\bmfs\s+cash-?outs?\b|\bcash-?outs?\b/.test(s)) {
      if (/\bsame\s+customer\b/.test(s) && win === 60) return 'f.cash_count_60m';
      if (/\bsame\s+account\b|\bthis\s+account\b/.test(s) && win === 10) return 'f.cashouts_10m';
      if (win === 60) return 'f.cash_count_60m';
      if (win === 10) return 'f.cashouts_10m';
      return `unknown.cashouts_${win}m`;
    }
  }

  if (/\bsim\s+(?:was\s+swapped|card\s+was\s+replaced|swap)\b/.test(s)) {
    return 'f.mins_since_sim_swap';
  }
  if (
    /\b(?:latest|last|most\s+recent)\b/.test(s) &&
    /\bnew\s+device\b|\bdevice\s+after\b/.test(s)
  ) {
    return 'f.new_device';
  }
  if (
    /\bdevice\s+(?:was\s+changed|change)\b/.test(s) &&
    !/\bbefore\s+the\s+change\b|\bafter\s+the\s+change\b/.test(s)
  ) {
    return 'f.mins_since_device_change';
  }
  if (
    /\b(?:latest|last|most\s+recent)\b/.test(s) &&
    /\bpassword\s+reset\b/.test(s) &&
    /\bmethod\b|\bhow\b/.test(s)
  ) {
    return 'f.last_reset_method';
  }
  if (
    /\bpassword\s+(?:was\s+reset|reset)\b/.test(s) &&
    !/\bhow\s+the\s+password\s+was\s+reset\b|\bmethod\b/.test(s)
  ) {
    return 'f.mins_since_reset';
  }
  if (/\b(?:latest|last|most\s+recent)\b/.test(s) && /\bmemo\b/.test(s)) {
    return /\bmfs\s+cash-?out\b|\boutgoing\b/.test(s) ? 'f.last_out_memo' : 'f.last_memo';
  }
  if (/\b(?:minutes?|ago)\b|\bsince\b|\b(?:latest|last|most\s+recent)\b/.test(s)) {
    if (/\bfailed\s+log\s*in|failed\s+login\b/.test(s)) return 'f.mins_since_fail';
    if (/\bsuccessful\s+log\s*in|logged\s+in\b/.test(s)) return 'f.mins_since_login';
    if (isAllFourOutgoing) return 'f.mins_since_out';
  }
  if (/\badded\b.*\bbeneficiary\b|\bbeneficiary\b.*\b(?:since|ago|minutes?)\b/.test(s)) {
    return 'counterparty.mins_since_beneficiary_add';
  }

  if (/\bcould\s+still\s+spend\b|\bavailable\s+balance\b|\baccount\s+balance\b/.test(s)) {
    return 'account.balance';
  }
  if (/\bhour\b.*\bdhaka\b|\bdhaka\s+hour\b|\bhour\s+of\s+(?:the\s+)?(?:transaction|event)\b/.test(s)) {
    return 'txn.hour';
  }
  if (
    (/\bgeo\b.*\bhome\s+geo\b|\bfrom\s+(?:the\s+)?customer['’]?s\s+home\b|\bhome\s+city\s+or\s+district\b|\bgeo\s+(?:matches|equals)\s+(?:the\s+)?customer['’]?s\s+(?:home|usual)\b/.test(
      s
    )) &&
    !/\busual\s+city\b/.test(s)
  ) {
    return 'txn.geo_is_home';
  }
  if (/\bpercent(?:age)?\b.*\baverage\s+monthly\s+outgoing\b|\bamount\s+as\s+a\s+percent/.test(s)) {
    return 'txn.amount_pct_of_monthly_avg';
  }
  if (/\bconfirmed\b.*\bfraudster\b|\bconfirmed\s+fraud\b/.test(s)) {
    return 'counterparty.confirmed_fraud';
  }
  if (/\bdate\s+this\s+customer\s+first\s+paid\b|\bfirst\s+seen\s+date\b/.test(s)) {
    return 'event.counterparty.first_seen';
  }
  if (/\bcalendar\s+in\s+dhaka\b|\bfirst\s+paid\s+this\s+payee\b/.test(s)) {
    return 'counterparty.first_seen_days';
  }
  if (/\bwhether\s+(?:the\s+)?payee\s+is\s+new\b|\bpayee\s+is\s+new\b|\bnever\s+paid\s+before\b/.test(s)) {
    return 'counterparty.is_new';
  }

  if (/\bevent\s+type\b|\bkind\s+of\s+event\b/.test(s)) return 'event.type';
  if (/\bmemo\b|\bfree\s+text\b/.test(s)) return 'event.memo';
  if (/\bamount\b/.test(s)) return 'event.amount';
  if (/\brail\b/.test(s)) return 'event.rail';
  if (/\bsegment\b/.test(s)) return 'event.customer.segment';
  if (/\bage\s+band\b/.test(s)) return 'event.customer.age_band';
  if (/\baccount\s+was\s+opened\b|\baccount\s+age\b/.test(s)) return 'event.customer.account_age_days';
  if (/\blast\s+active\b/.test(s)) return 'event.customer.last_active_days';
  if (/\baverage\s+monthly\s+outgoing\b/.test(s)) return 'event.customer.avg_monthly_out';
  if (/\bhome\s+(?:geo|city|district)\b|\busual\s+city\s+or\s+district\b/.test(s)) {
    return 'event.customer.home_geo';
  }
  if (/\bcustomer\s+(?:id|identifier)\b/.test(s)) return 'event.customer.id';
  if (/\bmerchant(?:'s)?\s+category\b|\bwhat\s+the\s+merchant\s+sells\b/.test(s)) {
    return 'event.merchant.category';
  }
  if (/\bmerchant(?:'s)?\s+country\b/.test(s)) return 'event.merchant.country';
  if (/\bmerchant\b/.test(s)) return 'event.merchant.id';
  if (/\bentry\s+mode\b|\bhow\s+the\s+card\s+was\s+used\b/.test(s)) return 'event.entry_mode';
  if (/\bcard\s+(?:used|id)\b|\bthe\s+card\b/.test(s)) return 'event.card_id';
  if (/\bmfs\s+agent\b|\bagent\s+id\b/.test(s)) return 'event.agent_id';
  if (/\bbiller\s+category\b|\bwhat\s+kind\s+of\s+bill\b/.test(s)) return 'event.biller_category';
  if (/\bremittance\s+came\s+from\b|\bsource\s+country\b/.test(s)) return 'event.source_country';
  if (/\bwho\s+paid\s+the\s+salary\b|\bsalary\s+source\b/.test(s)) return 'event.source';
  if (/\bwhether\s+the\s+login\s+worked\b|\blogin\s+succeeded\b/.test(s)) return 'event.success';
  if (/\bdevice\s+before\s+the\s+change\b|\bold\s+device\b/.test(s)) return 'event.old_device_id';
  if (/\bdevice\s+after\s+the\s+change\b/.test(s)) return 'event.new_device_id';
  if (/\bhow\s+the\s+password\s+was\s+reset\b|\breset\s+method\b/.test(s)) return 'event.method';
  if (/\bbeneficiary(?:'s)?\s+bank\b|\bsaved\s+payee(?:'s)?\s+bank\b/.test(s)) {
    return 'event.beneficiary.bank';
  }
  if (/\bbeneficiary(?:'s)?\s+name\b|\bsaved\s+payee(?:'s)?\s+name\b/.test(s)) {
    return 'event.beneficiary.name';
  }
  if (/\bbeneficiary(?:'s)?\s+account\b|\baccount\s+saved\s+as\s+a\s+payee\b/.test(s)) {
    return 'event.beneficiary.account_id';
  }
  if (/\bpayee(?:'s)?\s+bank\b|\bcounterparty\s+bank\b/.test(s)) return 'event.counterparty.bank';
  if (/\bpayee(?:'s)?\s+name\b|\bcounterparty\s+name\b/.test(s)) return 'event.counterparty.name';
  if (/\bdate\s+this\s+customer\s+first\s+paid\b|\bfirst\s+seen\s+date\b/.test(s)) {
    return 'event.counterparty.first_seen';
  }
  if (/\bpayee(?:'s)?\s+account\b|\bcounterparty\s+account\b/.test(s)) {
    return 'event.counterparty.account_id';
  }
  if (/\bref(?:erenced)?\s+seq\b|\bearlier\s+event\s+the\s+verdict\s+is\s+about\b/.test(s)) {
    return 'event.ref_seq';
  }
  if (/\banalyst\s+verdict\b|\bverdict\b/.test(s)) return 'event.verdict';
  if (/\bwhere\s+this\s+event\s+was\s+made\b|\bcity\b|\bdistrict\b|\bgeo\b/.test(s)) {
    return 'event.geo';
  }
  if (/\bdevice\s+used\b|\bdevice\s+id\b|\bthe\s+device\b/.test(s)) return 'event.device_id';
  if (/\bcustomer(?:'s)?\s+own\s+account\b|\baccount\s+id\b|\bthe\s+account\b/.test(s)) {
    return 'event.account_id';
  }

  return `unknown.${slugify(s)}`;
}

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'fact'
  );
}
