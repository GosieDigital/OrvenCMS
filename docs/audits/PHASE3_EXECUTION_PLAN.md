# Production Hardening Phase 3 – Execution Plan

- Date: 2026-12-11
- Based on: `docs/audits/PHASE3_READINESS_ASSESSMENT.md` (commit `2cf101a`)
- Code validated against: `main` = `ef33bd065ebcfb9ceab1bb430e8e876c9c6860fc`
- Status: **plan only. No Phase 3 implementation has started.** No repository setting was changed.

This plan turns the assessment roadmap into independently reviewable pull requests. A PR starts only
when every owner decision it depends on is recorded in section 9 (decision log). PRs without a
blocking decision still wait for the owner's go-ahead on this plan.

## 1. Baseline re-verified for this plan

| Fact                                                 | Result                                                                     | How verified               |
| ---------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------- |
| `main` HEAD                                          | `ef33bd0` (unchanged since the assessment)                                 | `git fetch`, `origin/main` |
| Open PRs                                             | None                                                                       | GitHub API                 |
| Branch protection on `main`                          | None (`404 Branch not protected`)                                          | GitHub API                 |
| Secret scanning, push protection, Dependabot updates | All `disabled`                                                             | GitHub API                 |
| Assessment document                                  | On branch `claude/phase3-readiness-assessment` (`2cf101a`), **not merged** | git                        |

## 2. Roadmap validation against the code

Each assessment item was checked against the code at `ef33bd0`. "Confirmed" means the cited code
was read in this session; nothing here was executed unless stated.

| Item  | Assessment claim                            | Validation result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Plan change                                                                                                        |
| ----- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| P3-02 | Actions pinned by tag                       | Confirmed: `actions/checkout@v4`, `pnpm/action-setup@v4`, `actions/setup-node@v4` (3 jobs each), `actions/upload-artifact@v4` (`.github/workflows/ci.yml`). Service images are already digest-pinned                                                                                                                                                                                                                                                                                                                                             | None                                                                                                               |
| P3-03 | npm/corepack/yarn left in the runtime stage | Confirmed: the `runtime` stage starts `FROM ${NODE_IMAGE}` and only copies `/out` (`infrastructure/docker/Dockerfile`); nothing removes the base image's package managers                                                                                                                                                                                                                                                                                                                                                                        | Split into **P3-03a** (image hardening) and **P3-03b** (CI job) for reviewability                                  |
| P3-04 | Redaction bypassed in error causes          | Confirmed: `serializeError` calls `normalize(error.cause, seen, new Set())` (`packages/logger/src/logger.ts:82`). New detail: passing `redactKeys` **replaces** the defaults instead of extending them (`logger.ts:106`)                                                                                                                                                                                                                                                                                                                         | Include the `redactKeys` semantics fix                                                                             |
| P3-05 | Publish does not bump `revision`            | Confirmed, with the exact failure mode: `publish` writes with compare-and-set on revision N and keeps N (`packages/content/src/service/service.ts:778-829`). `update` writes **all** columns, including `published_*`, from the row it loaded (`packages/database/src/repositories/content.ts:68-92`). A save that loaded N before a publish therefore passes the CAS and silently reverts the publication. Two concurrent publishes both pass the CAS and the second fails on `content_entry_versions_revision_key UNIQUE (entry_id, revision)` | Split into **P3-05a** (atomic revision bump, compatible) and **P3-05b** (`revision` required, breaking, needs D12) |
| P3-05 | Admin compatible with a revision bump       | Confirmed: `EntryEditorPage.tsx:292-301` saves, publishes with `current.revision` and replaces local state with the response (`accept(...)`); dish publish uses the same pattern                                                                                                                                                                                                                                                                                                                                                                 | None                                                                                                               |
| P3-06 | Dish delete lacks a reference check         | Confirmed (`packages/gastronomy/src/service.ts:905-925`). `entries.referencesId` exists and is used by media delete (`content/src/service/service.ts:1087-1099`). Content entry delete (`service.ts:853-860`) also has no reference check (CNT-08)                                                                                                                                                                                                                                                                                               | Scope = deletion integrity only: GAS-03 + CNT-08. CNT-04/CNT-05 (save/publish validation) move to a later PR       |
| P3-07 | Admin pages ignore permissions              | Confirmed by search: `canAt` is used only in ContentPage, EntryEditorPage, MediaPage, MembersPage. DishesPage, LocationsPage and OrganizationsPage use no permission check                                                                                                                                                                                                                                                                                                                                                                       | None                                                                                                               |
| P3-10 | Media delete order                          | Confirmed: row deleted, then `store.delete` without error handling (`service.ts:1097-1098`); upload writes the blob, then the row, and compensates with a best-effort blob delete (`service.ts:1041-1057`). `StorageAdapter` has no `list` operation (`packages/storage/src/types.ts:20-28`), so orphan detection needs an interface addition. `delete` is documented idempotent in both adapters                                                                                                                                                | Redesigned as a tombstone workflow (section 6)                                                                     |

