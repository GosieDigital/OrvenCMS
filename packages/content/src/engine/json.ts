/** JSON-compatible values: what entries, blocks and definitions are made of. */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = Record<string, JsonValue>;

const encoder = new TextEncoder();

export function jsonByteLength(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).byteLength;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/**
 * True when `value` is plain JSON data no deeper than `maxDepth`: no functions,
 * class instances, symbols, `undefined`, non-finite numbers or `__proto__` keys.
 */
export function isJsonValue(value: unknown, maxDepth: number): boolean {
  if (maxDepth < 0) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item, maxDepth - 1));
  if (isPlainObject(value)) {
    return Object.entries(value).every(
      ([key, item]) => key !== '__proto__' && isJsonValue(item, maxDepth - 1),
    );
  }
  return false;
}
