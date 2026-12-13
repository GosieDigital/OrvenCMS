# Phase 3A discovery: authentication, API contracts and media delivery

This document records what the OrvenCMS repository actually implements. It was written before any
Phase 3A code change. Every claim carries one of these labels:

- **[source]**: verified in source
- **[test]**: verified by an automated test in the repository (named)
- **[live]**: verified against a live local OrvenCMS server in Phase 2 or Phase 3A
- **[not verified]**
- **[not implemented]**: the repository does not contain this capability

## 1. Starting point

- Branch `claude/admiring-hopper-v3mscj`, clean, `HEAD` = `origin` = `a820119` (Phase 2.1).
- In Phase 2, connected mode uses **one shared server token** (`ORVEN_TOKEN`, a bearer JWT) for
  every visitor. Every visitor therefore acts as the token's user. Phase 3A removes this.

## 2. Authentication mechanisms that exist

| Mechanism                                                                                                              | Where                                                                                                                       | Status                                                       |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Bearer JWT via the OIDC adapter (`jose`, JWKS discovered or configured, `iss`/`aud`/`exp`, asymmetric algorithms only) | `packages/auth`, ADR 0007, `apps/server/src/config.ts` (`ORVEN_AUTH_MODE=oidc`, `ORVEN_OIDC_ISSUER`, `ORVEN_OIDC_JWKS_URI`) | [source]                                                     |
| Bearer JWT via the local HS256 adapter (development)                                                                   | `packages/auth`, `ORVEN_AUTH_MODE=local`, `ORVEN_LOCAL_AUTH_SECRET`, CLI `pnpm --filter @orven/server token`                | [source] [live] (Phase 2 used it)                            |
| Self-hosted password login with server-side sessions                                                                   | ADR 0010, `packages/accounts/src/service.ts` (`sessions.login/authenticate/logout/end`), `packages/api/src/routes/auth.ts`  | [source] [test] `tests/integration/src/setup-auth.test.ts`   |
| Cloud mode: OIDC bearer only, no password login                                                                        | `config.ts` (cloud forces `ORVEN_AUTH_MODE=oidc`), `accounts.requireSelfHosted('Password login')`                           | [source]                                                     |
| OIDC authorization-code flow (login redirect, callback, `state`, `nonce`, PKCE)                                        | ADR 0007 calls it "a planned step"                                                                                          | **[not implemented]**: no route, no config variable, no code |
| Refresh tokens                                                                                                         | none                                                                                                                        | **[not implemented]**                                        |

**Answers to the discovery questions.**

1. **Mechanisms:** bearer JWT (OIDC or local HS256) and self-hosted cookie sessions. [source]
2. **How OIDC works:** the API only _validates_ access tokens it receives. It never runs a login
   flow. Users are upserted by `(issuer, subject)`; permissions come from OrvenCMS's own
   `role_assignments`, never from token claims. [source]
3. **Providers and configuration:** any OIDC issuer, configured by `ORVEN_OIDC_ISSUER` (+ optional
   `ORVEN_OIDC_JWKS_URI`) and an audience. No provider-specific code. [source]
4. **Callback, state, nonce, PKCE:** not implemented anywhere in the repository. [not implemented]
5. **Token lifecycle:**
   - Session tokens are 256-bit random (`generateToken()`, base64url). Only their SHA-256 hash is
     stored (`sessions.token_hash`). [source] [test] "stores only a password hash and a token hash"
   - Validation: `sessions.authenticate(token)` looks up the hash and enforces absolute and idle
     expiry, deleting expired rows. It slides the idle expiry at most once a minute, capped at the
     absolute expiry. [source]
   - No refresh.
   - Revocation:
     - `POST /v1/auth/logout` deletes the session.
     - A password change ends the user's other sessions.
     - The admin CLI `reset-password` ends all sessions; `purge-sessions` deletes expired ones.
     - [source] [test] "logs out by ending the session on the server"
   - JWTs cannot be revoked before they expire. [source]
6. **Server-side sessions vs stateless bearer:** both exist. Sessions are stateful rows in
   PostgreSQL; bearer JWTs are stateless. [source]
7. **How the admin app maintains sessions:**
   - `apps/admin/src/lib/api.ts` creates one SDK client with `credentials: 'include'` and
     same-origin requests.
   - `session.tsx` loads `auth.session()`, and the SDK remembers the CSRF token from the response.
   - Any 401 on an authenticated request (`onError`) turns into the "session expired" state.
   - Login uses `auth.login`, logout uses `auth.logout`.
   - The admin never sees the session token: it lives in an HttpOnly cookie. [source]
8. **Cookie configuration:** set by `setSessionCookie` in `routes/auth.ts`.
   - Attributes: `HttpOnly`, `SameSite=Strict`, `Path=/`, `Expires` = absolute session expiry.
   - With `ORVEN_COOKIE_SECURE` (default `true` in production, and it may not be `false` there):
     name `__Host-orven_session` with `Secure`. Otherwise: `orven_session`, no `Secure`.
   - [source] [test] "sets an HttpOnly, SameSite=Strict session cookie and never returns secrets"
9. **CSRF:**
   - Each session has its own random `csrf_token`, returned in `SessionView.csrfToken` by setup,
     login and `GET /v1/auth/session`.
   - The `authenticate` middleware requires `X-Orven-CSRF` on unsafe methods for cookie
     authentication and compares it with `safeEqual`; a missing or wrong token is a 403.
   - Bearer requests are exempt (they carry no ambient credentials).
   - [source] [test] "enforces the CSRF token on unsafe cookie requests"
10. **Current user resolution:** the `authenticate` middleware (`app.ts`) uses the bearer token when
    an `Authorization` header is present, otherwise the session cookie. It then sets `actor` =
    `{userId, assignments (role_assignments), platformPermissions}`. [source]
11. **Membership and permission checks:**
    - `resolveTenant` calls `gastronomy.tenancy.resolve(actor, organizationId, …)` for every
      `/v1/organizations/:organizationId/*` route.
    - A non-member gets 404, so the API does not reveal whether the organization exists.
    - Use cases call `tenant.require(permission, scope)` (403) and `tenant.accessFilter()`.
    - `GET /v1/organizations` lists only the caller's organizations, and
      `GET …/:organizationId/access` returns the caller's roles and effective permissions.
    - [source] [test] `tests/integration` tenancy and RBAC suites
12. **Expired sessions and invalid tokens:** both return 401 `unauthenticated` (`Session expired or
invalid`, or `WWW-Authenticate: Bearer` for bearer). [source]
13. **Logout and revocation:** `POST /v1/auth/logout` (session-authenticated; it needs CSRF because
    it is POST) ends the server session and deletes the cookie, then returns 204. [source] [test]
14. **What the SDK exposes:**
    - `createOrvenClient({ baseUrl, token, credentials, csrfToken, fetch, headers, scope, onError })`.
    - `auth.login/logout/session/changePassword` and `setup.status/complete`.
    - It remembers the CSRF token from session responses and sends `x-orven-csrf` on unsafe
      methods; `getCsrfToken/setCsrfToken` read and write it.
    - `OrvenApiError(status, problem)` for every non-2xx response.
    - The SDK has no OIDC helpers. [source]
15. **Admin-only and API-only parts:**
    - Admin only: the sign-in UI and session-expiry handling (`apps/admin/src/lib/session.tsx`).
    - API only: hashing, expiry, CSRF verification, rate limiting, lockout, cookie setting.
    - No shared package offers a server-side (BFF) session helper. [source]

## 3. Authentication flow (self-hosted sessions, as implemented)

```text
Browser ──POST /v1/auth/login {email,password}──▶ API (rate limit: per IP + per email, 10/15 min)
                                                   │ accounts.sessions.login
                                                   │   scrypt verify, lockout after 10 failures
                                                   │   newSession(): token (random) → sha256 stored,
                                                   │                csrfToken (random) stored
◀── 200 SessionView {user, csrfToken, expiresAt, memberships, permissions}
    Set-Cookie: __Host-orven_session=<token>; HttpOnly; Secure; SameSite=Strict; Path=/

Browser ──GET /v1/organizations (Cookie)──────────▶ authenticate: sessions.authenticate(token)
                                                   │   expired → delete row → 401
Browser ──PATCH … (Cookie + X-Orven-CSRF)─────────▶ authenticate: safeEqual(csrf) else 403
                                                   resolveTenant → 404 non-member
                                                   use case → tenant.require → 403
Browser ──POST /v1/auth/logout (Cookie + CSRF)────▶ sessions.end → 204, cookie deleted
```

Things that matter for a server-side client (BFF):

- **[source]** `POST /v1/auth/login` returns the session token **only** in `Set-Cookie`, never in
  the body.