## 3. Owner decisions (summary)

Full wording and recommendations are in the assessment (section 9). New decisions D13–D15 come from
this plan. **Status for all: Pending.**

| ID  | Decision                                                                                                                                                                                            | Blocks                                             |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| D1  | Apply the `main` ruleset (assessment 3.2), including who gives the required human approval                                                                                                          | P3-00                                              |
| D2  | Enable secret scanning, push protection, Dependabot alerts and security updates                                                                                                                     | P3-00                                              |
| D3  | The Docker job becomes a required check and release blocker                                                                                                                                         | P3-03b (required status)                           |
| D4  | CI base-image pulls: Docker Hub login (owner adds a read-only token as a repository secret) **or** `mirror.gcr.io` by the same digest; register the `orvencms` namespace; publish images or not     | P3-03b                                             |
| D5  | ADR 0017 sign-offs (immediate location edits, slug changes without redirects, archive keeps content live)                                                                                           | None in this plan (no ADR 0017 change is proposed) |
| D6  | CNT-06 interim: reject nested `access` in schemas                                                                                                                                                   | P3-13                                              |
| D7  | Refuse (409) deleting a dish or entry that content references                                                                                                                                       | P3-06                                              |
| D8  | Observability stack                                                                                                                                                                                 | P3-15                                              |
| D9  | Backup RPO/RTO baseline                                                                                                                                                                             | P3-12                                              |
| D10 | Rate-limit store and proxy responsibility                                                                                                                                                           | P3-11                                              |
| D11 | Private media in scope for the first release                                                                                                                                                        | None (documentation)                               |
| D12 | Make `revision` required on content publish (breaking for API clients that omit it)                                                                                                                 | P3-05b                                             |
| D13 | Media delete becomes a two-phase tombstone workflow (behaviour of the **existing** delete changes: a failed file removal leaves the asset "deleting" and retryable instead of a 500 with an orphan) | P3-10a                                             |
| D14 | Orphan reconciliation may delete stored files (a new deletion capability). Recommendation: report-only by default; deletion only with an explicit `--apply` flag and a grace period                 | P3-10b (apply mode)                                |
| D15 | Vulnerability policy for the image gate: fail on **fixable** High/Critical; unfixed findings are listed in a reviewed `.trivyignore` with expiry dates                                              | P3-03b                                             |

Product decisions (D5, D7, D11, D12) are separate from technical defects. No PR in this plan changes
an ADR 0017 decision or adds a hard delete of organizations, brands, locations, dishes or entries.

## 4. Sequencing

```text
Wave 0 (owner, settings):     P3-00  ── needs D1, D2
Wave 1 (no decisions needed): P3-01 docs │ P3-02 supply chain │ P3-03a image hardening │ P3-04 log redaction │ P3-05a publish CAS │ P3-07 admin UX
Wave 2:                       P3-03b Docker CI job   ── after P3-02 and P3-03a; D3, D4, D15
                              P3-06 delete integrity ── D7
Wave 3:                       P3-05b revision required ── after P3-05a; D12
                              P3-10a media tombstone   ── D13; after P3-06 (same service file)
                              P3-10b orphan reconciliation ── after P3-10a; D14 for apply mode
Later:                        P3-08, P3-09, P3-11..P3-15 (section 7)
```

