# Phase 3A: remediation plan

Status: _Prepared_ (plan only; nothing in this document is implemented unless it says so).

This plan follows the Phase 3A security review (`SECURITY.md`). It separates work the showcase
can do on its own (**S**) from work that needs OrvenCMS itself (**U**). Items marked **ADR**
change the authentication design in `PHASE-3A-ADR.md` and need an ADR amendment and owner
approval before implementation.

## Summary

| Risk                         | Severity | Showcase fix                                                             | Upstream fix                                     |
| ---------------------------- | -------- | ------------------------------------------------------------------------ | ------------------------------------------------ |
| Shared login budget (F1)     | High     | S2 pre-limit, showcase allowlist (**done**; mitigation, not a fix)       | U1 (#48), D10 store (#49): open PRs              |
| Targeted lockout (F2, F9)    | Medium   | S1 keep the known-device cookie (**done**; mitigates known devices only) | B7 failures that decay with time (core)          |
| Token replay (B1)            | High     | none that changes who can replay; blocks production (3A.3 threat model)  | U2 session list and revoke (ADR 0020, proposed)  |
| Lost edits on expiry (F5)    | Medium   | S4 in-place re-sign-in (**done**); S3 declined                           | U3 session deadlines (ADR 0021, proposed)        |
| Cookie integrity / tabs (F7) | Medium   | S5 per-tab organization, S6 (**done**)                                   | none                                             |
| Stale cache across tabs (F8) | Low      | S7 tab user check and broadcast (**done**)                               | none                                             |
| CSRF default fragility       | Low      | S8 explicit middleware and E2E (**done**)                                | none                                             |
| Framing                      | Low      | S9 `frame-ancestors 'none'` (**done**)                                   | none                                             |
| Cloud mode / OIDC            | Gap      | S10 after U4 only                                                        | U4 authorization-code flow for BFF clients (ADR) |

Suggested order: S8, S9 (small, protective); S5, S3 (data loss and wrong-target writes);
U1 with S2; S1 after its ADR; S4, S7; U2, U3; U4 as its own phase.

## Showcase fixes

### S1. Keep the OrvenCMS known-device cookie (F2, F9). Done in Phase 3A.2

Implemented as decided in [`ADR-0002-KNOWN-DEVICE.md`](ADR-0002-KNOWN-DEVICE.md) (accepted, with
binding properties). Differences from the plan below: `SameSite=Strict` (not Lax), and the
cookie is deleted when a successful sign-in returns no device (OrvenCMS never signals a
revocation). The original plan:

Since #26, OrvenCMS exempts a browser that signed in before from the account lock and the per-IP
limit. The showcase discards the device cookie from the login response, so its users are always
"untrusted" and can be locked out by anyone who knows their email address.

- On login, read the device cookie from `Set-Cookie` next to the session cookie and store it in
  a second cookie, `__Host-orven_showcase_device` (HttpOnly, Secure, SameSite=Lax, Path=/,
  with the API's expiry).
- Send it to OrvenCMS only on `POST /auth/login`, as a `Cookie` header. Never on other requests.
- Keep it on sign-out (that is its purpose) and drop it when OrvenCMS answers that it is
  revoked.
- Tests: unit (parsing, forwarding only on login), live (a locked account still signs in from a
  known showcase browser), E2E (cookie flags).

ADR: it adds a second long-lived credential in the browser. It is per account and per browser,
not a session, but it widens what the showcase stores, so the ADR has to say so.

ADR: [`ADR-0002-KNOWN-DEVICE.md`](ADR-0002-KNOWN-DEVICE.md) (accepted in Phase 3A.2).

### S2. Per-visitor pre-limit in the showcase (F1). Done in Phase 3A.2

The sign-in server function reserves one attempt per visitor address before calling OrvenCMS
and gives it back on success (`src/server/orven/signin-limit.server.ts`). Default: 5 failures
per 15 minutes (`ORVEN_SHOWCASE_SIGNIN_LIMIT`, `ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS`). The
address comes from the showcase's own trusted-proxy allowlist
(`ORVEN_SHOWCASE_TRUSTED_PROXIES`, `src/server/client-ip.server.ts`, the U1 rule), which
replaced `ORVEN_SHOWCASE_TRUST_PROXY` (`true` is now refused). It is keyed by address, never by
a cookie, so deleting cookies or restarting the browser does not reset it. Unknown addresses
share one bucket; IPv6 is grouped by /64; a full table evicts the oldest entry. Refusals are logged
without the address. It is per process, an extra layer in front of OrvenCMS's limits, not a
replacement. It does not stop someone else from locking an account (see F2 in `SECURITY.md`).
Tests: unit (resolver, limiter, config), connected E2E on React and Redact, and mutation
checks.

Layers and topologies: [`DEPLOYMENT.md`](DEPLOYMENT.md#sign-in-limits-the-layers).

### S3. Rescue unsaved drafts (F5). Declined in Phase 3A.1

Not implemented: it would persist entry content (possibly unpublished, sensitive text) in
browser storage that outlives the session and is readable by any script on the origin. S4
keeps the draft in memory instead. Revisit only with encryption tied to the session and an
explicit opt-in. The original proposal:

Before a save that may redirect, and on every change (debounced), write the editor's draft to
`sessionStorage` under `orven-draft:<userId>:<organizationId>:<entryId|new:type>`. Store the
base revision next to it. After sign-in, the editor offers "Restore unsaved changes" when a
draft exists for the same user and organization. Saving with the stored base revision keeps
the stale-revision check, so a restore never overwrites someone else's newer edit. Clear the
draft on a successful save, on discard, and on sign-out. Never store drafts of another user:
the key includes the user id, and sign-in as a different user deletes the other user's keys.

Risk to weigh: `sessionStorage` holds content in the browser of a shared machine. It is the
user's own draft and is cleared on sign-out, but it outlives a session that simply expires.

### S4. Sign in again without leaving the page (F5). Done (Phase 3A.1)

`src/lib/session-recovery.ts` lets the connected editor, while it has unsaved changes, take a
session-ended redirect from the router. `ReauthDialog` signs the same account in (email fixed)
and the failed save is retried only if the returned user id matches the tab's
(`docs/ADR-0003-PER-TAB-CONTEXT.md`). Phase 3A.3: a failed publish is not retried; the editor
asks for confirmation after sign-in, and a sign-out in another tab opens the same dialog in an
editor with unsaved changes instead of discarding them. Tests: `e2e/connected/reauth.spec.ts`,
`src/lib/session-recovery.test.ts`. The original proposal:

Instead of redirecting from an editor, show a sign-in dialog when a save answers "session
ended", then retry the save. This keeps form state in memory. It needs the sign-in server
function to set the cookie without navigating, and a rule for a different user signing in (then
the draft must be dropped, not saved as the new user). S3 stays as the safety net for reloads.

### S5. Expected-organization guard for writes (F7). Done (Phase 3A.1)

Implemented as a per-tab context for reads and writes, see
[`ADR-0003-PER-TAB-CONTEXT.md`](ADR-0003-PER-TAB-CONTEXT.md). The original proposal:

Every write server function also receives the organization the page was rendered for. The
server resolves the organization from the cookie as today and rejects the write with a clear
"This tab belongs to another workspace, reload" error when the two differ. The client value
is never used for scoping, only compared. This changes the rule "never accept a workspace id
from the client" in the example's `CLAUDE.md`, so the rule must be reworded in the same change.

### S6. Organization cookie hygiene (F7). Done (Phase 3A.1)

Use `__Host-orven_organization` when cookies are secure, so sibling subdomains cannot set it.
Signing it with an HMAC is not needed: the value is re-checked against memberships on every
request, and the guard in S5 covers the tab mismatch.

### S7. Cross-tab events (F8). Done (Phase 3A.1)

Implemented with a server-side tab user check as the boundary and the broadcast as a
convenience (ADR 0003). Organization switches are not broadcast: other tabs keep theirs.
The original proposal:

Broadcast `signed-in`, `signed-out` and `organization-switched` on a `BroadcastChannel`. Other
tabs clear their query cache and reload the current route. Include the user id in the message,
never a token.

### S8. Explicit CSRF configuration. Done (Phase 3A.1)

`src/start.ts` lists the CSRF middleware explicitly. `e2e/security.spec.ts` replays a real
server-function call with cross-site, same-site, foreign-origin, foreign-referer and no headers
(all 403) and same-origin (200). Without the middleware the cross-site replay answered 200, so
the test fails if it is removed. `src/start.test.ts` pins the configuration.

### S9. Framing. Done (Phase 3A.1)

Every page, server-function and server-route response, including the CSRF refusal (403),
carries `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`. E2E checks the headers and that Chromium refuses a page
that frames the showcase. OrvenCMS media is served by the API and is not affected.

### S10. Cloud mode

Nothing to do in the showcase until U4 exists. Until then the showcase states that cloud mode is
not supported, and nothing claims hosted-mode compatibility (no test has run against a hosted
OrvenCMS).

## Upstream work (OrvenCMS)

### U1. Trusted proxy list (F1). Implemented upstream in an open PR

Accepted by the owner in Phase 3A.2 and implemented in OrvenCMS as `ORVEN_TRUSTED_PROXIES`
(core ADR 0018, GosieDigital/OrvenCMS#48, **not merged**). There is no deprecated alias:
`ORVEN_TRUST_PROXY=true` is refused, because it trusts any peer. The showcase uses the same rule
for `ORVEN_SHOWCASE_TRUSTED_PROXIES` (S2). The shared limiter store (ARC-08, D10) is core ADR
0019, GosieDigital/OrvenCMS#49, also **not merged**.

Topologies: [`DEPLOYMENT.md`](DEPLOYMENT.md).

### U2. Session list and revoke for users. Proposed as core ADR 0020

`GET /v1/auth/sessions`, `DELETE /v1/auth/sessions/{id}` and `DELETE /v1/auth/sessions` for the
signed-in user's own sessions, never returning tokens. It limits the window of a replayed token to
"until the user notices" instead of "until it expires". There is no fix that stops replay by
whoever controls the BFF server: that server holds the credential by design. Proposal:
`docs/architecture/decisions/0020-user-session-list-and-revoke.md` in the repository root
(GosieDigital/OrvenCMS#52, not approved, not implemented). Backlog: B1, B6 in
[`SECURITY-BACKLOG.md`](SECURITY-BACKLOG.md).

### U3. Session deadlines in the API. Proposed as core ADR 0021

Correction: `GET /auth/session` returns `expiresAt` = the earlier of the absolute and idle
deadlines, not the absolute deadline alone. What is missing is which one it is, the server time,
and a read that does not slide the idle timeout (a warning that polls the session endpoint would
keep the session alive). Proposal: additive `idleExpiresAt`, `absoluteExpiresAt`, `serverTime`
and a non-sliding deadlines read:
`docs/architecture/decisions/0021-session-deadlines-in-the-api.md` (GosieDigital/OrvenCMS#52,
not approved, not implemented). Backlog: B5.

### U4. OIDC authorization-code flow for BFF clients. ADR

Cloud mode has no password sessions. A server-side client like the showcase needs OrvenCMS to
offer an authorization-code flow with PKCE for confidential clients, and a way to turn the
result into an OrvenCMS session (or a token the API accepts with CSRF rules that fit a BFF).
This is an architecture decision for OrvenCMS (ADR 0010 area). Building OIDC in the showcase
alone would create a second authentication system, which `PHASE-3A-ADR.md` rejects.
