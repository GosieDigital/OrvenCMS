# Production readiness and performance audit

Baseline `main` @ `e357133`. This report covers audit section 12 (Docker, deployment, reliability, CI/CD) and section 13 (performance and scalability). Each finding ID refers to a full record in `FINDINGS_REGISTER.md`.

## Production-readiness verdict: **NOT READY FOR PRODUCTION**

OrvenCMS at `e357133` is suitable for evaluation, local development and a closed pilot without confidential media. It is not ready for a production hospitality deployment. Each of the following blockers is confirmed in code:

- **SEC-01:** a cross-tenant account takeover is possible when OIDC or local bearer auth is enabled.
- **DB-02:** one dropped database connection crashes the server. Reproduced on PostgreSQL.
- **OPS-01:** following the documented install and upgrade steps pulls an image from an unowned Docker Hub name.
- **ADM-01:** users with brand- or location-scoped roles cannot use the admin.
- **GAS-01:** locations cannot be edited, so opening hours, address and time zone stay frozen.
- **GAS-02:** dishes have no publication model. Editors can make allergen changes go live.
- **Cheap blockers:**
  - **OPS-02:** no image build in CI. This is an owner decision, recommended Yes, because it overrides a limitation the owner had accepted.
  - **OPS-04:** no pool timeouts.
  - **OPS-15:** the default branch is wrong.
  - **DOC-01/02/03:** some status claims are inaccurate.

## Validation executed for this audit (on `e357133`)

| Command                                                                    | Result                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `git fetch`; remote heads; `gh api` default branch; CI runs for `e357133`  | `main` = `e357133`. The feature branch is at `bdd93f9` with an identical tree. **Default branch is still `claude/orvencms-turborepo-foundation-dkvy2j`** (OPS-15). CI: `quality`, `integration` and `e2e` all succeeded. No open PRs.                  |
| `pnpm install --frozen-lockfile`                                           | Passed.                                                                                                                                                                                                                                                |
| `pnpm check` (graph, format, lint, typecheck, test, build)                 | Exit 0; 75/75 Turbo tasks. Unit tests: accounts 16, admin 25, api 21, auth 15, content 69, core 12, database 3, docs 1, gastronomy 18, logger 4, permissions 17, plugins 8, sdk 15, server 7, storage 14, testing 2, conformance 5 passed + 1 skipped. |
| `pnpm test:integration` (PostgreSQL 16.15, local)                          | Exit 0. Database 40/40, server 36/36.                                                                                                                                                                                                                  |
| `pnpm test:e2e -- --trace off` (Playwright, Chromium headless shell)       | Exit 0. 2/2 passed.                                                                                                                                                                                                                                    |
| `pnpm audit --prod`, `pnpm audit`                                          | No known vulnerabilities.                                                                                                                                                                                                                              |
| `pnpm outdated -r`                                                         | Production: `hono` 4.13.24 → 5.0.1 (major). Dev: `typescript` 6 → 7, `@types/node` 22 → 26, `@playwright/test` 1.65.2 → 1.66.0.                                                                                                                        |
| Docker Hub API `namespaces/orvencms/repositories/server`, `users/orvencms` | Both 404 (OPS-01).                                                                                                                                                                                                                                     |
| Docker image build and compose smoke                                       | **Not run in this audit.** The last run was during Phase 2 on the pre-merge tree with migrations 0001–0002 only. That run is evidence for OPS-02 and DOC-03, not for the current state.                                                                |

Area probes (in-memory API, PostgreSQL scratch database) are listed in the area reports.

ARC-01 caveat: a local `pnpm check` can replay cached results. This run started from the existing local Turbo cache. All tests were also exercised in uncached form, because the integration and E2E tasks are `cache: false`. CI at `e357133` runs without a persisted cache and passed.

## 12. Docker, deployment, reliability, CI/CD

### Container image (`infrastructure/docker/Dockerfile`): **IMPROVE**

