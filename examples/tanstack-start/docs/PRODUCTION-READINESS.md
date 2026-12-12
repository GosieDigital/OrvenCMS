# Production readiness checklist (connected mode)

What must be true before the showcase runs in connected mode for real users on the public
internet. As of Phase 3A.3 the answer is: **not ready. Production is blocked.** B1 (session-token
replay, `B1-SESSION-TOKEN-THREAT-MODEL.md`) is open and not accepted, and no Phase 3A pull
request has been independently reviewed, approved or merged.

## Status vocabulary

Statuses are never combined into a stronger one:

| Status           | Meaning                                                          |
| ---------------- | ---------------------------------------------------------------- |
| **Inspected**    | Code or configuration was read; nothing ran                      |
| **Implemented**  | A change exists on a branch                                      |
| **Tested**       | The named tests ran and passed locally and/or in CI on a PR head |
| **Reviewed**     | An independent human reviewer approved it                        |
| **Merged**       | On `main`                                                        |
| **Deployed**     | Running in a production environment                              |
| **Blocked**      | Cannot proceed without the named decision or change              |
| **Not verified** | Nothing proves it either way                                     |
| **Operator**     | Per deployment; this repository cannot check it                  |

**Rules for this list.**

- Every "Tested" item names the test that checks the protection itself.
- A protection whose test would still pass if the protection were removed does not count; the
  mutation checks recorded in the Phase 3A.3 report are how this was confirmed.
- An item reaches "Merged" only after an independent review and a merge in dependency order,
  with CI green on the exact merged head.

**Done criteria (objective).** Production may start when all of the following hold:

1. Every row below is "Merged" or "Operator" with the operator evidence recorded.
2. B1's immediate steps are done and its residual risk is accepted in writing (P4).
3. The live ruleset requires the six checks (P3).

## Process

