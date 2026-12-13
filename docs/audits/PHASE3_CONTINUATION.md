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

| Task   | Findings                                                | State                                                                                                                                                                                                 | Depends on | Owner decision        |
| ------ | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------- |
| P3-00  | OPS-15                                                  | **In part**: six-check ruleset (section 19), merge settings and Dependabot security updates verified; secret scanning (4 features) `disabled`; Dependabot alerts and Actions permissions not readable | —          | D1, D2                |
| P3-01  | register, DOC-01, ARC-11                                | Completed (`ef0333a`)                                                                                                                                                                                 | —          | —                     |
| P3-02  | OPS-03, ARC-01                                          | Completed in part (`2d5e076`); CodeQL, CODEOWNERS, `pnpm audit` step and Turbo `transit` not done                                                                                                     | —          | — (CodeQL: none)      |
| P3-03a | OPS-07                                                  | Completed (`952d583`)                                                                                                                                                                                 | —          | —                     |
| P3-03b | OPS-02, DOC-03                                          | Completed (`78350dc`); a required check since the ruleset import (section 15)                                                                                                                         | P3-02      | D3, D4, D15 (decided) |
| P3-04  | OPS-09                                                  | Completed (`856792c`)                                                                                                                                                                                 | —          | —                     |
| P3-05a | DB-01                                                   | Completed (`43ca2fc`)                                                                                                                                                                                 | —          | —                     |
| P3-05b | CNT-10                                                  | Stage 1 completed (`29f6094`: deprecation signal, SDK, docs, tests; section 12); stage 2 after the migration window                                                                                   | P3-05a     | D12                   |
| P3-06  | GAS-03, CNT-08 (CNT-04, CNT-05 later)                   | Completed (`0f890e3`; test follow-up `4e1a612`): referenced dish/entry delete → 409, no cascade, row-lock protocol (see section 11)                                                                   | —          | D7 (decided)          |
| P3-07  | ADM-04, ADM-05, ADM-06                                  | Completed (`985d094`); residual gap (section 6) closed by server-computed dish capabilities (P3-07b, `621456e`)                                                                                       | —          | —                     |
| P3-08  | SEC-07, SEC-11, SEC-16 (part)                           | Completed (`ad2e1bb`): unverified IdP email cleared, reserved issuer refused, local tokens capped at 7 days                                                                                           | —          | —                     |
| P3-09  | SEC-05, SEC-10                                          | Completed (`2f3800c`; follow-up `1fb12a4`): known-device exemption from lockout and per-IP limit, reserve-and-refund IP limiter, equal failure writes, dummy hash at start-up (see section 10)        | —          | —                     |
| P3-10a | DB-04 (media two-phase delete)                          | **Blocked**                                                                                                                                                                                           | —          | D13                   |
| P3-10b | orphan reconciliation                                   | **Blocked**                                                                                                                                                                                           | P3-10a     | D14                   |
| P3-11  | ARC-08, PERF-01, OPS-08, OPS-12, OPS-14, SEC-14, DOC-02 | **Blocked**                                                                                                                                                                                           | P3-03b     | D10                   |
| P3-12  | OPS-06, OPS-13, OPS-05, DB-08                           | **Blocked**                                                                                                                                                                                           | P3-03b     | D9                    |
| P3-13  | CNT-06 (interim)                                        | **Blocked**                                                                                                                                                                                           | —          | D6                    |
| P3-14  | ARC-07 (snapshot part)                                  | Completed (`f550fd5`)                                                                                                                                                                                 | —          | —                     |
| P3-15  | OPS-10                                                  | **Blocked**                                                                                                                                                                                           | P3-11      | D8                    |
| P3-16  | CNT-04, CNT-05                                          | P3-16a (CNT-04) completed (`07231e7`, section 13); CNT-05 waits for an owner decision (fail or warn at publish)                                                                                       | P3-06      | (via D7)              |
| P3-17  | DB-06 (RESTRICT FKs, guard test)                        | Not started                                                                                                                                                                                           | P3-10a     | (via D13)             |

