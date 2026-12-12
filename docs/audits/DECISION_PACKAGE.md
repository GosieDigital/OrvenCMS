# Owner decision package: D6, D8, D9, D10, D13, D14, CNT-05 and D12 stage 2

- Date: 2026-12-12
- Baseline: `main` = `4a3f3d8`.
- Sources: `PHASE3_EXECUTION_PLAN.md` (section 8 lists the release-blocking criteria),
  `PHASE3_CONTINUATION.md` section 3 (one brief per decision, with the alternatives as originally
  framed), `FINDINGS_REGISTER.md`, and the code at the baseline.
- **Status: nothing in this document is decided.** Every recommendation is the analysis of the
  preparing session, for the owner to accept, change or reject. The owner records a decision in
  `PHASE3_EXECUTION_PLAN.md` section 9. Work blocked by a decision starts only after that entry
  exists.

## 1. Priority

The order follows two things: what blocks a production release (execution plan section 8), and what
other work depends on. Decision numbers do not set the order.

| Priority | Decision | Blocks (release criterion)                                                                                               | Recommended option (not decided)                                   | If it stays open                                                                     | Effort       |
| -------- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ------------ |
| 1        | D13      | P3-10a (criterion 6), P3-10b, P3-17                                                                                      | (a) two-phase tombstone                                            | A failed file delete leaves a publicly served orphan, and no release is possible     | Medium       |
| 2        | D9       | P3-12 (criterion 7)                                                                                                      | (a) RPO ≤ 24 h, RTO ≤ 4 h baseline; (b) PITR as optional guidance  | No restore drill can be judged, and no release is possible                           | Small–medium |
| 3        | D10      | P3-11 (criterion 8, through OPS-08), P3-15                                                                               | (a) document proxy limits now; PostgreSQL store later              | Multi-replica per-IP limits multiply, public delivery is unthrottled, and no release | Small (a)    |
| 4        | D6       | P3-13 (no criterion; in this package's assessment CNT-06 becomes a blocker before any schema with nested `access` ships) | (a) reject nested `access` at registration                         | A silent authorization gap for third-party schemas                                   | Small        |
| 5        | CNT-05   | nothing formal; allergen and price pages                                                                                 | Fail for `required` references, warn for optional ones (section 8) | Published pages silently miss dishes                                                 | Small–medium |
| 6        | D14      | P3-10b apply mode (not release-blocking)                                                                                 | (a) report-only default, `--apply` with a grace period             | Orphans are reported but removed by hand                                             | Medium       |
| 7        | D8       | P3-15 (not release-blocking for a single node)                                                                           | (a) OpenTelemetry, off by default, plus an error hook              | Logs and probes only; a blocker for hosted or cloud use                              | Medium       |

**Dependencies:**

- D14 needs D13's state model.
- P3-15 (D8) is sequenced after P3-11 (D10).
- D9's restore drill should include media, so it is best run after D13 fixes the media delete
  order.

**Release criterion 8** (readiness flip, server timeouts) is filed under P3-11 (D10), but it needs no
rate-limit decision. If the owner wants it sooner, it can be split from P3-11 and done without D10.

## 2. D13: media delete as a two-phase tombstone

- **Problem:** media delete removes the database row first and the file second. If removing the file
  fails, the client gets a 5xx error, the row is gone, and the file is still served publicly. `/media/*`
  never consults the database (MED-01).
- **Components and code paths:**
  - `packages/content/src/service/service.ts` `media.delete` (about line 1183: `repository.delete`,
    then `store.delete`);
  - media repository in `packages/database`;
  - the storage adapters (local, S3);
  - the `DELETE …/media/{id}` route in `packages/api`;
  - the admin media page.
- **Findings and tasks blocked:**
  - DB-04 (c);
  - DB-06 (media part);
  - P3-10a (release criterion 6), P3-10b (its class "rows stuck in `deleting`"), P3-17.
- **Alternatives:** section 3 of the continuation, kept as framed:
  - (a) two-phase tombstone;
  - (b) file first, then row;
  - (c) keep the order and rely on reconciliation.
- **Security and integrity:** (a) makes every step retryable and leaves no unknown orphan. (b)
  produces broken images instead of orphans. (c) keeps public orphans until reconciliation runs.
- **Operations and maintenance:** (a) adds a `deleting` state, which lists must filter. It also adds
  a 503 "deletion pending, retry" response.
- **Effort:** medium.
- **Migration risks:**
  - an additive column (`deletion_requested_at`);
  - the next free migration number has to be checked, because `0008` is taken;
  - the down migration must refuse while rows are in `deleting`;
  - the new 503 needs an OpenAPI, SDK and admin message.
- **Cost of delay:**
  - no production release (criterion 6);
  - each failed delete leaves a public file that must be found and removed by hand.
- **Recommendation:** (a).
- **Acceptance criteria:**
  - a failed file removal leaves the asset in `deleting`, hidden from lists and refused as a new
    reference;
  - a retry completes the delete, and is idempotent;
  - integration tests inject the failure into the local and S3 adapters;
  - the migration's up/down is tested, and down refuses while rows are in `deleting`;
  - OpenAPI documents the 503;
  - the register marks DB-04 (c) only with test evidence.

## 3. D9: backup targets (RPO/RTO, retention, PITR)

- **Problem:** the deployment guide documents manual `pg_dump`/`pg_restore` and a media `tar`
  stream. It does not document a schedule, retention, consistent database and media snapshots, a
  restore drill, or PITR.
- **Components and code paths:**
  - `docs/guides/docker-deployment.md`;
  - `infrastructure/docker` (compose template);
  - a possible backup script or compose service.
  - No application code is involved.
- **Findings and tasks blocked:** OPS-13, OPS-06, OPS-05, DB-08 (bundled as P3-12) and release
  criterion 7.
- **Alternatives:**
  - (a) a baseline of RPO ≤ 24 h and RTO ≤ 4 h, with a daily dump, a media archive, retention, a
    scripted restore and a recorded drill;
  - (b) (a) plus PITR guidance;
  - (c) leave the targets to operators.
- **Security and integrity:**
  - dumps contain personal data and password hashes, so they must be encrypted at rest and access
    must be restricted;
  - the database and media must restore consistently: database first, then media, or a quiesced
    window;
  - a restore must not resurrect deleted media.
- **Operations:**
  - the schedule and retention need disk space;
  - the drill should be repeated after schema changes.
- **Effort:** small to medium for (a), medium for (b).
- **Migration risks:** none in the application. The risk is operational: a script that silently
  produces unusable dumps, which only a real restore test catches.
- **Cost of delay:**
  - no production release (criterion 7);
  - operators have no tested way to recover from data loss.
- **Recommendation:** (a) as the documented baseline, (b) as optional guidance.
- **Acceptance criteria:**
  - a scripted backup and restore exist;
  - an actual restore into an empty PostgreSQL 16 and media volume is executed and recorded, with
    timings against the RTO and row and file counts compared;
  - retention is documented;
  - the dump is encrypted, or the operator is told to encrypt it.

## 4. D10: rate-limit store and reverse-proxy responsibility

- **Problem:** the limiter is in-process, so it is per replica and resets on restart. It covers
  login, setup and password change. Public delivery, `/preview`, `/media/*`, uploads and the
  authenticated API have no application limit. Account lockout and known-device counters are in
  PostgreSQL and are shared.
- **Components and code paths:**
  - `packages/api/src/security.ts` (`createRateLimiter`);
  - `packages/api/src/app.ts` (limiter wiring);
  - the deployment guide;
  - for (b) or (c): a limiter port and a store adapter.
- **Findings and tasks blocked:**
  - ARC-08, PERF-01, OPS-08, OPS-12, OPS-14, SEC-14, DOC-02 (P3-11);
  - P3-15 through its dependency on P3-11;
  - release criterion 8 through OPS-08 (see section 1).
- **Alternatives:**
  - (a) document the proxy limits and keep the in-process limiter;
  - (b) a PostgreSQL store;
  - (c) a Redis store;
  - (d) single replica only.
- **Security:** with N replicas, per-IP login limits are N times weaker. Account lockout is not
  affected. Unthrottled delivery can load the database (PERF-01).
- **Operations:** (a) moves responsibility to the operator and must be stated plainly. (b) adds
  database writes. (c) adds a service to run and secure.
- **Effort:** (a) small; (b) medium; (c) medium, plus operations.
- **Migration risks:** (a) none. (b) adds a table and write load. (c) adds a new dependency.
- **Cost of delay:**
  - no release, through OPS-08, unless OPS-08 is split off;
  - multi-replica deployments have weaker limits than the docs imply.
- **Recommendation:** (a) now; (b) later.
- **Acceptance criteria:**
  - the deployment guide lists the required proxy limits, with examples, per route class;
  - the docs state the replica caveat;
  - PERF-01's column projection is done independently;
  - for (b): a limiter port with in-memory and PostgreSQL implementations, and a multi-replica
    integration test.

## 5. D6: nested field `access`

- **Problem:** `access` inside a group, component, array or block group is accepted at registration
  but not enforced. Top-level fields of a content type or block are enforced. The tests in
  `packages/content/src/service/field-access.test.ts` pin this boundary.
- **Components and code paths:**
  - `packages/content/src/engine/definitions.ts` (`access`);
  - `engine/registry.ts` (only checks that the permission exists);
  - `service/service.ts` (`restrictedFieldChanges`, `checkFineGrainedAccess`; used on create,
    update and `restoreVersion`).
- **Findings and tasks blocked:** CNT-06 and P3-13.
- **Alternatives:**
  - (a) reject at registration;
  - (b) enforce recursively;
  - (c) warn at startup;
  - (d) leave as is.
- **Security:** (c) and (d) keep an authorization gap for any third-party schema that relies on nested
  `access`. No built-in schema does.
- **Effort:** (a) small; (b) medium to large, because arrays need stable item ids.
- **Migration risks:** (a) is breaking for a schema that declares nested `access`: the server refuses
  to start. The error message must say that top-level `access` stays enforced.
- **Cost of delay:** low today, because no schema uses it. It becomes a blocker as soon as such a
  schema ships.
- **Recommendation:** (a) now; (b) as product work.
- **Acceptance criteria:**
  - registration fails with the field path for every unenforced position;
  - the top-level positions still register;
  - the field-access tests are updated: the "ignored" cases become registration errors;
  - the CHANGELOG has a breaking-change note.

## 6. D14: orphan reconciliation may delete files

- **Problem:** no tool finds files without a row. Those files stay public.
- **Components and code paths:**
  - a new CLI in `apps/server/src/cli`;
  - an optional `list(prefix)` on storage adapters.
- **Findings and tasks blocked:** P3-10b apply mode. Report-only mode needs no decision.
- **Alternatives:**
  - (a) report by default, `--apply` with a grace period;
  - (b) report only;
  - (c) automatic deletion.
- **Integrity:** deletion is a new capability. Mitigations:
  - a grace period (24 h default) and a per-file re-check;
  - one deployment per bucket prefix;
  - reconcile only after a consistent restore.
- **Effort:** medium.
- **Migration risks:** none in the schema. Third-party storage adapters without `list` must keep
  compiling.
- **Cost of delay:** orphans are removed by hand. This does not block a release.
- **Recommendation:** (a), after D13.
- **Acceptance criteria:**
  - a dry-run listing first;
  - `--apply` deletes only files older than the grace period that still have no row on re-check;
  - integration tests per orphan class on the local and S3 adapters;
  - the runbook covers the restore case.

## 7. D8: observability

- **Problem:** logs, request IDs and probes exist. There are no metrics, no traces and no
  error-reporting hook.
- **Components and code paths:**
  - `packages/logger`;
  - `apps/server/src/application.ts` and `config.ts`;
  - the HTTP and `pg` instrumentation points.
- **Findings and tasks blocked:** OPS-10 and P3-15.
- **Alternatives:**
  - (a) OpenTelemetry with OTLP, off by default, and an optional Prometheus exporter;
  - (b) Prometheus only;
  - (c) an error-reporting hook;
  - (d) logs only.
- **Security:**
  - metrics must not be served on the public listener;
  - traces and error reports must reuse the log redaction;
  - telemetry is off by default.
- **Effort:** medium.
- **Migration risks:**
  - new optional environment variables (config, `.env.example`, turbo `env`);
  - dependency and image size.
- **Cost of delay:** none for a single self-hosted node. A blocker for hosted or cloud use.
- **Recommendation:** (a) with the optional exporter, plus the hook.
- **Acceptance criteria:**
  - disabled by default with no behaviour change;
  - a redaction test on spans and error reports;
  - the metrics endpoint is not reachable on the public port;
  - the image size change is recorded.

## 8. CNT-05: publishing pages whose references are not published (separate brief)

- **What users see:**
  - a page whose dish list includes a draft dish publishes successfully;
  - delivery then silently omits that dish (`included` lacks it);
  - unpublishing a dish later has the same effect on every page that lists it.
  - For allergen or price pages, a published page can be incomplete without anyone noticing.
  - Deleting a referenced dish or entry is already refused (D7, 409). Unpublishing is not.
- **Integrity:**
  - no data is lost; the reference stays stored and resolves again once the dish is published;
  - the problem is incomplete published output, not corruption;
  - `content/src/service/service.ts` publish validates references in draft mode;
  - delivery (`gastronomy/src/content.ts`, published mode) reads only published dishes.
- **API compatibility:**
  - Fail at publish: publish gains a new 400 or 409 problem for unresolved published references.
    That is breaking for clients that publish pages before dishes.
  - Warn: an additive `warnings` array in the publish response, shown by the admin; not breaking.
  - Either way, a dish unpublish that leaves published pages incomplete would need the same choice,
    with a reverse-reference lookup (DB-05).
- **Recommendation (not decided):**
  - fail when a **required** relationship field would resolve to nothing in published mode;
  - warn for optional references.
  - For dish unpublish, warn and list the affected pages first, and decide separately whether to
    block.
- **Acceptance criteria:**
  - a publish test with a draft dish in a required field gets the chosen error;
  - an optional field gets a warning;
  - the OpenAPI snapshot shows the new response or field;
  - the admin shows the message;
  - the delivery behaviour is unchanged.

## 9. D12 stage 2: timing evidence

- **Stage 1 code:** merged on `main` in `29f6094` (PR #28, 2026-12-12). It sends a `Deprecation`
  header and logs a warning. The `Link` header is added by the WS2 follow-up.
- **Release status (verified 2026-12-12):**
  - `GET repos/…/releases` returns `[]`, and the repository has no tags;
  - every package is at version `0.0.1`;
  - the CHANGELOG has only an `[Unreleased]` section.
  - **Stage 1 has not been released**, so the migration window has not started.
- **Rule:** D12 (binding) requires two stages, with stage 2 only after a migration period. The
  period itself is a **proposal** that the owner may change (continuation section 12): no earlier
  than 30 days after the release that contains stage 1, and not in the same release. Under that
  proposal, days since the merge do not count.
- **Evidence that would justify starting stage 2** (items 3 and 5 are proposed by this package):
  1. A tagged release containing stage 1, with its date, and the CHANGELOG entry naming the
     deprecation and pointing at `docs/guides/publish-revision-migration.md`.
  2. The window has elapsed since that release.
  3. (Proposed) Operators' logs show no `publish without a revision is deprecated (D12)` warnings for at least
     the final week of the window. Alternatively, the owner accepts the remaining callers by name.
  4. The bundled admin and the SDK send the revision. Both do today, and the API and SDK tests
     cover it.
  5. (Proposed) A stage 2 PR that:
     - changes only the missing-revision case (content 400, dish 428);
     - updates the OpenAPI snapshot and the migration guide;
     - is announced in the CHANGELOG.
- **Today:** under that proposal, none of items 1–3 holds, so **stage 2 should not start**. Starting
  it earlier would need the owner to change the proposed period.
