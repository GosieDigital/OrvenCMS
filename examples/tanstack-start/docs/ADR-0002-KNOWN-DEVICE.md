# ADR (showcase) 0002: keep and forward the OrvenCMS known-device cookie

- **Status:** Accepted. Explicitly approved by the owner in Phase 3A.2 (2026-12-12), with
  the binding properties below. Implemented (remediation S1 in `PHASE-3A-REMEDIATION.md`).
- **Amends:** `PHASE-3A-ADR.md` (option D, "Custody"): the showcase would store a second
  credential next to the session cookie.
- **Sources:** OrvenCMS `main` after #26 (P3-09, SEC-05) and #33. File references below are to
  that code.

## Context

### What OrvenCMS does

Since #26, a browser that signed in successfully is a "known device" (OWASP "device cookies"):

- Every successful `POST /v1/auth/login` sets a device cookie next to the session cookie. Its name
  is `__Host-orven_device` with `ORVEN_COOKIE_SECURE=true` (the production default) and
  `orven_device` otherwise. Attributes: `HttpOnly`, `Secure` (when secure cookies are on),
  `SameSite=Strict`, `Path=/`, `Expires` = the device's expiry.
- The value is 32 random bytes in base64url (`generateToken()`). Only its SHA-256 hash is stored,
  in the `known_devices` table (migration `0008`), with the user id, a failure counter and the
  expiry.
- A device lives 30 days from the sign-in that created it. A later sign-in from the same device
  re-sends the same token and the same expiry, so the lifetime is absolute, not sliding. The
  lifetime is a constant (`DEVICE_POLICY.ttlMs`), not a setting. At most 10 devices are kept per
  user; older ones are deleted.
- An attempt that presents a valid, unexpired device token **of the account being signed in to**
  skips the account lock (10 failures, 15 minutes) and the per-IP limiter. A token of another
  account is ignored. The password is always checked.
- A failure from a known device still counts toward the account lock that other clients see. A
  known-device success does not clear an active lock.
- A device is revoked after 5 failures since its last success, on password change, on operator
  password reset, and on expiry. Sign-out (`POST /v1/auth/logout`) does not revoke it and does not
  clear its cookie.
- The API never tells the client that a device was revoked. A revoked token is simply not found,
  and the attempt is treated like any unknown client. The next successful sign-in sets a new
  device cookie.

### What the showcase does today

- `signIn` (`src/server/orven/auth.server.ts`) captures all `Set-Cookie` headers of the login
  response, but `extractApiSession` (`src/server/orven/session.server.ts`) only looks for
  `__Host-orven_session` and `orven_session`. The device cookie is dropped.
- `buildOrvenClient` (`src/server/orven/client.server.ts`) sends a `Cookie` header only for the
  session, and `signIn` builds its client without a session. So no device token ever reaches the
  login route.

### Impact

- **F9:** every showcase sign-in is an unknown client. Showcase users never get the exemption.
- **F2:** anyone who knows a user's email address can keep that user locked out of the showcase
  with 10 failures per 15 minutes. The same user in the OrvenCMS admin, on a browser that signed in
  before, is not affected.
- **F1 (side effect):** a known device also skips the per-IP limiter. When the shared showcase
  bucket is exhausted (see `DEPLOYMENT.md`), returning users with a device could still sign in.

## Decision drivers

- Reuse the OrvenCMS mechanism as is. Do not invent device logic in the showcase.
- Keep credentials out of browser JavaScript, URLs, logs and the query cache.
- Send each credential only where it is needed.
- The exemption must stay bounded: limited lifetime, revocable, never skips the password, never
  helps another account.

## Options

### (a) Do nothing; document the gap

- No new credential in the browser.
- F2 and F9 stay. Users locked out in the showcase must wait 15 minutes or use the admin.
- Already documented in `SECURITY.md` and `AUTHENTICATION.md`. Acceptable only as a stop-gap.

### (b) A separate showcase device cookie, forwarded only on sign-in (proposed)

On a successful sign-in, read the device cookie from `Set-Cookie` next to the session cookie and
store it in its own showcase cookie. Forward it only to `POST /v1/auth/login`.

- **Name and scope:** `__Host-orven_showcase_device` when `ORVEN_SHOWCASE_COOKIE_SECURE=true`,
  `orven_showcase_device` otherwise (same rule as the session cookie). `HttpOnly`, `Path=/`,
  no `Domain`, and `Secure` whenever `ORVEN_SHOWCASE_COOKIE_SECURE=true`. Production refuses
  `false`, so a production deployment always serves the showcase over HTTPS with a `Secure`,
  `__Host-` cookie. `false` exists only for plain-HTTP development off localhost, where the
  cookie has neither `Secure` nor the prefix.