- **Good:**
  - Multi-stage build.
  - `pnpm fetch --frozen-lockfile`, then offline install and deploy.
  - The CA certificate is passed only as a BuildKit secret.
  - App files are owned by root, and the process runs as `USER node`.
  - Media is declared as a VOLUME.
  - HEALTHCHECK, exec-form CMD and `STOPSIGNAL` are set.
- **Gaps (OPS-07):**
  - Base images are not pinned by digest.
  - npm, corepack and yarn remain in the runtime image.
  - No SBOM, provenance, signing or vulnerability scan.
  - Never built in CI (OPS-02).

### Compose template (`templates/self-hosted/`): **IMPROVE**

- **Good:**
  - A migration job gates the server start.
  - Readiness checks.
  - `read_only`, `cap_drop: ALL` and `no-new-privileges`.
  - PostgreSQL is not published to the host.
  - `ORVEN_TRUST_PROXY=false` by default.
  - A setup token is required in production.
- **Gaps:**
  - OPS-01 (High): the default image name can be pulled, and the documented upgrade uses `docker compose pull`.
  - OPS-06: no log rotation and no resource limits.
  - OPS-12: the whole env file, including the database password, is passed to the server, and placeholder values are accepted.

### Reliability

| Concern                   | State                                                                                                  | Finding         |
| ------------------------- | ------------------------------------------------------------------------------------------------------ | --------------- |
| Logging                   | Structured JSON. Request ID is validated and echoed. Redaction matches exact keys only.                | OPS-09          |
| Error reporting           | None                                                                                                   | OPS-10          |
| Metrics / tracing         | None                                                                                                   | OPS-10          |
| Request tracing           | Request ID is not passed to the database or plugins                                                    | OPS-10          |
| Rate limiting             | In-process. Covers login, setup and password change only. Per-email lockout DoS.                       | ARC-08, SEC-05  |
| Shared rate-limit storage | None. Limits multiply per replica (documented in the roadmap).                                         | ARC-08          |
| DB connection management  | No pool error listener. No connect, lock or idle-in-transaction timeouts.                              | DB-02, OPS-04   |
| Timeouts                  | Statement timeout fixed at 30 s. No HTTP server timeouts. No plugin handler timeouts.                  | OPS-04, OPS-08  |
| Retry behaviour           | None for the database or storage. Not needed by itself, but blob deletes need retry or reconciliation. | DB-04c          |
| Resource limits           | None in compose. Media is fully buffered.                                                              | OPS-06, PERF-03 |
| Graceful shutdown         | `server.close()` waits for requests with no deadline. Readiness does not flip to failing first.        | OPS-08          |
| Backups                   | Documented and exercised manually. Not automated.                                                      | OPS-13          |
| Migrations                | Transactional and serialized. The 30 s statement timeout applies, with no lock timeout.                | OPS-05          |

### CI/CD (`.github/workflows/ci.yml`): **IMPROVE**

- **Good:**
  - `quality` job runs graph, format, lint, typecheck, unit tests and build.
  - `integration` job uses a PostgreSQL 16 service.
  - `e2e` job uses Playwright.
  - `permissions: contents: read`.
  - Concurrency settings.
- **Missing:**
  - Docker build and compose smoke test (OPS-02).
  - Dependency and code scanning: Dependabot, CodeQL, an audit gate (OPS-03).
  - Pinning actions by commit SHA (OPS-03).
  - Coverage reporting and thresholds.
  - SBOM and release automation.
  - `CODEOWNERS`.
  - Branch protection: not verified.
  - Default branch (OPS-15).

### Release checklists

**Before the first production release (blockers):**

