# Remediation roadmap

Baseline `main` @ `e357133`. **This is a proposal for the project owner to approve.** As the audit
brief requires, no implementation work begins until the findings have been reviewed and the owner
approves this roadmap. Finding details are in `FINDINGS_REGISTER.md`.

## Progress (2026-12-11)

Production hardening Phase 0 and Phase 1, branch `claude/production-hardening-phase1-1797002952`,
PR #PRNUM. Details and regression tests per finding are in `FINDINGS_REGISTER.md`.

| WP     | Status                                                                                                                                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WP-0.1 | Open (owner action): the GitHub default branch is still `claude/orvencms-turborepo-foundation-dkvy2j`, not `main`.                                                                                                    |
| WP-0.2 | **Decided**: D1 recorded as ADR 0014 (platform grants, no email linking, invitation contract). Differs from the recommendation: organization creation is a per-user platform grant, not an installation-wide setting. |
| WP-0.3 | **Decided**: D2 recorded as ADR 0015 (`dish:publish`, working copy plus published snapshots, revision compare-and-set). Implementation (WP-1.8, WP-4.3) not started.                                                  |
| WP-0.7 | **Decided**: D6 recorded as ADR 0016 (Docker CI is a release blocker; required steps listed). WP-5.1 not started.                                                                                                     |
| WP-1.1 | **Done** (`fef4119`): DB-02 and OPS-04.                                                                                                                                                                               |
| WP-1.3 | **Done** (`d3bcf45`) except `templates/self-hosted/.env.example` line 4, which this session was not permitted to edit. The namespace was not registered (owner action).                                               |
| WP-1.7 | **Superseded** by the full fix (`4559c34`): vouching removed, no email linking at all, platform grants for organization creation and provisioning.                                                                    |

WP-0.4 to WP-0.6 (decisions D3 to D5) and all other work packages are unchanged.

## Prioritization method

Each work package (WP) is scored on the six dimensions the brief asks for:

| Dimension            | Scale                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| Security risk        | H / M / L / – (risk reduced by doing the work)                                                     |
| Data integrity       | H / M / L / –                                                                                      |
| Architectural impact | H (changes a core model or boundary) / M / L                                                       |
| Production blocker   | **Yes** / Cond. / Public (before public release) / No                                              |
| Developer experience | + (improves DX) / –                                                                                |
| Effort               | S (≤ 2 days) / M (≤ 1 week) / L (> 1 week), for one experienced engineer, including tests and docs |

How the order is set:

1. Production blockers come first. Among those, higher security and integrity risk and lower effort
   go first.
2. A package never comes before the packages it depends on.
3. Work that changes a core model is grouped, so each table or aggregate is migrated once.
4. Owner decisions are listed as explicit dependencies. A package that waits on a decision does not
   start until the decision is recorded (an ADR or an update to an existing ADR).

## Phase 0: owner decisions and operational fixes (no code)