Constraints:

- P3-00 should land before wave 1 merges, so the new PRs are the first ones merged under required
  checks. If D1 is delayed, wave 1 may proceed under the Phase 2 process (independent approval on the
  exact head, 3/3 green, no open threads).
- P3-03b becomes a **required** check only after it has been green on `main` once (otherwise every
  open PR is blocked by a check that does not exist yet).
- P3-05a, P3-06 and P3-10a all touch `packages/content/src/service/service.ts`; merge them in that
  order and rebase, not in parallel.
- P3-02 must merge before P3-03b, so the new Docker job is pinned from the start.

## 5. PR-by-PR plan (immediate priorities)

Every PR: Conventional Commit title, one finding group, its own tests, `pnpm check` plus the relevant
`test:integration` / `test:e2e` run locally where a database is available, independent reviewer
APPROVE on the exact head, all CI checks green on that head, no unresolved threads.

### P3-00 – Repository security settings (owner action, not a PR)

- Findings: OPS-15, assessment section 3.
- Scope: ruleset on the default branch, squash-only merges, delete head branches, secret scanning
  with push protection, Dependabot alerts and security updates, Actions workflow permissions
  read-only.
- Approach: owner applies the settings in the GitHub UI or approves a specific API call. The agent
  does not change settings.
- Verification after the change (agent, read-only API): `rules/branches/main` lists the rules;
  `security_and_analysis` shows `enabled`; a direct push to `main` is rejected (owner test).
- Security impact: High positive; closes unreviewed pushes, force-push and deletion of `main`, and
  undetected secrets in a public repository.
- Rollback: disable the ruleset (keep secret scanning on).
- Decisions: D1, D2.

### P3-01 – Register and status corrections (docs only)

- Findings: register discrepancies (assessment 5.2), DOC-01, ARC-11.
- Scope: `docs/audits/FINDINGS_REGISTER.md`, `docs/roadmap.md`, status labels, a short ADR amending
  ADR 0008 (next number 0018) instead of editing it in place.
- Tests: `pnpm check` (format).
- Acceptance: every discrepancy in assessment 5.2 is corrected or explicitly kept with a reason;
  Docker status reads _Foundation created_ until P3-03b merges.
- Security impact: none. Rollback: revert.

### P3-02 – CI supply chain

- Findings: OPS-03, ARC-01.
- Scope: `.github/workflows/ci.yml`, new `.github/dependabot.yml`, new `.github/CODEOWNERS`, new
  `.github/workflows/codeql.yml`, `scripts/check-actions-pinned.mjs` (wired into `pnpm check` like
  `check:images`), `turbo.json`.
- Approach: pin each action to the full commit SHA of its current release tag with a
  `# vX.Y.Z` comment (SHAs resolved via the GitHub API at implementation time and recorded in the PR
  body); Dependabot for `npm`, `github-actions` and `docker` (weekly, grouped minor/patch);
  `pnpm audit --prod --audit-level high` step in the quality job; CodeQL for JavaScript/TypeScript
  with `security-events: write` on that job only; Turbo `transit` task so typecheck/test caches depend
  on upstream sources.
- Tests: the guard script has unit tests (tag-pinned `uses:` fails, SHA passes, local `./` actions
  allowed); CI must be green on the PR.
- Acceptance: no `uses:` without a 40-character SHA; workflow-level permissions remain
  `contents: read`; CodeQL completes on the PR; `pnpm audit` step passes (currently clean, verified in
  the assessment).
- Security impact: removes mutable-tag risk for all third-party actions; adds static analysis and
  dependency gating.
- Risk: CODEOWNERS requires owners to exist as GitHub users/teams; the owner confirms the handles.
- Rollback: revert; no runtime effect.

### P3-03a – Runtime image hardening

- Findings: OPS-07 (part), DOC-03 (part).
- Scope: `infrastructure/docker/Dockerfile` runtime stage, `docs/guides/docker-deployment.md`,
  regenerated `docker-validation-report.md`.