- [ ] SEC-01: invitations, no cross-organization vouching, local email verification, and a decision on who may create organizations.
- [ ] DB-01 (Medium; not a standalone blocker, but trivial and in Phase 1): revision semantics, plus a regression test.
- [ ] DB-02 + OPS-04: pool error listener and timeouts.
- [ ] OPS-01: non-pullable default image and `pull_policy`; reorder the docs to build first.
- [ ] ADM-01: scope-aware permission evaluation in the admin.
- [ ] GAS-01: update for brands, locations and organizations (delete together with DB-06).
- [ ] GAS-02 + DB-03: dish publish permission and compare-and-set, or an explicit written owner acceptance.
- [ ] OPS-02 + DOC-03 (owner decision D6, recommended): CI image build and compose smoke on the current migrations.
- [ ] OPS-15: set `main` as the default branch and protect it.
- [ ] DOC-01, DOC-02: correct the status vocabulary and the claims about `change-me`.
- [ ] Conditional blockers:
  - MED-01 if confidential media is in scope.
  - SEC-03, SEC-04, ARC-08 and OPS-10 for cloud.
  - GAS-04 for multilingual sites.
  - ARC-02 if plugins are advertised.

**Before the first public (open-source) release:**

- [ ] OPS-06: log rotation and resource limits (demoted from blocker by the independent review).
- [ ] OPS-12: reject placeholders in production (the WP-1.4 pre-flight), and split the env file.
- [ ] OPS-03: CI supply chain.
- [ ] OPS-07: image pinning, signing, SBOM and scanning.
- [ ] ARC-07: committed OpenAPI baseline and an SDK conformance test.
- [ ] PERF-01, PERF-03: delivery projection and index; streamed media.
- [ ] SEC-05: login DoS.
- [ ] OPS-08, OPS-14: shutdown and timeouts; strict production config.
- [ ] CNT-04, ADM-02, ARC-01.

**Defer:** OPS-05 (until large tenants), OPS-13, OPS-09, `hono` 5 evaluation, metrics for self-hosted single node (add a hook only).

## 13. Performance and scalability

No load test was run in this audit. The statements below come from code reading and EXPLAIN on small datasets. They name bottlenecks that **must be measured**. They do not claim the problems have been observed under load.

| Area                  | Observation                                                                                                                                                                                             | Finding                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Tenant-aware queries  | Every query filters by `organization_id` using leading-column indexes. Delivery lists and single-type `findPublished` filter locale, brand and location row by row (`IS NOT DISTINCT FROM`).            | DB-09                  |
| Content delivery      | The list endpoint reads full `data` and `published_data` for up to 200 rows. Worst case ≈ 200 MB per unauthenticated request. Single-entry delivery is indexed and batches references by type (no N+1). | PERF-01                |
| JSONB queries         | `referencesId` casts every row of the organization to text and runs `LIKE`. No GIN or expression indexes.                                                                                               | DB-05                  |
| Media delivery        | Fully buffered. No streaming, Range or ETag. Admin static files are read per request.                                                                                                                   | PERF-03                |
| API serialization     | Bounded by the 512 KiB document limit. No observed issue; measure with B1 and B4.                                                                                                                       | —                      |
| Admin editing         | Whole-document saves (≤ 512 KiB) with full re-validation and optimistic locking. Shared-field sync is sequential and capped at 100.                                                                     | CNT-01                 |
| Connection pooling    | Pool size 10 by default. No connection timeout. No guidance tying pool size to replicas and `max_connections`.                                                                                          | OPS-04                 |
| Large organizations   | Reference scans and delivery lists grow with organization size. The admin has a 200-item cap and no pagination.                                                                                         | DB-05, PERF-01, ADM-03 |
| Large media libraries | `MediaPicker` caps at 200. Delete runs a full content scan. Files go through Node.                                                                                                                      | ADM-03, DB-05, PERF-03 |
| Plugin execution      | Event handlers are awaited one after another inside the request, with no timeout.                                                                                                                       | ARC-04, OPS-08         |
| Per-request overhead  | Session lookup, role assignments and tenant resolution. Each bearer request also writes to `users`.                                                                                                     | PERF-05, ARC-09        |

**Scalability approach: ACCEPT with fixes.** A modular monolith with keyset pagination, batched reference resolution and bounded documents fits the target market. Do not introduce microservices, distributed caches or brokers without measured need. Fix PERF-01, DB-05 and PERF-03. Add a shared rate-limit store before running more than one replica. Measure before claiming horizontal scale.

