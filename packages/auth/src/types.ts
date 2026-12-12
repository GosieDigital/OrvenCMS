/** Identity established by an authentication adapter. Carries no permissions. */
export interface AuthenticatedIdentity {
  /** Token issuer (`iss`). Together with `subject` it uniquely identifies a user. */
  issuer: string;
  /** Subject identifier (`sub`) at the issuer. */
  subject: string;
  /**
   * A verified email address, or:
   * - `null`: the token reported an address that is **not** verified. Any stored
   *   address is forgotten (SEC-07), because it may now belong to someone else.
   * - `undefined`: the token says nothing about an email address. A stored one
   *   is kept (many providers omit it from access tokens).
   */
  email?: string | null | undefined;
  name?: string | undefined;
}

/**
 * Authentication adapter contract. Implementations verify a credential and
 * return the identity or throw `AuthenticationError`. Infrastructure failures
 * (e.g. JWKS endpoint unreachable) must surface as non-authentication errors.
 */
export interface Authenticator {
  readonly kind: string;
  authenticate(token: string): Promise<AuthenticatedIdentity>;
}

/** Orven's own user record, linked to an external identity. */
export interface OrvenUser {
  id: string;
  issuer: string;
  subject: string;
  email: string | null;
  displayName: string | null;
}

/** Persistence port for users. Implemented by @orven/database. */
export interface UserRepository {
  /** Creates the user on first login (just-in-time provisioning) or refreshes profile data. */
  upsertFromIdentity(identity: AuthenticatedIdentity): Promise<OrvenUser>;
}
