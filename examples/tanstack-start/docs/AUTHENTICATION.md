# Authentication

What OrvenCMS offers, what this example uses, and what it does not do. Sources: ADR 0007 and
ADR 0010 in `docs/architecture/decisions/`, `packages/api/src/routes/auth.ts`,
`packages/accounts`, `packages/auth`, `apps/server/src/config.ts`, `packages/sdk/src/client.ts`.
The discovery behind this page is in `PHASE-3A-DISCOVERY.md`, and the decision in
`PHASE-3A-ADR.md`.

## What OrvenCMS offers

| Mechanism           | How                                                                                                                     | Who it is for             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Password sessions   | `POST /v1/auth/login` (self-hosted mode). The API sets an HttpOnly session cookie and returns a per-session CSRF token. | People: the admin app     |
| OIDC bearer tokens  | `ORVEN_AUTH_MODE=oidc`: the API validates access tokens against the provider's JWKS                                     | Clients that hold a token |
| Local bearer tokens | `ORVEN_AUTH_MODE=local`: HS256 tokens minted by `pnpm --filter @orven/server token`                                     | Development and tests     |

The API only **validates** OIDC tokens. It has no OIDC login, callback, state, nonce or PKCE
endpoints (ADR 0007 lists them as planned). In cloud mode, password login is refused
(`409 invalid_state`). There are no API keys or service accounts. The delivery API
(`/delivery/v1/*`) needs no credentials and returns published content only.

OrvenCMS sessions (verified in source):

- The token is 32 random bytes. Only its SHA-256 hash is stored in PostgreSQL.
- Idle timeout is 2 hours (sliding), and the absolute lifetime is 7 days. Logout revokes the
  session on the server.
- Unsafe methods need `X-Orven-CSRF` with the session's CSRF token (403 otherwise).
- After 10 failed logins the account is locked for 15 minutes. Logins are also rate-limited per
  client IP and per email.

**Authorization** is always on the server. A user has memberships with roles (owner, admin,
editor, viewer), and each role grants permissions (`content:update`, `media:write`, …). The API
answers 401 without a valid session, 404 for an organization the user is not a member of, and
403 for a member without the permission.

## What this example uses: a backend-for-frontend over OrvenCMS sessions

Each visitor signs in with **their own OrvenCMS account**. The showcase server is a client of
`/v1/auth/*` through `@orven/sdk`; it does not authenticate anyone itself.

```
browser ──(showcase cookie, same origin)──▶ showcase server ──(OrvenCMS session + CSRF)──▶ OrvenCMS
```

1. **Sign-in** (`/sign-in`, `signInFn`): the server calls `auth.login` with the email and
   password. The SDK's injected `fetch` reads the session token from the API's `Set-Cookie`,
   and the CSRF token comes from the response body. A previous session in the same browser is
   ended first, so a planted session cannot survive a sign-in. The organization preference is
   reset.
2. **Custody**: the showcase stores `v1.<h|p>.<token>.<csrf>` in its own cookie,
   `__Host-orven_showcase_session`. The cookie is `HttpOnly; Secure; SameSite=Lax; Path=/`,
   with no `Domain` and no `Max-Age`. Browser JavaScript, the query cache, responses and logs
   never see the token.
3. **Requests**: each server function builds an SDK client for that request
   (`getRequestOrvenClient()`). It sends `Cookie: <api cookie>=<token>` and the CSRF token, the
   visitor's address in `X-Forwarded-For`, and the user agent. There is no shared or cached
   client.
