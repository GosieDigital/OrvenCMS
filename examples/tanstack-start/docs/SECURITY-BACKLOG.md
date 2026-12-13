# Security backlog (Phase 3A.3)

Known security and robustness gaps that remain after Phase 3A.3. Nothing here is resolved by
this document. Each item records the risk, what limits it today and the proposed next step.
Items are closed only by a change with regression tests, never by editing this page.

Priorities: **P1** decide before a public multi-user deployment; **P2** next security
iteration; **P3** when convenient. "Blocks production" means a public deployment with real
users and real content; local evaluation and the demo are out of scope.

Note on names: `U2` and `U3` here are the OrvenCMS proposals in `PHASE-3A-REMEDIATION.md` (core
ADRs 0020 and 0021). `PHASE-3B-PLAN.md` reuses the labels U2 and U3 for unrelated versioning
proposals.

## Summary

"Workstream" names who moves the item next: **Showcase** (this example), **Core** (OrvenCMS
packages, needs its own PR and review), **Operator** (per deployment), **Owner** (a decision).
No item has a named person yet; assigning one is an owner action.

| #   | Item                                                    | Priority | Workstream          | Upstream needed        | Blocks production                                  |
| --- | ------------------------------------------------------- | -------- | ------------------- | ---------------------- | -------------------------------------------------- |
| B1  | Session-token replay from the BFF                       | P1       | Core, Owner         | yes (end-sessions, U2) | **yes**; see `B1-SESSION-TOKEN-THREAT-MODEL.md`    |
| B2  | No full Content-Security-Policy                         | P1       | Showcase            | no                     | yes until #54 is reviewed and merged               |
| B3  | Demo-mode shared workspace cookie                       | P3       | Showcase            | no                     | no (the demo is not for production)                |
| B4  | Drafts lost on reload or crash                          | P2       | Showcase            | preferably (autosave)  | no                                                 |
| B5  | No session-expiry warning                               | P2       | Core, then Showcase | yes (U3, ADR 0021)     | no                                                 |
| B6  | No user session management                              | P1       | Core                | yes (U2, ADR 0020)     | no; part of B1's medium-term plan                  |
| B7  | Account lockout by others for browsers without a device | P1       | Core                | yes (failure decay)    | owner decision; recommended yes for public sign-in |
| B8  | Core rate-limit keys IPv6 per address, not per /64      | P2       | Core                | yes                    | no                                                 |
| B9  | Rate-limit store: isolation retries and memory warning  | P3       | Core                | yes                    | no                                                 |
| B10 | Request bodies buffered before authentication           | P2       | Showcase, Operator  | no                     | no, if the proxy limits body size                  |
| B11 | API host shown on the sign-in page                      | P3       | Showcase            | no                     | fixed in #29 (4f327a5); closes on merge            |
| B12 | `.env.example` files not updated for 3A.2/3A.3 settings | P2       | Owner               | no                     | no; docs list the settings                         |

## B1. Session-token replay if the showcase server is compromised

- **Risk.** The showcase is a backend-for-frontend: it holds each visitor's OrvenCMS session
  token in the `__Host-orven_showcase_session` cookie and sends it to OrvenCMS. Whoever controls
  the showcase server process (code execution, a malicious dependency, a leaked memory dump)
  sees every token that passes through it and can replay them.
- **Impact.** Acting as any user who used the showcase while it was compromised, with that
  user's permissions, until the session ends: 2 hours idle, 7 days absolute by default
  (`ORVEN_SESSION_IDLE_MINUTES`, `ORVEN_SESSION_ABSOLUTE_HOURS` in OrvenCMS).
- **Current mitigation.** The cookie is HttpOnly, Secure, `__Host-` prefixed and SameSite=Lax,
  so browser scripts and other sites cannot read it. Tokens are never sent to the browser in a
  response body and never logged. Sign-out ends the session in OrvenCMS. A password change ends
  every other session. The showcase holds no shared or admin credential.
- **Options evaluated.** None of them removes the risk of a compromised server, which by design
  must be able to use the token.

  | Option                                          | What it changes                                                                                                                                                               | What it does not change                 |
  | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
  | Server-side session store (opaque id in cookie) | The token no longer travels between browser and showcase. A stolen browser cookie can then be revoked in the store without OrvenCMS. Costs a stateful store for the showcase. | The compromised server reads the store. |
  | Encrypting the cookie value at rest             | A cookie that leaks into logs or traces is unreadable without the key.                                                                                                        | The compromised server holds the key.   |
  | Restricted exposure                             | Fewer places see tokens: no logging (done), minimal server dependencies, secrets management, a full CSP (B2).                                                                 | Code running in the server process.     |
  | Shorter lifetimes                               | Smaller replay window. Operator setting in OrvenCMS today; applies to every client of that server.                                                                            | Replay within the window.               |
  | Revocation (U2, ADR 0020)                       | The user sees sessions and ends unknown ones: the window becomes "until noticed".                                                                                             | Replay before the user notices.         |

