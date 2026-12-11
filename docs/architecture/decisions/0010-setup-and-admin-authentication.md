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