- Approach: in the runtime stage, remove `/usr/local/lib/node_modules/npm`,
  `/usr/local/lib/node_modules/corepack`, `/opt/yarn-*` and the `npm`, `npx`, `corepack`, `yarn`,
  `yarnpkg` entry points **in the same `RUN` layer as the directory setup**, so the files are not
  kept in a lower layer; keep the digest-pinned base. The migrate CLI and server only need `node`
  (verified in the assessment experiment).
- Verification protocol (all required, results recorded in the PR and the validation report):
  1. Clean rebuild: `docker builder prune -af` (or a fresh builder) and `docker build --no-cache`.
  2. Trivy (pinned version) vulnerability scan of the image: expected 0 OS and 0 Node.js findings;
     any remaining finding is listed with package, CVE, fixed version and reason.
  3. SBOM: `docker buildx build --sbom=true` or `trivy image --format cyclonedx`; inspect that it
     lists the application packages from `pnpm-lock.yaml` and **no** npm/yarn/corepack; store it as a
     CI artifact.
  4. Non-root: `docker run --rm --entrypoint id <image>` reports uid 1000; `/app` not writable.
  5. Read-only compatibility: run with `--read-only --tmpfs /tmp --cap-drop ALL
--security-opt no-new-privileges:true`; migrate `up` twice (second "up to date"),
     `/health/ready` 200, setup `POST` 201 then 409, media upload succeeds into the volume.
  6. No build secrets: `docker history --no-trunc` and a filesystem search show no CA bundle from the
     build secret, no `.env`, no `/run/secrets`.
  7. Image size before and after (expected reduction roughly the size of the removed npm tree; to be
     measured, not assumed).
- Acceptance: all seven checks recorded; the server and the migrate CLI work; size and remaining
  findings documented.
- Security impact: removes the base image's 51 scanner findings (1 Critical, 34 High at assessment
  time) and package managers an attacker could use after a compromise.
- Rollback: revert the Dockerfile; no data impact.

### P3-03b – Docker CI job (release gate)

- Findings: OPS-02, OPS-07 (provenance), DOC-03.
- Scope: `.github/workflows/ci.yml` new job `Docker image (build, smoke, scan)`; a smoke script under
  `infrastructure/docker/` (shell, reusing the validation script where possible); `.trivyignore` if
  D15 accepts exceptions.
- Approach: SHA-pinned `docker/setup-buildx-action`; base-image access per D4; build `linux/amd64`
  with `--load`, SBOM and `provenance=mode=max` (no push); compose smoke with generated secrets
  (`openssl rand -hex 32`, never committed); assertions from section 5 P3-03a step 5 plus a database
  outage (readiness 503 then 200) and restart persistence; Trivy gate on fixable High/Critical; upload
  SBOM and scan report as artifacts; `docker compose down -v` always.
- Tests: the job itself; one negative run on a throwaway branch (for example, a runtime dependency
  removed so `pnpm deploy` output fails at start) must turn it red; record that run in the PR.
- Acceptance: green on the PR and on `main`; then the owner adds it to the required checks (D3).
- Security impact: every merge proves that the shipped image builds, starts hardened, migrates and
  carries no fixable High/Critical vulnerability.
- Rollback: remove the job from required checks first, then revert.
- Decisions: D3, D4, D15.

### P3-04 – Log redaction

- Findings: OPS-09.
- Scope: `packages/logger/src/logger.ts` and its tests; call sites unchanged.
- Approach: apply the same redaction set inside `error.cause` (pass `redact` through
  `serializeError`); match keys case-insensitively by pattern (password, passwd, secret, token,
  cookie, set-cookie, authorization, api key, private key, credential, session, csrf, connection
  string, database url, dsn); mask credentials in URL-shaped string values
  (`scheme://user:pass@host` becomes `scheme://***@host`); make `redactKeys` **extend** the defaults
  (document; a caller cannot disable defaults by accident).
- Tests: unit tests for every key listed in assessment 5.2, nested objects, arrays, error causes
  (two levels), circular structures, URL masking; a test that `requestId`, `status`, `path` stay
  readable (no over-redaction of useful fields).
