import { describe, expect, it } from 'vitest';
import {
  checkPasswordPolicy,
  hashPassword,
  needsRehash,
  verifyDummyPassword,
  verifyPassword,
} from './password.js';
import { generateToken, hashToken, safeEqual, signToken, verifySignedToken } from './tokens.js';

const FAST = { logN: 10, blockSize: 8, parallelization: 1, keyLength: 32, saltLength: 16 };

describe('password hashing', () => {
  it('hashes with a random salt and verifies in constant time', async () => {
    const first = await hashPassword('correct horse battery staple', FAST);
    const second = await hashPassword('correct horse battery staple', FAST);
    expect(first).toMatch(/^\$scrypt\$ln=10,r=8,p=1\$/);
    expect(first).not.toBe(second);
    expect(first).not.toContain('correct horse');
    await expect(verifyPassword('correct horse battery staple', first)).resolves.toBe(true);
    await expect(verifyPassword('wrong password', first)).resolves.toBe(false);
  });

  it('rejects malformed or tampered hashes instead of throwing', async () => {
    await expect(verifyPassword('x', 'plaintext')).resolves.toBe(false);
    await expect(
      verifyPassword('x', '$scrypt$ln=30,r=8,p=1$AAAA$AAAAAAAAAAAAAAAAAAAAAA=='),
    ).resolves.toBe(false);
    await expect(verifyDummyPassword('anything')).resolves.toBe(false);
  });

  it('flags hashes with weaker parameters for upgrade', async () => {
    const weak = await hashPassword('correct horse battery staple', FAST);
    expect(needsRehash(weak)).toBe(true);
    expect(needsRehash(weak, FAST)).toBe(false);
  });

  it('enforces a password policy', () => {
    expect(checkPasswordPolicy('short')).toMatch(/at least 12/);
    expect(checkPasswordPolicy('aaaaaaaaaaaaaaaa')).toMatch(/different/);
    expect(checkPasswordPolicy('a-quiet-river-at-dawn', ['maria.rossi@example.com', 'Maria'])).toBe(
      null,
    );
    expect(checkPasswordPolicy('Maria Rossi 2026!!', ['Maria Rossi'])).toMatch(/name or email/);
    expect(checkPasswordPolicy('a sufficiently long passphrase')).toBeNull();
  });
});

describe('tokens', () => {
  it('generates high-entropy tokens and stores only hashes', () => {
    const token = generateToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashToken(token)).not.toBe(token);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
  });

  it('signs expiring, purpose-bound tokens', () => {
    const options = { secret: 'x'.repeat(32), purpose: 'preview' };
    const now = new Date('2026-12-01T12:00:00Z');
    const token = signToken({ entryId: 'e1' }, new Date(now.getTime() + 60_000), options);
    expect(verifySignedToken(token, options, now)).toMatchObject({ entryId: 'e1' });
    // Expired, wrong purpose, wrong secret, tampered payload.
    expect(verifySignedToken(token, options, new Date(now.getTime() + 120_000))).toBeNull();
    expect(verifySignedToken(token, { ...options, purpose: 'other' }, now)).toBeNull();
    expect(verifySignedToken(token, { ...options, secret: 'y'.repeat(32) }, now)).toBeNull();
    const [body, signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ entryId: 'e2', purpose: 'preview', exp: 9_999_999_999 }),
    ).toString('base64url');
    expect(verifySignedToken(`${forged}.${signature ?? ''}`, options, now)).toBeNull();
    expect(verifySignedToken(`${body ?? ''}.`, options, now)).toBeNull();
  });
});
