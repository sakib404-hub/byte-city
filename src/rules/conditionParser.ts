import { ConditionNode } from '../types/rules.js';
import { maskQuotedStrings, unmaskText } from './outcomeParser.js';

export type LeafParserFn = (leafText: string) => ConditionNode;

interface ProtectedText {
  masked: string;
  quotes: string[];
  parens: string[];
}

const COLON_GROUP_HEADER_RE =
  /^(?:all\s+of\s+(?:these|the\s+following)|any(?:\s+one)?\s+of\s+(?:these|the\s+following)|at\s+least\s+one\s+of\s+(?:these|the\s+following)|(?:two|three|four|five|six|seven|eight|nine|ten|\d+)\s+things(?:\s+come\s+together|\s+are\s+true|\s+hold)?)\s*:/i;

function protectText(input: string): ProtectedText {
  const { masked: qMasked, literals: quotes } = maskQuotedStrings(input);
  const parens: string[] = [];
  let masked = qMasked.replace(/\(([^()]*)\)/g, (_m, inner: string) => {
    const idx = parens.length;
    parens.push(`(${inner})`);
    return `__P${idx}__`;
  });

  // Protect internal comma/or phrases from Keyword Table §2 so group-list splitting never breaks them
  const internalPhrases = [
    /\b(?:a\s+)?transfers?,\s*MFS\s+cash-?outs?,\s*card\s+payments?\s+(?:or|and)\s+bill\s+payments?\b/gi,
    /,\s*counted\s+on\s+a\s+calendar\s+in\s+Dhaka\s*,/gi,
    /,\s*ignoring\s+case\b/gi,
  ];
  for (const re of internalPhrases) {
    masked = masked.replace(re, (match) => {
      const idx = parens.length;
      parens.push(match);
      return `__P${idx}__`;
    });
  }

  return { masked, quotes, parens };
}

function restoreText(text: string, ctx: ProtectedText): string {
  const withParens = text.replace(/__P(\d+)__/g, (_m, idxStr: string) => {
    return ctx.parens[Number(idxStr)] ?? '';
  });
  return unmaskText(withParens, ctx.quotes);
}

/**
 * Parses natural-English condition text into a nested ConditionNode AST
 * following Night_Watch_Rule_Language.pdf §1.3 & §1.7.
 */
export function parseConditionText(rawCondition: string, parseLeaf: LeafParserFn): ConditionNode {
  const ctx = protectText(rawCondition.trim());
  return parseNode(ctx.masked, ctx, parseLeaf);
}

