import { AuthenticationError, ConfigurationError, OrvenError } from '@orven/core';
import {
  SignJWT,
  createRemoteJWKSet,
  decodeJwt,
  errors as joseErrors,
  jwtVerify,
  type JWTVerifyGetKey,
} from 'jose';
import { z } from 'zod';
import type { AuthenticatedIdentity, Authenticator } from './types.js';

/**
 * Issuer of local password accounts (`@orven/accounts`). No bearer-token
 * issuer may use it: such tokens would share subjects with password users
 * (SEC-11).
 */
export const PASSWORD_ACCOUNT_ISSUER = 'orven:local';

/** Longest lifetime of a local HS256 token, enforced when signing and verifying (SEC-11). */
export const MAX_LOCAL_TOKEN_LIFETIME_SECONDS = 7 * 24 * 60 * 60;

function assertIssuerAllowed(issuer: string): void {
  if (issuer.trim() === PASSWORD_ACCOUNT_ISSUER) {
    throw new ConfigurationError(
      `The issuer "${PASSWORD_ACCOUNT_ISSUER}" is reserved for local password accounts`,
    );
  }
}

const claimsSchema = z.object({
  iss: z.string().min(1),
  sub: z.string().min(1).max(255),
  email: z.string().optional(),
  // Some identity providers send the boolean as a string.
  email_verified: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  name: z.string().optional(),
});

type VerificationKey = JWTVerifyGetKey | Uint8Array;

interface JwtAuthenticatorOptions {
  kind: string;
  key: VerificationKey;
  issuer: string;
  audience: string;
  algorithms: string[];
  clockToleranceSeconds?: number;
  /**
   * Keep the `email` claim only when `email_verified` is true. An address
   * identifies an existing member when roles are added (never a non-member,
   * ADR 0014), so an unverified one must never be stored: it would let anyone
   * claim someone else's address.
   */
  requireVerifiedEmail: boolean;
  /** Rejects tokens issued (`iat`) longer ago than this many seconds; requires `iat`. */
  maxTokenAgeSeconds?: number;
}

function createJwtAuthenticator(options: JwtAuthenticatorOptions): Authenticator {
  assertIssuerAllowed(options.issuer);
  const verifyOptions = {
    issuer: options.issuer,
    audience: options.audience,
    algorithms: options.algorithms,
    clockTolerance: options.clockToleranceSeconds ?? 5,
    requiredClaims:
      options.maxTokenAgeSeconds === undefined ? ['sub', 'exp'] : ['sub', 'exp', 'iat'],
    ...(options.maxTokenAgeSeconds === undefined
      ? {}
      : { maxTokenAge: options.maxTokenAgeSeconds }),
  };

  return {
    kind: options.kind,
    async authenticate(token): Promise<AuthenticatedIdentity> {
      let payload: unknown;
      try {
        const result =
          options.key instanceof Uint8Array
            ? await jwtVerify(token, options.key, verifyOptions)
            : await jwtVerify(token, options.key, verifyOptions);
        payload = result.payload;
      } catch (error) {
        if (error instanceof joseErrors.JWKSTimeout || !(error instanceof joseErrors.JOSEError)) {
          // Infrastructure problem (JWKS unreachable, unexpected failure): not the caller's fault.
          throw new OrvenError('internal', 'Token verification is unavailable', { cause: error });
        }
        throw new AuthenticationError('Invalid or expired access token', { cause: error });
      }
      const claims = claimsSchema.safeParse(payload);
      if (!claims.success) {
        throw new AuthenticationError('Access token is missing required claims', {
          cause: claims.error,
        });
      }
      const verified = claims.data.email_verified === true || claims.data.email_verified === 'true';
      const { email } = claims.data;
      return {
        issuer: claims.data.iss,
        subject: claims.data.sub,
        // An address the provider no longer verifies is reported as null, so the
        // stored one is cleared (SEC-07); an absent claim keeps it.
        email:
          email === undefined
            ? undefined
            : options.requireVerifiedEmail && !verified
              ? null
              : email,
        name: claims.data.name,
      };
    },
  };
}

export interface OidcAuthenticatorOptions {
  /** Expected `iss` claim, e.g. `https://auth.example.com/realms/orven`. */
  issuer: string;
  /** Expected `aud` claim (the API's client id / resource identifier). */
  audience: string;
  /** JWKS endpoint. When omitted it is discovered from the issuer's OIDC metadata. */
  jwksUri?: string;
  algorithms?: string[];
  clockToleranceSeconds?: number;
  /** Injectable for tests or custom key resolution. Takes precedence over `jwksUri`. */
  keyResolver?: JWTVerifyGetKey;
  fetch?: typeof globalThis.fetch;
}

