# Independent review of the audit

- **Reviewer:** Orven-PR-Reviewer, a separate Claude Code session (`session_01L8ou3D1HQks4ar8uNbp16Q`).
  It is the same reviewer that ran both rounds of the PR #1 review.
- **Date:** 2026-12-11.
- **Scope:** the audit of `main` @ `e357133`, assessed as the brief's §18 requires.
- **Constraints observed:** the reviewer worked read-only. It changed no code, made no commits or
  pushes, and posted nothing.

## What the reviewer received and did

**Material received.** The audit documents are uncommitted (the owner forbade commits), so the
reviewer could not read them directly. It received a condensed package in two messages:

- the method and verdicts;
- the full text of every High finding;
- the strategic answers;
- every register entry, with location, evidence code, blocker flag and prior ID;
- a summary of the roadmap.

**Checks performed:**

- In a detached worktree at `e357133`, it re-read the code for all seven original Highs and for the
  Mediums it doubted.
- It confirmed the default branch via `gh api` (OPS-15).
- It swept areas that the register did not mention.

**Checks not performed:**

- It did not re-run the test suites this round. The `e357133` tree is identical to `bdd93f9`, on
  which it had run `pnpm check` (75/75) and the integration suites (40 + 36) earlier the same day.
- It did not run the probe scripts. They were not available to it; they are now preserved in
  `EVIDENCE.md`.

## Reviewer verdicts

| Question                                        | Reviewer verdict                                                                                                                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The audit as a whole                            | **ACCEPT WITH CHANGES**                                                                                                                                          |
| Architecture = SOUND WITH REQUIRED IMPROVEMENTS | **AGREE**                                                                                                                                                        |
| Security = BLOCKING ISSUES FOUND                | **AGREE**. SEC-01 alone justifies it for self-hosted deployments with local accounts plus an identity provider. OPS-01 adds a supply-chain blocker.              |
| Production readiness = NOT READY                | **AGREE**. Real blockers: DB-02, OPS-01, ADM-01, GAS-01, GAS-02, OPS-04, OPS-15 and SEC-01. DB-01 is a cheap Phase 1 fix. Fine for evaluation and closed pilots. |

## Assessment by §18 question

1. **Important components missed?** Nothing major. The reviewer's extra sweep found these areas
   sound:
   - the admin CSP with `frame-ancestors 'none'`, and `X-Frame-Options: DENY`;
   - `secureHeaders` on the API;
   - CORS with an explicit origin list and no credentials;
   - no `dangerouslySetInnerHTML`;
   - no tokens in `localStorage`;
   - the seed CLI's production guard.

   These are now listed in `SECURITY_AUDIT.md` as checked controls.

2. **Findings supported by code evidence?** Yes. All seven original Highs were confirmed in the code:
   SEC-01, DB-01, DB-02, OPS-01, ADM-01, GAS-01 and GAS-02.
3. **Severity ratings appropriate?** Changes proposed:
   - DB-01: High → Medium.
   - OPS-12: no longer a blocker; partly a false positive.
   - OPS-06: no longer a blocker; Low/Medium.
   - ARC-01: Medium → Low.
   - OPS-02: make it an explicit owner decision.

   Agreed as rated: DB-07 (downgrade to Low), CNT-05 (Medium), CNT-06 (raised to Medium,
   conditional), SEC-03 (Medium). The remaining Lows and Informationals are reasonably rated.

4. **False positives?** OPS-12, partially. None outright among the Highs. Closing R6 as by-design is
   fine.
5. **Architectural recommendations justified?** Yes:
   - The targeted REDESIGNs follow directly from CNT-01, DB-01, DB-07, GAS-01, GAS-02 and GAS-04.
   - Extracting `@orven/tenancy` (ARC-06) is the right call.
   - ACCEPT for tenancy data scoping matches both PR review rounds.
   - The reviewer agrees that RLS would not address SEC-01.
6. **Roadmap correctly prioritized?** Mostly. The reviewer asked for:
   - interim mitigations in Phase 1 for SEC-01, GAS-02 and CNT-06;
   - DB-01 kept in Phase 1, but not as a blocker;
   - OPS-06 and OPS-12 demoted from blockers;
   - OPS-02 handled as an owner decision in Phase 0;
   - WP-4.1 moved to Phase 1.

   It confirmed the "Phase 3: Production hardening" bundle and the "menus only after WP-6.1 + D4"
   rule.