- **SameSite:** `Strict`. Only the sign-in server function needs it, and that is always a
  same-origin POST. Following a link into the showcase never needs the device. This matches the
  API's own `SameSite=Strict`.
- **Value:** the API's token plus which API cookie name issued it (`__Host-orven_device` or
  `orven_device`, set by the API's `ORVEN_COOKIE_SECURE`, not by the showcase), for example
  `v1.h.<token>`, like the session cookie's format. Parsed strictly; anything malformed counts as
  "no device".
- **Expiration:** `Expires` = the `Expires` of the API's device cookie. Unlike the session cookie,
  it must survive the browser session, or it is useless.
- **Signing and integrity:** no HMAC and no encryption. The token is 256 bits of randomness,
  validated by the API by hash lookup and bound to one account there. A forged or altered value
  matches no row and gives no exemption. Signing would add a showcase secret without changing who
  can use a stolen value (same reasoning as "Cookie value: plain or encrypted?" in
  `PHASE-3A-ADR.md`).
- **Forwarding:** only in the `Cookie` header of the sign-in request
  (`<api-device-cookie>=<token>`). Never on other API calls, never to the browser's JavaScript,
  never logged.
- **Revocation:** the API decides. The showcase cannot see a revocation, and does not need to: a
  revoked token is ignored by the API, and the next successful sign-in returns a new token, which
  replaces the stored one. When a successful sign-in returns no device cookie at all, the showcase
  deletes its device cookie. (S1 in the remediation plan said "drop it when OrvenCMS answers that
  it is revoked". The API gives no such answer; this replaces that line.)
- **Sign-out:** keeps the device cookie. Keeping the device is the purpose. The session cookie and
  the organization cookie are cleared as today.
- **Password change and reset:** happen in the OrvenCMS admin or CLI, which revoke all devices of
  the user. The showcase's stored token becomes dead and is replaced on the next sign-in.
- **Device semantics:** a device is one browser profile on the showcase origin. The showcase
  stores one device cookie per browser. If a second account signs in from the same browser, the
  API ignores the first account's token and issues one for the second account, which replaces the
  stored one. The first account's row remains in PostgreSQL until it expires or falls out of the
  newest 10, but no browser holds its token any more.
- **Shared computers:** the exemption applies only to the account whose token the browser holds,
  and only with that account's password. Another person on the same computer gets nothing for
  their own account. They cannot use it for the holder's account without the holder's password.
- **Theft:** a stolen device cookie lets the thief skip the lock and per-IP limit for one account,
  for at most 5 wrong passwords, after which the device is revoked. Those failures still count
  toward the account lock for everyone else. It never replaces the password.
- **Cost:** a second long-lived credential in the browser (up to 30 days). The ADR states it.

### (c) Carry the device token inside the existing session cookie

- One cookie fewer, but the session cookie has no `Max-Age` and is deleted on sign-out, on every
  401 and on each new sign-in. The device would be lost exactly when it is needed: after sign-out
  or expiry.
- It would also send the device token with every request's cookie to the showcase and mix two
  lifetimes in one value. **Rejected.**

### (d) Upstream alternatives

- **Per-(IP, account) backoff in the API** instead of the hard account lock. SEC-05 records that
  OrvenCMS deliberately kept the hard lock for unknown clients, because backoff alone lets a
  distributed guesser through. It also depends on correct client IPs, which the showcase only
  gets in one topology (F1). Not a substitute.
- **A BFF-specific device binding** (for example the API trusting a device id asserted by a
  registered BFF). It needs client registration and a trust model the API does not have, and the
  showcase can already forward the normal cookie. Not needed for S1.
- **A device-revoke endpoint** for users ("forget this browser") would help both the admin and the
  showcase. Listed as an open question, not a precondition.

## Decision

Option (b). The showcase stores the OrvenCMS device token in `__Host-orven_showcase_device`
(`HttpOnly`, `Secure` with secure cookies, which production requires, `SameSite=Strict`,
`Path=/`, the API's expiry) and forwards it only on
`POST /v1/auth/login`.

Guard rails, which the implementation must keep:

1. **Bounded:** the cookie never outlives the API's `Expires`. The showcase never extends it.
2. **Revocable:** the showcase adds no trust of its own. Whatever the API revokes stops working.
3. **Never skips the password:** the token only changes which limits apply on the API side.
4. **Never helps another account:** the API ignores tokens of other accounts; the showcase sends
   only the one token it holds.
5. **Not a trusted-device bypass:** the showcase never uses the device to skip sign-in, extend a
   session, or authorize anything.

### Binding properties (owner approval, Phase 3A.2)

The approval makes these mandatory. Each one, and how it is held:

| #   | Property                                              | How the implementation holds it                                                                                                                                                                | Evidence                                                                                                                    |
| --- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 1   | Never outlive the API expiry                          | `Expires` is the API cookie's (earlier of `Expires` and `Max-Age`); a cookie without an expiry, already expired, or more than 30 days ahead is not stored; a later sign-in never extends it    | `session.server.test.ts` (expiry parsing, refusal); `auth.server.test.ts` and live (same expiry on re-use); E2E (≤ 30 days) |
| 2   | Only OrvenCMS can revoke                              | The showcase keeps no device state and never decides validity; a revoked token is ignored by the API and replaced on the next success                                                          | `auth.server.test.ts` and live (revoked after 5 failures, expired)                                                          |
| 3   | Never replaces password authentication                | The device is only an extra cookie on `POST /v1/auth/login`; the password is always sent and checked by the API                                                                                | `auth.server.test.ts` and live (known device + wrong password refused)                                                      |
| 4   | Never authorizes another account                      | The API ignores a device of another account; the showcase forwards only the one it holds                                                                                                       | `auth.server.test.ts` and live (wrong account)                                                                              |
| 5   | Never skips sign-in                                   | No code path reads the device except the sign-in server function                                                                                                                               | E2E (device present, session gone → sign-in page)                                                                           |
| 6   | Never extends or restores a session                   | Never sent on session, organization, content, media or logout calls                                                                                                                            | `auth.server.test.ts` (fetch spy on later calls); E2E                                                                       |
| 7   | Not an authorization credential                       | Not part of `StoredSession`; the per-request client never sees it                                                                                                                              | Code structure (`signIn` is the only reader); unit forwarding test                                                          |
| 8   | No sensitive account information exposed              | Value `v1.<h\|p>.<token>`: an opaque token, no user id, email or account data; HttpOnly, never in responses, storage or logs                                                                   | `session.server.test.ts` (format); E2E (not in `document.cookie`, storage, HTML); log spy                                   |
| 9   | Not accepted from untrusted client-controlled sources | Read only from the showcase's own HttpOnly, `__Host-`, SameSite=Strict cookie and parsed strictly; never from headers, query, body or JavaScript; the server function refuses cross-site calls | `session.server.test.ts` (malformed, tampered); E2E (tampered, malformed, cross-site replay 403)                            |
| 10  | Must not weaken lockout                               | Exemptions are exactly OrvenCMS's (#26), unchanged; the showcase forwards what a browser talking to the API directly would                                                                     | Live (fresh browser still locked; device revoked after 5 failures)                                                          |

## Consequences

- Showcase users get the same lockout protection as admin users on a known browser (F2, F9).
- The showcase origin holds a second long-lived credential. `SECURITY.md`'s "Session token
  custody" row and `PHASE-3A-ADR.md` "Custody" need a line each.
- A user who signs out keeps the device cookie. On a shared computer the next person sees no
  difference, but the cookie stays in that browser profile until it expires or is replaced.
- No API or SDK change. The SDK's `fetch` hook already exposes `Set-Cookie`, and the `headers`
  option already carries a `Cookie` header.

## Tests the implementation must add

- **Unit, parsing:** the device cookie is extracted from `Set-Cookie` next to the session cookie,
  for both API names; malformed values, wrong names and wrong lengths are ignored; the expiry is
  taken from `Expires`.
- **Unit, forwarding:** the device token is sent on `auth.login` only, as the name the API issued;
  no other request carries it (spy on `fetch` for session, organization, entry and logout calls).
- **Unit, lifecycle:** sign-out keeps the device cookie; a sign-in that returns a new token
  replaces it; a sign-in that returns none deletes it; a failed sign-in leaves it unchanged.
- **Unit, logs:** the device token never appears in logs or error messages.
- **Live (against OrvenCMS):** lock an account with 10 failures from another client, then sign in
  from a showcase browser that signed in before: it succeeds. A fresh browser is still refused.
  After 5 wrong passwords from the known browser, it is refused like any other client.
- **Negative, live:** a device token of account A does not help account B.
- **E2E:** cookie flags with secure cookies (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`,
  `__Host-` prefix,
  expiry about 30 days); the value never appears in `document.cookie`, storage or responses.

## Owner decisions on the former open questions

1. Option (b) and the extra long-lived credential: **approved**.
2. `SameSite`: **Strict** (as approved).
3. "Sign out and forget this browser": **not implemented**. It would forget only locally; the row
   stays valid in OrvenCMS. Tracked with the upstream proposal U2 (session and device list with
   revoke).
4. Upstream device list and revoke: part of the U2 proposal (`PHASE-3A-REMEDIATION.md`).
5. One device cookie per browser: **kept** (as OrvenCMS does).
