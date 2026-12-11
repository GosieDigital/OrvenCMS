import { describe, expect, it } from 'vitest';
import { AuthenticationError, ConfigurationError, OrvenError } from '@orven/core';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import {
  createLocalJwtAuthenticator,
  createOidcAuthenticator,
  extractBearerToken,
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
    expect(await emailOf({ email: 'carol@example.com', email_verified: false })).toBeUndefined();
    expect(await emailOf({ email: 'carol@example.com' })).toBeUndefined();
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
