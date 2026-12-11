import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256-bit random token, URL-safe. Used for session cookies and CSRF tokens. */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/**
 * Tokens are stored only as SHA-256 hashes, so a database leak does not reveal
 * usable session tokens. High-entropy random tokens need no salt or KDF.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

/** Constant-time string comparison. */
export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface SignedTokenOptions {
  /** HMAC key with at least 32 bytes of entropy. */
  secret: string;
  /** Purpose label; a token issued for one purpose is rejected for another. */
  purpose: string;
}

/**
 * Compact signed, expiring tokens (`<payload>.<signature>`, HMAC-SHA256) for
 * short-lived capabilities such as preview links. The payload is readable by
 * whoever holds the token, so it must not contain secrets.
 */
export function signToken(
  payload: Record<string, unknown>,
  expiresAt: Date,
  options: SignedTokenOptions,
): string {
  const body = Buffer.from(
    JSON.stringify({
      ...payload,
      purpose: options.purpose,
      exp: Math.floor(expiresAt.getTime() / 1000),
    }),
  ).toString('base64url');
  const signature = createHmac('sha256', options.secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

/** Returns the payload of a valid, unexpired token for `purpose`, else null. */
export function verifySignedToken(
  token: string,
  options: SignedTokenOptions,
  now: Date = new Date(),
): Record<string, unknown> | null {
  if (token.length > 4096) return null;
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  const expected = createHmac('sha256', options.secret).update(body).digest('base64url');
  if (!safeEqual(signature, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown;
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
    const record = payload as Record<string, unknown>;
    if (record.purpose !== options.purpose) return null;
    if (typeof record.exp !== 'number' || record.exp * 1000 <= now.getTime()) return null;
    return record;
  } catch {
    return null;
  }
}
