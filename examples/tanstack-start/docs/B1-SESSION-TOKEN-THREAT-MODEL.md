# B1: session-token replay, threat model (Phase 3A.3)

Status: **Open. Blocks production use in connected mode.** Not accepted as a risk. Not mitigated
to the point where it could be.

This document answers the ten questions of the Phase 3A.3 brief from the code as it stands on
the Phase 3A.3 branches. It does not claim any measure removes the risk of a compromised
showcase server: a backend-for-frontend (BFF) that calls an API as the user must be able to use
that user's credential, so whoever controls the BFF can too.

## 1. Scope and assets

- **Asset:** the OrvenCMS session token of every visitor who signs in through the showcase, and
  the session's CSRF token. Together they let the holder call the OrvenCMS API as that user,
  with that user's roles in every organization the user belongs to, including user and member
  administration if the user has it.
- **Second asset:** the known-device token (`__Host-orven_showcase_device`, ADR-0002). It is not
  a session; it only exempts one account from the lockout counter on `POST /v1/auth/login`, and
  only together with the correct password.
- **Not in scope:** OrvenCMS's own server compromise (it can mint sessions anyway); phishing of
  passwords; demo mode (no OrvenCMS credentials exist there).

## 2. The token lifecycle (answers 2, 3, 4)

| Step                           | Where the token is                                                                                                                                                           | Who can read it                                                                                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in                        | OrvenCMS creates 32 random bytes, stores only a hash, returns the token in `Set-Cookie` of `POST /v1/auth/login`                                                             | OrvenCMS; the showcase process reads the response header (`extractApiSession`, `src/server/orven/session.server.ts`)                                          |
| At rest in the browser         | `__Host-orven_showcase_session` cookie: `v1.<kind>.<token>.<csrfToken>` in **plain text**, HttpOnly, Secure (required in production), SameSite=Lax, Path=/, no Domain        | The browser's cookie store; **not** page JavaScript (HttpOnly); anyone with access to the browser profile on disk or to the device                            |
| In transit browser → showcase  | `Cookie` header on every page and server-function request, inside TLS                                                                                                        | The showcase process; **any TLS-terminating proxy, CDN or load balancer** in front of it, and their request logs if they log `Cookie`                         |
| In the showcase process        | Parsed per request into memory, put into a per-request SDK client (`src/server/orven/client.server.ts`), dropped with the request. No server-side store, no cache, no global | The showcase process, its heap, core dumps, a debugger attached to it, any dependency running in it                                                           |
| In transit showcase → OrvenCMS | `Cookie: <api cookie>=<token>` and `X-Orven-CSRF` on unsafe requests (answer 4)                                                                                              | The OrvenCMS server; any proxy between them that terminates TLS (or reads plain HTTP if the API URL is `http://` on a network the operator considers private) |
| At rest in OrvenCMS            | SHA-256 hash only                                                                                                                                                            | Not the token                                                                                                                                                 |
| End                            | Sign-out (`DELETE` session in OrvenCMS, cookie cleared), expiry, password change, operator reset                                                                             |                                                                                                                                                               |

Components that can read a live token (answer 3): the browser profile, every TLS-terminating
hop in front of the showcase, the showcase process and everything that runs in it (application
code, ~all npm dependencies of the server build, the Node.js runtime, an attached inspector),
every hop between the showcase and OrvenCMS, and OrvenCMS. Browser JavaScript of the showcase
cannot (HttpOnly; and since Phase 3A.3 an enforced Content-Security-Policy narrows script
injection).

## 3. The ten questions

1. **What a compromised showcase server can do.** Read every token of every visitor who sends a
   request while it is compromised, and use each one from anywhere: the API does not bind a
   session to a client, an IP or the showcase. It can also act directly in the visitor's
   browser (it serves the page and its scripts), capture passwords typed into the sign-in form,
   and harvest known-device tokens. Sessions of users who do not visit during the compromise are
   not exposed by the showcase.
2. **Where tokens are held.** Section 2: browser cookie (plain text), showcase memory per
   request, OrvenCMS as a hash.
3. **Which components can read them.** Section 2.
4. **How they are forwarded.** As the OrvenCMS session cookie on every API call, plus
   `X-Orven-CSRF` on unsafe calls, from a per-request SDK client. Never in a response body,
   never in a URL.