| WP     | Items                  | Description                                                                                                                                                                                                       | Sec | Integ | Arch | Blocker                          | DX  | Effort | Depends on |
| ------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ----- | ---- | -------------------------------- | --- | ------ | ---------- |
| WP-0.1 | OPS-15                 | Set `main` as the GitHub default branch. Protect it with required CI checks and one review. Owner action in GitHub Settings.                                                                                      | L   | –     | L    | **Yes**                          | +   | S      | –          |
| WP-0.2 | SEC-01/02/04, ADR 0010 | **Decision D1:** who may create organizations in self-hosted mode (recommended: installation owners plus the operator CLI, controlled by a setting), and the invitation model.                                    | H   | –     | M    | **Yes**                          | –   | S      | –          |
| WP-0.3 | GAS-02, DB-03          | **Decision D2:** the dish publication model. Choose a `dish:publish` permission or reuse `content:publish`, decide whether draft/published snapshots are needed, and decide whether allergen changes need review. | M   | H     | M    | **Yes** (or written acceptance)  | –   | S      | –          |
| WP-0.4 | MED-01                 | **Decision D3:** is confidential media in scope for the first release? If yes, WP-6.3 becomes a blocker.                                                                                                          | M   | –     | M    | Cond.                            | –   | S      | –          |
| WP-0.5 | GAS-04, CNT-01, DB-07  | **Decision D4:** how domain text is localized (translation tables or localized fields), which fields are shared, and the content document aggregate (`content_documents`).                                        | –   | M     | H    | Cond. (multilingual)             | –   | S      | –          |
| WP-0.6 | CNT-05, GAS-03, CNT-04 | **Decision D5:** reference semantics. At publish, block or warn on unpublished or deleted targets. Decide whether pages may reference other brands' data.                                                         | –   | M     | M    | No                               | –   | S      | –          |
| WP-0.7 | OPS-02, DOC-03         | **Decision D6:** make the CI image build and compose smoke test (WP-5.1) a release blocker. This overrides the limitation the owner accepted earlier ("Docker is not built in CI"). Recommended: Yes.             | M   | –     | L    | Owner decision (recommended Yes) | +   | S      | –          |

## Phase 1: small blockers with high value

After the independent review, three cheap interim mitigations (WP-1.7 to WP-1.9) and WP-4.1 were
moved into this phase. WP-1.2 and WP-1.5 are no longer release blockers but stay here because they
are cheap.

| WP     | Items                  | Description                                                                                                                                                                                                                                                                                                                                                                                           | Sec   | Integ | Arch | Blocker                                         | DX  | Effort | Depends on          |
| ------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ----- | ---- | ----------------------------------------------- | --- | ------ | ------------------- |
| WP-1.1 | DB-02, OPS-04          | Pool `'error'` listener. `connectionTimeoutMillis`, `lock_timeout` and `idle_in_transaction_session_timeout`, all configurable through `config.ts`, `.env.example` and `turbo.json`. Test with B9 (pause PostgreSQL; the process must not crash).                                                                                                                                                     | M     | M     | L    | **Yes**                                         | +   | S      | –                   |
| WP-1.2 | DB-01, CNT-10          | Every state-changing write advances `revision` (publish, unpublish, restore). `revision` becomes required on publish. Add a regression test for the publish/update race against PostgreSQL.                                                                                                                                                                                                           | L     | **H** | M    | No (Medium after review; trivial, so kept here) | –   | S–M    | –                   |
| WP-1.3 | OPS-01                 | Change the compose default to a non-pullable local tag or `build:`. Add `pull_policy: never`/`build`. Put the build step first in the quick start. Replace `docker compose pull` in the upgrade docs. Register the `orvencms` Docker Hub namespace defensively.                                                                                                                                       | **H** | –     | L    | **Yes**                                         | +   | S      | –                   |
| WP-1.4 | OPS-12, OPS-14, DOC-02 | In production, reject placeholder values (`change-me`, `example.com`) and require an https `ORVEN_PUBLIC_URL`. Split the server and compose env so the database password is not passed to the server. Correct the docs.                                                                                                                                                                               | M     | –     | L    | **Yes**                                         | +   | S      | –                   |
| WP-1.5 | OPS-06                 | Compose: log rotation, memory/CPU/pids limits, heap guidance.                                                                                                                                                                                                                                                                                                                                         | L     | –     | L    | Public (demoted by review)                      | +   | S      | –                   |
| WP-1.6 | DOC-01, DOC-03         | Bring all status labels in line with the vocabulary. Mark gastronomy as _Foundation created_ until GAS-01 is done. Fix the duplicate audit-log entry. Point the validation report at the CI job from WP-5.1.                                                                                                                                                                                          | –     | –     | L    | **Yes**                                         | +   | S      | WP-5.1 (for DOC-03) |
| WP-1.7 | SEC-01 (interim)       | **Interim SEC-01 mitigation** that does not wait for D1 or WP-2.1. Remove the cross-organization vouching branch from `assertMayLink`, so an existing local account joins another organization only through the operator CLI. Stop preferring the local account in `findUserByEmail` when an identity-provider user exists, or refuse ambiguous matches. Add an integration test replaying the chain. | **H** | –     | L    | **Yes**                                         | –   | S      | –                   |
| WP-1.8 | GAS-02 (interim)       | **Interim dish guard.** Require `content:publish` (or a new `dish:publish`) whenever a dish's status is set to `published` or a published dish changes. The snapshot model waits for D2.                                                                                                                                                                                                              | M     | M     | L    | **Yes** (unless the owner accepts the risk)     | –   | S      | –                   |
| WP-1.9 | CNT-06 (interim)       | Reject nested `access`/`localized` at registration until they are enforced.                                                                                                                                                                                                                                                                                                                           | M     | L     | L    | No                                              | +   | S      | –                   |
| WP-4.1 | ADM-01, ADM-04, ADM-05 | Moved up from Phase 4 by the independent review: it needs only the existing `grants` field on the client. See the Phase 4 table for scope.                                                                                                                                                                                                                                                            | L     | –     | M    | **Yes**                                         | +   | M      | –                   |

