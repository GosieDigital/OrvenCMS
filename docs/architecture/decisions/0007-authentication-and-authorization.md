# 0007 – OIDC authentication, Orven-owned RBAC

- Status: Accepted
- Date: 2026-12-08

## Context

Self-hosters already run identity providers (Keycloak, Zitadel, Authentik, Entra ID, Auth0). Running
our own password store would mean taking on credential security, MFA and recovery flows that those
providers already handle well. But _what_ a user may do inside OrvenCMS depends on our tenancy model,
which no identity provider knows about.

## Decision

### Authentication: who you are

- `@orven/auth` defines an `Authenticator` port that turns a bearer token into an
  `AuthenticatedIdentity` (`issuer`, `subject`, optional `email` and `name`).
- **OIDC adapter** (production): validates JWT access tokens with `jose`. It checks the signature
  against the provider's JWKS (discovered from `/.well-known/openid-configuration` or configured),
  plus `iss`, `aud` and `exp`. Only asymmetric algorithms are accepted (RS256, ES256, PS256, EdDSA).
- **Local adapter** (development and tests): HS256 tokens signed with a secret of at least 32
  characters. It is refused in production unless explicitly allowed.
- Users are upserted by `(issuer, subject)` on first request. OrvenCMS stores no passwords.

### Authorization: what you may do

- `@orven/permissions` owns roles and permissions. **Roles**: `owner`, `admin`, `editor`, `viewer`.
  **Permissions**: fine-grained strings such as `dish:update`.
- A **role assignment** binds a user to a role at a **scope** (organization, brand or location),
  and is stored in OrvenCMS's own `role_assignments` table, not in IdP claims.
- `can`, `authorize` and `resolveAccess` are pure functions. They are unit-tested and used by the
  domain service (see ADR 0006).
- Whoever creates an organization becomes its `owner`, atomically in the same transaction.

### HTTP behavior

- Missing or invalid token: **401**, with `WWW-Authenticate: Bearer`.
- Not a member of the organization: **404**. Member without the permission: **403**.

## Consequences

- Any standards-compliant OIDC provider works. No vendor SDK is needed.
- Login UI is the provider's job. The admin currently accepts a pasted access token. An OIDC
  authorization-code + PKCE flow in the admin is a planned step.
- Role management endpoints (invite, assign, revoke) are not implemented yet. Assignments are created
  through organization creation, the seed, or directly in the database.
- API keys or delivery tokens for public read access are a planned addition.

## Alternatives considered

- **Built-in username/password**: high security burden, duplicates what IdPs provide.
- **Roles from IdP claims**: couples tenancy to the IdP configuration and cannot express
  brand-scoped roles across many tenants.
