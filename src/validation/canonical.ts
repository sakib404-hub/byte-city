/**
 * Deterministic canonical JSON serialization for exact payload comparison
 * in idempotency and 409 PAYLOAD_MISMATCH detection.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts: string[] = [];
  for (const key of keys) {
    if (obj[key] !== undefined) {
      parts.push(`${JSON.stringify(key)}:${canonicalizeJson(obj[key])}`);
    }
  }
  return `{${parts.join(',')}}`;
}
