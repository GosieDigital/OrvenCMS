import { describe, expect, it } from 'vitest';
import { AuthenticationError, ConfigurationError, OrvenError } from '@orven/core';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import {
  createLocalJwtAuthenticator,
  createOidcAuthenticator,
  extractBearerToken,
  MAX_LOCAL_TOKEN_LIFETIME_SECONDS,
  PASSWORD_ACCOUNT_ISSUER,
  signLocalToken,
} from './index.js';

const local = {
  secret: 'test-secret-that-is-at-least-32-characters',
  issuer: 'orven-local',
  audience: 'orven-api',
};

describe('local JWT authenticator', () => {
  const authenticator = createLocalJwtAuthenticator(local);

  it('accepts tokens it signed', async () => {
    const token = await signLocalToken({ ...local, subject: 'alice', email: 'alice@example.com' });
    await expect(authenticator.authenticate(token)).resolves.toEqual({
      issuer: 'orven-local',
      subject: 'alice',
      email: 'alice@example.com',
      name: undefined,
    });
  });

  it('rejects tokens with a different audience, issuer or secret', async () => {
    const wrongAudience = await signLocalToken({ ...local, audience: 'other', subject: 'a' });
    const wrongIssuer = await signLocalToken({ ...local, issuer: 'evil', subject: 'a' });
    const wrongSecret = await signLocalToken({
      ...local,
      secret: 'another-secret-that-is-32-characters-long',
      subject: 'a',
    });
    for (const token of [wrongAudience, wrongIssuer, wrongSecret]) {
      await expect(authenticator.authenticate(token)).rejects.toBeInstanceOf(AuthenticationError);
    }
  });

  it('rejects expired and malformed tokens', async () => {
    const expired = await signLocalToken({ ...local, subject: 'a', expiresIn: '-10m' });
    await expect(authenticator.authenticate(expired)).rejects.toBeInstanceOf(AuthenticationError);
    await expect(authenticator.authenticate('not-a-jwt')).rejects.toBeInstanceOf(
      AuthenticationError,
    );
  });

  it('SEC-11: refuses the password-account issuer and lifetimes over the cap', async () => {
    expect(PASSWORD_ACCOUNT_ISSUER).toBe('orven:local');
    expect(() =>
      createLocalJwtAuthenticator({ ...local, issuer: PASSWORD_ACCOUNT_ISSUER }),
    ).toThrow(ConfigurationError);
    expect(() =>
      createLocalJwtAuthenticator({ ...local, issuer: ` ${PASSWORD_ACCOUNT_ISSUER} ` }),
    ).toThrow(ConfigurationError);
    await expect(
      signLocalToken({ ...local, issuer: PASSWORD_ACCOUNT_ISSUER, subject: 'a' }),
    ).rejects.toBeInstanceOf(ConfigurationError);
    expect(MAX_LOCAL_TOKEN_LIFETIME_SECONDS).toBe(7 * 24 * 60 * 60);
    await expect(signLocalToken({ ...local, subject: 'a', expiresIn: '7d' })).resolves.toEqual(
      expect.any(String),
    );
    await expect(
      signLocalToken({ ...local, subject: 'a', expiresIn: '8d' }),
    ).rejects.toBeInstanceOf(ConfigurationError);
  });

  it('SEC-11: rejects local tokens without iat or issued longer ago than the cap', async () => {
    const key = new TextEncoder().encode(local.secret);
    const forge = (claims: { iat?: number; exp: number }) => {
      const jwt = new SignJWT({})
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuer(local.issuer)
        .setAudience(local.audience)
        .setSubject('mallory')
        .setExpirationTime(claims.exp);
      return (claims.iat === undefined ? jwt : jwt.setIssuedAt(claims.iat)).sign(key);
    };
    const now = Math.floor(Date.now() / 1000);
    const year = 365 * 24 * 60 * 60;
    // Minted elsewhere with the shared secret: a one-year token is refused once older than 7 days …
    const old = await forge({ iat: now - 8 * 24 * 60 * 60, exp: now + year });
    await expect(authenticator.authenticate(old)).rejects.toBeInstanceOf(AuthenticationError);
    // … and a token without iat is refused outright.
    const noIat = await forge({ exp: now + 3600 });
    await expect(authenticator.authenticate(noIat)).rejects.toBeInstanceOf(AuthenticationError);
    const fresh = await forge({ iat: now, exp: now + 3600 });
    await expect(authenticator.authenticate(fresh)).resolves.toMatchObject({ subject: 'mallory' });
  });

  it('refuses weak secrets', () => {
    expect(() => createLocalJwtAuthenticator({ ...local, secret: 'short' })).toThrow(
      ConfigurationError,
    );
  });
});