## Phase 2: identity and tenant boundary

| WP     | Items                          | Description                                                                                                                                                                                                                                                                                                                                                                                                                                         | Sec   | Integ | Arch | Blocker       | DX  | Effort | Depends on |
| ------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ----- | ---- | ------------- | --- | ------ | ---------- |
| WP-2.1 | SEC-01, SEC-02, SEC-03, SEC-09 | **Invitations.** Pending membership; the same response whether or not an account exists; single-use expiring tokens redeemed by the identity that will hold the role. Remove cross-organization vouching. Bind unverified local accounts to the organization that created them. Create the account and its role assignment in one transaction. Show issuer and verification state in the admin. Add integration tests that replay the SEC-01 chain. | **H** | M     | M    | **Yes**       | –   | M–L    | WP-0.2     |
| WP-2.2 | SEC-04                         | Cloud mode: reject `POST /organizations` outside the provisioning contract. Add quota and suspension hooks.                                                                                                                                                                                                                                                                                                                                         | M     | –     | L    | Cond. (cloud) | –   | S      | WP-0.2     |
| WP-2.3 | SEC-07, SEC-11                 | Clear or flag a stored email that is no longer verified. Local JWT: reject the issuer `orven:local`, do not link by email, cap token lifetime.                                                                                                                                                                                                                                                                                                      | L     | L     | L    | No            | –   | S      | WP-2.1     |
| WP-2.4 | SEC-05                         | Login DoS: do not count successful logins; use progressive delay or an (IP, account) key instead of a hard account lock; document the trust-proxy setting prominently.                                                                                                                                                                                                                                                                              | M     | –     | L    | Public        | –   | S      | –          |
| WP-2.5 | SEC-06, SEC-08, SEC-10, SEC-16 | Deep-freeze `TenantContext`. Return 404 for out-of-scope reads in gastronomy. Precompute the dummy password hash. Rotate the session on password change. Check OIDC `typ`.                                                                                                                                                                                                                                                                          | L     | –     | L    | No            | –   | S      | –          |

## Phase 3: content integrity (one migration wave)