| #   | Item                                                                      | Status                 | Evidence or next step                                                                                                                                                                                                          |
| --- | ------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1  | Independent review of every Phase 3A–3A.3 PR                              | Not verified           | No approvals recorded on any of them                                                                                                                                                                                           |
| P2  | Merged in dependency order, CI green on exact merged heads                | Blocked (P1)           | Order in the Phase 3A.3 report                                                                                                                                                                                                 |
| P3  | Live ruleset requires all six checks                                      | Blocked (merge of #29) | Live: 4 checks (matches `main`). `.github/rulesets/main.json` on #29: 6. Add the two TanStack checks right after #29 merges (`docs/operations/repository-settings.md`); before that they would never report and block every PR |
| P4  | Written owner acceptance of B1's residual risk, after its immediate steps | Blocked (owner)        | `B1-SESSION-TOKEN-THREAT-MODEL.md` §6–7                                                                                                                                                                                        |
| P5  | Phase 3B starts only after P1 and P4                                      | Owner                  | Phase 3A.3 brief                                                                                                                                                                                                               |

## Security controls

| #   | Area                                                             | Status         | Evidence (tests that fail without the protection)                                                                                                                                     | PR       |
| --- | ---------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| A1  | Authentication: per-user OrvenCMS sign-in, no shared credential  | Tested         | `e2e/connected/auth.spec.ts` "protected pages send visitors to sign-in and back", "an ended OrvenCMS session sends the user to sign-in, then back"                                    | #29      |
| A2  | Authorization enforced by the API, not the UI                    | Tested         | `auth.spec.ts` "a viewer can read but the API refuses their writes"                                                                                                                   | #29      |
| A3  | Sessions: OrvenCMS owns expiry and revocation; sign-out revokes  | Tested         | `auth.spec.ts` "sign out ends the OrvenCMS session and protects every page again" (replays the old cookie, expects 401)                                                               | #29      |
| A4  | Session-token replay (B1)                                        | **Blocked**    | Open; see threat model. No test can show this is mitigated                                                                                                                            | —        |
| A5  | Cookies: `__Host-`, HttpOnly, Secure, SameSite, host-only        | Tested         | `session.server.test.ts` "uses a __Host- cookie that is HttpOnly, Secure, SameSite=Lax and host-only"; `device.spec.ts` "the first sign-in stores the device in a locked-down cookie" | #29, #50 |
| A6  | Production refuses insecure cookies (HTTPS required)             | Tested         | `config.server.test.ts` production cases; `e2e/startup.spec.ts` insecure-cookie case (exit at start)                                                                                  | #29      |
| A7  | CSRF on every server function, options pinned                    | Tested         | `start.test.ts` "csrfMiddleware" (5 mutations each caught); `security.spec.ts` "server functions refuse cross-site, foreign-origin and header-less requests"                          | #38      |
| A8  | Content-Security-Policy enforced with nonces                     | Tested         | `csp.test.ts`, `start.test.ts` "applySecurityHeaders", `e2e/csp.spec.ts`, `e2e/connected/csp.spec.ts`; every E2E test fails on a violation; 4 mutations caught                        | #54      |
| A9  | Framing refused                                                  | Tested         | `security.spec.ts` "another page cannot frame the showcase", "pages and server functions forbid framing"                                                                              | #38, #54 |
| A10 | Uploaded SVG cannot run script (sandbox policy survives)         | Tested         | `security.spec.ts` "uploaded files keep their sandboxing policy"; `start.test.ts` "keeps a route's own policy: the uploads sandbox survives"                                          | #38, #54 |
| A11 | Trusted proxies: allowlist, right-to-left, unsafe config refused | Tested         | Core `client-ip.test.ts` (51 tests, 3 mutations caught), integration "trusted-proxies"; showcase `client-ip.server.test.ts`, `config.server.test.ts` proxy cases                      | #48, #51 |
| A12 | Shared rate-limit store, atomic, fail closed, pruned             | Tested         | Core database integration "rate-limit" (13, incl. two-connection prune race), `shared-rate-limit.test.ts` (7: two instances, concurrent burst, restart, no clear-text IP)             | #49      |
| A13 | DB failure during sign-in fails closed (503)                     | Tested         | Core `shared-rate-limit.test.ts` "fails closed with 503 when the store cannot count, even for the right password"                                                                     | #49      |
| A14 | Per-visitor sign-in pre-limit; clearing cookies does not reset   | Tested         | `prelimit.spec.ts` "failed sign-ins are limited per visitor, and fresh cookies do not reset the budget"                                                                               | #51      |
| A15 | Account lockout by others (B7)                                   | Blocked (core) | Known devices mitigated (`device.spec.ts`); others not                                                                                                                                | #50      |
| A16 | Demo never runs by accident in production                        | Tested         | `config.server.test.ts` production describe; `e2e/startup.spec.ts` (5 cases; mutation caught); `demo-reset.server.test.ts`                                                            | #29      |
| A17 | Multi-tab: stale tab cannot act on or sign out another account   | Tested         | `tabs.spec.ts` F7/F8 tests incl. "F8: a stale tab's sign-out does not end another account's session"                                                                                  | #43      |
| A18 | Interrupted publish is never replayed                            | Tested         | `reauth.spec.ts` "an interrupted publish is not replayed: after signing in, the user confirms it", "\"Not now\" during a publish drops it"                                            | #44      |
| A19 | Sign-out in another tab keeps unsaved work                       | Tested         | `reauth.spec.ts` "a sign-out in another tab keeps unsaved changes and asks to sign in again"                                                                                          | #44      |
| A20 | No tokens in logs, responses or the client bundle                | Inspected      | `SECURITY.md` "Secrets in logs", "Client bundle" (scan of `dist/client`); no automated test                                                                                           | #29      |
| A21 | Dependency audit clean or accepted                               | Not verified   | Re-run on the release commit                                                                                                                                                          | —        |

## Operations

| #   | Area                                                                            | Status          | Evidence or next step                                                               |
| --- | ------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------- |
| O1  | Served by a hardened server with TLS, not `vite preview`                        | Operator        | `DEPLOYMENT.md`                                                                     |
| O2  | `ORVEN_SHOWCASE_TRUSTED_PROXIES` lists exactly the deployment's proxies         | Operator        | An entry covering visitor addresses makes buckets spoofable                         |
| O3  | Proxy passes the CSP headers through and does not log `Cookie`                  | Operator        | `DEPLOYMENT.md`; B1 threat model §6 item 3                                          |
| O4  | Proxy request-body limit (B10)                                                  | Operator        | `DEPLOYMENT.md`                                                                     |
| O5  | Session lifetimes set for this deployment                                       | Blocked (owner) | B1 immediate step 1                                                                 |
| O6  | Monitoring: rate-limit store failures (`store_failed`, 503), pre-limit refusals | Operator        | Core `docs/operations/rate-limit-store.md`; showcase log lines; no alert configured |
| O7  | Secrets in a secret manager, not in images or the repository                    | Operator        | `.env` is git-ignored; B12 for the example files                                    |
| O8  | Configuration validation refuses unsafe values at start-up                      | Tested          | Showcase `config.server.test.ts`, `startup.spec.ts`; core config tests on #48, #49  |
| O9  | PostgreSQL backup and restore tested                                            | Operator        | Not covered by this repository's CI                                                 |
| O10 | Incident response: end all sessions, rotate, review audit log                   | Blocked (core)  | Runbook draft in the B1 threat model §8; "end all sessions" command missing         |
| O11 | Tested against a hosted (non-local) OrvenCMS                                    | Not verified    | All live and E2E runs used a local server                                           |
| O12 | Load behaviour (pre-limit table, OrvenCMS store)                                | Not verified    | Not tested                                                                          |
| O13 | Reproducible container build                                                    | Tested          | Docker CI job (build, smoke, scan) on the core PRs' heads                           |
| O14 | Anything deployed or production infrastructure changed                          | Not deployed    | Nothing was deployed in Phase 3A–3A.3                                               |