## Reviewer statements recorded on request

- **SEC-01 and the round-2 PR review.** The reviewer states that it missed the SEC-01 path in its
  round-2 APPROVE of `bdd93f9`. At the time it raised dropping the vouching heuristic only as a
  recommendation, not as a defect. It asked that the audit record that **the round-2 H1 verdict was
  wrong on this point**.
- **SEC-01 amplification.** Because `findUserByEmail` orders matches local-first, the takeover works
  even when the real person already exists as an OIDC user. The victim owner only has to add the
  address once.
- **DB-01 window.** `update` reloads the entry and checks the client's `revision` against the fresh
  row, then spreads that fresh row. A stale client therefore cannot trigger DB-01; only a true
  server-side race within one in-flight update can.
- **OPS-01 wording.** A Docker Hub 404 does not settle whether a private or organization namespace
  exists. Write "not owned by this project", not "unclaimed".
- **GAS-01 classification.** This is a scope gap plus a documentation overclaim. Link it to DOC-01.
- **GAS-02 classification.** This is a food-safety exposure, not just an RBAC inconsistency. Add an
  interim publish guard.
- **CNT-06.** The silent acceptance of nested `access` is the real bug. Reject it at registration.

## Disposition of the required changes

| #   | Requested change                                                        | Disposition                                                                                                                                                                                                                                                                                                                                           |
| --- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Relabel SEC-01 evidence as C + V, and add the local-first amplification | **Partly accepted.** The amplification is added (C + V). The base-chain evidence stays **R + V**: the reproduced chain did not depend on `findUserByEmail` ordering, because the CEO had no prior identity-provider account in that run. Only the amplification depends on PostgreSQL ordering, and it is labelled "confirmed by reading only".       |
| 2   | DB-01 High → Medium, not a blocker, kept in Phase 1                     | **Accepted.** The lead auditor verified the `update` path (`content/src/service/service.ts:714-768`). Register, area reports and roadmap updated.                                                                                                                                                                                                     |
| 3   | OPS-12 not a blocker (partial false positive)                           | **Accepted.** `DATABASE_URL` already embeds the password. The placeholder half stays in WP-1.4 together with DOC-02.                                                                                                                                                                                                                                  |
| 4   | OPS-06 not a blocker, Low                                               | **Accepted.** Rated Low; blocker flag set to "Public".                                                                                                                                                                                                                                                                                                |
| 5   | ARC-01 Medium → Low                                                     | **Accepted.**                                                                                                                                                                                                                                                                                                                                         |
| 6   | OPS-02 as an explicit owner decision                                    | **Accepted.** Recorded as decision D6 (WP-0.7), with a recommendation of Yes.                                                                                                                                                                                                                                                                         |
| 7   | Phase 1 interim mitigations for SEC-01, GAS-02 and CNT-06               | **Accepted.** Added as WP-1.7, WP-1.8 and WP-1.9.                                                                                                                                                                                                                                                                                                     |
| 8   | Move WP-4.1 to Phase 1                                                  | **Accepted.**                                                                                                                                                                                                                                                                                                                                         |
| 9   | Preserve the probe scripts                                              | **Accepted, with a gap.** The scripts are preserved in `EVIDENCE.md` as documentation only. The content-engine probe (`probe.mts`, steps 1–9) was overwritten in the scratchpad before preservation and is **lost**. The content findings remain supported by code reading. They should be turned into failing tests when implementation is approved. |
| 10  | List the areas checked and found sound                                  | **Accepted.** Added to `SECURITY_AUDIT.md`.                                                                                                                                                                                                                                                                                                           |
| 11  | OPS-01 wording                                                          | **Accepted.**                                                                                                                                                                                                                                                                                                                                         |

## Resulting counts

After these changes there are **86 distinct findings**: 0 Critical, **6 High** (SEC-01, DB-02,
OPS-01, ADM-01, GAS-01, GAS-02), 30 Medium, 39 Low and 11 Informational. The audit's three verdicts
are unchanged, and the reviewer agrees with all three.

## Not reviewed independently

- The reviewer did not run load tests, Docker builds, the compose stack or penetration tests. Neither
  did the audit.
- The audit documents were reviewed through the condensed package, not as files. The full text of
  any document was available on request, and the reviewer did not request any.
- The final edits that apply the review's changes have not been re-reviewed. They follow the
  reviewer's requests one to one, as listed in the table above.