async function discoverJwksUri(issuer: string, fetchImpl: typeof globalThis.fetch): Promise<URL> {
  const url = new URL(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new OrvenError('internal', `OIDC discovery failed with status ${response.status}`);
  }
  const metadata = z.object({ jwks_uri: z.url() }).parse(await response.json());
  return new URL(metadata.jwks_uri);
}

/**
 * Verifies RS/ES/PS-signed access tokens issued by any OIDC-compliant identity
 * provider (Keycloak, Auth0, Entra ID, Zitadel, Authentik, …).
 */
export function createOidcAuthenticator(options: OidcAuthenticatorOptions): Authenticator {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  let resolver: JWTVerifyGetKey | undefined = options.keyResolver;
  let pending: Promise<JWTVerifyGetKey> | undefined;

  const getResolver = async (): Promise<JWTVerifyGetKey> => {
    if (resolver) return resolver;
    pending ??= (async () => {
      const jwksUrl = options.jwksUri
        ? new URL(options.jwksUri)
        : await discoverJwksUri(options.issuer, fetchImpl);
      resolver = createRemoteJWKSet(jwksUrl);
      return resolver;
    })().catch((error: unknown) => {
      pending = undefined; // allow a retry on the next request
      throw error;
    });
    return pending;
  };

  const lazyKey: JWTVerifyGetKey = async (header, token) => {
    const resolve = await getResolver();
    return resolve(header, token);
  };

  return createJwtAuthenticator({
    kind: 'oidc',
    requireVerifiedEmail: true,
    key: lazyKey,
    issuer: options.issuer,
    audience: options.audience,
    algorithms: options.algorithms ?? ['RS256', 'ES256', 'PS256', 'EdDSA'],
    ...(options.clockToleranceSeconds === undefined
      ? {}
      : { clockToleranceSeconds: options.clockToleranceSeconds }),
  });
}

export interface LocalJwtOptions {
  /** Shared HMAC secret. Must be at least 32 characters. */
  secret: string;
  issuer: string;
  audience: string;
}

const MIN_SECRET_LENGTH = 32;

function secretKey(secret: string): Uint8Array {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new ConfigurationError(
      `Local JWT secret must be at least ${MIN_SECRET_LENGTH} characters long`,
    );
  }
  return new TextEncoder().encode(secret);
}

/**
 * HS256 tokens signed with a shared secret. Intended for local development,
 * automated tests and trusted service-to-service calls – not as a replacement
 * for an identity provider in multi-user production deployments.
 */
export function createLocalJwtAuthenticator(options: LocalJwtOptions): Authenticator {
  return createJwtAuthenticator({
    kind: 'local',
    // Local tokens are issued by the operator (token CLI), who sets the email.
    requireVerifiedEmail: false,
    maxTokenAgeSeconds: MAX_LOCAL_TOKEN_LIFETIME_SECONDS,
    key: secretKey(options.secret),
    issuer: options.issuer,
    audience: options.audience,
    algorithms: ['HS256'],
  });
}

export interface SignLocalTokenOptions extends LocalJwtOptions {
  subject: string;
  email?: string;
  name?: string;
  /** jose time span, e.g. "1h". Defaults to "1h". */
  expiresIn?: string;
}

export async function signLocalToken(options: SignLocalTokenOptions): Promise<string> {
  assertIssuerAllowed(options.issuer);
  const claims = {
    ...(options.email === undefined ? {} : { email: options.email }),
    ...(options.name === undefined ? {} : { name: options.name }),
  };
  const token = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(options.issuer)
    .setAudience(options.audience)
    .setSubject(options.subject)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '1h')
    .sign(secretKey(options.secret));
  // jose resolves the time span against `iat`; refuse lifetimes past the cap (SEC-11).
  const { iat, exp } = decodeJwt(token);
  if (iat === undefined || exp === undefined || exp - iat > MAX_LOCAL_TOKEN_LIFETIME_SECONDS) {
    throw new ConfigurationError(
      `Local tokens may live at most ${String(MAX_LOCAL_TOKEN_LIFETIME_SECONDS / 86_400)} days`,
    );
  }
  return token;
}

/** Extracts the token from an `Authorization: Bearer <token>` header value. */
export function extractBearerToken(header: string | null | undefined): string {
  if (!header) throw new AuthenticationError('Missing Authorization header');
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match?.[1]) throw new AuthenticationError('Authorization header must use the Bearer scheme');
  return match[1];
}
