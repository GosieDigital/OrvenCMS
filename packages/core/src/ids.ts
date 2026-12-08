import { randomBytes } from 'node:crypto';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let lastTimestamp = -1;
let counter = 0;

/**
 * Generates an RFC 9562 UUIDv7: time-ordered, so primary-key indexes stay
 * compact and records sort by creation time.
 *
 * Within one process, ids are strictly monotonic: the 12-bit `rand_a` field is
 * used as a counter for ids created in the same millisecond (RFC 9562 §6.2,
 * method 1). On counter overflow the timestamp is advanced by one millisecond.
 */
export function generateId(now: number = Date.now()): string {
  let timestampMs = Math.max(now, lastTimestamp);
  if (timestampMs === lastTimestamp) {
    counter += 1;
    if (counter > 0xfff) {
      timestampMs += 1;
      counter = 0;
    }
  } else {
    // Start in the lower half so many ids fit before overflow.
    counter = randomBytes(2).readUInt16BE(0) & 0x7ff;
  }
  lastTimestamp = timestampMs;

  const bytes = randomBytes(16);
  let timestamp = BigInt(timestampMs);
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = Number(timestamp & 0xffn);
    timestamp >>= 8n;
  }
  bytes[6] = 0x70 | ((counter >> 8) & 0x0f); // version 7 + counter high bits
  bytes[7] = counter & 0xff;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };
