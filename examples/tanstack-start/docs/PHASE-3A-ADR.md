# ADR (showcase) 3A: user-specific authentication in connected mode

- **Status:** accepted and implemented (Phase 3A). Verified against a local OrvenCMS only.
- **Context:** `PHASE-3A-DISCOVERY.md`. Phase 2.1 connected mode signed every visitor in as the
  owner of one shared `ORVEN_TOKEN`.

## Decision drivers

- Never expose tokens or secrets to browser JavaScript; no `localStorage` / `sessionStorage`.
- Never trust an organization id from the browser without a server-side membership check.
- Never use one shared credential as every visitor's identity.
- Do not build a second authentication implementation where OrvenCMS already has one.
- Do not duplicate authorization in a way that could disagree with the API.
- Demo mode stays independent; the SDK stays the only API client.
- The design must work with SSR, server functions, and both runtimes (React and Redact).

## Options considered

### A. OIDC authorization code + PKCE in the showcase, server-managed session

The showcase would redirect to an identity provider, handle the callback (`state`, `nonce`,
PKCE), keep the access token server-side and call the API with `Authorization: Bearer`.

- Strong where an IdP exists, and the only option for **cloud** deployments.
- **OrvenCMS has no OIDC login flow** (ADR 0007: "planned"). There is no callback route, no client
  registration, no configuration variables for client id or secret, no refresh handling, and no
  logout or end-session integration. The showcase would be the first and only implementation.
  That is a new authentication system with its own token storage, refresh and revocation
  semantics. Building it here breaks the rule "no second auth implementation", and invents
  configuration variables the platform does not define.
- No IdP exists in this environment, so it could not be verified live.
- **Rejected for Phase 3A.** Revisit once OrvenCMS implements the planned code + PKCE flow. The
  BFF structure chosen below can then add OIDC as a second sign-in method.

### B. Direct bearer token per user (user pastes a token, or the browser holds it)

This is how the admin worked before ADR 0010.

- It puts long-lived credentials in front of users, and keeping them in the browser exposes them
  to JavaScript.
- Storing the pasted token server-side only moves the problem: a local HS256 token is a
  developer tool (`ORVEN_AUTH_MODE=local`), and OIDC tokens need option A anyway.
- No revocation (JWTs live until `exp`).
- **Rejected.**

### C. Reuse the admin's model: the browser talks to the API with the OrvenCMS session cookie

The browser would call the API directly with `credentials: 'include'`.

- Cookie sessions are **same-origin only**:
  - CORS runs with `credentials: false`.
  - The cookie is `SameSite=Strict` and `__Host-` in production, bound to the API's origin.
- The showcase runs on its own origin, so this only works by putting both behind one origin
  through a reverse proxy.
- It also moves every API call into the browser. That bypasses the showcase's server-function
  architecture, SSR data loading, and the rule that the SDK is used only on the server.
- **Rejected as the default.**

### D. Backend-for-frontend over OrvenCMS self-hosted sessions (**chosen**)

The showcase server signs the user in through the SDK, and from then on acts on their behalf with
**their own OrvenCMS session**:

1. **Login:**
   - A server function validates `{email, password}` with Zod and calls `auth.login` on a fresh
     SDK client.
   - That client gets an injected `fetch`, which reads the `Set-Cookie` header the API returns.
     The session token is not in the response body by design.
   - The SDK remembers the CSRF token from the `SessionDto`.
