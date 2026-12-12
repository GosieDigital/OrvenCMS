# Production Hardening Phase 3 – Continuation: Decisions, Designs and Status

- Date: 2026-12-11
- Baseline: `main` = `985d0940b335e58647753b4c80a0ce088c9334b4` (after PRs #8, #9, #12, #14, #15
  and #16)
- Sources: `PHASE3_EXECUTION_PLAN.md` (task definitions, decisions D1–D15),
  `PHASE3_READINESS_ASSESSMENT.md` (sections 3.2, 4, 8, 9), `FINDINGS_REGISTER.md`, the code at the
  baseline.
- Status vocabulary: _Completed_ (merged after independent review), _Proposed_ (PR open or design
  written), _Blocked_ (waits for an owner decision), _Unverified_ (not checked).

Decision numbers in this document are those of `PHASE3_EXECUTION_PLAN.md` section 3. Earlier phases
used their own D-numbers (for example "D1, D2 and D6 are recorded as ADR 0014, 0015 and 0016" in the
register); those are different decisions.

## 1. Baseline (verified)

| Fact                             | Result                                                                                                           | How verified              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Default branch                   | `main`; local `main` = `origin/main` = `985d094`; working tree clean                                             | `git fetch`, `git status` |
| Phase 3 PRs merged               | #8 `ef0333a`, #9 `2d5e076`, #12 `952d583`, #14 `856792c`, #15 `43ca2fc`, #16 `985d094`                           | GitHub API                |
| CI on `985d094`                  | Quality, integration (PostgreSQL) and E2E (Playwright): success                                                  | check runs API            |
| Branch protection / rulesets     | None (`protected: false`, rulesets `[]`)                                                                         | GitHub API                |
| Secret scanning, push protection | Disabled                                                                                                         | `security_and_analysis`   |
| Dependabot security updates      | Disabled (alerts: repository setting, not readable without admin scope)                                          | `security_and_analysis`   |
| Repository visibility            | Public                                                                                                           | GitHub API                |
| CI workflow                      | `.github/workflows/ci.yml`: 3 jobs, actions SHA-pinned, `permissions: contents: read`; **no Docker job**         | file                      |
| Dependabot                       | `.github/dependabot.yml`: github-actions (grouped), npm (minor/patch grouped), docker (`/infrastructure/docker`) | file                      |
| Dependabot PRs                   | #10 (actions group, majors), #11 (hono 5.0.0, quality job red), #13 (@types/node 26). No docker PR has appeared  | GitHub API                |
| Dockerfile                       | Digest-pinned `node:22.23.5-alpine3.25`; runtime stage removes npm/npx/corepack/yarn (P3-03a)                    | file                      |

## 2. Phase 3 task status

| Task   | Findings                                                | State                                                                                                                                                                | Depends on | Owner decision        |
| ------ | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------- |
| P3-00  | OPS-15                                                  | **Blocked** (owner action, not a PR)                                                                                                                                 | —          | D1, D2                |
| P3-01  | register, DOC-01, ARC-11                                | Completed (`ef0333a`)                                                                                                                                                | —          | —                     |
| P3-02  | OPS-03, ARC-01                                          | Completed in part (`2d5e076`); CodeQL, CODEOWNERS, `pnpm audit` step and Turbo `transit` not done                                                                    | —          | — (CodeQL: none)      |
| P3-03a | OPS-07                                                  | Completed (`952d583`)                                                                                                                                                | —          | —                     |
| P3-03b | OPS-02, DOC-03                                          | Completed (`78350dc`); a required check once the owner imports the ruleset                                                                                           | P3-02      | D3, D4, D15 (decided) |
| P3-04  | OPS-09                                                  | Completed (`856792c`)                                                                                                                                                | —          | —                     |
| P3-05a | DB-01                                                   | Completed (`43ca2fc`)                                                                                                                                                | —          | —                     |
| P3-05b | CNT-10                                                  | Stage 1 completed (`29f6094`: deprecation signal, SDK, docs, tests; section 12); stage 2 after the migration window                                                  | P3-05a     | D12                   |
| P3-06  | GAS-03, CNT-08 (CNT-04, CNT-05 later)                   | Completed (`0f890e3`): referenced dish/entry delete → 409, no cascade, row-lock protocol (see section 11)                                                            | —          | D7 (decided)          |
| P3-07  | ADM-04, ADM-05, ADM-06                                  | Completed (`985d094`); residual gap (section 6) closed by server-computed dish capabilities (P3-07b, `621456e`)                                                      | —          | —                     |
| P3-08  | SEC-07, SEC-11, SEC-16 (part)                           | Completed (`ad2e1bb`): unverified IdP email cleared, reserved issuer refused, local tokens capped at 7 days                                                          | —          | —                     |
| P3-09  | SEC-05, SEC-10                                          | Completed (`2f3800c`): known-device exemption from lockout and per-IP limit, failures-only IP limiter, equal failure writes, dummy hash at start-up (see section 10) | —          | —                     |
| P3-10a | DB-04 (media two-phase delete)                          | **Blocked**                                                                                                                                                          | —          | D13                   |
| P3-10b | orphan reconciliation                                   | **Blocked**                                                                                                                                                          | P3-10a     | D14                   |
| P3-11  | ARC-08, PERF-01, OPS-08, OPS-12, OPS-14, SEC-14, DOC-02 | **Blocked**                                                                                                                                                          | P3-03b     | D10                   |
| P3-12  | OPS-06, OPS-13, OPS-05, DB-08                           | **Blocked**                                                                                                                                                          | P3-03b     | D9                    |
| P3-13  | CNT-06 (interim)                                        | **Blocked**                                                                                                                                                          | —          | D6                    |
| P3-14  | ARC-07 (snapshot part)                                  | Completed (`f550fd5`)                                                                                                                                                | —          | —                     |
| P3-15  | OPS-10                                                  | **Blocked**                                                                                                                                                          | P3-11      | D8                    |
| P3-16  | CNT-04, CNT-05                                          | P3-16a (CNT-04) in review (section 13); CNT-05 waits for an owner decision (fail or warn at publish)                                                                 | P3-06      | (via D7)              |
| P3-17  | DB-06 (RESTRICT FKs, guard test)                        | Not started                                                                                                                                                          | P3-10a     | (via D13)             |

Dependency maintenance in this continuation (not Phase 3 tasks), each independently reviewed and
merged: PR #18 `43627fe` (keep `@types/node` on the runtime major, replaces #13), PR #19 `1f12bc4`
(actions group, replaces #10), PR #20 `2d3f519` (hono 5.0.1, replaces #11). See section 7.

## 3. Owner decision register

Only the owner can take these decisions. Nothing in this continuation applies or prejudges them.

### D1 – Branch ruleset and who approves (blocks P3-00)

- **Question**: apply the ruleset of `PHASE3_READINESS_ASSESSMENT.md` section 3.2 to `main` (no
  deletion, no force push, linear history, PR required, squash only, conversation resolution,
  required status checks), and require **one human approval** per PR?
- **Alternatives**: (a) ruleset with 1 required human approval, AI review as an additional gate;
  (b) ruleset with 0 required approvals (status checks and conversation resolution only; the AI
  review stays a process rule, not enforced); (c) no ruleset (today).
- **Recommendation**: (a). If no second human maintainer exists, (b) is the honest interim: the
  AI reviewer has no GitHub identity, so its APPROVE can never satisfy a required approval.
- **Security**: today anyone with write access (and any leaked token with `contents: write`) can push
  to `main` or force-push and rewrite history; CI results are advisory. (a) closes both.
- **Operations**: (a) needs a human approver for every PR, including Dependabot PRs; the bypass list
  should stay empty.
- **Effort**: about 15 minutes in Settings → Rules; verifiable through the API.
- **If not decided**: merges stay protected only by process; a mistaken or malicious push lands on
  `main` unreviewed. Release criterion 1 (section 8 of the plan) stays unmet.
- **Blocks**: P3-00, release criterion 1, making the Docker job required (D3).

### D2 – Secret scanning, push protection, Dependabot alerts and security updates (blocks P3-00)

- **Question**: enable secret scanning with push protection, Dependabot alerts and Dependabot
  security updates on this **public** repository?
- **Alternatives**: (a) enable all four; (b) alerts only (no automatic security PRs); (c) leave
  disabled.
- **Recommendation**: (a). All are free for public repositories.
- **Security**: without push protection a committed secret is public immediately and indexed; without
  alerts a vulnerable dependency is noticed only by chance (the version-update PRs of
  `dependabot.yml` do not report advisories).
- **Operations**: security-update PRs arrive outside the weekly schedule and go through the normal
  review. Push protection may block a push that contains a test fixture shaped like a key; the
  bypass is recorded.
- **Effort**: minutes (Settings → Code security).
- **If not decided**: secrets and known-vulnerable dependencies are detected late or never.
- **Blocks**: P3-00, release criterion 1.

### D3 – Docker job as required check and release blocker (blocks P3-03b acceptance)

- **Question**: once the job `Docker image (build, smoke, scan)` is green on a PR and on `main`, add
  it to the required status checks and treat a red run as a release blocker (OPS-02)?
- **Alternatives**: (a) required on every PR; (b) required only on `main`/release tags, advisory on
  PRs; (c) advisory only.
- **Recommendation**: (a). The image and compose template are the only documented production path
  (ADR 0012, ADR 0016) and the `pnpm deploy` step is exercised by no other test.
- **Security**: (a) prevents shipping an image with new fixable High/Critical findings (with D15) or
  a broken runtime; (c) leaves both to manual checks.
- **Operations**: adds about 5–8 minutes per PR (build, compose smoke, scan); a vulnerability
  published upstream can turn PRs red without a code change (handled through D15's reviewed
  exceptions).
- **Effort**: one setting after P3-03b merges (needs D1's ruleset or classic protection).
- **If not decided**: the job can still be built and run advisory; broken images are caught only if
  someone reads the result.
- **Blocks**: P3-03b acceptance criterion "added to required checks", release criterion 2.

### D4 – Base-image access in CI, Docker Hub namespace, image publishing (blocks P3-03b)

- **Question**: (i) how CI pulls `node:22.23.5-alpine3.25@sha256:…` (and the PostgreSQL image):
  anonymous Docker Hub, authenticated Docker Hub (read-only token as a repository secret), or the same
  digest from a mirror (`mirror.gcr.io`)? (ii) register the `orvencms` namespace on Docker Hub (and
  GHCR) defensively? (iii) publish images, or keep "build locally" (ADR 0016)?
- **Alternatives for (i)**: (a) authenticated Docker Hub; (b) mirror by digest; (c) anonymous Docker
  Hub (today's integration job does this for PostgreSQL).
- **Recommendation**: (i) (a) or (b); the digest pin guarantees identical bytes either way. (b) needs
  no secret but depends on Google's mirror, which carries only `library/*` images and may lag; (a)
  needs one read-only token. (ii) Register both namespaces now. (iii) Keep "build locally" until
  signing and provenance publishing exist.
- **Security**: (a) adds a secret to the repository (read-only scope, rotated; exposed only to
  workflows on this repository, not to fork PRs). (b) adds a third-party mirror to the trust path,
  mitigated by the digest pin. An unregistered `orvencms` namespace can be taken by someone else and
  used for look-alike images.
- **Operations**: anonymous pulls hit `429 Too Many Requests` (observed twice locally; PR #9's
  integration job also failed once on a Docker Hub auth error). (a) and (b) make the job reliable.
- **Effort**: (a) create a token and a secret (owner), 2 workflow lines; (b) 1 build argument.
- **If not decided**: P3-03b cannot be made reliable; a flaky required job would block merges.
- **Blocks**: P3-03b.

### D12 – `revision` required on content publish (blocks P3-05b)

- **Question**: make `revision` mandatory on `POST /v1/organizations/{organizationId}/content/entries/{entryId}/publish`,
  which is a breaking change for API clients that omit it? If yes, with which transition?
- **Alternatives**: (a) two-step: release N accepts a missing revision with a `Deprecation` header
  and a warning log, release N+1 answers 400; (b) breaking immediately (0.x semantics) with a
  CHANGELOG note; (c) keep it optional (document "publish whatever the draft is now").
- **Recommendation**: (a); (b) is acceptable while the API is 0.x and no external client is known.
- **Security / integrity**: without a revision a client can publish a draft it never saw (CNT-10);
  after DB-01 this no longer corrupts state, but it can publish someone else's unreviewed edit.
- **Operations / compatibility**: details in section 5. The admin and the documented SDK usage
  already send the revision.
- **Effort**: (a) about one day including tests; (b) half a day.
- **If not decided**: CNT-10 stays open (Low; not release-blocking per the plan).
- **Blocks**: P3-05b. The same question applies to dish publish (section 5) and should be answered
  together.

### D15 – Image-gate vulnerability policy (blocks P3-03b)

- **Question**: which scanner findings fail the Docker job, and how are exceptions handled?
- **Alternatives**: (a) fail on **fixable** High and Critical, exceptions in a reviewed
  `.trivyignore` where each entry has an owner, reason and expiry date; (b) fail on all High and
  Critical including unfixed; (c) report only, never fail.
- **Recommendation**: (a). (b) fails on findings nobody can fix (no upstream patch) and trains people
  to ignore the gate; (c) is not a gate.
- **Scope note**: the gate covers the merged image filesystem as scanned by Trivy's default image
  scan. It does **not** claim that every historical layer is clean: P3-03a deletes npm in a later
  layer, so the files remain in the base layer and all-layer scanners may still list them.
- **Security**: (a) blocks known, fixable vulnerabilities at merge time; new advisories against an
  unchanged image surface on the next run.
- **Operations**: needs a scheduled run (for example weekly on `main`) so new advisories surface
  without a PR; each exception expires and must be re-reviewed.
- **Effort**: part of P3-03b.
- **If not decided**: the job can build, smoke-test and produce an SBOM, but cannot fail on
  vulnerabilities (no threshold is introduced without this decision).
- **Blocks**: P3-03b's scan gate, release criterion 3.

### D7 – Referenced dish/entry deletion (blocks P3-06)

Not in the requested list but blocking a release criterion (P3-06 merged). Question: refuse with 409
deleting a dish or content entry that other content references (recommended, consistent with media
delete), or warn and allow? Without it GAS-03 stays open: deleting a dish that live pages reference
silently drops it from delivery and makes drafts unsaveable.

## 4. P3-03b design – Docker job in CI

Goal: every PR proves that the image builds, starts with the hardened compose settings, migrates,
serves, survives a database outage and a restart, and has no fixable High/Critical findings; the
SBOM and scan report are retained.

Job `Docker image (build, smoke, scan)` in `ci.yml` (`runs-on: ubuntu-latest`, `timeout-minutes:
20`, job-level `permissions: contents: read`):

1. Checkout (SHA-pinned).
2. Base image access per **D4**: `docker/login-action` with a read-only token (`if:` the secret
   exists, so fork PRs still run anonymously), or `--build-arg NODE_IMAGE=mirror.gcr.io/library/node:22.23.5-alpine3.25@sha256:<same digest>`.
3. `docker/setup-buildx-action` (SHA-pinned). Build `linux/amd64` with `--load`, `--sbom=true` and
   `--provenance=mode=max`, tagged `orven:ci-${{ github.sha }}`, labels
   `org.opencontainers.image.revision=${{ github.sha }}` and `.source`. No push, no registry
   credentials with write scope.
4. Compose smoke (`templates/self-hosted/docker-compose.yml`), secrets generated in the job with
   `openssl rand` into a `chmod 600` env file in `$RUNNER_TEMP` (never echoed; GitHub masks nothing
   generated at runtime, so the script must not print them):
   - `docker compose config` must succeed; `up --wait`;
   - `migrate` exits 0; running it again logs "up to date";
   - `/health` 200, `/health/ready` 200, `/admin/` 200 with CSP; security headers present;
   - setup `POST` 201, then 409 (setup cannot be reopened);
   - database outage: stop `postgres` → `/health` 200 and `/health/ready` 503; start → 200 without
     restarting the server;
   - restart persistence: `docker compose restart server` → the organization created by setup is
     still there; a media upload survives the restart;
   - logs contain none of the generated secrets (grep for each value, fail if found, print only the
     variable name);
   - `docker compose down -v` in an `always()` step.
5. Scan the loaded image with Trivy (container image pinned by digest, or the SHA-pinned action),
   `--scanners vuln`, gate per **D15** (`--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1`
   with `.trivyignore`), plus an SBOM in CycloneDX or SPDX from the same run.
6. Upload the SBOM, the Trivy JSON report and (on failure) compose logs as artifacts with
   `retention-days: 30` (retention is a proposal; release artifacts would keep longer).
7. Weekly `schedule:` run on `main` for new advisories (D15).

Reproducibility and traceability: digest-pinned base image, `--frozen-lockfile`, image labelled with
the commit SHA, provenance attestation (`mode=max`) in the local image store, SBOM retained. The
image is functionally but not bit-for-bit reproducible (pnpm writes timestamps; see the readiness
assessment section 4.1).

Secret exposure: the job has no secret except, under D4 (a), a read-only Docker Hub token used only
in the login step; generated smoke secrets live only in the runner; build-time CA secret mounts are
not used in CI.

Acceptance: green on the PR and on `main`; a deliberately broken runtime (for example a dependency
removed from `apps/server/package.json` so `pnpm deploy` omits it) turns the job red on a throwaway
branch; then the owner makes it required (D3); `docker-validation-report.md` updated with a CI run
link.

What is authorized now: nothing in the workflow. Every step either pulls base images (D4), sets a
failure threshold (D15) or becomes a release gate (D3). A local smoke script that the job would call
could be written first without prejudging any decision; it is not part of this document's PR.

## 5. P3-05b assessment – `revision` required on publish (CNT-10)

Current contract (verified at `985d094`):

- Content publish: body `{ revision?: number }`, `required: false`
  (`packages/api/src/routes/content.ts:318-341`). Without a JSON content type the body is ignored.
  A wrong revision returns **409** (`ConflictError`, `details.currentRevision`); a missing one
  publishes the current draft (`packages/content/src/service/service.ts:778-789`).
- Dish publish uses different mechanics: the revision travels as an **`If-Match` header**
  (`DishWriteHeaders`, `packages/api/src/routes/dishes.ts`; the SDK turns `options.revision` into
  `If-Match` with `ifMatch(options)`, `packages/sdk/src/client.ts:419-433`), the header is optional,
  and a stale revision answers **412** (`PreconditionFailedError` from `checkRevision`,
  `packages/gastronomy/src/service.ts:142-148`). The two optimistic concurrency mechanisms differ
  (body field and 409 versus `If-Match` and 412); unifying them would be a separate breaking change
  and is not proposed.
- Clients: the admin always sends the revision (`EntryEditorPage.tsx:298`, `DishesPage.tsx:219`);
  the SDK keeps it optional (`client.content.entries.publish(org, id, { revision? })`); the guide
  `docs/guides/dynamic-content.md:83` sends it; no other caller in the repository omits it.
- Unpublish takes no revision (not part of CNT-10).

Migration strategy (D12 alternative (a)):

- **Release N** (non-breaking): the OpenAPI schema keeps `revision` optional but documents it as
  "required from release N+1"; a missing revision still publishes, the response carries
  a `Deprecation` header (RFC 9745: the deprecation date as `@<unix seconds>`) and a `Link` to the CHANGELOG, and the server logs one warning per
  organization and process (no token or user data in the message). The SDK signature makes
  `revision` required (a TypeScript-level break for SDK users, called out in the CHANGELOG). Tests:
  API test for the header, SDK type test (`@ts-expect-error` on a call without revision).
- **Release N+1** (breaking): schema `required: true`, `z.object({ revision: z.int().min(1) })`;
  a missing body or revision answers 400 problem+json; OpenAPI snapshot (P3-14) shows the change.
  Tests: 400 without revision, 409 stale, 200 current, idempotent re-publish of an already
  published revision.
- Concurrency semantics do not change: compare-and-set on `revision` (DB-01 fix) stays the source of
  truth; the API check only removes the "publish whatever is there" path.
- Rollback: release N is a pure addition; release N+1 can be reverted without data changes.

What D12 must decide: (1) required or not; (2) immediate (b) or two-step (a); (3) whether dish
publish follows the same rule in the same releases (recommended: yes). For dishes the equivalent is a
required `If-Match` header: a missing header would answer **428 Precondition Required** (RFC 6585),
not 400, and the transition release would send the same `Deprecation` header and warning.

## 6. P3-07 residual gap – published dish moved to another brand

**Status**: Resolved by option 2 (server-computed capabilities) in the P3-07b pull request; the
analysis below is kept for the record.

Finding (reviewer L1 on PR #16, confirmed in code): `requirePublish` demands `dish:publish` for every
scope in `publicationScopes(dish)`: the working copy's brand **and**, when the delivered snapshot was
published under another brand, that snapshot's brand (`packages/gastronomy/src/service.ts:573-596`,
ADR 0015). The snapshot's brand is only in `dish_versions.snapshot`; `DishDto` exposes `brandId`,
`publishedVersion` and `publishedAt` but not the published brand. The admin therefore checks only
the working brand and can offer publish, unpublish and delete to a user who holds `dish:publish`
only at the new brand; the server answers 403. Security is unaffected (the server enforces); the
issue is a misleading UI.

Options:

1. **`publishedBrandId: string | null`** in `DishDto` (additive). Needs the snapshot brand without
   an N+1 lookup on lists: either a join on `dish_versions` for `published_version`, or a column
   `dishes.published_brand_id` written by publish/unpublish (additive migration, backfill from
   versions). The admin then checks both scopes. Drawback: the client repeats the rule "publication
   needs both brands": it duplicates a server rule in the client.
2. **Server-computed capabilities** (recommended): an additive `capabilities` object on dish
   responses, for example `{ update, publish, unpublish, delete, restoreVersion }` booleans,
   computed by the gastronomy service with the same functions that enforce
   (`requirePublish`/`publicationScopes`, `tenant.can`). The admin uses them instead of re-deriving
   rules; the server remains authoritative. Costs: the response depends on the caller (send
   `Cache-Control: private`, which authenticated responses already need); lists need the snapshot
   brand cheaply (same join/column as option 1, used only server-side).
3. Explain the 403 in the UI only (no API change): smallest, but keeps offering actions that fail.

Compatibility: options 1 and 2 add fields; existing clients ignore them; the OpenAPI snapshot
(P3-14) records the change; SDK types gain an optional field. It is proposed as a
non-breaking addition (the owner may confirm), but it is an API change and should be its own PR (P3-14 has landed, so the snapshot shows it), with tests that
a user with `dish:publish` only at the new brand gets `publish: false` and the server still answers 403.

## 7. Dependabot pull requests

| PR  | Update                                                                                                   | CI on its head                                                                        | Verdict                | Action                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| #10 | checkout 4.4.0→7.0.1, pnpm/action-setup 4.3.0→6.1.1, setup-node 4.4.0→7.2.0, upload-artifact 4.6.2→7.0.2 | 3/3 green (base `2d5e076`)                                                            | **Safe** for our usage | Merged as PR #19 (`1f12bc4`); #10 closed by Dependabot                                                           |
| #11 | hono 4.13.24→5.0.0                                                                                       | Quality red (3 `no-deprecated` errors: `createMiddleware`); integration and E2E green | **Needs changes**      | Merged as PR #20 (`2d3f519`): plain `MiddlewareHandler`s, hono 5.0.1; #11 still open, to be closed as superseded |
| #13 | @types/node 22.20.7→26.6.11                                                                              | 3/3 green                                                                             | **Reject**             | Merged as PR #18 (`43627fe`): ignore semver-major for `@types/node`; #13 closed by Dependabot                    |

Details and evidence are in each PR body: SHA-to-tag verification (`git ls-remote`) and the breaking
changes of each action against our usage (#19); the Hono v5 migration guide checked line by line, a
routing probe on 4.13.24 vs 5.0.0, and byte-identical OpenAPI output (#20); the runtime major
argument for `@types/node` (#18). Unverified: `upload-artifact` v7 runs only when E2E fails; the
Docker image was not rebuilt with hono 5 (no Docker CI job yet).

The Docker entry in `dependabot.yml` has produced no PR. Whether that is because the base image is
current or because Dependabot does not resolve `FROM ${NODE_IMAGE}` is still unverified.

## 8. Remaining tasks without owner decisions

| Task  | Outcome                                                                                                                                                                     | Security relevance                                        | Complexity                                                       | Acceptance                                                                                                                                      |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| P3-08 | Stored IdP email follows verification (`email = excluded.email`, cleared when unverified, or `email_verified_at`); reject issuer `orven:local`; cap local token `--expires` | Stale identity linkage (SEC-07), local-JWT trust (SEC-11) | Medium (identity repo, config, CLI; possibly additive migration) | A dropped or unverified IdP email no longer matches in `members.add`; `orven:local` issuer refused at startup; `--expires` over the cap refused |
| P3-09 | Successful logins not counted; per-(IP, account) backoff instead of a hard account lock; dummy hash precomputed; `ORVEN_TRUST_PROXY` documented                             | Login DoS (SEC-05), timing oracle (SEC-10)                | Medium                                                           | A user with the correct password can log in from another IP while an attacker fails repeatedly; tests for both                                  |
| P3-16 | Publish validates references in published mode; save validates only new or changed references                                                                               | Integrity                                                 | Medium                                                           | Publish reports unpublished dishes; scoped editors can save drafts that reference dishes outside their scope                                    |

P3-08 touches local-JWT behaviour (which emails are stored), so its PR must state the behaviour
change for local mode explicitly. Recommended sequence after the open PRs: P3-08 → P3-09 → the P3-07
capabilities PR (section 6); P3-03b, P3-05b, P3-06, P3-10a/b and P3-11–P3-15 as their decisions are
recorded.

## 9. Production readiness (delta to the readiness assessment)

Fixed since the assessment: DB-01, OPS-09, OPS-07 (image filesystem), OPS-03 (pinning part),
ADM-04/05/06, ARC-07 (snapshot part); dependencies current (actions v7/v6, hono 5.0.1). Still
release-blocking per the plan's section 8: P3-00 (D1, D2), the Docker job and
image gate (D3, D4, D15), P3-06 (D7), P3-10a (D13), the backup drill (P3-12, D9) and the readiness
flip with timeouts (P3-11, D10). OrvenCMS is **not** production-ready until those are resolved.

## 10. P3-09 design: known devices instead of a per-(IP, account) backoff

- **Objective**: someone who knows an address must not be able to keep its owner out (SEC-05),
  without weakening the bound on password guessing; close the timing differences of SEC-10.
- **Before**: 10 failures locked the account for everyone for 15 minutes; the per-IP limiter
  counted successful sign-ins; a per-email limiter counted before the password check (about 10
  requests per 15 minutes kept any address locked).
- **After**: a successful sign-in sets a known-device cookie (token hashed in `known_devices`,
  migration `0008`, 30 days, at most 10 per user). Attempts with a valid device of that account skip
  the account lock and the per-IP limiter; 5 wrong passwords revoke the device; password change and
  operator reset revoke all devices. All other clients keep the per-IP limit (failures only) and
  the 10-failure / 15-minute lock. The per-email limiter is removed.
- **Concurrency** (review finding H1): each budget is reserved before the password check in one
  atomic step (per IP: an in-process counter with a refund on success; account and device: an
  `UPDATE … RETURNING` that refuses once the limit is reached), so concurrent bursts are bounded
  like serial attempts.
- **Why not the backoff planned in section 8**: a per-(IP, account) backoff with no account-wide lock lets
  a distributed guesser try from many addresses. The device approach (OWASP "device cookies") keeps
  the account-wide bound for untrusted clients and only exempts browsers that have proven the
  password before.
- **Compatibility**: additive migration; one extra cookie; the login response is unchanged. No
  open owner decision is involved.
- **Rollback**: revert the PR; migration `0008` has a `down` that drops `known_devices`.
- **Follow-up (review info on PR #26)**: the lock check for a known-device sign-in moved into the
  reset statement (`recordLoginSuccess(userId, keepLockActiveAt)`), so a lock set by a concurrent
  burst after the request read the account is kept. Untrusted sign-ins still reset
  unconditionally: the attempt whose own reservation reached the limit and had the right password
  unlocks the account, as before.
- **Residual**: a user without a device can still be locked for 15 minutes; the limiter is per
  process (ARC-08); `ORVEN_TRUST_PROXY` must be set behind a proxy.

## 11. P3-06 design: refusing referenced deletes (D7)

- **Objective** (owner decision D7): deleting a dish or content entry that content references fails
  with 409; nothing cascades; the check is transactionally safe.
- **Before**: dishes and entries were hard-deleted without a reference check (GAS-03, CNT-08);
  pages silently dropped the dish and drafts became unsaveable.
- **After**: "referenced" means the id occurs in the draft or published data of an entry of the
  organization (the same text match as the existing media check; stored versions are not
  searched; an entry's references to itself are ignored). The protocol in PostgreSQL:
  1. A delete locks its row `FOR UPDATE`, then looks for references, then deletes, in one
     transaction.
  2. Every entry write (create, save, publish, restore, shared-field sync) locks the dishes and
     entries it references `FOR KEY SHARE` in its transaction and fails with 409 when one is gone.
  3. Either the delete sees the committed reference and refuses, or the write waits for the
     delete and then finds the row missing. `FOR KEY SHARE` does not block ordinary dish or entry
     updates, so editing stays concurrent.
- **Ports**: `ContentEntryRepository.create/update/publish` take the references of the written
  data; `delete` (entries) and `DishRepository.delete` document the 409. The in-memory fakes follow
  the same rules (`useContentReferences` connects the gastronomy fake to content).
- **Compatibility**: no migration; the API gains a documented 409 on both deletes. Media delete
  keeps its earlier, non-transactional check (unchanged here).
- **Rollback**: revert the PR; no data changes.
- **Residual**: unpublishing a referenced dish still drops it from delivery, and publish does not
  yet validate references in published mode (CNT-05, P3-16); entry version history is still
  hard-deleted with an unreferenced entry (CNT-08, CNT-09).

## 12. D12 stage 1: publishing without a revision is deprecated

- **Decision (D12, binding)**: dish publish names the revision with `If-Match` (missing → 428 in
  stage 2, stale → 412); content publish names it in the body (missing → 400 in stage 2, stale →
  409). Two stages: stage 1 signals, stage 2 enforces after the migration period.
- **Stage 1 (this change)**: a publish without a revision still publishes. The response carries
  `Deprecation: @1797033600` (2026-12-12, RFC 9745) and the server logs one warning per organization
  and kind (`kind`, `organizationId`; no user or token data). With a revision nothing changes. The
  OpenAPI descriptions say the revision will be required. The SDK's `publish` for dishes and
  entries requires `{ revision }` (a TypeScript-level break for SDK users, in the CHANGELOG). The
  admin already sends the revision. Other dish writes (update, delete, unpublish, restore) keep the
  optional `If-Match`; D12 covers publish only.
- **Tests**: API (header present only without a revision, one warning per organization and kind,
  concurrent publishes of one revision: dish `[200, 412, 412]`, content `[200, 409, 409]`); SDK
  (`@ts-expect-error` on publish without a revision, `If-Match` and body sent); real server with
  PostgreSQL (`publish-revision.test.ts`: header, 5 concurrent publishes → exactly one 200 and one
  stored version).
- **Migration window (proposal; the owner may change it)**: stage 2 is merged no earlier than
  30 days after stage 1 is released and not in the same release. Before stage 2, check the
  warning log for organizations that still publish without a revision.
- **Stage 2 (later PR)**: content `revision` required (`400` problem+json when missing), dish
  publish without `If-Match` → `428 Precondition Required`; OpenAPI snapshot shows the change.
- **Rollback**: stage 1 is additive (header, log, SDK types); revert the PR.

## 13. P3-16a design: only new references are checked (CNT-04)

- **Objective**: a scoped editor must be able to edit an entry whose existing references they
  cannot read, without being able to add such references themselves.
- **Before**: every save, publish and restore resolved every reference against the editor's read
  scope; a brand editor who only renamed an entry an owner had linked to organization-wide media got
  "Referenced media not found".
- **After**: save and restore check the references that the stored draft does not contain; publish
  checks the references that the published data does not contain. A reference is known when target,
  id and allowed content types match, so moving an id into a field with a stricter content-type rule
  is checked again.
- **Content-type rules** (review L1 on PR #32): known entry references are still checked against
  their field's current `contentTypes`, reading the referenced entries organization-wide, so a schema
  release that narrows a field is enforced on the next save or publish.
- **Why skipping known references is safe**: each was checked when it was added, in the scope of
  whoever added it. Existence is still guaranteed: deleting a referenced dish or entry is refused,
  and a write whose referenced dish or entry is gone fails with 409 (D7 locks); media delete refuses
  referenced assets. Media is the exception: its delete checks references outside a transaction
  (DB-04, decision D13), so a reference added during a media delete can leave a dangling media
  reference. Before this change the next save reported it; now it stays until the data changes, and
  delivery omits the missing asset.
- **Not changed**: create checks every reference. The first publication checks every reference
  against the publisher's read scope, so a brand manager cannot be the first to publish an entry
  that an owner linked to organization-wide media. Shared-field sync copies values without a
  reference check, as before.
- **Open (owner decision)**: CNT-05, whether publish fails or warns when a reference would not
  resolve in published mode (for example a draft dish). The register marks it as a product decision;
  nothing here decides it.
- **Tests**: `service.test.ts` "unchanged references (CNT-04)": editor saves around an unreadable
  reference; an added, swapped or re-added reference is still refused; republish after the first
  publication; restore with and without the reference in the draft; an id moved into a stricter
  field is refused; a stored reference that a narrowed schema no longer allows is refused. Each
  fails without the change.
- **Compatibility**: no API, schema or migration change; some requests that failed with 400
  (validation failed) now succeed.
- **Rollback**: revert the PR.