4. **Expiry**: OrvenCMS decides. Any 401 clears the showcase cookie and redirects to
   `/sign-in?reason=expired&redirect=<page>`. This applies to SSR loaders, client-side queries
   and mutations alike. After signing in again, the visitor returns to the page. Exception: while
   the connected editor has unsaved changes, it takes the redirect itself and shows a sign-in
   dialog over the page (email fixed to the tab's account). The draft stays in memory only, and
   the failed save is retried if OrvenCMS returns the same user id (F5, `SECURITY.md`). A failed
   publish is never retried by itself: after signing in, the editor asks "Publish now?" and only
   an explicit confirmation sends a new publish request, which the server checks again. The
   dialog opens only after the editor has loaded the user's permissions again, so a role lost
   while signed out shows "can no longer publish" instead of a Publish button. Save-and-publish
   is two API calls: if the session ends between them, the save is kept and only the publish
   failed. The editor still holds the old revision then, so its next save or publish gets a
   `stale_revision` conflict: the user copies the changes and reloads the entry.
5. **Sign-out** (`signOutFn`): calls `auth.logout`, which revokes the session in OrvenCMS. The
   showcase cookies are deleted even if the API was unreachable, and the UI clears the query
   cache.

**Organizations.** The organization cookie (`__Host-orven_organization`, or `orven_organization`
when secure cookies are off) is only a preference. On every request it is accepted only if the
signed-in user's `organizations.list()` contains it. Otherwise `ORVEN_ORGANIZATION_ID` is used if
the user is a member of it, or else the first membership. The API checks membership again on
every call.

**Tabs.** Each tab sends the organization and user it shows with every server-function call.
The tab's organization replaces the cookie, under the same membership check but without the
fallback: a tab that names an organization the user no longer belongs to is refused. A tab of
another user than the session is refused too. Both end on `/session-changed`. Sign-ins and
sign-outs are announced to the other tabs. See
[`ADR-0003-PER-TAB-CONTEXT.md`](ADR-0003-PER-TAB-CONTEXT.md).

**Permissions** come from `access(organizationId)` for the signed-in user. Buttons for actions
the user lacks are disabled. That is convenience only: the API decides. The E2E suite checks
that a viewer's direct write to the API is refused with 403.

**CSRF.** There is one layer per hop:

- **Browser → showcase:** the CSRF middleware configured in `src/start.ts` covers every server
  function, GET included. It requires `Sec-Fetch-Site: same-origin`; without that header, a
  same-origin `Origin`; without that, a same-origin `Referer`. A request with none of them is
  rejected. Pages are not checked (links from other sites must open them), and the cookie is
  `SameSite=Lax`. Start drops its own default once `src/start.ts` exists, so the middleware is
  listed there explicitly.
- **Showcase → OrvenCMS:** the session's CSRF token is sent as `X-Orven-CSRF` on unsafe methods.

**Redirect targets** after sign-in go through `safeRedirect` (`src/lib/orven.ts`). It accepts
same-origin paths only. `//host`, backslashes, control characters, absolute URLs and `/sign-in`
itself all fall back to `/`.

### Configuration

| Variable                               | Default   | Meaning                                                                                                                                                                                                                    |
| -------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ORVEN_SHOWCASE_COOKIE_SECURE`         | `true`    | `false` drops `Secure` and the `__Host-` prefix, for plain HTTP on a host other than localhost. Refused in production.                                                                                                     |
| `ORVEN_SHOWCASE_TRUSTED_PROXIES`       | empty     | Reverse proxies (IP addresses, CIDR ranges) whose `X-Forwarded-For` is read, walked from the right. `/0`, ranges wider than /8 (IPv4) or /16 (IPv6), IPv6 ranges covering `::ffff:0:0/96` and invalid entries are refused. |
| `ORVEN_SHOWCASE_MEDIA_ORIGINS`         | empty     | Extra image origins for the Content-Security-Policy (the API's `ORVEN_PUBLIC_URL`, a CDN), comma-separated bare origins; `https://` only in production.                                                                    |
| `ORVEN_SHOWCASE_TRUST_PROXY`           | (removed) | `true` is refused: list the proxies in `ORVEN_SHOWCASE_TRUSTED_PROXIES`. `false` is accepted and does nothing.                                                                                                             |
| `ORVEN_SHOWCASE_SIGNIN_LIMIT`          | `5`       | Failed sign-ins per visitor address and window before the showcase stops calling OrvenCMS (1 to 1000).                                                                                                                     |
| `ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS` | `900`     | The pre-limit window (60 to 86400 seconds).                                                                                                                                                                                |
| `ORVEN_TOKEN`                          | (removed) | Setting it is a configuration error. Connected mode has no shared identity.                                                                                                                                                |

Browsers treat `http://localhost` as a secure context, so the default `Secure` cookie works in
local development without HTTPS.

## Limits and risks

- **Self-hosted password sessions only.** Against a cloud-mode OrvenCMS, the sign-in page says
  that password sign-in is not available. OIDC sign-in needs OrvenCMS to offer an
  authorization-code flow first. Building one in the showcase would make it a second
  authentication system, which the ADR rejects.
- **Rate limits by address.** OrvenCMS counts failed logins per client IP. It sees each
  visitor's address in exactly one setup (see the deployment matrix in `SECURITY.md`). In
  every other setup all visitors share one budget.
- **Known device (ADR-0002).** Since OrvenCMS #26, a browser that signed in before is exempt
  from the account lock and the per-IP limit, and its password is still checked. The showcase
  keeps the API's device token in `__Host-orven_showcase_device` (HttpOnly, Secure,
  SameSite=Strict, the API's expiry) and adds it to `POST /v1/auth/login` only, under the cookie
  name the API used. OrvenCMS alone decides whether it is valid and for which account. A
  successful sign-in stores the device the API returns (the same token and expiry for a known
  device, a new one otherwise) or deletes ours when it returns none. A failed sign-in and
  sign-out leave it unchanged. It starts no session and is never sent anywhere else.
- **Sign-out can be unconfirmed.** If OrvenCMS cannot be reached, the showcase clears its
  cookie and tells the user that the OrvenCMS session stays valid until it expires.
- **The OrvenCMS token is inside the showcase cookie.** The cookie is HttpOnly and bound to the
  origin by `__Host-`. Anyone who controls the showcase server could still replay a token until
  OrvenCMS expires or revokes it. The token is not encrypted: that would add key management
  without changing who can use it.
- **No "sign out everywhere"** in the UI. Operators use the OrvenCMS admin CLI
  (`purge-sessions`).
- **Sign-up, password reset and setup** stay in the OrvenCMS admin app and CLI.