- **Proposed solution (Phase 3A.3).** The full threat model, the ten questions and the ranked
  plan are in [B1-SESSION-TOKEN-THREAT-MODEL.md](B1-SESSION-TOKEN-THREAT-MODEL.md). Immediate:
  owner-set shorter lifetimes, an operator command that ends sessions per user and for all
  users (core), operator logging and debugging rules, an incident runbook. Medium term: an
  encrypted session cookie (reviewed design only), U2, monitoring. Upstream: sender-constrained
  BFF sessions. None of these stops a compromised server from using the tokens it sees.
- **Upstream needed.** Yes: the end-sessions command (immediate), U2, sender constraint.
- **Blocks production.** **Yes.** Phase 3A.3 does not accept B1 as an unmitigated risk. It stays
  open until the immediate steps are done and the owner accepts the residual risk in writing.
- **Priority.** P1.

## B2. No full Content-Security-Policy

- **Status (Phase 3A.3).** Implemented and tested in GosieDigital/OrvenCMS#54: an enforced
  policy with per-request nonces, no `'unsafe-inline'`/`'unsafe-eval'` for scripts, every E2E
  test failing on any violation (`SECURITY.md`, "Content-Security-Policy"). Not reviewed, not
  merged; this item closes when #54 merges.
- **Risk (before #54).** Only `frame-ancestors 'none'` (and `X-Frame-Options: DENY`) is set (`src/start.ts`).
  Without `script-src` and related directives, an injected script would run with the page's
  full rights.
- **Impact.** Script injection on the showcase origin could call the showcase's server functions
  as the signed-in user (same-origin requests pass the CSRF check), read rendered content, and
  change or delete entries within the user's permissions. It cannot read the HttpOnly session
  cookie or the device cookie.
- **Current mitigation.** React escapes rendered text. Markdown renders to React nodes. The one
  HTML sink is the code-block highlighter output (`src/components/markdown/code-block.tsx`),
  which relies on TanStack Highlight escaping its input. Cookies are HttpOnly. CSRF middleware
  and frame protection are configured.
- **Proposed solution.** Add a policy in `src/start.ts`: `default-src 'self'`, `script-src` with a
  per-response nonce (check how TanStack Start emits its hydration scripts first),
  `img-src 'self'` plus the OrvenCMS media origin, `object-src 'none'`, `base-uri 'none'`.
  Ship it as `Content-Security-Policy-Report-Only` first, then enforce. Add an E2E test that
  reads the header and one that a blocked inline script does not run.
- **Upstream needed.** No.
- **Blocks production.** Owner decision. Recommended: yes for public deployments, at least in
  report-only mode with the violations reviewed.
- **Priority.** P1.

## B3. Demo-mode shared workspace cookie

- **Risk.** Demo mode keeps the selected workspace in one `orven_workspace` cookie for all tabs.
  Connected mode switched to per-tab context in ADR-0003; the demo did not.
- **Impact.** In the demo, switching workspace in one tab changes it for the others, so a save in
  a stale tab can land in another workspace. The demo has no authentication and a single seeded
  owner, so no other user's data is reachable.
- **Current mitigation.** The cookie is HttpOnly and SameSite=Lax. The demo is documented as
  "do not expose on a network" (`SECURITY.md`).
- **Proposed solution.** Reuse the ADR-0003 per-tab header in the demo, or keep it as is and say
  so in the demo UI. Low value either way.
- **Upstream needed.** No.
- **Blocks production.** No: production uses connected mode.
- **Priority.** P3.

## B4. Drafts lost on reload or crash

- **Risk.** Editor drafts live only in page memory (React state). A reload, a closed tab or a
  browser crash loses unsaved changes.
- **Impact.** Lost work. Integrity and availability for the editor, not confidentiality.
- **Current mitigation.** A leave prompt warns before navigation with unsaved changes. An
  expired session opens an in-place sign-in and retries the save (S4). Local persistence was
  declined in Phase 3A.1 (S3): unpublished text in browser storage outlives the session and is
  readable by any script on the origin.
- **Proposed solution.** Server-side autosave in OrvenCMS (a per-user draft revision that
  versioning and permissions already cover) is preferable to browser storage. Any browser-side
  rescue needs its own design: encryption tied to the session, an opt-in, and clearing on
  sign-out.
- **Upstream needed.** Preferably (autosave API).
- **Blocks production.** No.
- **Priority.** P2.

## B5. No session-expiry warning

- **Risk.** The showcase does not warn before the OrvenCMS session ends.
- **Correction.** Earlier documents said the API exposes no idle deadline. In fact
  `GET /v1/auth/session` returns `expiresAt` = the earlier of the idle and absolute deadlines
  (verified in `packages/api/src/routes/auth.ts`, `sessionView`). What is missing is which
  deadline it is, the server time, and a way to read it **without** sliding the idle timeout:
  polling the session endpoint for a warning would keep the session alive forever.
- **Impact.** Usability and lost work (with B4). If done wrong, a security regression: a warning
  poll that extends the idle timeout.
- **Current mitigation.** In-place sign-in on expiry while editing (S4).
- **Proposed solution.** U3, core ADR 0021 (proposed): additive `idleExpiresAt`,
  `absoluteExpiresAt` and `serverTime`, and a non-sliding deadlines read. The showcase then warns
  5 minutes ahead, extends only on the user's click, and counts down on a monotonic clock.
- **Upstream needed.** Yes.
- **Blocks production.** No.
- **Priority.** P2.

## B6. No user session management

- **Risk.** Users cannot see where they are signed in or end another session, short of changing
  their password.
- **Impact.** A stolen session stays usable until it expires (see B1). The known-device cookie
  (ADR-0002) also cannot be forgotten centrally by the user.
- **Current mitigation.** Sign-out ends the current session. A password change ends all others.
  Known devices are revoked by OrvenCMS after 5 failures and expire after 30 days.
- **Proposed solution.** U2, core ADR 0020 (proposed): list and revoke own sessions, never
  exposing tokens. A showcase page through the BFF follows once it lands. A device list is a
  follow-up to the same ADR.
- **Upstream needed.** Yes.
- **Blocks production.** No, on its own; with B1 it is the main argument for owner sign-off.
- **Priority.** P1.

## B7. Account lockout by others for browsers without a known device

- **Risk.** OrvenCMS locks an account for 15 minutes after 10 failed logins since the last
  success, with no time decay. Anyone who knows an email address can keep that account locked
  for every browser without a known-device cookie (a new browser, cleared cookies).
- **Current mitigation.** Known devices are exempt (ADR-0002, #50). The showcase pre-limit (S2)
  slows one visitor but does not prevent this.
- **Proposed solution.** Core: count failures in a sliding window instead of since the last
  success, and cap the lock duration growth.
- **Upstream needed.** Yes. **Blocks production.** Owner decision; recommended yes for a public
  sign-in page. **Priority.** P1.

## B8. Core rate-limit keys IPv6 per address

- **Risk.** Core (#48, #49) keys a client by its full IPv6 address. A client with a /64 has
  2^64 keys and can spread failures over them. The showcase pre-limit groups IPv6 by /64; core
  does not yet, and does not canonicalise IPv6 text forms before keying.
- **Proposed solution.** Core: canonicalise and key IPv6 by /64. **Upstream needed.** Yes.
  **Blocks production.** No. **Priority.** P2.

## B9. Rate-limit store edge cases

- **Risk.** Under PostgreSQL `SERIALIZABLE` isolation (not the default) the store's upsert can
  fail with 40001 and is not retried; the request is refused (fail closed). A bare-metal start
  without `NODE_ENV=production` uses the memory store without a warning.
- **Proposed solution.** Core: retry 40001 once; warn when the memory store runs outside tests.
  **Upstream needed.** Yes. **Blocks production.** No. **Priority.** P3.

## B10. Request bodies buffered before authentication

- **Risk.** Server functions read the request body before the session is checked, so an
  unauthenticated client can make the showcase buffer large bodies.
- **Current mitigation.** None in the showcase. `DEPLOYMENT.md` requires a reverse proxy with
  body limits.
- **Proposed solution.** Operator: proxy body limit (e.g. 10 MB for uploads, 1 MB otherwise).
  Showcase: reject oversized `content-length` early. **Blocks production.** No, with the proxy
  limit in place. **Priority.** P2.

## B11. API host shown on the sign-in page

- **Risk.** The connected sign-in page names the OrvenCMS host. That discloses the API's
  address to anyone, which matters only if it is meant to be private.
- **Status.** Fixed in #29 (4f327a5): the signed-out page and its status call no longer name
  the host; connected E2E "the sign-in page does not disclose the OrvenCMS host to signed-out
  visitors" fails against the old code. Closes when #29 merges. **Priority.** P3.

## B12. `.env.example` files

- **Risk.** The root `.env.example` still documents `ORVEN_TRUST_PROXY` and lacks
  `ORVEN_TRUSTED_PROXIES` (#48); the example's `.env.example` lacks
  `ORVEN_SHOWCASE_MEDIA_ORIGINS` (#54). An operator copying them gets an old setting refused at
  start-up (fail closed) or misses a new one.
- **Why still open.** The automated session that made these changes is not allowed to read or
  edit `.env*` files. **Owner action:** update both files when #48 and #54 merge.
- **Blocks production.** No. **Priority.** P2.