2. **Custody:**
   - The showcase stores `{API cookie name, session token, CSRF token}` in **one HttpOnly cookie
     on its own origin**: `__Host-orven_showcase_session` when secure, `orven_showcase_session`
     only if secure cookies are explicitly disabled.
   - Attributes: `HttpOnly`, `Secure` by default, `SameSite=Lax`, `Path=/`, no `Domain`, no
     `Max-Age` (a browser-session cookie; the API enforces idle and absolute expiry).
   - The value never reaches JavaScript, URLs, logs or the client bundle.
   - Amended by [ADR-0002](ADR-0002-KNOWN-DEVICE.md) (accepted, Phase 3A.2): a second cookie,
     `__Host-orven_showcase_device`, keeps the OrvenCMS known-device token (SameSite=Strict, the
     API's expiry) and is forwarded on sign-in only.
3. **Per-request client:**
   - Every connected server function builds an SDK client for the current request with
     `headers: { cookie: '<api-cookie>=<token>' }` and `csrfToken`, so the SDK sends
     `X-Orven-CSRF` on unsafe methods.
   - There is no shared client and no shared credential.
4. **Identity and authorization:**
   - The user comes from `auth.session()`, and organizations from `organizations.list()`, both as
     this user.
   - Organization choice: cookie `orven_organization`, accepted only if the user's own
     `organizations.list()` contains it.
   - Every operation is authorized by the API (`resolveTenant` and `tenant.require`). The showcase
     calls `access(org)` only to hide controls.
5. **Expiry:**
   - Any 401 from the API means the session is expired or revoked. The showcase deletes its cookie
     and returns an `unauthorized` failure, and the UI shows "Your session has expired" with the
     sign-in form.
   - Idle sliding is done by the API on every authenticated request.
   - There is no refresh, because none exists.
6. **Logout:** `auth.logout()` as the user, which ends the session in PostgreSQL. Then the
   showcase deletes its cookie and the organization cookie, and the client clears the TanStack
   Query cache.
7. **Fixation and rotation:**
   - Every login gets a fresh server-generated OrvenCMS session. The showcase never accepts a
     session id from the request.
   - When a login replaces an existing showcase session, the old OrvenCMS session is ended first
     (best effort).
8. **CSRF:**
   - Browser to showcase: TanStack Start's default server-function middleware, which requires
     `Sec-Fetch-Site: same-origin`, a same-origin `Origin`, or a same-origin `Referer`, and rejects
     requests with none of them. It applies to every server function, including GET, and the
     login, logout and organization-switch functions. `SameSite=Lax` adds a second layer.
   - Showcase to API: the OrvenCMS per-session CSRF token.
9. **Rate limiting:**
   - The API's login limiter keys on the client IP.
   - The showcase forwards the address of its own socket peer as `X-Forwarded-For`. The API uses
     it only when the operator sets `ORVEN_TRUST_PROXY=true` (right-most entry).
   - Without that setting every login through the showcase shares one per-IP bucket. The
     per-email limit and account lockout still apply. This is documented as an operator
     requirement, not hidden.

**Why D:**

- It reuses everything OrvenCMS already implements: scrypt, lockout, rate limits, token hashing,
  idle and absolute expiry, CSRF and logout.
- It adds no token format, session store or permission logic.
- It works with SSR and server functions on both runtimes.
- It works across origins (server to server).
- It keeps the SDK as the only HTTP client.

### Cookie value: plain or encrypted?

The showcase cookie holds the raw OrvenCMS session token, as the admin's own cookie does.

- Encrypting it would require a new showcase secret (rotation, distribution).
- It would not stop replay: a stolen encrypted cookie works against the showcase just as a stolen
  raw token works against the API.
- The threats that matter (XSS reading it, cross-site sending) are handled by `HttpOnly`,
  `Secure` and `SameSite`.
- **Accepted trade-off:** a stolen cookie can also be used against the API directly. This is
  documented in `SECURITY.md`.

## Consequences and limitations

| Topic                    | Consequence                                                                                                                                                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployment modes         | **Self-hosted only.** Cloud mode has no password login (OIDC only), and OrvenCMS has no OIDC login flow yet. The showcase reports "Password sign-in is not available on this OrvenCMS deployment" from the API's own error. |
| Setup                    | The showcase never runs `/v1/setup`. If setup is still open, it asks the user to complete it in the OrvenCMS admin.                                                                                                         |
| `ORVEN_TOKEN`            | Removed from connected mode. Live tests and E2E use a local account (email and password) instead.                                                                                                                           |
| Shared data across users | None. The only process-wide cache is content-type _schemas_ (the registry, which is identical for every user and organization, ADR on schema registry). Entry, media and organization data are never cached on the server.  |
| Multi-org                | Per user, validated against that user's memberships on every request.                                                                                                                                                       |
| Operational              | Operators must set `ORVEN_TRUST_PROXY=true` on the API, and make the API reachable only through trusted proxies (including the showcase), for per-user login rate limits.                                                   |
| SDK and API changes      | None needed for authentication. The SDK's existing `headers`, `csrfToken` and `fetch` options are enough.                                                                                                                   |

## API contract fixes decided in the same phase

1. **Media CORP:**
   - `secureHeaders` is configured per path: `/media/*` gets
     `Cross-Origin-Resource-Policy: cross-origin`.
   - Every other path keeps `same-origin`, and `overwrite` stays enabled, so handlers still
     cannot weaken headers.
   - Media URLs are already public by design; this only allows embedding.
   - The showcase's `/orven-media/*` proxy is removed only after a live check.
2. **Conflict reasons:**
   - `OrvenError` gets an optional stable `reason`.
   - 409 problems expose `reason` plus an allowlisted `details` object, for example
     `{"code":"conflict","reason":"slug_taken","details":{"field":"slug"}}` or
     `{"reason":"stale_revision","details":{"currentRevision":7}}`.
   - `code` stays `conflict` for backward compatibility. Constraint names stay internal.
   - The SDK's `ProblemDocument` type gains the optional fields, and the showcase maps by
     `reason`, never by `detail` text.
3. **SDK README:** the `entries.create` example and the other examples are corrected against the
   types.