5. **Exposure through logs or error reporting.** The showcase logs method, path, status, error
   code and request id of failed API calls, never headers or cookies; config errors name
   variables, not values. OrvenCMS's logger redacts `cookie`, `authorization`, `*token*`,
   `*session*` and `*csrf*` keys. There is no error-reporting service. **Gaps an operator can
   open:** a reverse proxy or CDN that logs request headers, a platform that logs full requests,
   and adding an error reporter later that captures request headers. None of these is
   prevented by code.
6. **Exposure through debugging or tracing.** No tracing (OpenTelemetry or similar) is wired.
   Devtools are dev-only and removed from the production build. A Node.js inspector
   (`--inspect`), a heap snapshot or a core dump of the showcase process contains the tokens of
   requests in flight. A debugging session on production is therefore a token exposure.
7. **How long a stolen token stays useful.** Until the session ends in OrvenCMS: 2 hours after
   its last use (idle), at most 7 days after sign-in (absolute), by default
   (`ORVEN_SESSION_IDLE_MINUTES`, `ORVEN_SESSION_ABSOLUTE_HOURS`). An attacker who keeps using
   it keeps the idle timer alive, so assume the absolute limit. Shorter lifetimes shrink this
   window; they do not prevent replay inside it.
8. **Whether individual sessions can be revoked.** By the user: only the current session (sign
   out). By an administrator: no per-session revocation; `admin reset-password` ends all
   sessions of one account. There is no operator command that ends every session of every user
   (`admin purge-sessions` removes expired ones only). The user cannot list their sessions (U2,
   core ADR 0020, proposed).
9. **What happens after sign-out.** The showcase calls OrvenCMS to end the session, then clears
   the cookie. The token is dead in OrvenCMS: a replay gets 401 (verified by the connected E2E
   suite, `e2e/connected/auth.spec.ts`). If the OrvenCMS call fails, the showcase still clears
   the cookie and tells the user that sign-out could not be confirmed; the session then stays
   valid in OrvenCMS until it expires. Nothing is logged on the server for this case (gap).
10. **What happens after a password change.** Changing one's own password ends every other
    session and forgets every known device of that account; the current session stays.
    `admin reset-password` ends all sessions of the account. So a password change does contain a
    stolen session of that one account, if the user knows to do it.

## 4. Attack surface, ranked

| #   | Path to a token                                                                                 | Likelihood                       | Current control                                                                                          |
| --- | ----------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------- |
| A1  | Code execution in the showcase process (RCE, malicious or compromised dependency, supply chain) | Low–medium                       | Lockfile, pinned actions, image scan in core CI; showcase has no runtime isolation from its dependencies |
| A2  | Logs of a TLS-terminating proxy/CDN/platform that records `Cookie`                              | Medium (common misconfiguration) | Documentation only                                                                                       |
| A3  | Debug access to the running process (inspector, heap or core dump)                              | Low                              | None in code; operational                                                                                |
| A4  | Theft of the browser profile or device                                                          | Medium for single users          | HttpOnly does not help; sign-out and password change contain it                                          |
| A5  | XSS in the showcase reading the token                                                           | Very low                         | HttpOnly; enforced CSP with nonces (Phase 3A.3)                                                          |
| A6  | Network interception showcase → OrvenCMS over plain HTTP                                        | Depends on deployment            | `https://` API URL recommended; not enforced                                                             |

## 5. Options evaluated

