# 0010 – Deployment modes, first-run setup and admin authentication

- Status: Accepted
- Date: 2026-12-08
- Extends: [0007](0007-authentication-and-authorization.md)

## Context

OrvenCMS runs in two settings:

- **Self-hosted**: a restaurant group or agency runs one installation. There is no external
  identity provider, so the first administrator must be created on the server itself, safely, and
  exactly once.
- **Cloud**: a hosted offering where identity comes from the provider's IdP and organizations are
  provisioned by a control plane.

Phase 1 only had bearer-token authentication (OIDC or local development JWTs). That suits API
clients, but a browser admin needs login, logout, expiry and CSRF protection without keeping
tokens in JavaScript-readable storage.

## Decision

### Deployment mode is explicit

`ORVEN_DEPLOYMENT_MODE=self-hosted|cloud` is **required** and validated at startup. OrvenCMS never
infers it. Invalid combinations abort startup; for example, cloud mode without
`ORVEN_AUTH_MODE=oidc`, or a setup token in cloud mode.

### Self-hosted: first-run setup wizard (`@orven/accounts`)

- `GET /v1/setup/status` reports whether setup is available. `POST /v1/setup` collects:
  - administrator name, email and password
  - organization name and slug
  - optionally a brand and a location
  - default locale and time zone
- **Atomic and safe under concurrency.** The whole setup (installation record, user, local
  account, organization, optional brand and location, owner role) runs in one transaction. That
  transaction first takes a PostgreSQL transaction-level advisory lock and then checks that no
  installation row exists. The `installation` table also admits only a single row (boolean primary key with `CHECK (id)`). Two
  concurrent requests therefore produce exactly one administrator; the other request gets
  `409 Conflict`.
- **Closed after installation.** Once the installation row exists, setup is permanently
  unavailable. No configuration flag reopens it.
- Optional hardening: `ORVEN_SETUP_TOKEN`. When it is set, the wizard must present this token. Use
  it for servers that are reachable from the internet before setup.
- There are **no default credentials**. The installation has no users until the wizard runs.

### Passwords

- Hashing: Node's built-in **scrypt** (N = 2^15, r = 8, p = 1, 16-byte salt, 32-byte key), stored
  as a self-describing PHC-like string. This needs no native dependency. Parameters can be
  upgraded later, because `needsRehash` triggers a rehash on login.
- Policy (NIST SP 800-63B style):
  - 12–256 characters, no composition rules.
  - Passwords with fewer than 5 distinct characters, or that contain the user's email or name,
    are rejected.
- Login uses the same error message and comparable timing for unknown users and wrong passwords:
  unknown users still verify against a dummy hash.
- Lockout: after 10 consecutive failures, the account is locked for 15 minutes.
- Rate limits: login is limited per IP and per email, setup per IP. Exceeding a limit returns 429
  with `Retry-After`. The limiter is in memory, which fits a single process. Multi-replica setups
  need a shared limiter, which is not implemented yet.

### Sessions

- These are server-side sessions. The session token is 256 bits of randomness, and only its
  **SHA-256 hash** is stored.
- The token is sent in an `HttpOnly`, `SameSite=Strict`, `Path=/` cookie.
  - In production it is named `__Host-orven_session` and is `Secure`. `ORVEN_COOKIE_SECURE`
    defaults to true there and cannot be disabled.
  - For local HTTP development it is named `orven_session`.
- Timeouts: idle 2 h and absolute 7 d by default (configurable).
- Logout deletes the session. Changing the password ends all other sessions. A password reset
  ends all of the user's sessions.
- **CSRF**: each session has a random CSRF token. It is returned by the session endpoints and must
  be echoed in `X-Orven-CSRF` on every unsafe request authenticated by cookie; the comparison is
  constant-time. `SameSite=Strict` is a second layer. Bearer-token requests are not affected.
- Permissions are **never** stored in the session or the browser. Each request resolves them from
  the role assignments in the database (ADR 0009). The admin UI reads them from
  `GET /v1/organizations/{id}/access`, but only to show or hide controls.

### Recovery

Lost access is fixed by an **operator CLI with database access**, never by reopening setup:

