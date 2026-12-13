// DynamoDB's "typed JSON" (M8.1), the format the AWS CLI uses for items:
// every value is wrapped in a small object that says its type.
//   "br1"          → { "S": "br1" }        S = string
//   5              → { "N": "5" }          N = number (sent as text!)
//   true           → { "BOOL": true }
//   ["br1", "br2"] → { "L": [{ "S": "br1" }, { "S": "br2" }] }   L = list
//   { a: 1 }       → { "M": { "a": { "N": "1" } } }              M = map
// In the Lambda functions the AWS SDK's Document client does this for us
// (M4.4). The laptop scripts use the AWS CLI instead (no new packages), so
// these two small functions convert plain values to and from typed JSON.

/** One value in typed JSON. A union of the five shapes we use. */
export type TypedValue =
  | { S: string }
  | { N: string }
  | { BOOL: boolean }
  | { L: TypedValue[] }
  | { M: Record<string, TypedValue> };

/** Plain value → typed JSON. Throws on values DynamoDB can't store this way. */
export function toTyped(value: unknown): TypedValue {
  if (typeof value === 'string') return { S: value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new Error('Cannot store NaN or Infinity');
    return { N: String(value) };
  }
  if (typeof value === 'boolean') return { BOOL: value };
  if (Array.isArray(value)) return { L: value.map(toTyped) };
  if (value !== null && typeof value === 'object') {
    return { M: toTypedItem(value as Record<string, unknown>) };
  }
  // undefined and null: the Document client refuses undefined too (M3 lesson 2).
  throw new Error(`Cannot store a value of type ${String(value)}`);
}

/** A whole item: each field converted with toTyped. */
export function toTypedItem(
  item: Record<string, unknown>,
): Record<string, TypedValue> {
  // Object.entries gives [name, value] pairs; Object.fromEntries builds an
  // object back from such pairs.
  return Object.fromEntries(
    Object.entries(item).map(([name, value]) => [name, toTyped(value)]),
  );
}

/** Typed JSON → plain value. */
export function fromTyped(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    throw new Error('Not a typed DynamoDB value');
  }
  const typed = value as Record<string, unknown>;
  if ('S' in typed) return typed.S;
  if ('N' in typed) return Number(typed.N);
  if ('BOOL' in typed) return typed.BOOL;
  if ('NULL' in typed) return null;
  if ('L' in typed && Array.isArray(typed.L)) return typed.L.map(fromTyped);
  if ('M' in typed) return fromTypedItem(typed.M);
  throw new Error(
    `Unsupported DynamoDB type: ${Object.keys(typed).join(', ')}`,
  );
}

/** A whole typed item → a plain item. */
export function fromTypedItem(item: unknown): Record<string, unknown> {
  if (item === null || typeof item !== 'object') {
    throw new Error('Not a typed DynamoDB item');
  }
  return Object.fromEntries(
    Object.entries(item).map(([name, value]) => [name, fromTyped(value)]),
  );
}