| Option                                                                                                                                                | Protects against                                               | Does not protect against                                                                                   | Cost                                  | Verdict                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------- |
| **Shorter session lifetimes** (e.g. idle 30 min, absolute 12 h)                                                                                       | Limits A1–A6 replay windows                                    | Replay inside the window                                                                                   | Config only; users sign in more often | **Immediate** (owner decides the values)                                      |
| **Fast global revocation** (operator "end all sessions", per user and for everyone)                                                                   | Ends every stolen token at once after an incident              | Nothing before detection                                                                                   | Small upstream CLI change             | **Immediate upstream**, the most effective containment                        |
| **Incident runbook** (rotate, revoke, force password resets, review audit log)                                                                        | Shortens time-to-containment                                   | Prevention                                                                                                 | Docs                                  | **Immediate**                                                                 |
| **No `Cookie` in proxy logs; no inspector in production; no core dumps with heap**                                                                    | A2, A3                                                         | A1                                                                                                         | Operator config                       | **Immediate (operator)**                                                      |
| **Encrypt the cookie value** (AEAD with a showcase-only key)                                                                                          | A2, A4: a logged or stolen cookie is useless without the key   | A1, A3: the running server has the key                                                                     | New secret and rotation procedure     | **Medium term**, worth it only together with the above; not needed to unblock |
| **Server-side session store** (opaque handle in the cookie, token on the server)                                                                      | A2, A4 like encryption, plus server-side revocation of handles | A1, A3; adds a stateful store to secure and back up                                                        | Significant                           | Not recommended now; encryption gives the same against A2/A4 for less         |
| **Sender-constrained sessions upstream** (OrvenCMS accepts a BFF-issued session only with the BFF's client credential, e.g. mTLS or a signed request) | A2, A4, A6: a stolen token alone is useless                    | A1, A3 (the BFF has both)                                                                                  | Upstream design (new ADR)             | **Upstream, medium term**                                                     |
| **User-visible session list and revoke (U2)**                                                                                                         | Lets a user end a session they do not recognize                | Users who never look                                                                                       | Proposed ADR 0020                     | **Upstream, medium term**                                                     |
| **Encryption at rest in OrvenCMS**                                                                                                                    | Already done (hash)                                            | Not relevant to replay                                                                                     |                                       | Done                                                                          |
| **Process isolation of dependencies**                                                                                                                 | Partly A1                                                      | Not available for Node.js in-process code (ADR 0008 states plugins are not sandboxed; the same holds here) |                                       | Not possible as a claim                                                       |

No option makes a compromised showcase server unable to replay tokens. Containment is: few
tokens exposed (short lifetimes), a short window (fast revocation), and detection.

## 6. Recommended architecture (smallest effective change)

**Immediate (before any production use):**

1. Owner sets session lifetimes for the deployment that serves the showcase (proposal: idle 30
   minutes, absolute 12 hours) and records the decision.
2. Upstream: an operator command that ends sessions for one user and for all users
   (`admin end-sessions --email … | --all`), with an audit-log entry. Small, no API change.
3. Operator requirements in `DEPLOYMENT.md`: no `Cookie`/`Set-Cookie` in proxy, CDN or platform
   logs; no inspector, heap or core dumps in production; `https://` between showcase and API on
   any network the operator does not fully control.
4. Incident runbook (section 8).

**Medium term:**

5. AEAD-encrypted session cookie in the showcase (AES-256-GCM, key from a new secret, key id in
   the value for rotation). Only with a reviewed design; no home-grown construction.
6. U2 session list and revoke (core ADR 0020).
7. Monitoring: alert on unusual session use (many organizations, new IP ranges) from OrvenCMS
   audit data.

**Upstream (design needed, new ADR, owner approval):**

8. Sender-constrained BFF sessions, so a token copied out of a log or a browser profile is
   useless without the BFF's credential.

## 7. Residual risk after the immediate steps

A compromised showcase server can still use every token it sees during the compromise, for up
to the configured absolute lifetime or until an operator ends all sessions, whichever comes
first; and it can capture passwords typed into its sign-in page. This is inherent to a BFF and
is the same for any server-rendered admin UI that signs users in. It requires an explicit,
written owner acceptance after items 1–4 are in place. Until then B1 blocks production.

## 8. Incident runbook (draft, for the operator)

1. Take the showcase offline (or switch it to maintenance) to stop new token exposure.
2. End all OrvenCMS sessions. Today: `admin reset-password` per affected account; for everyone
   there is no command yet (item 2). Deleting all rows from the `sessions` table ends every
   session, is irreversible, signs everyone out, and is an owner-approved data operation.
3. Rotate the showcase's secrets and redeploy from a known-good build.
4. Force password resets for accounts used through the showcase during the window.
5. Review the OrvenCMS audit log for actions by those accounts during the window.
6. Record the incident (core `docs/operations` incident process).

## 9. Production impact

Connected mode must not serve real users until: items 1–4 of section 6 are done, and the owner
has accepted the residual risk of section 7 in writing. Demo mode is unaffected (no OrvenCMS
credentials).

## 10. Upstream needs (summary)

- Operator command to end sessions per user and for all users (immediate).
- U2 session list and revoke (ADR 0020, proposed).
- Sender-constrained BFF sessions (new ADR).