describe('OIDC authenticator', () => {
  it('verifies asymmetric tokens against a JWKS', async () => {
    const { publicKey, privateKey } = await generateKeyPair('ES256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256' };
    const authenticator = createOidcAuthenticator({
      issuer: 'https://idp.example.com',
      audience: 'orven-api',
      keyResolver: createLocalJWKSet({ keys: [jwk] }),
    });
    const token = await new SignJWT({ name: 'Bob' })
      .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
      .setIssuer('https://idp.example.com')
      .setAudience('orven-api')
      .setSubject('bob')
      .setExpirationTime('5m')
      .sign(privateKey);
    await expect(authenticator.authenticate(token)).resolves.toMatchObject({
      issuer: 'https://idp.example.com',
      subject: 'bob',
      name: 'Bob',
    });
  });

  it('keeps the email claim only when the provider verified it', async () => {
    const { publicKey, privateKey } = await generateKeyPair('ES256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256' };
    const authenticator = createOidcAuthenticator({
      issuer: 'https://idp.example.com',
      audience: 'orven-api',
      keyResolver: createLocalJWKSet({ keys: [jwk] }),
    });
    const sign = (claims: Record<string, unknown>) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
        .setIssuer('https://idp.example.com')
        .setAudience('orven-api')
        .setSubject('carol')
        .setExpirationTime('5m')
        .sign(privateKey);
    const emailOf = async (claims: Record<string, unknown>) =>
      (await authenticator.authenticate(await sign(claims))).email;
    expect(await emailOf({ email: 'carol@example.com', email_verified: true })).toBe(
      'carol@example.com',
    );
    expect(await emailOf({ email: 'carol@example.com', email_verified: 'true' })).toBe(
      'carol@example.com',
    );
    // SEC-07: an address the provider reports without verification is reported as
    // null, so a stored address is forgotten; an absent claim says nothing (undefined).
    expect(await emailOf({ email: 'carol@example.com', email_verified: false })).toBeNull();
    expect(await emailOf({ email: 'carol@example.com', email_verified: 'false' })).toBeNull();
    expect(await emailOf({ email: 'carol@example.com' })).toBeNull();
    expect(await emailOf({})).toBeUndefined();
    expect(await emailOf({ email_verified: true })).toBeUndefined();
  });

  it('refuses the issuer reserved for local password accounts (SEC-11)', () => {
    expect(() =>
      createOidcAuthenticator({
        issuer: PASSWORD_ACCOUNT_ISSUER,
        audience: 'orven-api',
        keyResolver: createLocalJWKSet({ keys: [] }),
      }),
    ).toThrow(ConfigurationError);
  });

  it('does not accept HS256 tokens (algorithm confusion)', async () => {
    const authenticator = createOidcAuthenticator({
      issuer: local.issuer,
      audience: local.audience,
      keyResolver: createLocalJWKSet({ keys: [] }),
    });
    const token = await signLocalToken({ ...local, subject: 'a' });
    await expect(authenticator.authenticate(token)).rejects.toBeInstanceOf(AuthenticationError);
  });

  it('reports discovery failures as infrastructure errors, not 401s', async () => {
    const authenticator = createOidcAuthenticator({
      issuer: 'https://idp.example.com',
      audience: 'orven-api',
      fetch: () => Promise.resolve(new Response('down', { status: 503 })),
    });
    const { privateKey } = await generateKeyPair('ES256');
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
      .setIssuer('https://idp.example.com')
      .setAudience('orven-api')
      .setSubject('a')
      .setExpirationTime('5m')
      .sign(privateKey);
    const error: unknown = await authenticator
      .authenticate(token)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OrvenError);
    expect(error).not.toBeInstanceOf(AuthenticationError);
  });
});

describe('extractBearerToken', () => {
  it('parses bearer headers', () => {
    expect(extractBearerToken('Bearer abc.def')).toBe('abc.def');
    expect(() => extractBearerToken(undefined)).toThrow(AuthenticationError);
    expect(() => extractBearerToken('Basic xyz')).toThrow(AuthenticationError);
  });
});