### Benchmark plan

**Environment:**

- PostgreSQL 16 with resources similar to the target host (for example a 2 vCPU / 4 GB server container) and `ORVEN_DATABASE_POOL_MAX=10`.
- k6 or autocannon with keep-alive.
- `pg_stat_statements` enabled.

**Metrics:** p50/p95/p99 latency, RPS, error rate, server RSS and heap, event-loop lag, database CPU, pool wait time.

**Datasets:**

- **S:** 1 organization, 3 brands, 10 locations, 500 dishes, 2k entries, 1k media.
- **M:** 50 organizations, each with 20 brands, 200 locations, 5k dishes, 20k entries, and 20k media.
  - Entries average 20 KiB; 5% are 256–512 KiB; 3 locales.
  - Media average 500 KiB.
- **L:** dataset M plus one organization with 250k entries and 100k media.

| #   | Scenario                                          | Load                     | Pass criteria                                                                                               |
| --- | ------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| B1  | Delivery single entry with about 30 references    | 200 RPS uncached, 10 min | p95 < 50 ms, p99 < 150 ms, 0 errors, ≤ 1 query per reference target type                                    |
| B2  | Delivery list, brand-scoped, limit 200, dataset L | 50 RPS                   | p95 < 100 ms. After PERF-01: < 1 MB read per request, and EXPLAIN shows an index scan.                      |
| B3  | Authenticated admin list (restricted brand role)  | 100 RPS                  | p95 < 80 ms; ≤ 6 queries per request                                                                        |
| B4  | Save a 512 KiB entry, then publish                | 20 concurrent editors    | p95 < 300 ms; no 5xx; correct 409 on a stale revision; **no lost publication (DB-01 regression)**           |
| B5  | Shared-field sync, 1 document × 20 locales        | 10 RPS                   | p95 < 500 ms; all siblings consistent                                                                       |
| B6  | Media download, 10 MiB                            | 100 concurrent           | RSS < 512 MB; p95 time to first byte < 100 ms; no OOM                                                       |
| B7  | Media upload, 10 MiB                              | 20 concurrent            | RSS bounded; p95 < 2 s                                                                                      |
| B8  | Media delete, dataset L                           | 5 RPS                    | p95 < 200 ms. Expected to fail before the DB-05 fix.                                                        |
| B9  | Pool exhaustion plus pausing PostgreSQL for 30 s  | 200 RPS mixed            | Fails fast (< 6 s) with 503; recovers < 10 s after the database returns; **process does not crash (DB-02)** |
| B10 | Graceful shutdown under B1 load                   | SIGTERM                  | 0 in-flight requests dropped; exit < 25 s                                                                   |
| B11 | Soak test: B1 + B3 + B6                           | 4 h                      | RSS growth < 10%; rate-limiter memory bounded; logs rotated                                                 |
| B12 | Migration on dataset L, from 0002 to latest       | —                        | No statement timeout; locks held < 5 s                                                                      |

## Documentation accuracy

- **DOC-01 (L14):** the documents use status labels outside the defined vocabulary. "Fully implemented" is claimed for Docker (validated locally, not in CI) and for gastronomy, despite GAS-01. The audit log is listed twice.
- **DOC-02 (L15):** the docs say the server rejects `change-me` placeholder values. Only the length checks do.
- **DOC-03:** the Docker validation report predates migrations 0003 and 0004.
- **OPS-15:** the GitHub default branch is not `main`. The repository owner must change this in Settings. This audit did not change it.

## Not fully inspected

- `templates/self-hosted/.env.example`: the permission policy denied reading it. `orven.env.example` was read.
- `docs/development/docker-development.md` and `infrastructure/docker/README.md`.
- The admin static handler, apart from traversal and per-request reads.
- Streaming behaviour of the S3 adapter.
- GitHub branch protection and secret-scanning settings.
- No Docker build, compose run, load test or multi-replica test was executed in this audit.