function parseNode(text: string, ctx: ProtectedText, parseLeaf: LeafParserFn): ConditionNode {
  const s = stripOuterPunctuation(text);

  // Empty list of conditions (§1.7)
  if (/^(?:all|every)\s+of\s+an\s+empty\s+list\s+of\s+conditions\b/i.test(s)) {
    return { all: [] };
  }
  if (/^(?:any(?:\s+one)?|at\s+least\s+one)\s+of\s+an\s+empty\s+list\s+of\s+conditions\b/i.test(s)) {
    return { any: [] };
  }

  // Top-level connectors at depth 0 (outside both/either/colon-groups/value-lists)
  const topAndParts = splitTopLevelConnector(s, 'and');
  if (topAndParts.length > 1) {
    return { all: topAndParts.map((part) => parseNode(part, ctx, parseLeaf)) };
  }

  const topOrParts = splitTopLevelConnector(s, 'or');
  if (topOrParts.length > 1) {
    return { any: topOrParts.map((part) => parseNode(part, ctx, parseLeaf)) };
  }

  // Negation: "it is not the case that ..." / "it's not the case that ..."
  const notMatch = s.match(/^(?:it is not the case that|it['’]s not the case that)\s+([\s\S]+)$/i);
  if (notMatch) {
    return { not: parseNode(notMatch[1], ctx, parseLeaf) };
  }

  // Explicit group headers with colon
  const allHeaderMatch = s.match(
    /^(?:all\s+of\s+(?:these|the\s+following)|(?:two|three|four|five|six|seven|eight|nine|ten|\d+)\s+things(?:\s+come\s+together|\s+are\s+true|\s+hold)?)\s*:\s*([\s\S]+)$/i
  );
  if (allHeaderMatch) {
    const items = splitGroupListItems(allHeaderMatch[1], 'and');
    return { all: items.map((item) => parseNode(item, ctx, parseLeaf)) };
  }

  const anyHeaderMatch = s.match(
    /^(?:any(?:\s+one)?\s+of\s+(?:these|the\s+following)|at\s+least\s+one\s+of\s+(?:these|the\s+following))\s*:\s*([\s\S]+)$/i
  );
  if (anyHeaderMatch) {
    const items = splitGroupListItems(anyHeaderMatch[1], 'or');
    return { any: items.map((item) => parseNode(item, ctx, parseLeaf)) };
  }

  // Balanced "both <A> and <B>"
  if (/^both\s+/i.test(s)) {
    const body = s.replace(/^both\s+/i, '');
    const parts = splitBalancedBinary(body, 'and');
    if (parts.length > 1) {
      return { all: parts.map((p) => parseNode(p, ctx, parseLeaf)) };
    }
  }

  // Balanced "either <A> or <B>"
  if (/^either\s+/i.test(s)) {
    const body = s.replace(/^either\s+/i, '');
    const parts = splitBalancedBinary(body, 'or');
    if (parts.length > 1) {
      return { any: parts.map((p) => parseNode(p, ctx, parseLeaf)) };
    }
  }

  return parseLeaf(restoreText(s, ctx));
}

function stripOuterPunctuation(s: string): string {
  return s.replace(/^[\s,;]+|[\s,;.]+$/g, '').trim();
}

function isInternalOrPhrase(restAfterOr: string): boolean {
  const trimmed = restAfterOr.trimStart();
  return /^(?:more|less|fewer|older|null|equal|logins|transfers|MFS|card\s+payments?|bill\s+payments?|point\s+of\s+sale|POS)\b/i.test(
    trimmed
  );
}

function isClauseStartAfterConnector(rest: string): boolean {
  const trimmed = rest.trimStart();
  if (/^__Q\d+__\b/.test(trimmed)) return false;
  if (isInternalOrPhrase(trimmed)) return false;
  return true;
}

function splitTopLevelConnector(s: string, kind: 'and' | 'or'): string[] {
  const parts: string[] = [];
  let bothDepth = 0;
  let eitherDepth = 0;
  let inColonGroup = false;
  let inValueList = false;
  let lastSplit = 0;

  let i = 0;
  while (i < s.length) {
    if (
      matchWordAt(s, i, 'is one of') ||
      matchWordAt(s, i, 'is none of') ||
      matchWordAt(s, i, 'contains any of')
    ) {
      inValueList = true;
    }

    if (COLON_GROUP_HEADER_RE.test(s.slice(i))) {
      inColonGroup = true;
    }

    if (matchWordAt(s, i, 'both')) {
      bothDepth += 1;
      i += 4;
      continue;
    }
    if (matchWordAt(s, i, 'either')) {
      eitherDepth += 1;
      i += 6;
      continue;
    }

    const onTopMatch = s
      .slice(i)
      .match(/^,?\s+and\s+on\s+top\s+of\s+(?:both\s+of\s+those|that)\b/i);
    if (onTopMatch && bothDepth === 0 && eitherDepth === 0 && !inColonGroup) {
      if (kind === 'and') {
        parts.push(s.slice(lastSplit, i));
        lastSplit = i + onTopMatch[0].length;
        inValueList = false;
      }
      i += onTopMatch[0].length;
      continue;
    }

    if (matchWordAt(s, i, 'and')) {
      const rest = s.slice(i + 3);
      if (inValueList && !looksLikeExplicitClauseStart(rest)) {
        i += 3;
        continue;
      }
      if (bothDepth > 0) {
        bothDepth -= 1;
        i += 3;
        continue;
      }
      if (kind === 'and' && eitherDepth === 0 && !inColonGroup) {
        const cutEnd = i > 0 && s[i - 1] === ',' ? i - 1 : i;
        parts.push(s.slice(lastSplit, cutEnd));
        lastSplit = i + 3;
        inValueList = false;
      }
      i += 3;
      continue;
    }

    if (matchWordAt(s, i, 'or')) {
      const rest = s.slice(i + 2);
      if (!isClauseStartAfterConnector(rest)) {
        i += 2;
        continue;
      }
      if (inValueList && !looksLikeExplicitClauseStart(rest)) {
        i += 2;
        continue;
      }
      if (eitherDepth > 0) {
        eitherDepth -= 1;
        i += 2;
        continue;
      }
      if (kind === 'or' && bothDepth === 0 && !inColonGroup) {
        const cutEnd = i > 0 && s[i - 1] === ',' ? i - 1 : i;
        parts.push(s.slice(lastSplit, cutEnd));
        lastSplit = i + 2;
        inValueList = false;
      }
      i += 2;
      continue;
    }

    i += 1;
  }

  parts.push(s.slice(lastSplit));
  return parts.map(stripOuterPunctuation).filter((p) => p.length > 0);
}

function splitGroupListItems(s: string, connector: 'and' | 'or'): string[] {
  const parts: string[] = [];
  let bothDepth = 0;
  let eitherDepth = 0;
  let inValueList = false;
  let lastSplit = 0;

  let i = 0;
  while (i < s.length) {
    if (
      matchWordAt(s, i, 'is one of') ||
      matchWordAt(s, i, 'is none of') ||
      matchWordAt(s, i, 'contains any of')
    ) {
      inValueList = true;
    }
    if (matchWordAt(s, i, 'both')) {
      bothDepth += 1;
      i += 4;
      continue;
    }
    if (matchWordAt(s, i, 'either')) {
      eitherDepth += 1;
      i += 6;
      continue;
    }

    if (matchWordAt(s, i, 'and')) {
      const rest = s.slice(i + 3);
      if (bothDepth > 0) {
        bothDepth -= 1;
        i += 3;
        continue;
      }
      if (connector === 'and' && eitherDepth === 0) {
        if (!inValueList || looksLikeExplicitClauseStart(rest)) {
          const cutEnd = i > 0 && s[i - 1] === ',' ? i - 1 : i;
          parts.push(s.slice(lastSplit, cutEnd));
          lastSplit = i + 3;
          inValueList = false;
        }
      }
      i += 3;
      continue;
    }

    if (matchWordAt(s, i, 'or')) {
      const rest = s.slice(i + 2);
      if (!isClauseStartAfterConnector(rest)) {
        i += 2;
        continue;
      }
      if (eitherDepth > 0) {
        eitherDepth -= 1;
        i += 2;
        continue;
      }
      if (connector === 'or' && bothDepth === 0) {
        if (!inValueList || looksLikeExplicitClauseStart(rest)) {
          const cutEnd = i > 0 && s[i - 1] === ',' ? i - 1 : i;
          parts.push(s.slice(lastSplit, cutEnd));
          lastSplit = i + 2;
          inValueList = false;
        }
      }
      i += 2;
      continue;
    }

    if (s[i] === ',' && bothDepth === 0 && eitherDepth === 0) {
      const rest = s.slice(i + 1).trimStart();
      if (/^(?:and|or)\b/i.test(rest)) {
        i += 1;
        continue;
      }
      if (!inValueList || looksLikeExplicitClauseStart(rest)) {
        parts.push(s.slice(lastSplit, i));
        lastSplit = i + 1;
        inValueList = false;
      }
    }

    i += 1;
  }

  parts.push(s.slice(lastSplit));
  return parts.map(stripOuterPunctuation).filter((p) => p.length > 0);
}

function splitBalancedBinary(s: string, connector: 'and' | 'or'): string[] {
  let bothDepth = 0;
  let eitherDepth = 0;
  let inValueList = false;

  for (let i = 0; i < s.length; i += 1) {
    if (
      matchWordAt(s, i, 'is one of') ||
      matchWordAt(s, i, 'is none of') ||
      matchWordAt(s, i, 'contains any of')
    ) {
      inValueList = true;
    }
    if (matchWordAt(s, i, 'both')) {
      bothDepth += 1;
      i += 4;
      continue;
    }
    if (matchWordAt(s, i, 'either')) {
      eitherDepth += 1;
      i += 6;
      continue;
    }
    if (matchWordAt(s, i, 'and')) {
      const rest = s.slice(i + 3);
      if (connector === 'and' && bothDepth === 0 && eitherDepth === 0) {
        if (!inValueList || looksLikeExplicitClauseStart(rest)) {
          const cutEnd = i > 0 && s[i - 1] === ',' ? i - 1 : i;
          return [
            stripOuterPunctuation(s.slice(0, cutEnd)),
            stripOuterPunctuation(rest),
          ];
        }
      }
      if (bothDepth > 0) bothDepth -= 1;
      i += 3;
      continue;
    }
    if (matchWordAt(s, i, 'or')) {
      const rest = s.slice(i + 2);
      if (!isClauseStartAfterConnector(rest)) {
        i += 2;
        continue;
      }
      if (connector === 'or' && bothDepth === 0 && eitherDepth === 0) {
        if (!inValueList || looksLikeExplicitClauseStart(rest)) {
          const cutEnd = i > 0 && s[i - 1] === ',' ? i - 1 : i;
          return [
            stripOuterPunctuation(s.slice(0, cutEnd)),
            stripOuterPunctuation(rest),
          ];
        }
      }
      if (eitherDepth > 0) eitherDepth -= 1;
      i += 2;
      continue;
    }
  }

  return [s];
}

function matchWordAt(str: string, index: number, phrase: string): boolean {
  if (index > 0 && /[A-Za-z0-9_]/.test(str[index - 1])) {
    return false;
  }
  const slice = str.slice(index, index + phrase.length);
  if (slice.toLowerCase() !== phrase.toLowerCase()) {
    return false;
  }
  const afterIdx = index + phrase.length;
  if (afterIdx < str.length && /[A-Za-z0-9_]/.test(str[afterIdx])) {
    return false;
  }
  return true;
}

function looksLikeExplicitClauseStart(rest: string): boolean {
  const trimmed = rest.trimStart();
  if (/^__Q\d+__\b/.test(trimmed)) return false;
  return /^(?:the|this|it|it's|its|their|customer|account|either|both|all|any|not|a|an|whether|someone)\b/i.test(
    trimmed
  );
}