- Acceptance: none of the reproduced leaks prints in clear; existing logger and server tests pass.
- Security impact: reduces credential exposure through logs. Behaviour change: some fields that were
  printed are now `[REDACTED]` (acceptable; listed in the PR).
- Rollback: revert.

### P3-05a – Atomic publish revision (DB-01)

- Findings: DB-01.
- Scope: `packages/content/src/service/service.ts` (`publish`), content unit tests,
  `packages/database/src/repositories/content.integration.test.ts`, API tests.
- Transaction boundaries today (read): `entries.publish` runs `UPDATE ... WHERE revision = N` and the
  version `INSERT` in one transaction (`content.ts:165-181`); `update` and `unpublish` are a single
  compare-and-set `UPDATE`; shared-field sync after `update` is outside any transaction (CNT-01, out
  of scope here).
- Approach: publish writes `revision = N + 1`, `publishedRevision = N + 1` and the version row with
  `revision = N + 1`, still with `WHERE revision = N`, inside the existing transaction. Consequences:
  - A save that loaded N before the publish now fails its compare-and-set (409) instead of reverting
    the publication.
  - A second concurrent publish fails its compare-and-set (409) before it reaches the version
    `UNIQUE` constraint.
  - "No unpublished changes" (`publishedRevision === revision`, `api/src/routes/content.ts:169`) and
    the no-op republish stay correct.
  - Existing version rows keep their numbers; revisions only grow, so `UNIQUE (entry_id, revision)`
    cannot collide. **No migration.**
- Backward compatibility: request and response shapes are unchanged. Clients that reuse their
  pre-publish revision for the next save get 409 where they previously silently overwrote the
  publication; the admin already uses the publish response (verified). Documented in the CHANGELOG.
- Tests:
  - Unit (in-memory repository): stale save after publish → 409; publish response revision = N + 1
    and `hasUnpublishedChanges` false; republish no-op unchanged.
  - PostgreSQL integration: (1) deterministic interleaving: load entry, publish, then `update` with the
    stale entry → `ConflictError`, published columns intact; (2) `Promise.all` of two publishes on the
    same revision → exactly one success, one 409, exactly one version row; (3) `Promise.all` of publish
    and save → never "save succeeded and publication lost"; run the race 50 times in the test.
  - API: publish then save with the old revision → 409 problem+json with `currentRevision`.
  - E2E: existing publish scenario stays green.
- Acceptance: all of the above pass locally and in CI; no change to the OpenAPI document.
- Security impact: integrity (published content cannot be reverted by a stale write).
- Rollback: revert; no schema change, data written in the meantime stays valid.

### P3-05b – `revision` required on publish (breaking)

- Findings: CNT-10. Decision: D12.
- Approach (migration strategy): release N: missing `revision` still works, the response carries a
  `Deprecation` header and the server logs a warning once per client; release N+1: `revision` is
  required (400). SDK `publish` signature makes `revision` required in the same release as the
  deprecation (type-level), so SDK users see it at compile time first.
- Tests: API tests for both phases; SDK type test.
- Rollback: revert phase N+1; phase N is harmless.

### P3-06 – Referential integrity for deletion (no new deletes)

- Findings: GAS-03, CNT-08 (reference part). Decision: D7.
- Scope: a `ReferenceChecker` port in `packages/gastronomy/src/ports.ts`, wired in
  `apps/server/src/application.ts` to `entries.referencesId`; `content` entry delete checks
  `referencesId(entry.id)` excluding the entry itself; API 409 mapping (already generic); admin shows
  the 409 message.
- Approach: dish delete → 409 "This dish is used by content; remove it from the content first" when
  any entry's draft or published data references it, matching media delete. Entry delete → 409 when
  another entry references it. Existing delete permissions (GAS-02, content publish rules) stay.
- Known limitation (documented, DB-05): the check is a text search and not race-free against a
  concurrent save that adds a reference; a `content_references` table is later work.
- Tests: unit (referenced/unreferenced, draft-only reference, published-only reference), PostgreSQL
  integration through the server wiring, API 409 shape, E2E: deleting a dish used on a page is
  refused with the message.
- Acceptance: no referenced dish or entry can be deleted; unreferenced deletes behave as before.
- Security impact: integrity; prevents silent breakage of published allergen and menu pages.
- Rollback: revert (removes a guard only).