Dependency maintenance in this continuation (not Phase 3 tasks), each independently reviewed and
merged: PR #18 `43627fe` (keep `@types/node` on the runtime major, replaces #13), PR #19 `1f12bc4`
(actions group, replaces #10), PR #20 `2d3f519` (hono 5.0.1, replaces #11). See section 7.

### PR ledger, 2026-12-12 (verified from GitHub)

Source: `GET pulls?state=closed` (`head.sha`, `merge_commit_sha`, `merged_at`) and
`GET commits/{sha}/check-runs` on each squash commit, read on 2026-12-12. Rows are in merge order,
which is not number order (#27 merged before #26, #31–#33 before #30).

Every merge call passed the approved head as `sha`, so GitHub merged only that exact commit. The
head is the approved commit, and the squash commit is a new commit on `main` that GitHub created.

**No PR has a GitHub review or comment.** Every APPROVE and every REQUEST CHANGES came from the independent Orven-PR-Reviewer,
an AI reviewer in a separate session with no GitHub identity. Its verdicts are recorded only in
that session and in this document. They are not GitHub approvals, and no ruleset enforced them
(section 1 of `docs/operations/repository-settings.md`).

| PR  | Merged (UTC) | Approved head | Earlier reviewed heads (verdict APPROVE unless noted)                     | Squash commit | CI on the squash commit                        |
| --- | ------------ | ------------- | ------------------------------------------------------------------------- | ------------- | ---------------------------------------------- |
| #22 | 08:55        | `9243972`     | `7da36d3` (changes requested)                                             | `c757803`     | 3/3 success (the Docker job did not exist yet) |
| #23 | 09:15        | `0f6f72b`     | `bf7e0e0`                                                                 | `78350dc`     | 4/4 success                                    |
| #24 | 09:22        | `0563074`     | `0ddf803`                                                                 | `621456e`     | 4/4 success                                    |
| #25 | 09:28        | `ce19731`     | `0ce5538`                                                                 | `ad2e1bb`     | 4/4 success                                    |
| #27 | 09:52        | `d917d8a`     | —                                                                         | `0f890e3`     | 4/4 success                                    |
| #26 | 09:57        | `64ebb9d`     | `4e08a43` (changes requested), `eb740e3` (changes requested), `a982565`   | `2f3800c`     | 4/4 success                                    |
| #28 | 10:02        | `e58c6c5`     | `aac2fa0`                                                                 | `29f6094`     | 3 success, quality job cancelled (see below)   |
| #31 | 10:06        | `3302f2b`     | `f1a3bff`                                                                 | `4e1a612`     | 4/4 success                                    |
| #32 | 10:12        | `c7d9faa`     | `9996997`                                                                 | `07231e7`     | 4/4 success                                    |
| #33 | 10:17:02     | `b39f95f`     | `ff7e030`                                                                 | `1fb12a4`     | 4/4 cancelled (see below)                      |
| #30 | 10:17:35     | `a38dad9`     | `2e1ece9` (changes requested), `4ef0fde`, `6bf8826`, `6fb229c`            | `5b24ea7`     | 4/4 success                                    |
| #34 | 10:25        | `dec16c1`     | `8c31146` (`2625f7b` was an intermediate commit, not reviewed on its own) | `4a3f3d8`     | 4/4 success                                    |

**Cancelled runs.** CI cancels a running `main` build when a newer commit lands on `main`
(`concurrency: cancel-in-progress`).

- The quality job on `29f6094` (#28) was cancelled. `4e1a612` (#31), which contains `29f6094`, ran
  it successfully.
- All four jobs on `1fb12a4` (#33) were cancelled 33 seconds later by `5b24ea7` (#30), which
  contains `1fb12a4` and passed all four jobs.

No failed run was re-run to obtain green. Before every merge, all four checks also passed on the
approved head itself.

**Correction.** The final report of the previous session said that ten PRs were merged, but its
table listed eight. #24 and #25 were missing, although both had been merged after approval (see the
table). #22 and #23 were merged earlier in the same session.

## 3. Owner decision register

Only the owner can take these decisions. Nothing in this continuation applies or prejudges them.

`DECISION_PACKAGE.md` (2026-12-12) puts the open decisions D6, D8, D9, D10, D13 and D14 in priority
order by release impact. For each it gives code paths, migration risks, the cost of delay and
acceptance criteria. It also has a short brief on CNT-05 and the evidence needed before D12 stage 2
may start. It decides nothing.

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

### Open decisions: briefs for D6, D8, D9, D10, D13 and D14

These six decisions are **open**. The briefs below prepare them; they do not take them. Until the
owner records a decision (here and in `PHASE3_EXECUTION_PLAN.md` section 9), no code that commits
to one of them is merged. Each brief says what can still be done without the decision.

### D6 – Reject nested `access` in content schemas (CNT-06 interim; blocks P3-13)

- **Question**: as an interim fix for CNT-06, should schema registration refuse `access` in the
  positions where it is accepted but not enforced (listed below), until recursive enforcement
  exists?
- **Current behaviour**: `definitions.ts` accepts `access: { update: '<permission>' }` on any field;
  `registry.ts` only checks that the permission exists. `checkFineGrainedAccess`
  (`content/src/service/service.ts`) compares old and new values and **enforces** `access` on:
  - the top-level fields of a content type (a top-level group, component or array with `access`
    is enforced as a whole, because any change inside it changes its value);
  - the top-level fields of each dynamic-zone block, including when the block is added, removed or
    retyped; the block-level `permission` is enforced as well.

  It does **not** enforce `access` declared on a field nested inside a group, component, array or
  repeatable component, at any depth, whether that container sits in the content type or in a
  block. That declaration is accepted and silently ignored: an editor without the named permission
  can change the value (register CNT-06, reproduced). No built-in schema uses `access` in those
  positions today. No test pins the enforced boundary yet (block-field enforcement is read from the
  code).

- **Alternatives**:
  - (a) Reject at registration (seal time), with an error naming the field path, `access` in exactly
    the unenforced positions above. Content-type and block top-level fields keep their `access`.
    Smallest change; turns a silent bypass into a startup error.
  - (b) Enforce `access` recursively (objects, components, blocks; arrays need stable item ids
    first). The complete fix, but larger, and array semantics need design.
  - (c) Accept with a startup warning and document the limitation. The bypass stays.
  - (d) Leave as is.
- **Recommendation (from the assessment)**: (a) now, (b) later as product work.
- **Security**: (a) and (b) close the bypass; (c) and (d) keep an authorization bypass for any
  third-party schema that relies on nested `access`.
- **Compatibility**: (a) is breaking for a plugin or local schema that declares `access` in one of
  the unenforced positions: the server refuses to start until the schema is changed (move the flag
  to the enclosing top-level field, or remove it). Only for those positions does removing the flag
  change no effective permission, because it is ignored today. `access` on content-type and block
  top-level fields is enforced and must stay; the error message and the CHANGELOG entry must say
  so, so that nobody removes an enforced check.
- **Effort**: (a) small (registry check, tests, docs); (b) medium to large.
- **If not decided**: CNT-06 stays Medium and open; the content guide must keep warning that nested
  `access` is not enforced.
- **Without the decision**: documentation of the limitation, and tests that pin today's boundary
  (enforced on content-type and block top-level fields, ignored deeper), can be added; neither
  rejects anything.
- **Blocks**: P3-13.

### D8 – Observability stack (OPS-10; blocks P3-15)

- **Question**: which metrics/tracing interface does the server ship, and is error reporting
  built in?
- **Current behaviour**: structured JSON logs with redaction, validated request IDs, liveness and
  readiness probes. No metrics, no traces, no error-reporting hook. Request IDs do not reach
  database queries or plugins.
- **Alternatives**:
  - (a) OpenTelemetry SDK (HTTP, `pg` instrumentation), OTLP exporter, off unless configured;
    optional Prometheus exporter for metrics.
  - (b) Prometheus `/metrics` only (no traces); must not be served on the public listener without
    protection.
  - (c) A vendor-neutral error-reporting hook (callback/port) with no provider bundled, alone or
    combined with (a) or (b).
  - (d) Logs only; document log-based monitoring.
- **Recommendation (from the assessment)**: (a) with the optional Prometheus exporter; error
  reporting through a hook, no bundled provider.
- **Security**: any metrics endpoint must not be public (separate port or authentication); traces
  and error reports must reuse the log redaction (no tokens, passwords, cookies, preview secrets);
  sending telemetry to a third party is an operator choice and must be off by default.
- **Operations / compatibility**: new optional environment variables (Zod config, `.env.example`);
  dependency footprint (OpenTelemetry packages) and image size; no behaviour change when disabled.
- **Effort**: medium.
- **If not decided**: OPS-10 stays open; a single self-hosted node is still operable with logs and
  probes (not a release blocker for that case; blocker for hosted/cloud, per the register).
- **Without the decision**: passing the request ID to plugins and into database error logs is
  independent of D8 and can be done.
- **Blocks**: P3-15 (which also depends on P3-11).

### D9 – Backup targets: RPO/RTO, retention, PITR (OPS-13; blocks P3-12)

- **Question**: which recovery targets does the project document and test for self-hosted
  deployments, and is point-in-time recovery (PITR) part of the baseline?
- **Current behaviour**: `docs/guides/docker-deployment.md` documents manual `pg_dump`/`pg_restore`
  and a media `tar` stream, exercised manually once. No schedule, no retention, no WAL/PITR
  guidance, no consistent database + media snapshot, no restore drill in CI.
- **Alternatives**:
  - (a) Baseline RPO ≤ 24 h / RTO ≤ 4 h: a scheduled daily `pg_dump` and media archive, a documented
    retention (for example 7 daily, 4 weekly), a scripted restore and a recorded restore drill.
  - (b) (a) plus PITR guidance (WAL archiving, for example with a PostgreSQL backup tool) for
    operators that need an RPO below 24 h.
  - (c) Leave targets to the operator; document only the mechanisms.
- **Recommendation (from the assessment)**: (a) as the documented baseline; (b) as optional
  guidance.
- **Integrity**: the database and media must be backed up so they restore consistently (database
  first, then media, or a quiesced window); a restore must not resurrect deleted media or lose
  uploads silently. The mandate requires an actual restore test for any backup change.
- **Operations**: schedule and retention need disk space; dumps contain personal data and password
  hashes (encrypt at rest, restrict access); the drill takes about an hour to script and record.
- **Effort**: small to medium for (a); medium for (b).
- **If not decided**: release criterion 7 (restore drill with the RPO/RTO from D9) stays unmet.
- **Without the decision**: none of P3-12's acceptance can be met, because the drill is measured
  against the targets.
- **Blocks**: P3-12, release criterion 7.

### D10 – Rate-limit store and reverse-proxy responsibility (ARC-08; blocks P3-11)

- **Question**: for multi-replica deployments, where do rate-limit counters live, and is
  denial-of-service protection for unauthenticated routes delegated to the reverse proxy?
- **Current behaviour**: the limiter is in-process (per replica, reset on restart) and covers login,
  setup and password change; all three limits multiply with the number of replicas (before P3-09
  the per-email login limit was in-process too). Account lockout and known-device counters (P3-09)
  live in PostgreSQL and are shared across replicas. Public delivery, `/preview`, `/media/*`, uploads and the
  authenticated API have no application limit.
- **Alternatives**:
  - (a) Document required proxy/edge limits now (with examples for common proxies); keep the
    in-process limiter; add a limiter port with a PostgreSQL store later.
  - (b) Limiter port with a PostgreSQL store now (no new infrastructure; write load per counted
    request).
  - (c) Limiter port with a Redis store (new mandatory or optional dependency for multi-replica
    deployments).
  - (d) Single replica only, documented.
- **Recommendation (from the assessment)**: (a) now, PostgreSQL-backed store later.
- **Security**: with more than one replica, per-IP login limits multiply by the replica count
  (account lockout does not, because it is in PostgreSQL); unauthenticated delivery can be used to
  load the database (PERF-01) unless a proxy limits it.
- **Operations**: (a) shifts responsibility to the operator and must be stated in the deployment
  guide; (c) adds a service to run and secure; (b) adds database writes.
- **Effort**: (a) small (documentation); (b) medium; (c) medium plus operations.
- **If not decided**: ARC-08 stays open; multi-replica deployments have weaker per-IP limits than
  documented for a single node.
- **Without the decision**: PERF-01's column projection is independent of D10 and can be done.
- **Blocks**: P3-11 (and P3-15, which depends on it).

### D13 – Media delete as a two-phase tombstone (DB-04c, DB-06; blocks P3-10a)

- **Question**: change the **existing** media delete into the two-phase workflow of
  `PHASE3_EXECUTION_PLAN.md` section 6 (mark `deleting`, delete the file, delete the row)?
- **Current behaviour**: the row is deleted first, then the file. If the file delete fails the
  client gets 500 after the row is gone, and the orphaned file stays publicly served (`/media/*`
  never consults the database, MED-01).
- **Alternatives**:
  - (a) Two-phase tombstone: a failed file removal leaves the asset in `deleting`, hidden from lists
    and unreferenceable, and returns 503 "deletion pending; retry"; a retry or reconciliation
    finishes it.
  - (b) File first, then row: a failed row delete leaves a row pointing at a missing file (broken
    image in content) instead of an orphan.
  - (c) Keep today's order; rely on reconciliation (P3-10b) to find orphaned files.
- **Recommendation (from the plan)**: (a).
- **Integrity / security**: (a) makes every step retryable and never leaves an unknown orphan; (c)
  keeps public orphans until reconciliation runs.
- **Compatibility**: (a) adds an additive migration (`deletion_requested_at`; note the next free
  migration number, since `0008` is used by known devices in P3-09), a new 503 response on the
  delete route (OpenAPI, SDK, admin message), and list filtering. The down migration must refuse
  while rows are in `deleting`.
- **Effort**: medium.
- **If not decided**: DB-04(c) and DB-06 (media part) stay open; orphans need manual cleanup.
- **Without the decision**: nothing of P3-10a; P3-10b report-only mode depends on its state model
  only for class (a) (rows stuck in `deleting`).
- **Blocks**: P3-10a, P3-10b, P3-17 (sequenced after P3-10a).

### D14 – Orphan reconciliation may delete files (blocks P3-10b apply mode)

- **Question**: may `orven media reconcile` delete stored files, and under which safeguards?
- **Current behaviour**: there is no reconciliation tool. Orphaned files (no row) stay on disk or in
  the bucket and are publicly served.
- **Alternatives**:
  - (a) Report-only by default; deletion only with an explicit `--apply`, only for files without a
    row that are older than a grace period (default 24 h, so in-flight uploads are never touched),
    with a dry-run listing first.
  - (b) Report-only, never delete; operators remove files by hand.
  - (c) Delete automatically on a schedule.
- **Recommendation (from the plan)**: (a).
- **Integrity**: this is a new deletion capability. Risks: deleting a file whose row was created
  after the listing (mitigated by the grace period and a re-check per file), or a file of another
  deployment sharing the same bucket prefix (must be documented: the prefix belongs to one
  deployment). Restoring from a backup with a newer media volume than database would make files look
  orphaned; the runbook must say to reconcile only after a consistent restore.
- **Operations**: needs an optional `list(prefix)` on the storage adapter (local and S3); third-party
  adapters keep compiling and get report-unavailable.
- **Effort**: medium (CLI, adapter listing, integration tests per class).
- **If not decided**: report-only reconciliation can still ship (it deletes nothing); `--apply`
  cannot.
- **Blocks**: P3-10b apply mode only.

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
  a `Deprecation` header (RFC 9745: the deprecation date as `@<unix seconds>`) and a `Link` to
  the migration notes (`docs/guides/publish-revision-migration.md`), and after a successful publish
  the server logs one warning per organization and process (no token or user data in the message). The SDK signature makes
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
  operator reset revoke all devices. All other clients keep the per-IP limit (reserve and refund:
  only failures use up the budget) and the 10-failure / 15-minute lock. The per-email limiter is
  removed.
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
  `Deprecation: @1797033600` (2026-12-12, RFC 9745) and a `Link` with `rel="deprecation"` to
  `docs/guides/publish-revision-migration.md`. After the publish succeeds, the server logs one
  warning per organization and kind (`kind`, `organizationId`; no user or token data). With a revision nothing changes. The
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

## 14. Follow-ups recorded from independent reviews (not started)

None of these blocks a release criterion. Each would be its own reviewed PR.

| Source             | Item                                                                                                                                                                  | Kind                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| #28 review (a)     | `Link: <…publish-revision-migration.md>; rel="deprecation"` added (WS2); `Sunset` once stage 2 has a date                                                             | Link done; Sunset open |
| #28 review (b)     | The D12 warning is logged only after a successful publish (WS3); refused, invalid and failed publishes log nothing                                                    | Done                   |
| #39 review (L1)    | CORS does not expose `Deprecation` and `Link` (`exposeHeaders` in `app.ts`), so cross-origin browsers cannot read them; the guide says so                             | API polish             |
| D12 stage 2        | Enforce the revision on publish (dish `428`, content `400`) after the migration window (section 12)                                                                   | Owner timing           |
| #30 review (D6)    | Pinned by `packages/content/src/service/field-access.test.ts` (create, update, restore, publish; top-level and block fields enforced, nested `access` ignored)        | Done (tests)           |
| D6 tests (info)    | A new translation copies a guarded non-localized value from its document; the field check sees it as set, so the translator needs the field permission (conservative) | Needs D6               |
| #32 review (media) | Media delete stays non-transactional (DB-04, D13); a dangling media reference is no longer reported by the next save                                                  | Needs D13              |
| CNT-05             | Publish behaviour for references that would not resolve in published mode (fail or warn)                                                                              | Owner decision         |
| #25 review (info)  | OIDC token with `email_verified: false` and no `email` claim keeps the stored address (kept deliberately)                                                             | Recorded               |
| #26 review (info)  | `RateLimiter.refund` after a window rollover can refund one hit in the new window (negligible)                                                                        | Limiter                |
| #23 review (info)  | Document that npm scopes appear as `%40` in package URLs (purls) of the image scan reports                                                                            | Docs                   |

## 15. D1/D2 read-back after the ruleset import (2026-12-12)

_Historical: ruleset `29363877` named here was replaced by `29368260` at 15:32:59Z (section 17)._

The owner imported `.github/rulesets/main.json` by hand. This is a read of the live GitHub
configuration at 2026-12-12T13:24Z, not of the JSON file. Ruleset `main protection` (id `29363877`) was
created 2026-12-12T13:23:24Z. `main` was at `f0223f5`.

### D1 ruleset: active and matching the approved file

| Check                        | Live result                                                                                                                                          | Source                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Ruleset exists and is active | One ruleset, `main protection`, `enforcement: active`, `source_type: Repository`; no organization ruleset applies                                    | `rulesets?includes_parents=true`       |
| Target                       | `conditions.ref_name.include` = `["refs/heads/main"]`, `exclude` = `[]`, `target: branch`                                                            | `rulesets/29363877`                    |
| Protects `main`              | `rules/branches/main` returns the 5 rules of this ruleset; `branches/main` → `protected: true`                                                       | `rules/branches/main`, `branches/main` |
| Force pushes                 | `non_fast_forward`                                                                                                                                   | ruleset                                |
| Deletion                     | `deletion`                                                                                                                                           | ruleset                                |
| Linear history               | `required_linear_history`                                                                                                                            | ruleset                                |
| Pull request required        | `pull_request`: 0 approvals, `dismiss_stale_reviews_on_push: true`, code-owner and last-push approval `false`                                        | ruleset                                |
| Conversations resolved       | `required_review_thread_resolution: true`                                                                                                            | ruleset                                |
| Squash only (into `main`)    | `allowed_merge_methods: ["squash"]`                                                                                                                  | ruleset                                |
| Required checks              | The 4 contexts below, each `integration_id: 15368` (GitHub Actions); `strict_required_status_checks_policy: true`; `do_not_enforce_on_create: false` | ruleset                                |
| Bypass actors                | `bypass_actors: []`; `current_user_can_bypass: never` for the admin token that read it                                                               | `rulesets/29363877`                    |
| Classic branch protection    | none (404 "Branch not protected"); the ruleset is the only protection                                                                                | `branches/main/protection`             |

Required contexts: `Lint, typecheck, unit tests, build`, `Integration tests (PostgreSQL)`,
`End-to-end tests (Playwright)`, `Docker image (build, smoke, scan)`. These are the exact check-run
names of `ci.yml` (quality, integration, e2e) and `docker.yml` (image). This also settles D3: the
Docker job is now a required check on `main`.

Direct pushes to `main` are blocked by `pull_request` (every change needs a pull request) and by
`required_status_checks`. Nobody can bypass, because the bypass list is empty. No push to `main` was
attempted to prove this; the evidence is the rules GitHub reports as effective on `main`.

### Differences from the approved configuration

1. **Extra parameter from the import.** The live `pull_request` rule also has
   `require_extra_approval_for_unattributed_changes: true`, and the empty defaults
   `required_reviewers: []` and `dismissal_restriction: {enabled: false}`. The file has none of
   them. The empty defaults change nothing. Per GitHub's API description, the extra-approval setting
   requires one more approving review when Copilot opens a pull request without a human
   collaborator, and only if a non-zero approval count is required. With 0 required approvals it has
   no effect today. It is left as is. The owner decides whether to keep it (and add it to the file)
   or set it to `false` to match the file.
2. **D1 repository merge settings not applied.** Merge commits and rebase merging are allowed
   (`allow_merge_commit` and `allow_rebase_merge` are `true`), and `delete_branch_on_merge` is
   `false`. The runbook (section 3) wants `false`, `false` and `true`.
   For `main` the ruleset still allows only squash. Other branches are not covered, and merged head
   branches are not deleted.
3. **Actions workflow permissions not verifiable.** `actions/permissions/workflow` answers HTTP 403
   through this session's proxy. Default workflow permissions and "Allow GitHub Actions to create
   and approve pull requests" are unknown.

### D2 security settings: not applied

| Setting                                     | Live result                                        |
| ------------------------------------------- | -------------------------------------------------- |
| Secret scanning                             | `disabled`                                         |
| Secret scanning push protection             | `disabled`                                         |
| Dependabot security updates                 | `disabled`                                         |
| Secret scanning non-provider patterns       | `disabled`                                         |
| Secret scanning validity checks             | `disabled`                                         |
| Dependabot alerts (`vulnerability-alerts`)  | not readable through the proxy (HTTP 403): unknown |
| Private vulnerability reporting (not in D2) | `enabled: false`                                   |
| Code scanning default setup (not in D2)     | `not-configured`                                   |

D2 approved enabling secret scanning, push protection, Dependabot alerts and Dependabot security
updates. None is active. P3-00 and release criterion 1 stay open until the owner applies section 3
of `docs/operations/repository-settings.md` and a new read-back confirms it.

## 16. P3-00 repository hardening attempt (2026-12-12)

_Historical: ruleset `29363877` named here was replaced by `29368260` at 15:32:59Z (section 17)._

The mandate was to apply the remaining D1 and D2 settings, and the Actions workflow permissions,
through the GitHub API, then verify them. The session's GitHub proxy refused every settings write.
**Nothing in the GitHub settings was changed.** P3-00 stays **partially complete**.

### Initial state (read 2026-12-12T13:49:26Z)

- **Repository:** `GosieDigital/OrvenCMS`, owned by an organization, public, default branch `main`.
  `main` is at `78174c8`.
- **Ruleset:** one ruleset, `main protection` (id `29363877`), `active`. It is unchanged since its
  creation at 13:23:24Z and is the only protection; classic protection answers 404.
- **Merge settings:** merge commits on, rebase on, squash on, `delete_branch_on_merge` off.
- **Security:** all five `security_and_analysis` entries are `disabled`. Private vulnerability
  reporting is off (not in D2).
- **Not readable (proxy 403):** `vulnerability-alerts`, `automated-security-fixes`,
  `actions/permissions` and `actions/permissions/workflow`.
- **Dependabot configuration:** `.github/dependabot.yml` covers github-actions, npm and docker
  version updates. The "Dependabot Updates" workflow is `active`. Alerts and security updates are
  repository settings, not part of that file.
- **Open pull requests:** #29, #38, #41, #43 and #44 (Phase 3A examples). None is about repository
  hardening.

### Writes attempted (all refused, HTTP 403 from the session proxy)

| Call                                                                                                                                    | Proxy message                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `PATCH repos/{repo}` (`allow_merge_commit=false`, `allow_rebase_merge=false`, `allow_squash_merge=true`, `delete_branch_on_merge=true`) | "Repository settings writes are not permitted through this proxy"        |
| `PATCH repos/{repo}` (`security_and_analysis`: the four secret-scanning entries)                                                        | "Repository settings writes are not permitted through this proxy"        |
| `PUT repos/{repo}/vulnerability-alerts`                                                                                                 | "Access to this GitHub API path is not permitted through this proxy"     |
| `PUT repos/{repo}/automated-security-fixes`                                                                                             | "Access to this GitHub API path is not permitted through this proxy"     |
| `PUT repos/{repo}/actions/permissions/workflow` (`read`, approve PRs `false`)                                                           | "Access to this GitHub Actions path is not permitted through this proxy" |

**Cause of the 403s.** The cause is the session's proxy, not GitHub. The same token reports
`permissions.admin: true` on the repository, and the message names the proxy. These calls did not
reach GitHub, so the test says nothing about missing GitHub App permissions, organization policy or
the plan. Each write is an owner action (`docs/operations/repository-settings.md` section 3).

### Changes made in the repository (this PR)

- `.github/rulesets/main.json` now sets `require_extra_approval_for_unattributed_changes: true`.
  **Owner decision, 2026-12-12**, given in the P3-00 mandate to the session (section 8, "Decision:
  Keep the setting enabled"): keep it, and record it in the file and the documentation. This closes
  the open choice of section 15. The file now equals the live ruleset, apart from the empty defaults
  `required_reviewers: []` and `dismissal_restriction: {enabled: false}` that GitHub adds.
- `pnpm check:ruleset` fails if that parameter is not `true`, and a test covers it.
- The runbook lists the D1 and D2 targets as tables, including non-provider patterns and validity
  checks, with a plan-eligibility caveat. It also lists the exact refused calls, and its read-back
  reads `automated-security-fixes`.

### D3 evidence: Docker CI

- **Workflow:** `.github/workflows/docker.yml` ("Docker") is `active`. Its job `image` ("Docker
  image (build, smoke, scan)") verifies mirror digests and validates the D15 exceptions. It builds
  linux/amd64 with SBOM and provenance and without pushing, runs the compose smoke test
  (migrations, setup, outage, restart, logs), and applies the fixable HIGH/CRITICAL vulnerability
  gate. It then uploads the reports.
- **Required check:** the context is required in ruleset `29363877` with `integration_id` 15368
  (GitHub Actions).
- **Latest `main` run:** Docker run `48980143589` on `78174c8`, `success`. The CI run on the same
  commit is `48980143543` (quality, integration and e2e), also `success`. Every check run reports
  app 15368 / `github-actions`.

### Workflow permissions (YAML; the live setting is unknown)

Both workflows declare `permissions: contents: read` at the top level. Neither has job-level
grants, `write` scopes or `pull_request_target`. A read-only repository default therefore breaks
nothing. The YAML does not show the live repository default, so items 21 and 22 below stay
unverified.

### Verification matrix (second read-back, 2026-12-12T13:50:49Z)

| #   | Requirement                    | Live state                                                                    | Result                             |
| --- | ------------------------------ | ----------------------------------------------------------------------------- | ---------------------------------- |
| 1   | Main ruleset                   | `29363877` `active`                                                           | Already correctly configured       |
| 2   | Target                         | include `["refs/heads/main"]`, exclude `[]`                                   | Already correctly configured       |
| 3   | Force-push protection          | `non_fast_forward`                                                            | Already correctly configured       |
| 4   | Deletion protection            | `deletion`                                                                    | Already correctly configured       |
| 5   | Pull requests required         | `pull_request`, 0 approvals, stale approvals dismissed                        | Already correctly configured       |
| 6   | Required checks                | exactly the 4 contexts, each `@15368`, strict `true`                          | Already correctly configured       |
| 7   | Conversation resolution        | `required_review_thread_resolution: true`                                     | Already correctly configured       |
| 8   | Merge strategy into `main`     | ruleset `allowed_merge_methods: ["squash"]`                                   | Already correctly configured       |
| 9   | Bypass actors                  | `[]`; `current_user_can_bypass: never`                                        | Already correctly configured       |
| 10  | `main` protected               | `protected: true`; `rules/branches/main` = the 5 rules of `29363877`          | Already correctly configured       |
| 11  | Merge commits                  | `allow_merge_commit: true`                                                    | **Blocked by permissions** (proxy) |
| 12  | Rebase merging                 | `allow_rebase_merge: true`                                                    | **Blocked by permissions** (proxy) |
| 13  | Squash merging                 | `allow_squash_merge: true`                                                    | Already correctly configured       |
| 14  | Automatic branch deletion      | `delete_branch_on_merge: false`                                               | **Blocked by permissions** (proxy) |
| 15  | Secret scanning                | `disabled`                                                                    | **Blocked by permissions** (proxy) |
| 16  | Push protection                | `disabled`                                                                    | **Blocked by permissions** (proxy) |
| 17  | Non-provider patterns          | `disabled`; plan eligibility not verified                                     | **Blocked by permissions** (proxy) |
| 18  | Validity checks                | `disabled`; plan eligibility not verified                                     | **Blocked by permissions** (proxy) |
| 19  | Dependabot alerts              | read refused (403)                                                            | **Not verified**                   |
| 20  | Dependabot security updates    | `security_and_analysis`: `disabled`                                           | **Blocked by permissions** (proxy) |
| 21  | Actions default permissions    | read refused (403)                                                            | **Not verified**                   |
| 22  | Actions may create/approve PRs | read refused (403)                                                            | **Not verified**                   |
| 23  | Extra Copilot approval         | `require_extra_approval_for_unattributed_changes: true`; now also in the file | Already correctly configured       |

The ruleset read at 13:50:49Z is byte-identical to the one at 13:49:26Z, apart from
`current_user_can_bypass`, which is not compared.

### Owner actions (in the GitHub UI, or `gh` from the owner's own machine)

1. **Settings → General → Pull Requests:** turn off "Allow merge commits" and "Allow rebase
   merging", keep "Allow squash merging", and turn on "Automatically delete head branches".
2. **Settings → Code security:**
   - Enable Dependabot alerts, then Dependabot security updates.
   - Enable secret scanning, push protection, non-provider patterns and validity checks.
   - If a toggle is unavailable or needs a license, record it as "unavailable due to plan".
3. **Settings → Actions → General → Workflow permissions:** select "Read repository contents and
   packages permissions" and clear "Allow GitHub Actions to create and approve pull requests".
4. **Read-back:** run the read-back of `docs/operations/repository-settings.md` section 4 and record
   the output here. Items 11 to 22 count as done only when that read-back shows them.

### Remaining risks until then

- Merge commits and rebase merges remain possible into branches other than `main`.
- Committed secrets are not detected or blocked.
- Vulnerable dependencies may not be reported.
- The `GITHUB_TOKEN` default for workflows that do not declare permissions is unknown.

Production readiness is not affected by this section. It stays **not ready** per section 9.

## 17. P3-00 final verification after the owner's ruleset update (2026-12-12)

This section is a fresh read of the live configuration, taken at 2026-12-12T15:35:05Z and again at
15:35:51Z. It does not reuse sections 15 and 16. The automation changed no setting; the mandate
allowed verification and documentation only.

### Ruleset: replaced, identical configuration

- **Live ruleset:** exactly one, `main protection`, id **`29368260`**, `active`, source type
  `Repository`. It was created at 2026-12-12T15:32:59.072Z (`created_at`), by the owner per the
  owner's report; the API does not name the creator. No organization ruleset applies,
  so nothing overlaps or conflicts.
- **Previous ruleset `29363877`:** `GET rulesets/29363877` answers 404, so it was removed. The new
  ruleset's name, target, enforcement, bypass list and rules are identical to the last read of
  `29363877` (13:50:49Z).
- **Rules on `main`:** `rules/branches/main` returns `deletion`, `non_fast_forward`,
  `required_linear_history`, `pull_request` and `required_status_checks`, all from `29368260`.
  `main` (`78174c8`) reports `protected: true`. Classic branch protection answers 404.
- **Comparison with the canonical file:**
  - The live ruleset equals `.github/rulesets/main.json` as changed by PR #47. That version sets
    `require_extra_approval_for_unattributed_changes: true`. The only difference is the two empty
    defaults GitHub adds: `required_reviewers: []` and `dismissal_restriction: {enabled: false}`.
  - The file on `main` (before #47) lacks that one parameter. The live value is `true`.
  - The decision to keep it is the owner's, 2026-12-12, recorded in section 16.
- **Stable between the two reads:** the ruleset is byte-identical apart from
  `current_user_can_bypass`, which is `never` in both.

### Docker CI (D3)

- `.github/workflows/docker.yml` ("Docker") is `active`.
- **Job `image`:**
  - verifies the mirror digests;
  - validates the D15 exceptions;
  - builds with `--sbom=true --provenance=mode=max`, outputting only `type=docker` and
    `type=local`. It has no push or registry login;
  - runs the compose smoke test (`infrastructure/docker/smoke-test.mjs`);
  - applies the vulnerability gate: Trivy, `HIGH,CRITICAL`, `--ignore-unfixed`, `--exit-code 1`.
- **Latest `main` run:** `48980143589` on `78174c8`, `success`.
- **Required check:** the context `Docker image (build, smoke, scan)` stays required in `29368260`,
  with `integration_id` 15368.

### Workflow permissions (YAML only)

`ci.yml` and `docker.yml` declare only top-level `permissions: contents: read`. Neither uses
`write`, `write-all` or `pull_request_target`. The live repository default is still not readable
(items 21 and 22).

### Verification matrix (final read 2026-12-12T15:35:51Z)

| #   | Requirement                       | Live state                                                                                            | Status                           |
| --- | --------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------- |
| 1   | Main ruleset active               | `29368260` `active` (replaces `29363877`)                                                             | Manually configured and verified |
| 2   | Target only `refs/heads/main`     | include `["refs/heads/main"]`, exclude `[]`                                                           | Manually configured and verified |
| 3   | Force pushes blocked              | `non_fast_forward`                                                                                    | Manually configured and verified |
| 4   | Deletion blocked                  | `deletion`                                                                                            | Manually configured and verified |
| 5   | Pull requests required            | `pull_request`; 0 approvals; `dismiss_stale_reviews_on_push: true`                                    | Manually configured and verified |
| 6   | Exactly the four checks           | the 4 contexts, each `integration_id` 15368; `strict_required_status_checks_policy: true`             | Manually configured and verified |
| 7   | Conversations resolved            | `required_review_thread_resolution: true`                                                             | Manually configured and verified |
| 8   | Squash only into `main`           | `allowed_merge_methods: ["squash"]`                                                                   | Manually configured and verified |
| 9   | No bypass actors                  | `bypass_actors: []`; `current_user_can_bypass: never`                                                 | Manually configured and verified |
| 10  | `main` protected                  | `protected: true`; effective rules all from `29368260`                                                | Manually configured and verified |
| 11  | Merge commits disabled            | `allow_merge_commit: true`                                                                            | Incorrect                        |
| 12  | Rebase merging disabled           | `allow_rebase_merge: true`                                                                            | Incorrect                        |
| 13  | Squash merging enabled            | `allow_squash_merge: true`                                                                            | Already correctly configured     |
| 14  | Automatic branch deletion         | `delete_branch_on_merge: false`                                                                       | Incorrect                        |
| 15  | Secret scanning                   | `disabled`                                                                                            | Incorrect                        |
| 16  | Push protection                   | `disabled`                                                                                            | Incorrect                        |
| 17  | Non-provider patterns             | `disabled` (plan eligibility not verified)                                                            | Incorrect                        |
| 18  | Validity checks                   | `disabled` (plan eligibility not verified)                                                            | Incorrect                        |
| 19  | Dependabot alerts                 | `vulnerability-alerts`: proxy 403, never reached GitHub                                               | Blocked by proxy                 |
| 20  | Dependabot security updates       | `security_and_analysis.dependabot_security_updates: disabled` (`automated-security-fixes`: proxy 403) | Incorrect                        |
| 21  | Actions default permissions       | `actions/permissions/workflow`: proxy 403                                                             | Blocked by proxy                 |
| 22  | Actions cannot create/approve PRs | `actions/permissions/workflow`: proxy 403                                                             | Blocked by proxy                 |
| 23  | Copilot extra approval            | `require_extra_approval_for_unattributed_changes: true` in `29368260`                                 | Manually configured and verified |

"Incorrect" means GitHub returned the value and it is not the approved target. The owner has not
changed these since section 16 (13:50Z).

None of these values shows whether non-provider patterns and validity checks are available on this
plan; the API reports both only as `disabled`. Only the owner's Settings → Code security page can
show a plan restriction.

### P3-00 status: partially complete

- **Done and verified:** items 1–10, 13 and 23.
- **Remaining owner actions:**
  - Settings → General: items 11, 12 and 14.
  - Settings → Code security: items 15–20.
  - Settings → Actions → General: items 21 and 22.
  - Then a read-back from a machine without this proxy, for items 19, 21 and 22.

## 18. P3-00 verification after the owner's settings changes (2026-12-12)

The owner reported changing the outstanding settings. This is a fresh read at 2026-12-12T16:06:07Z,
repeated at 16:07:53Z, with the same results. The automation changed no setting. The session's
`gh` still goes through the proxy, which refuses the same endpoints as before (HTTP 403).

### What changed since section 17

- **Merge settings (owner):** `allow_merge_commit: false`, `allow_rebase_merge: false`,
  `allow_squash_merge: true`, `delete_branch_on_merge: true`. All four match the target.
- **Dependabot security updates (owner):** `dependabot_security_updates` in
  `security_and_analysis` is `enabled`.
- **Unchanged and still `disabled`:** `secret_scanning`, `secret_scanning_push_protection`,
  `secret_scanning_non_provider_patterns` and `secret_scanning_validity_checks`. The API does not
  say why. Possible causes are a toggle that was not saved, or an organization policy or plan
  restriction. Only the owner's Settings → Code security page shows which.
- **Ruleset `29368260`:** byte-identical to section 17, apart from `current_user_can_bypass`. It
  equals `.github/rulesets/main.json` of this PR, apart from GitHub's two empty defaults.

### Verification matrix (2026-12-12T16:07:53Z)

| #    | Requirement                       | Live state                                                                     | Status                           |
| ---- | --------------------------------- | ------------------------------------------------------------------------------ | -------------------------------- |
| 1–10 | Ruleset and `main` protection     | `29368260` active, `refs/heads/main` only, 5 rules, 4 checks @15368, no bypass | Manually configured and verified |
| 11   | Merge commits disabled            | `allow_merge_commit: false`                                                    | Manually configured and verified |
| 12   | Rebase merging disabled           | `allow_rebase_merge: false`                                                    | Manually configured and verified |
| 13   | Squash merging enabled            | `allow_squash_merge: true`                                                     | Already correctly configured     |
| 14   | Automatic branch deletion         | `delete_branch_on_merge: true`                                                 | Manually configured and verified |
| 15   | Secret scanning                   | `disabled`                                                                     | Incorrect                        |
| 16   | Push protection                   | `disabled`                                                                     | Incorrect                        |
| 17   | Non-provider patterns             | `disabled` (plan eligibility not shown by the API)                             | Incorrect                        |
| 18   | Validity checks                   | `disabled` (plan eligibility not shown by the API)                             | Incorrect                        |
| 19   | Dependabot alerts                 | `vulnerability-alerts`: proxy 403                                              | Blocked by proxy                 |
| 20   | Dependabot security updates       | `security_and_analysis.dependabot_security_updates: enabled`                   | Manually configured and verified |
| 21   | Actions default permissions       | `actions/permissions/workflow`: proxy 403                                      | Blocked by proxy                 |
| 22   | Actions cannot create/approve PRs | `actions/permissions/workflow`: proxy 403                                      | Blocked by proxy                 |
| 23   | Copilot extra approval            | `require_extra_approval_for_unattributed_changes: true`                        | Manually configured and verified |

Item 19 is not inferred from item 20. They are separate settings, and the alerts endpoint was not
readable.

### P3-00 status: partially complete

- **Open, owner action:**
  - Items 15–18: check Settings → Code security. If a toggle is unavailable, record the stated plan
    or policy restriction.
  - Items 19, 21 and 22: run the read-back of `docs/operations/repository-settings.md` section 4
    from a machine without this proxy. Record the output here.

## 19. Six required checks live (2026-12-13)

After #29 (the TanStack Start jobs) and #47 (the canonical file with six checks) reached `main`
(`138a616`), the owner replaced the ruleset. Read back at 2026-12-13T16:48Z:

- `GET repos/{repo}/rulesets`: one ruleset, `main protection` (id `29419613`, created
  2026-12-13T16:43:47Z). `29368260` answers 404.
- It equals `.github/rulesets/main.json` on `main`, apart from the empty defaults GitHub adds
  (`required_reviewers: []`, `dismissal_restriction: {enabled: false}`): active,
  `refs/heads/main` only, no bypass actors, the five rules, the extra-approval parameter, and six required checks at
  `integration_id` 15368 with `strict`. `GET rules/branches/main` lists only this ruleset's five
  rules, and `main` reports `protected: true`.
- CI on `main` `138a616` reported all six checks green, among them the two TanStack Start jobs
  (demo and connected mode), which run the React and Redact suites as steps.
- Merge settings and `security_and_analysis` are unchanged from section 18: items 15–18 still
  `disabled`; items 19, 21 and 22 still not readable through this session's proxy.

Matrix items 1–10 and 23 are now verified against `29419613` with six checks. P3-00 stays **in
part** for items 15–19, 21 and 22.
