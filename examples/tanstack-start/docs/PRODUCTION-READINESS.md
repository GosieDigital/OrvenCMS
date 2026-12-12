# Production readiness checklist (connected mode)

What must be true before the showcase runs in connected mode for real users on the public
internet. An item is **Verified** only with the evidence named next to it. Everything else is
**Open**, however likely it looks. As of Phase 3A.2 the answer is: **not ready**. The blocking
items are open, and none of the Phase 3A security work has been independently reviewed or
merged.

Status vocabulary: **Verified** (evidence given), **Open** (not done or not checked),
**Owner** (a decision only the owner can make), **Operator** (per deployment, cannot be verified
here).

## Process

| #   | Item                                                                                 | Status | Evidence or next step                                                      |
| --- | ------------------------------------------------------------------------------------ | ------ | -------------------------------------------------------------------------- |
| P1  | Independent review of every Phase 3A / 3A.1 / 3A.2 PR                                | Open   | No approvals recorded on any of them                                       |
| P2  | All of them merged to `main` in dependency order, CI green on the exact merged heads | Open   | Nothing merged; see the final 3A.2 report for the order                    |
| P3  | Required status checks on `main` include both TanStack Start jobs                    | Open   | `docs/operations/repository-settings.md` lists six; the ruleset must match |
| P4  | Residual risks accepted in writing (B1, B6 in `SECURITY-BACKLOG.md`)                 | Owner  |                                                                            |
| P5  | Phase 3B feature work starts only after P1 and P4                                    | Owner  | Stated in the Phase 3A.2 brief                                             |

## OrvenCMS (core)

| #   | Item                                                                                  | Status   | Evidence or next step                                                                      |
| --- | ------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------ |
| C1  | Trusted-proxy allowlist (U1, core ADR 0018) merged and configured                     | Open     | Implemented and tested in GosieDigital/OrvenCMS#48; not reviewed, not merged               |
| C2  | Shared rate-limit store (D10, core ADR 0019) merged; migration `0009` applied         | Open     | Implemented and tested in GosieDigital/OrvenCMS#49; not reviewed, not merged               |
| C3  | Store failure alerting (`store_failed` / 503 on sign-in) wired to monitoring          | Operator | Log events exist (core runbook `docs/operations/rate-limit-store.md`); no alert configured |
| C4  | Session lifetimes reviewed for this deployment (idle 120 min, absolute 168 h default) | Owner    | B1                                                                                         |
| C5  | U2 session list and revoke (core ADR 0020)                                            | Open     | Proposed only (GosieDigital/OrvenCMS#52)                                                   |
| C6  | Self-hosted mode; OrvenCMS port reachable only by the showcase and listed proxies     | Operator | `DEPLOYMENT.md`                                                                            |

## Showcase

| #   | Item                                                                    | Status   | Evidence or next step                                                                        |
| --- | ----------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------- |
| S1  | Known-device forwarding (ADR-0002)                                      | Open     | Implemented; unit, live and connected E2E pass, CI green on its PR; not reviewed, not merged |
| S2  | Per-visitor pre-limit and trusted-proxy allowlist                       | Open     | Implemented; unit and connected E2E pass; not reviewed, not merged                           |
| S3  | Served by a hardened server with TLS, not `vite preview`                | Operator | `DEPLOYMENT.md`, production notes                                                            |
| S4  | `ORVEN_SHOWCASE_TRUSTED_PROXIES` lists exactly the deployment's proxies | Operator | An entry covering visitor addresses makes buckets spoofable                                  |
| S5  | Content-Security-Policy (B2)                                            | Owner    | Recommended before public use, at least report-only                                          |
| S6  | Tested against a hosted (non-local) OrvenCMS                            | Open     | All live and E2E runs used a local server                                                    |
| S7  | Dependency audit clean or accepted                                      | Open     | Last run 2026-12-12: one moderate, dev-only (`SECURITY.md`); re-run on the release commit    |
| S8  | Pre-limit refusals monitored                                            | Operator | `[showcase] sign-in pre-limit reached (...)` log lines; no metrics endpoint                  |
| S9  | Load behaviour under many visitors (pre-limit table, OrvenCMS store)    | Open     | Not tested                                                                                   |

## Infrastructure

| #   | Item                                                       | Status   | Evidence or next step                                                                                           |
| --- | ---------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| I1  | Reproducible setup (compose, self-hosted template)         | Verified | Docker CI job (build, smoke, scan) green on the 3A.2 core PRs' exact heads                                      |
| I2  | Configuration validation refuses unsafe values at start-up | Verified | Unit tests on the PR heads (not merged): memory store in production, `TRUST_PROXY=true`, `/0`, insecure cookies |
| I3  | Backups and restore of PostgreSQL tested                   | Operator | Not covered by this repository's CI                                                                             |
| I4  | Production infrastructure changed or deployed              | Open     | Nothing was deployed in Phase 3A.2                                                                              |