### P3-07 – Admin authorization UX

- Findings: ADM-04, ADM-05, ADM-06; GAS-06 (validation) optional in a separate commit.
- Scope: `apps/admin/src/pages/DishesPage.tsx`, `LocationsPage.tsx`, `OrganizationsPage.tsx`,
  navigation, `/access` loading state, upload hint.
- Approach: gate each action with `canAt(permission, scope)` using the record's brand/location scope;
  deleting or unpublishing a published dish additionally needs `dish:publish`; hide create forms and
  nav items without the create permission; error and retry for a failed `/access`; derive the upload
  hint from the server's allowed types.
- Tests: admin unit tests per role (owner, manager, editor, viewer); E2E: an editor sees no
  Publish/Archive/Delete on published dishes and no organization edit form; existing scenarios green.
- Acceptance: no action is offered that the server rejects for the user's role; server enforcement
  unchanged (UI only).
- Security impact: none on enforcement (server already rejects); reduces misleading 403s.
- Rollback: revert.

### P3-10a – Media deletion as an idempotent two-phase workflow

- Findings: DB-04(c), DB-06 (media part). Decision: D13. Design in section 6.
- Scope: migration `0008_media_deletion` (additive), `schema.ts`, media repository, content media
  service, upload path, API (unchanged status codes except as below), docs.
- Tests: section 6.
- Rollback: down migration drops the column after verifying no row is in `deleting` state (the down
  migration refuses otherwise, so no asset is silently resurrected).

### P3-10b – Orphan reconciliation

- Findings: DB-04, DB-06, MED-01 (deleted files reachable). Decision: D14 for apply mode.
- Scope: optional `list(prefix)` on `StorageAdapter` (local and S3 implementations; optional so
  third-party adapters keep compiling), CLI `orven media reconcile` in `apps/server/src/cli`.
- Behaviour: report-only by default; finds (a) rows stuck in `deleting` (finishes them, idempotent),
  (b) files without a row older than a grace period (default 24 h, so in-flight uploads are never
  touched), (c) rows whose file is missing. `--apply` deletes only class (b) after D14.
- Tests: unit with the in-memory store; PostgreSQL + local-storage integration test for each class;
  a test that a file younger than the grace period is never reported for deletion.

## 6. Media deletion workflow design (P3-10a/b)

Goal: the database and the file store never disagree silently, every step can be retried, and a
crash at any point is recoverable.

States: `active` → `deleting` → (row removed). Column: `deletion_requested_at timestamptz NULL`.

Delete request:

1. Load the asset in the organization (404), check `media:write` at its scope (403), check
   references (409), all as today.
2. **Phase 1 (transaction):** set `deletion_requested_at = now()` where it is still `NULL`. From now
   on the asset is hidden from lists, cannot be referenced by new saves (reference validation treats
   it as missing) and cannot be selected in the admin.
3. **Phase 2:** `store.delete(storageKey)` (idempotent in both adapters).
4. **Phase 3:** delete the row `WHERE id = ? AND deletion_requested_at IS NOT NULL`.
5. Response 204. If phase 2 or 3 fails: log with the asset id (no secrets), respond 503 with a
   problem+json "deletion pending; retry", and leave the row in `deleting`.

Idempotency and recovery:

- Repeating the request on a `deleting` asset skips phase 1 and retries phases 2–3; a fully deleted
  asset returns 404 (same as today).
- `orven media reconcile` finishes all `deleting` rows older than a few minutes.
- `/media/*` serves from storage without a database lookup (MED-01): after phase 2 the file is gone;
  between phases 1 and 2 it may still be served for a short time. This matches today's behaviour and
  is documented.

Upload (unchanged order, recovery added): blob first, then row; on row failure the blob is deleted
best-effort (existing). A crash between both leaves a file without a row; reconciliation class (b)
reports it after the grace period.

Tests:

- Unit: fault injection in the store (`delete` throws once): the asset stays `deleting`, the request
  gets 503, a retry succeeds; fault in the row delete; repeated delete calls; a save after phase 1 cannot add a reference to the asset. A reference added
  between the check and phase 1 remains possible (DB-05, text-search check) and is documented.