| WP     | Items                                 | Description                                                                                                                                                                                                                                                                       | Sec | Integ | Arch  | Blocker                              | DX  | Effort | Depends on     |
| ------ | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ----- | ----- | ------------------------------------ | --- | ------ | -------------- |
| WP-3.1 | CNT-01, CNT-02, DB-07, DB-04a         | **`content_documents` aggregate.** Holds type, scope and shared fields, with a composite FK from entries. Shared-field writes happen in the primary transaction. Restore syncs. Add the DB-07 CHECKs for content (published columns, revision ≥ 1). Include a backfill migration. | L   | **H** | **H** | No (Yes for multilingual production) | +   | L      | WP-0.5, WP-1.2 |
| WP-3.2 | DB-05, CNT-04, CNT-05, GAS-03, CNT-08 | **`content_references` table**, maintained on save. Media FK with `ON DELETE RESTRICT`. Validate only new or changed references. Publish-time check in published mode, per D5. Reference check before deleting dishes and entries.                                                | L   | **H** | M     | Public                               | +   | M–L    | WP-3.1, WP-0.6 |
| WP-3.3 | CNT-06                                | Enforce nested `access` recursively, or reject it at seal time. Container removal keeps read-only children. Stable ids for array items.                                                                                                                                           | M   | M     | M     | Cond. (nested access)                | –   | M      | –              |
| WP-3.4 | DB-07 (rest), DB-08                   | CHECKs: owners at organization scope, media key prefix and content-type allowlist, slug formats, dish `published_at`/status. Document destructive down migrations, and make 0004 down refuse when scoped assets exist (as a new migration; existing migrations stay append-only). | L   | M     | L     | No                                   | –   | S      | –              |

## Phase 4: gastronomy and admin

| WP     | Items                     | Description                                                                                                                                                                                                                                                                    | Sec | Integ | Arch  | Blocker                 | DX  | Effort | Depends on     |
| ------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --- | ----- | ----- | ----------------------- | --- | ------ | -------------- |
| WP-4.1 | ADM-01, ADM-04, ADM-05    | **(Scheduled in Phase 1.)** Scope-aware permissions in the admin. Share `can(grants, permission, scope)` through the SDK and evaluate it per resource scope. Gate every action. Show access errors. Add tests comparing UI decisions with server decisions per role and scope. | L   | –     | M     | **Yes**                 | +   | M      | –              |
| WP-4.2 | GAS-01, DB-06             | Update use cases, routes and admin forms for organizations, brands and locations, including opening hours. Delete through the service, which removes blobs; change scope FKs to RESTRICT; add storage reconciliation.                                                          | L   | M     | M     | **Yes**                 | +   | M–L    | WP-4.1         |
| WP-4.3 | GAS-02, DB-03             | Dish publication per D2: permission, revision compare-and-set (`If-Match`), and snapshots if chosen. Map a missing row to 404.                                                                                                                                                 | M   | **H** | M     | **Yes** (or acceptance) | –   | M      | WP-0.3, WP-1.2 |
| WP-4.4 | ADM-02, ADM-03, ADM-06–08 | Re-authentication dialog that keeps the draft. Translation creation (after WP-3.1). Dish editing. Pagination (removes the 200 cap). Fix the SVG hint, rich-text marks and links, and the brand-level selector.                                                                 | –   | M     | L     | Public                  | +   | L      | WP-3.1, WP-4.2 |
| WP-4.5 | GAS-04, GAS-05, GAS-06    | Localized domain text per D4. ISO 4217 minor units. Allergen semantics ("unknown" vs "none", traces). Dish slug unique per brand. Validation of opening hours, including special hours.                                                                                        | –   | M     | **H** | Cond. (multilingual)    | –   | L      | WP-0.5, WP-6.1 |

## Phase 5: delivery, CI and performance