- **[source]** The API does not check `Origin` or `Sec-Fetch-*` on cookie requests. CSRF is enforced
  by the header token alone. CORS uses `credentials: false` ("Cookie sessions are same-origin only;
  cross-origin callers use bearer tokens"). This restricts _browsers_. A server that sends a
  `Cookie` header is not a browser and is not affected.
- **[source]** The SDK sends `options.headers` with every request, so a per-user client can carry
  `Cookie: <name>=<token>`. Passing `csrfToken` makes it send `x-orven-csrf` on unsafe methods. Its
  `fetch` option lets the caller read the `Set-Cookie` header of the login response.
  - **[not verified]** whether Node's `fetch` (undici) forwards a manually set `Cookie` header. The
    Fetch spec forbids it in browsers only; this is verified live in Phase 3A Stage 6.
- **[source]** Rate limits key on `clientIp(c)`:
  - Without `ORVEN_TRUST_PROXY` this is the socket address, which for a BFF is the BFF itself.
  - With `ORVEN_TRUST_PROXY=true` it is the **right-most** `X-Forwarded-For` entry, the entry
    appended by the last proxy.
  - The integration tests run the server this way (`tests/integration/src/support/server.ts`).
- **[source]** The login limiter hits `login-ip:<ip>` on **every** attempt; only the per-email key
  resets on success.

## 4. Current security model of the showcase (Phase 2.1)

| Aspect                   | Phase 2.1 behavior                                                                  | Assessment                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Identity                 | One `ORVEN_TOKEN` for every visitor                                                 | **Unacceptable for multi-user use.** Every visitor acts as the token owner, and audit trails name the wrong user. |
| Token exposure           | Server-only (`client.server.ts`), never in bundles                                  | Good [test] bundle scan in Phase 2                                                                                |
| Organization context     | Cookie `orven_organization`, accepted only if `organizations.list()` contains it    | Good, but it is the token user's list, not the visitor's                                                          |
| Cookie flags             | `httpOnly`, `sameSite: 'lax'`, `path: '/'`, 1 year, **no `secure`**                 | Needs `Secure` in production                                                                                      |
| CSRF on server functions | TanStack Start default middleware (`Sec-Fetch-Site`, then `Origin`, then `Referer`) | Good [source]                                                                                                     |
| Media                    | Same-origin proxy `/orven-media/*` because the API's CORP header is overwritten     | Workaround; see §6                                                                                                |
| Error mapping            | 409 + `/\bslug\b/i` on `detail` → slug field error                                  | Depends on message text; see §7                                                                                   |

## 5. Reusable functionality

- **Session lifecycle:** OrvenCMS self-hosted sessions handle hashing, expiry, idle sliding, CSRF,
  lockout, rate limiting and logout. The showcase must reuse these, not reimplement them.
- **SDK:**
  - `auth.login` (with an injected `fetch` to read `Set-Cookie`), `auth.session`, `auth.logout`
  - per-request `headers` and `csrfToken`
  - `organizations.list`, `access()`, `onError`
- **Authorization:** the API decides. The showcase calls `access(org)` only to hide controls; it
  never takes an authorization decision.
- **TanStack Start:** the default server-function CSRF middleware, plus `getCookie`, `setCookie`,
  `deleteCookie` and `getRequestIP` from `@tanstack/react-start/server`.

## 6. API contract finding A: media `Cross-Origin-Resource-Policy`

- **[source]** `app.use('*', secureHeaders())` in `packages/api/src/app.ts` is registered before the
  `/media/*` handler.
  - Hono 4.13.24's `secureHeaders` sets its headers **after** `await next()`, with
    `overwrite: true` by default.
  - So the handler's `cross-origin-resource-policy: cross-origin` is replaced by `same-origin`.
- **[live]** Phase 2 observed `cross-origin-resource-policy: same-origin` on `/media/*` responses.
  Browsers on another origin then block the images (`ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`).
- **[test] gap:** `api.test.ts` "uploads media … serves it with safe headers" checks `nosniff` and
  CSP, but not CORP. That is why the regression went unnoticed.
- **Fix direction:** a path-specific `secureHeaders` configuration.
  - `/media/*` gets `crossOriginResourcePolicy: 'cross-origin'`; every other header stays the
    same.
  - The global default stays `same-origin`, and `overwrite` stays `true`, so handlers still cannot
    weaken headers elsewhere.
  - Media files are already public by URL (documented boundary, `docs/development/media-security.md`,
    characterization test), so `cross-origin` does not widen access. It only lets other origins
    _embed_ what anyone can already fetch.

## 7. API contract finding B: ambiguous 409 conflicts

**[source]** Every conflict is `ConflictError` → `code: 'conflict'`, status 409. The problem
document (`packages/api/src/problem.ts`) exposes `type`, `title`, `status`, `detail`, `code`,
`requestId` and `issues`, but **not** `details`. Clients can tell the cases apart only by `detail`
text.

| Situation                                                           | Thrown at                                               | Message                                                   | Internal details         |
| ------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------- | ------------------------ |
| Stale revision (update)                                             | `content/src/service/service.ts` (`update`)             | "The entry was changed by someone else; reload and retry" | `{currentRevision}`      |
| Stale revision (publish)                                            | same (`publish`)                                        | same                                                      | `{currentRevision}`      |
| Stale revision (race in SQL)                                        | `database/src/repositories/content.ts` `save`           | same                                                      | `{id, expectedRevision}` |
| Draft slug taken                                                    | `database` `CONTENT_CONFLICTS.content_entries_slug_key` | "Slug already in use"                                     | `{constraint}`           |
| Published slug taken                                                | `content_entries_published_slug_key`                    | "Slug already in use by a published entry"                | `{constraint}`           |
| Same document/locale, single entry, published revision, storage key | `CONTENT_CONFLICTS`                                     | various                                                   | `{constraint}`           |
| Media in use                                                        | `service.ts` `media.delete`                             | "This file is used by content; …"                         | none                     |
| Generic unique / FK                                                 | `database/src/errors.ts`                                | generic                                                   | `{constraint}`           |
| Accounts: email taken, already set up, last owner, member role      | `accounts`, `database/accounts.ts`, `identity.ts`       | various                                                   | some `{field}`           |
| In-memory fakes                                                     | `@orven/content/testing`                                | same wording as SQL                                       | must match               |

Constraint names are internal schema details, so they should not become the public contract.
**Fix direction:**

- Add a stable, documented `reason` sub-code to 409 problems, for example `slug_taken`,
  `stale_revision` or `media_in_use`.
- Expose a small allowlisted `details` object, for example `{ field: 'slug' }` or
  `{ currentRevision: 7 }`.
- Keep `code: 'conflict'` for backward compatibility.

## 8. API contract finding C: README example

**[source]** `packages/sdk/README.md` shows `content.entries.create(organizationId, 'page', input)`.
The real signature is `entries.create(organizationId, input)`, where `input` contains
`contentType`. The other README examples must be checked against `client.ts` and `types.ts`.

## 9. Missing capabilities

| Capability                                                         | Status                        | Consequence                                                                                                                                                                                            |
| ------------------------------------------------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| OIDC login (authorization code + PKCE, callback, `state`, `nonce`) | [not implemented] in OrvenCMS | The showcase cannot offer OIDC sign-in without building a second auth implementation, which the brief forbids. Cloud deployments (OIDC only) are therefore not supported for user sign-in. Documented. |
| Refresh tokens                                                     | [not implemented]             | Sessions end at idle or absolute expiry; the user signs in again.                                                                                                                                      |
| Session list or "sign out everywhere" endpoint                     | [not implemented]             | Not offered.                                                                                                                                                                                           |
| Session token in the login response body                           | not offered, by design        | The BFF reads `Set-Cookie` through the SDK `fetch` hook.                                                                                                                                               |
| Machine-readable conflict reasons                                  | [not implemented]             | Fixed in Phase 3A (API change).                                                                                                                                                                        |

## 10. Risks

1. **Login rate limit shared through the BFF.** Without `ORVEN_TRUST_PROXY=true` on the API and a
   forwarded client IP, every login through the showcase shares one per-IP bucket (10 attempts per
   15 minutes), so one attacker can lock out everyone. The per-email limit and the account lockout
   still apply.
2. **Session-token custody.** The BFF holds a credential with the user's full API rights. It must
   stay in an HttpOnly, `Secure` (production), `SameSite` cookie, and never reach JavaScript, logs
   or URLs.
3. **Cookie forwarding by undici:** not yet verified (see §3).
4. **CSRF on the BFF itself.** The OrvenCMS CSRF token protects the API. The showcase's own server
   functions rely on TanStack Start's origin checks plus `SameSite`.

## 11. Recommended architecture (detailed in `PHASE-3A-ADR.md`)

The showcase should become a backend-for-frontend over **OrvenCMS self-hosted sessions**. The
showcase server:

- calls `auth.login` through the SDK;
- keeps the resulting OrvenCMS session token and CSRF token in its own HttpOnly cookie;
- builds a **per-request SDK client** that sends `Cookie` and `X-Orven-CSRF`;
- calls `auth.logout` on sign-out.

The OrvenCMS API keeps sole responsibility for authentication, session expiry, CSRF verification
and authorization. The showcase adds no token format, no session store and no permission logic.