- PostgreSQL integration: the state transitions, list filtering, `deleting` rows excluded from
  `referencesId` targets.
- E2E: upload, delete, file URL returns 404.

No new hard delete is introduced: media deletion already exists; this PR makes it safe. Organization,
brand, location, dish and entry deletes are unchanged.

## 7. Later PRs (not immediate priorities)

| PR    | Findings                                                                                              | Depends on | Decision |
| ----- | ----------------------------------------------------------------------------------------------------- | ---------- | -------- |
| P3-08 | SEC-07, SEC-11, SEC-16 (part)                                                                         | —          | —        |
| P3-09 | SEC-05, SEC-10                                                                                        | —          | —        |
| P3-11 | ARC-08, PERF-01, OPS-08, OPS-12, OPS-14, SEC-14, DOC-02                                               | P3-03b     | D10      |
| P3-12 | OPS-06, OPS-13, OPS-05, DB-08                                                                         | P3-03b     | D9       |
| P3-13 | CNT-06 interim                                                                                        | —          | D6       |
| P3-14 | ARC-07 (OpenAPI snapshot)                                                                             | —          | —        |
| P3-15 | OPS-10 observability                                                                                  | P3-11      | D8       |
| P3-16 | CNT-04, CNT-05 (save/publish reference validation)                                                    | P3-06      | —        |
| P3-17 | DB-06 scope FKs to RESTRICT plus a guard test that no organization/brand/location DELETE route exists | P3-10a     | —        |

Scope, tests and acceptance for these follow the assessment roadmap (section 8) and are detailed in
their PRs.

## 8. Release-blocking criteria

A production release (first tagged release recommended for production use) requires **all** of:

1. P3-00 applied: ruleset active, secret scanning and push protection on (verified via API).
2. Required checks green on the release commit: the three existing jobs, the Docker job (P3-03b)
   and CodeQL without open High/Critical alerts.
3. Image: 0 fixable High/Critical vulnerabilities; remaining findings listed in the release notes;
   SBOM and provenance attached to the CI run.
4. DB-01 fixed (P3-05a) with the concurrency tests green.
5. OPS-09 fixed (P3-04).
6. Deletion integrity (P3-06) and media deletion workflow (P3-10a) merged.
7. Backup and restore drill executed and documented (P3-12), with the RPO/RTO from D9.
8. Readiness flip and HTTP server timeouts (OPS-08, part of P3-11).
9. Findings register matches the release commit (P3-01 and per-PR updates).

Not release-blocking (tracked): P3-05b, P3-07 (UX only, server enforces), P3-08, P3-09, P3-10b
apply mode, P3-13 to P3-17, and the "later" items of the assessment.

## 9. Owner decision log

To be filled by the owner. A PR blocked by a decision starts only after the entry is recorded here
(date, decision, any conditions).

| ID  | Status  | Decision and conditions | Date |
| --- | ------- | ----------------------- | ---- |
| D1  | Pending |                         |      |
| D2  | Pending |                         |      |
| D3  | Pending |                         |      |
| D4  | Pending |                         |      |
| D5  | Pending |                         |      |
| D6  | Pending |                         |      |
| D7  | Pending |                         |      |
| D8  | Pending |                         |      |
| D9  | Pending |                         |      |
| D10 | Pending |                         |      |
| D11 | Pending |                         |      |
| D12 | Pending |                         |      |
| D13 | Pending |                         |      |
| D14 | Pending |                         |      |
| D15 | Pending |                         |      |

Note (2026-12-12): the owner's Phase 3 execution mandate made D1, D2, D3, D4, D7, D12 and D15
binding; their wording and the work done are in `PHASE3_CONTINUATION.md` section 3. D6, D8, D9, D10,
D13 and D14 are open, with decision briefs in the same section; D5 and D11 were not part of the
mandate. The table above is left for the owner to fill.

Go-ahead for wave 1 (P3-01, P3-02, P3-03a, P3-04, P3-05a, P3-07), which needs no decision above: **Pending**.