| WP     | Items                                  | Description                                                                                                                                                                                                                                              | Sec | Integ | Arch | Blocker                                  | DX  | Effort | Depends on     |
| ------ | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ----- | ---- | ---------------------------------------- | --- | ------ | -------------- |
| WP-5.1 | OPS-02, DOC-03                         | CI job: `docker buildx build` without the CA secret, compose `up --wait` with generated secrets, `/health/ready`, setup smoke test, `down -v`, multi-arch build.                                                                                         | M   | –     | L    | Per D6 (recommended Yes)                 | +   | S–M    | WP-1.3, WP-0.7 |
| WP-5.2 | OPS-03, OPS-07                         | Pin actions by SHA. Dependabot for npm, Actions and Docker. CodeQL. `pnpm audit --audit-level high` gate. Image scan. Digest-pinned base images. Slimmer runtime image. SBOM, provenance and cosign at release. `CODEOWNERS`.                            | M   | –     | L    | Public                                   | +   | M      | WP-0.1, WP-5.1 |
| WP-5.3 | ARC-01                                 | Turbo `transit` task so consumers' typecheck, lint and test are invalidated when a dependency changes.                                                                                                                                                   | –   | –     | L    | No                                       | +   | S      | –              |
| WP-5.4 | ARC-07                                 | Commit `openapi.json` and diff it in CI (breaking-change gate). Generate SDK wire types or add a conformance test. Define a versioning policy.                                                                                                           | –   | –     | M    | Public                                   | +   | M      | –              |
| WP-5.5 | PERF-01, DB-09                         | Column projection for delivery lists; `=`/`IS NULL` predicates; partial index; FK-side indexes; session expiry index. Verify with B2 and B3.                                                                                                             | L   | –     | L    | Public                                   | –   | S–M    | –              |
| WP-5.6 | PERF-03, MED-02, MED-03, MED-04        | Streamed media with Range, ETag and HEAD. Configure S3 through settings; recommend CDN offload. Decode and re-encode images, which also strips EXIF. Check the AVIF brand. Serve PDFs as attachments. File-name character policy. Verify with B6 and B7. | M   | –     | M    | Public                                   | –   | M      | –              |
| WP-5.7 | ARC-08, OPS-08, OPS-09, OPS-10, ARC-09 | Pluggable rate-limit store on all routes, with optional delivery keys. Shutdown deadline and readiness flip. HTTP timeouts. Pattern-based log redaction. Metrics and error-reporting hook. Skip the `users` write when nothing changed.                  | M   | –     | M    | Public (Cond. for cloud: ARC-08, OPS-10) | +   | M–L    | –              |
| WP-5.8 | OPS-05, OPS-13                         | Migration timeouts and `CONCURRENTLY` for large tables. Backup recipe with RPO/RTO.                                                                                                                                                                      | –   | M     | L    | No                                       | +   | S      | –              |

## Phase 6: architecture and extensibility (before menus or plugins are advertised)

| WP     | Items                          | Description                                                                                                                                                                                                                                                                                                       | Sec                   | Integ | Arch  | Blocker                           | DX  | Effort | Depends on             |
| ------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ----- | ----- | --------------------------------- | --- | ------ | ---------------------- |
| WP-6.1 | ARC-06, ARC-10                 | Extract `@orven/tenancy` (organization entity, scope lookup, `tenancy.resolve`, paging primitives) below accounts and gastronomy. Setup goes through it and emits creation events. New ADR amending 0013. Explicit exports.                                                                                       | –                     | M     | **H** | No (before menus)                 | +   | M–L    | WP-2.1                 |
| WP-6.2 | ARC-02, ARC-03, ARC-05, ARC-11 | Plugins: an operator-controlled plugin list in the shipped server, one version source, a single validation pass before any plugin code runs, unique id and name, unknown config keys rejected, host-enforced namespacing and `source`, subscription cleanup and timeouts. A new ADR amending 0008. No sandboxing. | L                     | –     | M     | Cond. (if plugins are advertised) | +   | M      | –                      |
| WP-6.3 | MED-01                         | Private media per `DATABASE_AUDIT.md` §Private media design (backward compatible).                                                                                                                                                                                                                                | **H** if confidential | –     | M     | Cond. (D3)                        | –   | M–L    | WP-0.4, WP-3.2, WP-4.2 |
| WP-6.4 | ARC-04                         | Events: frozen payloads, namespaced plugin emits, content lifecycle events, transactional outbox, signed webhooks, scoped integration tokens (the external-integration model).                                                                                                                                    | M                     | M     | **H** | No                                | +   | L      | WP-6.1, WP-3.1         |
| WP-6.5 | CNT-07, CNT-12                 | Content schema evolution: migrations keyed by `schemaVersion`, a migration CLI, error isolation per block, bounded regex, `Object.hasOwn`, preview flag. Required before admin-defined schemas.                                                                                                                   | L                     | M     | **H** | Cond. (evolving schemas)          | +   | L      | WP-3.1                 |