- `admin reset-password --email …` sets a new password and ends that user's sessions.
- `admin grant-owner --email … --organization …` creates a local account if needed and grants the
  owner role.

The CLI reads passwords from a no-echo prompt or from stdin, never from arguments.

### Cloud mode

- There is no wizard and no password login. Both endpoints return `InvalidStateError`, and the
  status endpoint says `passwordLogin: false`.
- Identity comes from the cloud IdP over OIDC (`ORVEN_AUTH_MODE=oidc` is mandatory). There is no
  built-in or fake cloud provider. If the configuration is missing, startup fails.
- Organizations are created and memberships granted through a **provisioning contract**
  (`CloudProvisioningContract` in `@orven/accounts`: `provisionOrganization`, `grantMembership`,
  `suspendOrganization`). The contract is _defined_; its implementation belongs to the cloud
  control plane and is not part of this repository.

### Bearer tokens

`ORVEN_AUTH_MODE` (`oidc`, `local` or `none`) still controls bearer authentication for API clients.
In self-hosted mode `none` is valid: the installation is then browser-only, with sessions.

## Consequences

- A self-hosted installation can be set up securely without any external service.
- Sessions need database access on each authenticated request (one indexed lookup plus a throttled
  `last_seen_at` update).
- The rate limiter and session store assume a single process. Horizontal scaling needs a shared
  rate-limit store; sessions already live in PostgreSQL.
- Email-based password reset is **not implemented**, because it needs mail delivery. Recovery is
  done by the operator through the CLI.

## Alternatives considered

- **JWTs in `localStorage`.** These are readable by any XSS payload and cannot be revoked. Rejected.
- **Argon2id.** This is preferable in principle, but needs a native or WASM dependency. scrypt is
  built in and memory-hard. Revisit when a maintained, dependency-light Argon2 option exists.
- **Default admin account / setup reopened by an env flag.** These are classic takeover vectors.
  Rejected.

## Amendment (2026-12-11): review of PR #1

The independent review of Phase 2 found two ways around the rules above. Both are fixed:

- **Setup on upgraded data.** A database that already has organizations but no installation row
  (upgraded from Phase 1, or created through the API) now counts as installed. `setup.status` and
  `setup.complete` check this, and the repository checks it again under the setup lock.
- **Setup token in production.** With `NODE_ENV=production`, setup refuses to run until
  `ORVEN_SETUP_TOKEN` is configured. The token is no longer optional hardening there.
- **Accounts are identified by unverified emails.** Whoever creates a local account knows its
  password. Adding a member therefore follows these rules (superseded by ADR 0014, see the next
  amendment):
  - Only organization-level member managers (owners, admins) may create local accounts.
  - Supplying a password for an email that already has an account is refused (`409`) instead of
    being ignored.
  - An existing local account may join an organization only if it is already a member there, or
    if the caller manages members at organization level in an organization the account belongs to.
    Otherwise the request is refused (`403`), and the operator can grant access with the CLI.
  - Identity-provider users are matched by email. The OIDC adapter keeps the `email` claim only
    when `email_verified` is true.
  - `admin grant-owner` shows the memberships of an existing account and needs `--existing` to
    grant it the owner role.
- **Open decision.** Any signed-in user can still create an organization and becomes its owner.
  Restricting this in self-hosted mode would break the documented bearer-token developer flow, so it
  is left as a product decision. The rules above already stop such an owner from taking over
  accounts of other organizations.

## Amendment (2026-12-11): superseded membership rules

The production readiness audit (SEC-01) showed that the "vouching" rule above still allowed a
cross-tenant takeover, and that the open decision on organization creation mattered. Both are
replaced by [ADR 0014](0014-organization-creation-and-membership.md):

- Creating organizations requires the platform permission `platform:create-organization`. Setup
  grants it to the setup administrator.
- An email address never links an account that is not yet a member. Existing accounts join through
  trusted provisioning by `userId` (`platform:provision-membership`), the operator CLI, or later an
  invitation they accept.
- `admin grant-owner` takes `--user-id` for an existing account; `--email` only creates a new
  account. `--existing` was removed.
