# Admin authentication

How people sign in to the OrvenCMS admin, and how API clients authenticate.

## Browser sessions (self-hosted)

1. `POST /v1/auth/login` with `{ email, password }`. On success the server sets an `HttpOnly`,
   `SameSite=Strict` session cookie and returns the session: user, memberships and a `csrfToken`.
2. The admin keeps the CSRF token **in memory** and sends it as `X-Orven-CSRF` on every `POST`,
   `PUT`, `PATCH` and `DELETE`. Requests authenticated by cookie but without a valid header are
   rejected with 403.
3. `GET /v1/auth/session` restores the state after a reload. A 401 means signed out or expired.
4. `POST /v1/auth/logout` deletes the session on the server and clears the cookie.
5. `POST /v1/auth/password` changes the password and ends all other sessions.

| Property             | Value                                                                         |
| -------------------- | ----------------------------------------------------------------------------- |
| Cookie               | `__Host-orven_session` (production, `Secure`) or `orven_session` (local HTTP) |
| Stored on the server | SHA-256 hash of the token only                                                |
| Idle timeout         | 2 h (`ORVEN_SESSION_IDLE_MINUTES`)                                            |
| Absolute lifetime    | 7 d (`ORVEN_SESSION_ABSOLUTE_HOURS`)                                          |
| Login rate limit     | 10 failed attempts per 15 min per client IP, `429` with `Retry-After`         |
| Lockout              | 15 min after 10 consecutive failures                                          |
| Known device         | `__Host-orven_device` / `orven_device`, 30 d, hash stored only                |

Error messages never reveal whether an email exists.

### Known devices: guessing cannot lock the owner out

Anyone who knows an address can fail ten times and lock the account. So that this does not lock the
owner out, a successful sign-in also sets a **known-device cookie** (HttpOnly, `SameSite=Strict`,
30 days). Attempts that present a valid device cookie **for that account**:

- ignore the account lock and the per-IP limit, so the owner can still sign in (this does not
  lift the lock for other clients);
- count against the device instead: after 5 wrong passwords from it, the device is revoked.

Every other client keeps the full protection: the per-IP limit and the 10-failure lock. The device
cookie of one user gives nothing for another account. All devices of a user are revoked when the
password is changed or reset by the operator CLI. Each user keeps at most 10 devices; the oldest is
dropped. Successful sign-ins never count toward the per-IP limit.

Each attempt is counted before its password is checked (and a success is taken back), so sending
many attempts at once gets no more password checks than sending them one by one: at most 10 per
account per lock, 10 per IP and 5 per device.

Behind a reverse proxy, list the addresses it connects from in `ORVEN_TRUSTED_PROXIES` (IPs or
CIDR ranges; several hops are supported). `X-Forwarded-For` is read only from those peers and is
walked from the right, so clients cannot choose their own address
([ADR 0018](../architecture/decisions/0018-trusted-proxies.md)). Otherwise all clients share one
per-IP budget; the device cookie still keeps known browsers in, but new browsers of every user
share that budget. The counters live in PostgreSQL and are shared by every server instance; if they
cannot be counted, sign-in answers `503` instead of skipping the limit
([ADR 0019](../architecture/decisions/0019-shared-rate-limit-store.md),
[runbook](../operations/rate-limit-store.md)).

## Permissions come from the server

The admin asks `GET /v1/organizations/{id}/access` for the effective permissions and uses them only
to show or hide controls. Every request is authorized again on the server against the role
assignments in the database. Changing roles takes effect on the next request; there is no token to
expire first.

The active brand or location is sent as `X-Orven-Brand` / `X-Orven-Location`. These headers can
only narrow access. They are verified on the server, and an ID from another organization returns 404.

## Bearer tokens (API clients)

Set `ORVEN_AUTH_MODE`:

- `oidc`: tokens from your identity provider (`ORVEN_OIDC_ISSUER`, audience `ORVEN_AUTH_AUDIENCE`).
  Users are created on first use from `iss` + `sub`. Roles are granted in OrvenCMS, never taken from
  token claims. An `email` is stored only when `email_verified` is true. When a token reports the
  address as unverified, the stored address is removed, so it no longer identifies the member. A
  token without an `email` claim leaves the stored address unchanged.
- `local`: HS256 tokens signed with `ORVEN_LOCAL_AUTH_SECRET`, for development and tests only.
  `pnpm --filter @orven/server token --sub alice` mints one. Local tokens live at most 7 days, and
  the server refuses older ones. The issuer (`ORVEN_LOCAL_AUTH_ISSUER`, default `orven-local`) must
  not be `orven:local`, which belongs to password accounts. This mode is refused in production
  unless explicitly allowed.
- `none`: no bearer tokens; browser sessions only.

Bearer requests do not need the CSRF header.

## Cloud mode

With `ORVEN_DEPLOYMENT_MODE=cloud`, password login and the setup wizard are disabled. The admin
shows a sign-in through the cloud identity provider, and OIDC is mandatory. Misconfiguration stops
the server at startup instead of falling back to something insecure.

## Recovering access

See [Self-hosted setup → Recovery](self-hosted-setup.md#6-lost-access-recovery). Email-based
password reset is not implemented.

## Membership and platform permissions

Signing in never adds anyone to an organization. Membership comes from setup, from an owner or
admin creating a new local account, or from trusted provisioning by user ID with the platform
permission `platform:provision-membership` (or the operator CLI). An email address, verified or
not, never links an existing account to an organization. See
[ADR 0014](../architecture/decisions/0014-organization-creation-and-membership.md) and
[Self-hosted setup → Invite your team](self-hosted-setup.md#5-invite-your-team).