## Critical path to a production release

```
WP-0.1 ───────────────────────────────────────────────────────┐
WP-1.7 (SEC-01 interim) ─► later WP-2.1 (invitations, after D1)  │
WP-0.2 ─► WP-2.1 (invitations: Yes for the full fix)  ───────────┤
WP-1.8 (dish guard) ─► WP-4.3 (dish publication, after D2) ──────┤
WP-1.1, WP-1.3, WP-1.4 ──────────────────────────────────────────├─► production release
WP-0.7 (D6) ─► WP-5.1 (CI image) ─► WP-1.6 (docs) ───────────────┤
WP-4.1 (admin scope) ─► WP-4.2 (brand/location update) ──────────┘
```

**Rough effort for the blocker set:**

- Phase 0: owner time only.
- WP-1.1 to 1.9: ~1.5–2 weeks.
- WP-4.1: ~3–5 days.
- WP-2.1: ~1–2 weeks.
- WP-4.2 to 4.3: ~2 weeks.
- WP-5.1: ~2–3 days.

These are estimates, not commitments. They assume one engineer and that the owner decisions D1 and D2
are made promptly.

## Recommended next development phase

**"Phase 3: Production hardening"**, not new features. Scope:

- Phase 0 decisions and the operational fix.
- Phase 1, including the interim mitigations WP-1.7 to WP-1.9 and WP-4.1.
- WP-2.1.
- WP-4.2 and WP-4.3.
- WP-5.1 (per D6).

Then, as **"Phase 4: Content integrity and public release"**:

- WP-3.1 and 3.2.
- WP-5.2 to 5.6.
- WP-2.4.
- WP-4.4.

Menus (gastronomy expansion) should start only after WP-6.1 and the D4 localization decision, so
the new tables are built on the tenancy module and the localization model from the outset.

## Coverage of the register

Every finding in `FINDINGS_REGISTER.md` is assigned to a work package above, with these exceptions:

- **Covered through a merged or ranged ID:**
  - SEC-12 → MED-01 (WP-6.3).
  - CNT-03 → DB-07 (WP-3.1, WP-3.4).
  - OPS-11 → ARC-08/SEC-05 (WP-5.7, WP-2.4).
  - PERF-02 → DB-05 (WP-3.2).
  - PERF-04 → CNT-01 (WP-3.1).
  - PERF-06 → ARC-04 (WP-6.4).
  - DB-04 (a: WP-3.1; b: WP-2.1; c: WP-4.2 and WP-5.6).
  - ADM-07 and ADM-08 (WP-4.4, "ADM-06–08").
- **Documentation only, no code work:**
  - SEC-13: document that scope headers do not filter lists.
  - SEC-14: startup warning, which can ride along with WP-1.4.
  - SEC-15: preview-token documentation.
- **No action needed:**
  - CNT-11: coherent by design.
  - GAS-07: correct as built.
  - ADM-09: positive finding.
  - PERF-05: measure with B3 before acting.
- **Demoted by the independent review** (still scheduled): DB-01 (WP-1.2), OPS-06 (WP-1.5), OPS-12 (WP-1.4), ARC-01 (WP-5.3).
- **Decide with WP-0.5/D4:** CNT-09 (archive state), to be implemented or removed with WP-3.1.

## Explicitly deferred (not on this roadmap)

- Plugin isolation in any form (worker threads, child processes, WebAssembly, containers). Revisit
  only if untrusted in-server code becomes a requirement. Until then, use the external integration
  model (WP-6.4).
- PostgreSQL RLS. ADR 0009 stands. Revisit only as defense in depth after WP-3.4.
- Microservices, distributed caches and message brokers, without a measured need from the
  benchmark plan.
- Admin-defined content types (requires WP-6.5 first). Custom roles (ADR 0007). GraphQL.
  Multi-region.
- The `hono` 5 and `typescript` 7 upgrades. Evaluate them separately.
