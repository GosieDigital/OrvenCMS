# Findings register

Audit baseline: `main` @ `e357133b4aaa307f86545b62c8335c4d8bcb8b85` (squash merge of PR #1). Audit date:
2026-12-11. This register is the single source of truth for every finding; the area reports
(`ARCHITECTURE_AUDIT.md`, `SECURITY_AUDIT.md`, `CONTENT_ENGINE_AUDIT.md`, `DATABASE_AUDIT.md`,
`PRODUCTION_READINESS_AUDIT.md`) explain context and link back here. `REMEDIATION_ROADMAP.md`
orders the work.

## How to read this register

- **Severity**: Critical / High / Medium / Low / Informational, rated by realistic impact on a
  self-hosted production installation unless the row says otherwise (e.g. "cloud").
- **Blocker**: whether the item blocks a production release.
  - `Yes`: blocks the first production release.
  - `Yes (cond.)`: blocks only under the stated condition (deployment mode, feature use).
  - `Public`: should be fixed before the first public (open-source, announced) release, not
    necessarily before a controlled pilot.
  - `No`.
- **Evidence**: `R` = reproduced by running code (script or test), `R-PG` = reproduced against
  PostgreSQL 16, `C` = confirmed by reading code, `V` = additionally spot-verified by the lead
  auditor in the code during consolidation. Probe scripts live outside the repository and were not
  committed.
- **Prior ID**: the ID the item had in the PR #1 review (`M*`, `L*`, `R*`), so earlier follow-ups
  can be traced. Every previously deferred item was re-verified against `e357133`; L7, L10, M1–M4,
  M6 and M10 remain fixed and are not repeated here.

## Summary

| Severity      | Count  |
| ------------- | ------ |
| Critical      | 0      |
| High          | 6      |
| Medium        | 30     |
| Low           | 39     |
| Informational | 11     |
| **Total**     | **86** |

Severities and blocker flags reflect the independent review (`INDEPENDENT_REVIEW.md`): DB-01
High → Medium, OPS-06 Medium → Low, ARC-01 Medium → Low, OPS-12 and OPS-06 no longer blockers,
OPS-02 turned into an owner decision. The original ratings are noted in each record.

The area reviews overlapped. Six IDs are kept only as cross-references to the finding they were
merged into and are **not counted**: SEC-12 → MED-01, CNT-03 → DB-07, OPS-11 → ARC-08/SEC-05,
PERF-02 → DB-05, PERF-04 → CNT-01, PERF-06 → ARC-04.

No Critical finding was identified: no unauthenticated remote code execution, no tenant data
scoping bypass through routes, headers, cursors, filters or references, and no secret exposure
was found. "No Critical" is a statement about what was found with the stated method and scope, not
a guarantee (see "Limits of this audit" in `SECURITY_AUDIT.md`).

### High findings

| ID     | Title                                                                                                                                           | Component                | Blocker                                                |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------ |
| SEC-01 | Cross-tenant account takeover via unrequested membership + cross-organization "vouching" of a squatted local account                            | accounts                 | Yes (cond.: self-hosted with bearer/OIDC auth enabled) |
| DB-02  | `pg.Pool` has no `'error'` listener; one dropped idle connection crashes the server process                                                     | database                 | Yes                                                    |
| OPS-01 | Compose template defaults to an unowned Docker Hub image (`orvencms/server:latest`) and documents `docker compose pull`                         | deployment               | Yes                                                    |
| ADM-01 | Admin UI evaluates permissions at organization scope only; brand- and location-scoped roles are locked out                                      | admin / api              | Yes                                                    |
| GAS-01 | Brands, locations and organizations cannot be updated or deleted; opening hours, address and time zone are frozen                               | gastronomy               | Yes (for a hospitality production release)             |
| GAS-02 | Dishes have no publication permission or workflow; editors (documented "no publishing") publish dishes and allergen changes go live immediately | gastronomy / permissions | Yes, unless the owner explicitly accepts it            |

## Remediation status

Production hardening Phase 0 and Phase 1 (2026-12-11, branch
`claude/production-hardening-phase1-1797002952`). A finding is marked fixed only when a regression
test shows that the original behaviour is no longer possible; each record has the details.

| ID     | Status                                                           | Commit    |
| ------ | ---------------------------------------------------------------- | --------- |
| SEC-01 | Fixed                                                            | `4559c34` |
| SEC-02 | Partially fixed (by SEC-01)                                      | `4559c34` |
| SEC-03 | Partially fixed (by SEC-01; residual 409 on new local account)   | `4559c34` |
| SEC-04 | Partially fixed (organization creation needs a platform grant)   | `4559c34` |
| DB-02  | Fixed                                                            | `fef4119` |
| OPS-04 | Fixed (with DB-02)                                               | `fef4119` |
| OPS-01 | Fixed (CI Docker job still open, see record)                     | `941c376` |
| SEC-07 | Mitigated (P3-08: unverified IdP email cleared)                  | `ad2e1bb` |
| SEC-11 | Partially resolved (P3-08: reserved issuer, 7-day local tokens)  | `ad2e1bb` |
| SEC-06 | Fixed (PR #3)                                                    | `658b195` |
| GAS-02 | Fixed (PR #4, ADR 0015 implemented)                              | `f0da583` |
| DB-03  | Fixed for dishes (with GAS-02)                                   | `f0da583` |
| ADM-01 | Fixed (PR #5)                                                    | `7dfe315` |
| GAS-01 | Fixed (PR #6, ADR 0017; archive instead of delete)               | `4798f17` |
| SEC-09 | Fixed (by the SEC-01 work; status recorded in Phase 3)           | `941c376` |
| OPS-03 | Partially fixed (P3-02: actions SHA-pinned, Dependabot)          | `2d5e076` |
| OPS-07 | Partially fixed (P3-03a: package managers removed)               | `952d583` |
| OPS-09 | Fixed (P3-04: causes redacted, key patterns, URL credentials)    | `856792c` |
| DB-01  | Fixed (P3-05a: publish advances the revision)                    | `43ca2fc` |
| ADM-04 | Resolved (P3-07 + follow-up: server-computed dish capabilities)  | `621456e` |
| ADM-05 | Fixed (P3-07: access error with retry)                           | `985d094` |
| ADM-06 | Fixed (P3-07: upload hint matches the server)                    | `985d094` |
| ARC-07 | Partially fixed (P3-14: committed OpenAPI snapshot)              | `f550fd5` |
| OPS-02 | Partially resolved (P3-03b: Docker CI job; not yet required)     | `78350dc` |
| DOC-03 | Partially resolved (P3-03b: evidence generated in CI)            | `78350dc` |
| CNT-10 | Partially resolved (D12 stage 1: deprecation signal, SDK)        | `29f6094` |
| SEC-05 | Mitigated (P3-09: known-device exemption, reserve-and-refund IP) | `2f3800c` |
| SEC-10 | Mitigated (P3-09: equal failure writes, dummy hash at start-up)  | `2f3800c` |
| GAS-03 | Resolved (P3-06, D7: referenced dish delete refused, 409)        | `0f890e3` |
| CNT-08 | Partially resolved (P3-06, D7: referenced entry delete refused)  | `0f890e3` |
| CNT-04 | Partially resolved (P3-16a: only new references checked)         | `07231e7` |
| OPS-15 | Not yet addressed (D1, D2 decided; owner has not applied them)   | —         |

Older rows say _Fixed_; it means _Resolved_ in the vocabulary used since Phase 3 (_Resolved_,
_Partially resolved_, _Mitigated_, _Accepted risk_, _Blocked by owner decision_, _Not yet
addressed_). A status changes only with evidence such as a regression test or a GitHub read-back, not
because a PR was merged. Commits are the squash commits on `main`; the PR ledger in
`PHASE3_CONTINUATION.md` section 2 maps them to the reviewed heads.

Owner decisions D1, D2 and D6 are recorded as ADR 0014, 0015 and 0016.

Phase 3 verification (2026-12-11, `main` @ `ef33bd0`, see `PHASE3_READINESS_ASSESSMENT.md`):
records whose status or location changed carry a "Status (Phase 3 verification at `ef33bd0`)" line.
Line references in records without such a line refer to the audit baseline `e357133` and may have
moved; the assessment lists current locations for the open items it re-verified.

## Register

Columns: ID · Sev · Component · Location · Finding and evidence · Impact · Remediation · Blocker ·
Prior ID.

### Security: tenancy, accounts, authentication (SEC)

#### SEC-01 · High · accounts

- **Location**: `packages/accounts/src/service.ts:475-494` (`assertMayLink`; identity-provider
  users return early at :476; cross-organization vouching at :483-488), `service.ts:524-555`
  (`members.add`), `packages/database/src/repositories/accounts.ts:243-251` (`findUserByEmail`
  prefers the local account), `packages/gastronomy/src/service.ts:167-184` and
  `packages/api/src/routes/organizations.ts:90-93` (any signed-in user can create an organization).
- **Finding**: an attacker who can sign in creates organization A (becoming its owner), creates a
  local account for `ceo@victim.test` with a password of their choice, then adds the victim
  organization's owner Bob (an identity-provider user) as admin of A. Identity-provider users can
  be added without consent. When Bob later adds `ceo@victim.test` to his organization B,
  `findUserByEmail` returns the attacker's local account, and `assertMayLink` treats it as vouched
  for because Bob now holds organization-level `member:manage` in A. The attacker signs in with the
  chosen password and holds the role in B.
- **Evidence**: base chain R + V. The chain ran end to end against `createApi` with in-memory
  repositories (`EVIDENCE.md`, `chain.ts`): 201 at each step, login 200, then the attacker listed
  organization B's members with 200. In that run the CEO had no prior identity-provider account, so
  the result does not depend on how `findUserByEmail` orders matches. The lead auditor also read the
  logic in the code (V).
- **Amplification** (C + V; raised by the independent reviewer): `findUserByEmail` orders matches
  local-first (`ORDER BY issuer = LOCAL_ISSUER DESC`). So even when the real CEO already exists as
  an OIDC user, Bob's add resolves to the attacker's local account. Bob only ever has to add the
  CEO's address once. The in-memory store does not model this ordering, so for PostgreSQL it is
  confirmed by reading only.
- **Impact**: unauthorized access to another tenant at whatever role the victim grants (up to
  admin). Applies to self-hosted with `ORVEN_AUTH_MODE=oidc` or `local`. With sessions only, step 3
  fails (local users cannot be added without vouching). In cloud mode, local accounts cannot be
  created.
- **Remediation**: membership by invitation that the invited identity accepts (closes step 3);
  remove cross-organization vouching or bind local accounts to the creating organization; never
  resolve an unverified local account by email outside that organization; local-account email
  verification or a visible "unverified, issuer = local" marker in the add flow; decide the open
  ADR 0010 question of who may create organizations.
- **Interim mitigation** (Phase 1, independent of the invitation work):
  - remove the cross-organization vouching branch from `assertMayLink`, so an existing local
    account joins another organization only through the operator CLI;
  - stop preferring the local account in `findUserByEmail` when an identity-provider user also
    exists, or refuse the match when it is ambiguous.
- **Blocker**: Yes (cond.: self-hosted with bearer/OIDC enabled). · **Prior**: extends R1/H1. The
  round-2 PR review (APPROVE of `bdd93f9`) did not catch this path; the reviewer has acknowledged
  that its H1 verdict was wrong on this point.
- **Status (2026-12-11)**: **Fixed** in commit `4559c34` (branch `claude/production-hardening-phase1-1797002952`, PR #2).
  - _Fix_: email equality never links a non-member; `assertMayLink` vouching removed;
    `findUserByEmail` (local-first) replaced by `findUsersByEmail` (all matches, operator use only);
    `members.add` matches only existing members by email, provisions non-members only by `userId`
    with the explicit platform grant `platform:provision-membership`; organization creation needs
    `platform:create-organization`; new local accounts are created atomically with their first role;
    uniform `404 Member` for unknown, foreign and forged targets; CLI `grant-owner` takes `--user-id`
    and never resolves an address to an existing account (ADR 0014, migration `0005_platform_grants`).
  - _Regression tests_: `tests/integration/src/account-takeover.test.ts` (14 tests against the real
    server and PostgreSQL: each step of the original chain, verified external identity with the same
    address, bearer and session organization creation, provisioning by user id, forged
    organization/brand/location/user ids, no existence oracle, concurrent account creation and
    grants, CLI `grant-owner` and platform grants); `packages/accounts/src/service.test.ts`
    (`SEC-01: membership never follows an email address`); `packages/api/src/api.test.ts`
    (platform grants); `packages/database/src/repositories/identity.integration.test.ts`
    (grants, atomicity, concurrency); `packages/auth/src/jwt.test.ts` (unverified OIDC email
    dropped); migration backfill test.
  - _Remaining limitations_: no invitation flow yet (existing accounts of other organizations join
    only through operator provisioning; contract in ADR 0014, WP-2.1); creating a new local account
    for an address that is already used returns 409, a residual oracle limited to organization-wide
    member managers; SEC-07 (stale email in `upsertFromIdentity`) is unchanged.

#### SEC-02 · Medium · accounts

- **Location**: `accounts/src/service.ts:546-555`, `database/src/repositories/accounts.ts:198-230`,
  `:243-251`.
- **Finding**: email squatting. Any user can own a new organization and therefore create local
  accounts for arbitrary emails. Victim organizations then get 403 ("belongs to an account of
  another organization") or 409, and a squatted local account shadows a later OIDC user with the same
  verified email.
- **Evidence**: R (403/409 responses reproduced), C (shadowing via `findUserByEmail` ordering).
- **Impact**: denial of membership; confusion and social-engineering pressure on the operator
  recovery path (`admin grant-owner --existing`, which does show issuer and memberships first).
- **Remediation**: as SEC-01; additionally a setting to restrict organization creation in
  self-hosted mode to installation owners or the operator.
- **Blocker**: No (closed by the SEC-01 work). · **Prior**: R1.
- **Status (2026-12-11)**: **Partially fixed** by the SEC-01 work (`4559c34`). A squatted local
  account can no longer shadow or be linked to anyone, and creating an organization (needed to squat
  addresses) requires `platform:create-organization`. An owner or admin can still create a local
  account for an address in their own organization, which then blocks that address for new local
  accounts elsewhere (409). Email verification and invitations (WP-2.1) remain.

#### SEC-03 · Medium · accounts

- **Location**: `accounts/src/service.ts:524-543`, `:476`.
- **Finding**: `members.add` responses differ by account state (404 unknown, 201 identity-provider
  user added immediately with `userId`/`displayName`/email returned, 409 has password, 403 local
  account elsewhere). Identity-provider users are added without consent.
- **Evidence**: R.
- **Impact**: installation-wide email enumeration; victims silently appear in attacker
  organizations (enables SEC-01, phishing via the organization switcher). In cloud mode, any
  authenticated user can probe the whole user base (see SEC-04).
- **Remediation**: invitations with a pending state and uniform responses regardless of account
  existence.
- **Blocker**: Yes (cond.: cloud mode); otherwise closed by SEC-01 work. · **Prior**: M5.
- **Status (2026-12-11)**: **Partially fixed** by the SEC-01 work (`4559c34`). Unknown,
  foreign and non-member targets all get the same `404 Member`; identity-provider users are no
  longer added without consent (provisioning needs a platform grant and the `userId`); tested by
  `answers unknown, foreign and squatted targets identically on the linking path (no existence oracle there)`. Residual: the
  new-local-account path returns 409 for a used address (organization-wide member managers only).

#### SEC-04 · Medium · gastronomy / api (cloud mode)

- **Location**: `api/src/routes/organizations.ts:90-93`, `gastronomy/src/service.ts:167-184`;
  `accounts/src/ports.ts:125-139` (`CloudProvisioningContract` is an interface only);
  `docs/guides/self-hosted-setup.md` (deployment-mode table) says cloud organizations are
  "provisioned through the provisioning contract"; no suspension check in `tenancy.resolve`.
- **Finding**: in cloud mode any identity-provider user can create unlimited organizations.
- **Evidence**: C.
- **Impact**: open tenant creation, abuse and resource exhaustion; contradicts documentation.
- **Remediation**: reject `POST /organizations` in cloud mode (as `requireSelfHosted` does
  elsewhere); implement provisioning, quotas and suspension.
- **Blocker**: Yes (cond.: any cloud launch). · **Prior**: —.
- **Status (2026-12-11)**: **Partially fixed** (`4559c34`). `POST /v1/organizations` requires
  the platform permission `platform:create-organization`, which nobody holds in cloud mode by
  default, so open tenant creation is closed (tests: `requires the platform grant to create
organizations (bearer and session)`, gastronomy service test). Provisioning, quotas and suspension
  are still _Not yet implemented_.

#### SEC-05 · Medium · api / accounts

- **Location**: `accounts/src/service.ts:339-351`, `database/src/repositories/accounts.ts:155-173`,
  `api/src/routes/auth.ts:243-248`, `api/src/app.ts:141`, `apps/server/src/application.ts:103-117`.
- **Finding**: login denial of service. 10 failures lock an account for 15 minutes and the correct
  password is rejected while locked; `login-email` counts before the password check; `login-ip`
  counts successful logins too and is never reset; without `ORVEN_TRUST_PROXY`, all clients behind a
  proxy share one key (`'unknown'` fallback).
- **Evidence**: C.
- **Impact**: about 10 requests per 15 minutes keep any known email locked out; behind an untrusted
  proxy or shared NAT the whole installation is limited to 10 logins per 15 minutes.
- **Remediation**: do not count successes; progressive delay or per-(IP, account) lockout instead
  of a hard account lock; document that the trust-proxy setting is required behind proxies.
- **Blocker**: No (fix before wider deployment). · **Prior**: R4 (extended).
- **Status (P3-09)**: Mitigated. Known devices (OWASP "device cookies"): a browser that signed in
  keeps a device token (hash stored, migration `0008`); its attempts for that account skip the
  account lock and the per-IP limit, and 5 failures revoke it. The per-IP limiter reserves every
  attempt and gives it back on success, so only failures use up the budget (attempts in flight
  count); the per-email limiter is removed. Every budget (per IP, account, device) is reserved
  atomically **before** the password check and refunded on success, so a concurrent burst gets no
  more evaluations than a serial one (review finding H1 on PR #26; burst tests in the service, API,
  PostgreSQL repository and real-server suites); a known-device sign-in leaves an active lock in place for other clients
  (review finding M1), checked in the same statement that resets the counter, so a lock that a
  concurrent burst sets during the device's sign-in is kept as well (P3-09 follow-up). Untrusted clients keep the 10-failure / 15-minute lock and
  the per-IP limit, so guessing is bounded as before. Verified by service tests, API tests,
  PostgreSQL repository tests and `tests/integration/src/login-abuse.test.ts` (real server). Residual:
  a user without a device (new browser, cleared cookies) can still be locked out for 15 minutes;
  `ORVEN_TRUST_PROXY` must be set behind a proxy (documented in the admin authentication guide); the
  limiter is per process (ARC-08). Deviation from the suggested remediation: the hard lock is kept
  for untrusted clients instead of a per-(IP, account) backoff, because the backoff alone lets a
  distributed guesser bypass it.

#### SEC-06 · Low · permissions

- **Location**: `packages/permissions/src/tenant-context.ts:146`, `:159-171`.
- **Finding**: `TenantContext` internals are mutable after creation: `scoped.assignments` and grant
  objects are not frozen and `can`/`require` read them; `permissions` is a mutable `Set`.
- **Evidence**: R (pushing an assignment flipped `can('member:manage')` from false to true).
- **Impact**: only in-process code can exploit it (a bug or a plugin; plugins are trusted per
  ADR 0008). Not reachable from request input.
- **Remediation**: deep-copy and deep-freeze assignments, scopes and grants; expose permissions as
  a frozen array or read-only view.
- **Blocker**: No. · **Prior**: L1.
- **Status (2026-12-11)**: **Fixed** in PR #3 (branch `claude/sec-06-immutable-authorization`),
  approved by the independent reviewer, CI green, squash-merged as `658b195`.
  - _Fix_: `createAuthorizationSubject` (`@orven/permissions`) builds a deep, frozen copy of a
    subject: the assignment list, every assignment and scope, and the platform permissions. Unknown
    roles, unknown platform permissions and malformed scopes are rejected (`TypeError`). The API
    creates every request actor with it (bearer, session and the preview route), `tenancy.resolve`
    takes one snapshot for the whole resolution, and `createTenantContext` makes its own copy of the subject
    and of the active scope and freezes its grants, so neither the caller's objects nor the
    context's can change a decision after verification. `permissions` and `platformPermissions`
    are read-only views (PR #2).
  - _Regression tests_: `packages/permissions/src/tenant-context.test.ts` (`SEC-06: …`: the
    original push reproduction now throws and `can` stays false; in-place changes to roles, scopes,
    grants, the active scope and `subject` throw; later changes to the source objects do not
    reach the context; malformed input is rejected); `packages/permissions/src/rbac.test.ts`
    (`createAuthorizationSubject`); `tests/integration/src/tenancy.test.ts` (`SEC-06: request-
controlled scope headers never widen a scoped role`, plus the existing forged-header tests).
  - _Remaining limitations_: in-process code (plugins) is trusted (ADR 0008) and can still call
    `createTenantContext` or `createAuthorizationSubject` with arbitrary data; this is a guard
    against bugs and post-verification tampering, not a sandbox.

#### SEC-07 · Low · auth / database

- **Location**: `database/src/repositories/identity.ts:29` (`coalesce(excluded.email, users.email)`),
  `packages/auth/src/jwt.ts` (`requireVerifiedEmail`).
- **Finding**: a stored email is kept after the identity provider stops reporting it as verified.
  If the address is later assigned to someone else, `findUserByEmail` can resolve to the stale
  account. In local JWT mode unverified emails are stored directly.
- **Evidence**: C.
- **Impact**: stale identity linkage; narrow, but feeds account-linking confusion.
- **Remediation**: set `email = excluded.email` (clear when unverified) or track
  `email_verified_at`.
- **Blocker**: No. · **Prior**: R2.
- **Status (2026-12-11)**: **Open**, impact reduced by SEC-01 (`4559c34`): `findUserByEmail` is
  gone and an email only resolves among existing members of the organization. Residual case: a
  member whose stale stored address equals someone else's could receive a role meant for that
  person. The `coalesce` in `upsertFromIdentity` is unchanged.
- **Status (Phase 3 verification at `ef33bd0`)**: **Open**. Location now
  `database/src/repositories/identity.ts:33-34`. Additional residual: a stale stored email also
  makes `createLocalUser` answer 409 for that address
  (`database/src/repositories/accounts.ts:216-220`).
- **Status (Phase 3, P3-08)**: **Mitigated**. The OIDC adapter now reports an `email` claim that is
  not verified as `null` (absent claim: `undefined`), and `upsertFromIdentity` clears the stored
  address on `null` instead of keeping it (`coalesce` only for an absent claim). A member whose
  provider stops verifying an address no longer matches it in `members.add` and no longer blocks it
  for `createLocalUser`. Tests: adapter (verified, unverified, string `"false"`, absent), in-memory
  service (`members.add` by email fails after the address is unverified), PostgreSQL repository.
  Residual: the address is cleared on that user's **next** authenticated request; a user who never
  signs in again keeps it. An address simply omitted from access tokens is kept by design (many
  providers never put `email` in access tokens). No `email_verified_at` column was added.

#### SEC-08 · Low · gastronomy

- **Location**: `gastronomy/src/service.ts:230-235` (brands; dishes and locations use the same
  pattern); `permissions/src/tenant-context.ts:138-144`.
- **Finding**: out-of-scope records inside the organization return 403, not 404, which confirms
  their existence; content and media already return 404 (`content/src/service/service.ts:338-345`).
  Other organizations' ids return 404 everywhere.
- **Evidence**: R.
- **Impact**: existence oracle within one tenant only.
- **Remediation**: return 404 when read access is missing, as content does.
- **Blocker**: No. · **Prior**: L2.

#### SEC-09 · Low · accounts

- **Location**: `accounts/src/service.ts:552-568`.
- **Finding**: creating a local account and assigning its role are two separate writes. If `assign`
  fails, an orphan local account remains and `assertMayLink` rejects it everywhere.
- **Evidence**: C.
- **Impact**: the email is effectively squatted until the operator intervenes; a retry with a
  password returns 409.
- **Remediation**: one repository method that creates the user and assignment in one transaction.
- **Blocker**: No. · **Prior**: L4 (also DB-04b).
- **Status (Phase 3 verification at `ef33bd0`)**: **Fixed** (by the SEC-01 work): `createLocalUser`
  checks the email and inserts the user, credentials and membership in one transaction
  (`database/src/repositories/accounts.ts:213-222`). The record had no status line.

#### SEC-10 · Low · accounts / auth

- **Location**: `accounts/src/service.ts:333-351`, `auth/src/password.ts:160-170`.
- **Finding**: login timing differs slightly between known and unknown emails (extra `UPDATE`,
  possible rehash; lazy dummy-hash creation on first unknown email).
- **Evidence**: C.
- **Impact**: small timing oracle (milliseconds against scrypt cost).
- **Remediation**: precompute the dummy hash at startup; make failure bookkeeping not affect
  response timing.
- **Blocker**: No. · **Prior**: L13.
- **Status (P3-09)**: Mitigated. The dummy hash is computed when the accounts service starts, and an
  unknown address performs the same failure `UPDATE` as a known one (against an id that matches no
  row). Covered by a service test that counts the writes. No statistical timing measurement was made;
  a successful login may still rehash, which reveals nothing an attacker does not already know.

#### SEC-11 · Low · auth

- **Location**: `auth/src/jwt.ts` (local adapter, `requireVerifiedEmail: false`),
  `apps/server/src/config.ts:44`, `apps/server/src/cli/token.ts:181-194`.
- **Finding**: local JWT mode trusts the secret holder completely: any `sub`, any email (stored
  unverified and linkable), unlimited `--expires`, no revocation; the issuer may be configured as
  `orven:local`, colliding with password users. Blocked in production unless
  `ORVEN_ALLOW_LOCAL_AUTH_IN_PRODUCTION` is set (`config.ts:144`).
- **Evidence**: C.
- **Impact**: secret compromise equals full impersonation; feeds SEC-01/SEC-03.
- **Remediation**: reject issuer `orven:local`; never store email from local tokens (or store as
  unverified); cap token lifetime.
- **Blocker**: No. · **Prior**: —.
- **Status (Phase 3, P3-08)**: **Partially resolved**. The issuer `orven:local` (password accounts)
  is refused for `ORVEN_LOCAL_AUTH_ISSUER` and `ORVEN_OIDC_ISSUER` at startup, and by both
  authenticators and `signLocalToken`. Local tokens live at most 7 days: the token CLI refuses a
  longer `--expires`, and the server refuses local tokens without `iat` or issued more than 7 days
  ago, including tokens minted elsewhere with the secret. Unchanged, and accepted: emails from
  local tokens are still stored, because the secret holder can already impersonate any subject;
  there is still no revocation short of rotating the secret. Local mode stays refused in production
  unless `ORVEN_ALLOW_LOCAL_AUTH_IN_PRODUCTION` is set.

#### SEC-12 · Informational · api

- See MED-01 (same issue: `/media/*` is a capability-URL model). Kept as a cross-reference so the
  security report is complete.

#### SEC-13 · Informational · gastronomy

- **Location**: dish/location list handlers; scope headers (`X-Orven-Brand`).
- **Finding**: scope headers authorize but do not narrow list results (owner listing dishes with
  `X-Orven-Brand=b1` also gets brand b2 dishes).
- **Evidence**: R.
- **Impact**: no exposure beyond the caller's rights; clients that rely on the header to filter will
  show other brands' data.
- **Remediation**: document, or filter by the header scope.
- **Blocker**: No. · **Prior**: L3.

#### SEC-14 · Informational · server

- **Location**: `apps/server/src/config.ts:20` (`NODE_ENV` defaults to `development`).
- **Finding**: outside the Docker image (`Dockerfile:85` sets production), a forgotten `NODE_ENV`
  disables the setup-token requirement, makes cookies non-`Secure` and allows local JWT.
- **Evidence**: C.
- **Remediation**: warn loudly at startup when non-production mode binds a non-loopback host.
- **Blocker**: No. · **Prior**: —.
- **Status (Phase 3 verification at `ef33bd0`)**: **Open**. The Dockerfile path is now
  `infrastructure/docker/Dockerfile` (runtime stage sets `NODE_ENV=production`).

#### SEC-15 · Informational · content / api

- **Location**: `api/src/routes/content.ts:415-439`, `routes/public.ts:110-147`.
- **Finding**: preview tokens are bearer links in the URL, minted with `content:read`, readable
  payload, not revoked by logout or password change (access is re-checked, so role changes do
  revoke); lifetime 30 min default, up to 24 h. HMAC, purpose binding and access re-check are
  correct.
- **Remediation**: document; consider shorter maximum lifetime and `referrer-policy: no-referrer`
  on preview responses.
- **Blocker**: No. · **Prior**: —.
- **Status (Phase 3 verification at `ef33bd0`)**: **Partially mitigated**: preview responses send
  `referrer-policy: no-referrer` (`api/src/routes/public.ts:122`). The 24 h maximum lifetime is
  unchanged.

#### SEC-16 · Informational · various

- Password change keeps the current session token (`accounts/src/service.ts:393-416`); organization
  slugs are unique installation-wide (`0001_initial`), so a 409 reveals other tenants' slugs; dish
  slugs per organization and `referencesId` 409 give in-tenant cross-brand oracles; OIDC
  verification does not check `typ` (`at+jwt`), so ID tokens are accepted if
  `ORVEN_AUTH_AUDIENCE` equals the client id; `admin grant-owner` does not validate `--organization`
  before inserting. **Blocker**: No.

### Database and data integrity (DB)

#### DB-01 · Medium · content / database (originally High)

- **Location**: `packages/content/src/service/service.ts:807-822` (publish writes
  `revision: entry.revision` unchanged), `packages/database/src/repositories/content.ts:69-93`
  (`save` matches `revision = expected` and writes every column from the caller's snapshot).
- **Finding**: publish does not advance the optimistic-concurrency token. Request B, which read
  revision N before A's publish committed, can still update with expected revision N and rewrites
  `status`, `published_*` and `published_slug` from its stale snapshot.
- **Evidence**: R-PG (`race.mts`: entry ended as draft, `publishedData = null`, while version
  history records revision 1 as published) + V.
- **Impact**: published content silently goes offline, or on an already-published entry silently
  reverts to the previous publication; history becomes inconsistent. `syncSharedFields` widens the
  window (CNT-01).
- **Remediation**: bump `revision` on publish/unpublish, or have `save` update only the columns an
  operation owns with a separate publication token; add a regression test for the race.
- **Window (independent review, verified)**: `update` reloads the entry and checks the client's
  `revision` against the fresh row (`content/src/service/service.ts:726`). It then spreads the
  fresh row, so a stale _client_ cannot trigger this; it simply builds on the current published
  state. Only a true server-side race triggers it: an update that loads before a concurrent
  publish and saves after it. The window is the update's validation and reference-resolution time,
  milliseconds to tens of milliseconds. The effect is serious but rare, so the finding is Medium.
- **Blocker**: No. It stays in Phase 1 because the fix is trivial. · **Prior**: —.
- **Status (Phase 3, P3-05a)**: **Fixed**. `publish` stores the entry with `revision + 1` (and
  `publishedRevision` and the version row at that revision) in the existing compare-and-set update
  on the old revision, inside the same transaction as the version insert. A save or publish that
  loaded the entry before the publish now fails with 409 instead of overwriting it; of two
  concurrent publishes exactly one succeeds. Unpublish already advanced the revision. The API
  contract is unchanged (the response carries the new `revision`, as after a save). Regression
  tests: `content/src/service/service.test.ts` ("publish concurrency (DB-01)") and PostgreSQL
  `database/src/repositories/content-publish.integration.test.ts` (stale save, concurrent
  publishes, 50 publish/save races). P3-05b (making `revision` required) is not part of this.

#### DB-02 · High · database

- **Location**: `packages/database/src/connection.ts:25-31`; no `.on('error')` anywhere in
  `packages/database` or `apps/server` (V by grep).
- **Finding**: the `pg.Pool` has no `'error'` listener. When an idle pooled connection's backend is
  terminated (PostgreSQL restart, failover, `idle_session_timeout`, PgBouncer, network reset), Node
  raises an unhandled `'error'` event and the process exits.
- **Evidence**: R-PG (`poolerr.mts`: `Emitted 'error' event on BoundPool … 57P01`, process
  crashed) + V.
- **Impact**: every in-flight request is lost on routine database maintenance; crash loops during
  failover.
- **Remediation**: `pool.on('error', …)` that logs; together with OPS-04 timeouts.
- **Blocker**: Yes. · **Prior**: —.
- **Status (2026-12-11)**: **Fixed** in commit `fef4119` (branch `claude/production-hardening-phase1-1797002952`, PR #2).
  - _Fix_: `pool.on('error')` plus a permanent per-client `'error'` listener (pg-pool removes its
    own while a client is checked out); errors are logged and counted, never rethrown; outage
    errors (connection refused/reset, `57P01`–`57P03`, `53300`, class `08`) become
    `503 Service Unavailable` problem responses with `Retry-After`; `/health/ready` returns 503 while
    the database is down; bounded start-up retry with exponential backoff
    (`ORVEN_DATABASE_STARTUP_ATTEMPTS`); shutdown with a forced-exit timeout
    (`ORVEN_SHUTDOWN_TIMEOUT_MS`). See `docs/development/database-reliability.md`.
  - _Regression tests_: `tests/integration/src/database-resilience.test.ts` (7 tests against
    PostgreSQL through a TCP proxy: terminated idle connections, termination inside a transaction,
    three outage/recovery cycles with connection refusal, 15 concurrent requests during an outage,
    shutdown while down, start-up retry success and bounded failure). With the listeners removed,
    the suite fails with unhandled `57P01` errors (verified). `packages/database/src/connection.test.ts`
    (error classification, retry bounds). Compose smoke test: real PostgreSQL container stopped and
    started, readiness 503 then 200 within about 2 s, server restart count 0.
  - _Remaining limitations_: no circuit breaker or per-request retry (requests fail fast with 503
    and clients retry); pool sizing across replicas is documented, not enforced.

#### DB-03 · Medium · gastronomy / database

- **Location**: `gastronomy/src/service.ts:339-373`, `database/src/repositories/gastronomy.ts:248-260`.
- **Finding**: dish updates overwrite the whole row with no concurrency control (last write wins);
  a vanished row throws a plain `Error` (500, not 404).
- **Evidence**: C.
- **Impact**: lost updates, including allergen changes (food-safety relevant).
- **Remediation**: `revision` column with compare-and-set and an `If-Match`-style API, or
  column-level partial updates; map a missing row to `NotFoundError`.
- **Blocker**: No (recommended before GA; part of GAS-02 work). · **Prior**: —.
- **Status (2026-12-11)**: **Fixed for dishes** in PR #4 (with GAS-02), approved by the independent
  reviewer, CI green, squash-merged as `f0da583`. Organizations, brands and locations received the
  same compare-and-set in PR #6 (`4798f17`). Dishes carry a `revision`; every write (update,
  publish, unpublish, restore, delete) is compare-and-set in SQL and answers 409 on a stale
  revision. Clients send the revision they read in `If-Match` (the API returns it as `ETag`). A row
  that vanishes between read and write is a 409 conflict, not a 500. Tests:
  `gastronomy.integration.test.ts` (eight concurrent writers, one wins; racing publications create
  one snapshot; a racing edit is never delivered).

#### DB-04 · Medium · content / accounts / media

- **Location**: (a) `content/src/service/service.ts:415-456`; (b) `accounts/src/service.ts:552-568`;
  (c) `content/src/service/service.ts:1036-1053` (upload: blob then row) and `:1092-1093` (delete:
  row then blob).
- **Finding**: multi-step writes are not transactional: (a) shared-field sync (see CNT-01);
  (b) local account + role assignment (SEC-09); (c) media blob and row. A failed blob delete returns
  500 after the row is gone, and the file stays publicly served.
- **Evidence**: C. Correct counter-examples verified: `completeSetup` (one transaction +
  `pg_advisory_xact_lock`), publish (entry + version in one transaction), owner revoke (`FOR UPDATE`).
- **Impact**: partial state, orphan blobs, misleading errors.
- **Remediation**: unit-of-work / `trx`-accepting repository variants; outbox or reconciliation job
  for blobs.
- **Blocker**: No. · **Prior**: M7 (part), L4 (part).
- **Status (Phase 3 verification at `ef33bd0`)**: **Partially fixed**: (b) fixed (see SEC-09). (a)
  and (c) open; (c) is now at `content/src/service/service.ts:1087-1099` (row deleted before the
  file, no error handling on the file delete).

#### DB-05 · Medium · content / database

- **Location**: `database/src/repositories/content.ts:193-210` (`referencesId`),
  `content/src/service/service.ts:1089-1093`.
- **Finding**: the media-delete reference check is racy (check and delete are separate, unlocked
  statements), incomplete (`content_entry_versions.data` is not searched, so restoring an old version
  later fails with "Referenced media not found") and unindexed (casts every row's JSONB to text with
  `LIKE`; O(organization content size) per delete).
- **Evidence**: C + EXPLAIN (R-PG: `list_idx` on `organization_id` plus `LIKE` filter).
- **Impact**: dangling references silently dropped in delivery; unrestorable versions; slow deletes
  in large organizations.
- **Remediation**: a `content_references` table maintained on save with a composite FK to
  `media_assets` `ON DELETE RESTRICT` (closes the race); also used for dishes/entries (GAS-03, CNT-05).
- **Blocker**: No. · **Prior**: R3 (also PERF-02).

#### DB-06 · Medium · database

- **Location**: `0001_initial.ts:85-86` (dishes → brand RESTRICT). CASCADE from brand/location:
  content entries (`0002:98-101`), role assignments (`0001:104-107`), media assets (`0004:16-19`;
  line reference corrected in Phase 3, the original `0004:227-230` was wrong). Also cascading: locations → brands
  (`0001:61-62`), `content_entry_versions` (`0002:133-134`), `dish_versions` (`0006:44-45`).
- **Finding**: inconsistent `ON DELETE` behaviour. A brand with dishes cannot be deleted; a brand
  without dishes silently loses all content, history and media rows. No code deletes storage blobs
  on cascade, and `/media/*` never consults the database, so orphaned files stay public.
- **Evidence**: R-PG (`t1.sql`, in a rolled-back transaction).
- **Impact**: latent today (no brand/location/organization delete path exists, see GAS-01); becomes
  data loss plus public orphaned files as soon as one is added.
- **Remediation**: scope FKs `RESTRICT`; delete explicitly through the service (which deletes
  blobs); storage reconciliation job.
- **Blocker**: Yes (cond.: as soon as brand/location/organization delete is exposed). · **Prior**: L5.
- **Status (Phase 3 verification at `ef33bd0`)**: **Open, latent**. No delete path exists for
  brands, locations or organizations (routes, services, repositories and CLI checked); ADR 0017
  archives instead.

#### DB-07 · Low · database

- **Location**: `0002_setup_auth_content.ts:103` (only `UNIQUE (organization_id, document_id,
locale)`); `content/src/service/service.ts:603-625`.
- **Finding**: tenant and document invariants are enforced only in the application: locale variants
  may differ in `content_type`/brand/location; owners may be stored with brand/location scope; media
  `content_type` is not restricted to the allowlist and `storage_key` is not bound to
  `media/<organization_id>/`; `published_*` columns can be set without `published_data`; no CHECK on
  `dishes.published_at` vs status, slug format, or version `revision >= 1`.
- **Evidence**: R-PG (all accepted by the database in `t1.sql`).
- **Impact**: no route bypass found; any direct write, import path or future bug can create
  inconsistent rows that the services then trust (shared-field sync lists siblings with an
  unrestricted filter, `service.ts:425-430`).
- **Remediation**: `content_documents` parent table with composite FK; CHECKs
  `role <> 'owner' OR brand_id IS NULL`, `storage_key LIKE 'media/' || organization_id || '/%'`,
  content-type allowlist, `(published_data IS NULL) = (published_revision IS NULL)`.
- **Blocker**: No. · **Prior**: M8 (rated Low here because no reachable bypass exists; also CNT-03).

#### DB-08 · Low · database

- **Location**: `0004_media_scope` down, `0002_setup_auth_content` down.
- **Finding**: rollbacks lose or widen data: 0004 down drops `brand_id`/`location_id` (scoped assets
  become organization-wide, widening `media:read` visibility); 0002 down deletes `manager`
  assignments and drops content and media tables. 0003 down is safe.
- **Evidence**: R-PG (down migrations run with data on a scratch database).
- **Remediation**: document destructive downs; make 0004 down refuse when scoped assets exist.
- **Blocker**: No. · **Prior**: L6.
- **Status (Phase 3 verification at `ef33bd0`)**: **Open, wider**: the down migrations of
  `0006_dish_publication` and `0007_hospitality_lifecycle` also widen visibility on rollback
  (unpublished dish edits become visible, archived brands and locations become active again).

#### DB-09 · Low · database

- **Location**: `database/src/repositories/content.ts:224-256`; migrations 0001–0004 indexes.
- **Finding**: delivery list and single-type `findPublished` use `content_entries_list_idx` with
  residual filters (`IS NOT DISTINCT FROM` cannot use B-tree); no referencing-side index leading with
  `(organization_id, brand_id)` on content/media/role assignments (cascades seq-scan); `created_by`,
  `updated_by`, `published_by` unindexed; session purge uses an OR across two unindexed columns.
  Keyset pagination and cursor validation are correct.
- **Evidence**: R-PG (EXPLAIN).
- **Remediation**: partial index `(organization_id, content_type, locale, brand_id, location_id, id)
WHERE status = 'published'`; FK-side indexes; session expiry index. Measure with the benchmark plan.
- **Blocker**: No. · **Prior**: —.
- **Status (Phase 3 verification at `ef33bd0`)**: **Partially fixed**: `sessions.expires_at` is
  indexed and `findPublished` uses `=` / `IS NULL`; `listPublished` still uses `IS NOT DISTINCT
FROM`. FK-side indexes remain open.

### Media and storage (MED)

#### MED-01 · Medium · api / media

- **Location**: `packages/api/src/app.ts:338-361` (V).
- **Finding**: `GET /media/<organization>/<asset>.<ext>` serves bytes with no authentication, scope,
  draft or database check, with `cache-control: public, max-age=31536000, immutable`. The URL is a
  bearer capability: it leaks through revoked members, preview links, browser history, proxy/CDN logs
  and `Referer`; deletion only removes the origin copy; orphaned blobs (DB-04c, DB-06) stay reachable;
  UUIDv7 carries 74 random bits (not guessable, but leaks upload time). A user with read access to
  brands A and B can reference B's media from a published A entry and delivery exposes it.
- **Evidence**: C + V. Mitigations verified: strict key regex, `nosniff`,
  `content-security-policy: default-src 'none'; sandbox`, 404 on malformed paths.
- **Impact**: acceptable for public website imagery; unacceptable for confidential files.
- **Remediation**: document as a capability-URL model prominently ("do not upload confidential
  files"); implement the private-media design in `DATABASE_AUDIT.md` §Private media (signed URLs,
  separate prefix, version-bump revocation, scope check at publish).
- **Blocker**: Yes (cond.: any confidential use); No for public imagery with the warning documented.
- **Prior**: — (also SEC-12).
- **Status (Phase 3 verification at `ef33bd0`)**: **Open by design**: the capability-URL model and
  "do not upload confidential files" are documented (`docs/development/media-security.md`); the
  private-media design is not implemented.

#### MED-02 · Low · content (media)

- **Location**: `content/src/service/service.ts:1129-1146`.
- **Finding**: AVIF signature check accepts any `ftyp` box (MP4, MOV, HEIC, 3GP pass); WebP accepts
  any `RIFF….WEBP`; JPEG checks a 3-byte prefix; polyglots accepted; PDFs are served inline.
- **Evidence**: R (`sig.mts`).
- **Impact**: arbitrary 10 MiB public file hosting; browser XSS risk low due to fixed content type,
  `nosniff` and sandbox CSP. PDF JavaScript behaviour under sandbox CSP is browser-dependent
  (not tested).
- **Remediation**: check `avif`/`avis` brands; decode and re-encode images (also strips metadata,
  MED-04); `content-disposition: attachment` for PDFs.
- **Blocker**: No. · **Prior**: L8.

#### MED-03 · Low · content (media)

- **Location**: `content/src/service/service.ts:1023-1031` (`^[^/\\\0]+$`); DB CHECK is length only.
- **Finding**: file names accept control characters, CR/LF and bidi overrides, and are returned in
  admin DTOs and public delivery (`included.media.fileName`).
- **Evidence**: R-PG (U+202E and `\n` accepted).
- **Impact**: RTLO spoofing, log/CSV injection; no header injection (no `Content-Disposition`).
- **Remediation**: reject `\p{Cc}`, `\p{Cf}`, bidi controls; NFC-normalize.
- **Blocker**: No. · **Prior**: L9.

#### MED-04 · Low (privacy) · media

- **Finding**: EXIF/GPS metadata is published exactly as uploaded; no re-encoding anywhere.
- **Evidence**: C.
- **Impact**: phone photos can expose location and device data publicly.
- **Remediation**: strip metadata on upload (with MED-02 re-encoding) or document clearly.
- **Blocker**: No. · **Prior**: —.

### Content engine (CNT)

#### CNT-01 · Medium · content

- **Location**: `content/src/service/service.ts:415-456` (sync), `:755-770` (update saves, then
  syncs); admin `apps/admin/src/pages/EntryEditorPage.tsx:242-253`, `:416-425`.
- **Finding**: shared-field sync runs after the primary save commits, one sibling at a time, each
  with its own compare-and-set, outside any transaction; a conflict or validation failure on a
  sibling throws 409 after the primary committed; the admin then tells the user "Your changes were not
  saved", which is false; only the first 100 siblings are synced.
- **Evidence**: R (`probe.mts` step 3: primary at revision 4 with `price=42`, sibling unchanged,
  `ConflictError` thrown).
- **Impact**: locale variants drift; misleading errors; retries fail on stale revision.
- **Remediation**: sync in the same transaction as the primary, or a document-level row/revision
  (`content_documents`) holding shared fields; distinct problem code for partial sync.
- **Blocker**: No (documented; admin cannot create translations yet, ADM-03). · **Prior**: M7
  (also PERF-04).

#### CNT-02 · Low · content

- **Location**: `content/src/service/service.ts:865-900` (`restoreVersion`).
- **Finding**: restoring a version does not sync shared fields; variants stay diverged.
- **Evidence**: R (`probe.mts` step 4).
- **Remediation**: sync on restore, or move shared fields to the document row.
- **Blocker**: No. · **Prior**: —.

#### CNT-03 · Low · content / database

- Merged into DB-07 (document invariants not enforced by the database). · **Prior**: M8.

#### CNT-04 · Medium · content

- **Location**: `content/src/service/service.ts:491-523`, called from create/update/publish/restore
  (`:656`, `:754`, `:792`, `:885`); draft-mode resolvers filter by the editor's read scope
  (`:1183`, `gastronomy/src/content.ts:341-376`).
- **Finding**: every save and publish re-validates every reference, including untouched ones. A
  brand editor who only changes the title of an entry that an owner linked to organization-wide media
  gets `ValidationError "Referenced media not found"`. Hard-deleted dishes/locations block every
  later save and publish of referencing entries.
- **Evidence**: R (`probe.mts` step 5).
- **Impact**: editor-blocking bug for brand/location roles.
- **Remediation**: validate only new or changed references compared with the stored data; unchanged
  ones pass or warn.
- **Blocker**: No (significant UX blocker; fix before onboarding brand roles). · **Prior**: M9.
- **Status (P3-16a)**: Partially resolved. A save or restore checks only references that the
  stored draft does not already contain, and a publish only those that are not live yet; a
  reference counts as known only with the same target, id and allowed content types, and known entry
  references are still held to their field's current content-type rule. A brand
  editor can therefore edit an entry an owner linked to organization-wide media, while every
  reference they add is still checked against their read scope (`service.test.ts`, "unchanged
  references (CNT-04)"; each test fails without the change). Still open: the first publication by a
  scoped publisher checks all its references against the publisher's read scope, and publish does
  not check references in published mode (CNT-05, owner decision on fail versus warn). A media
  reference left dangling by the non-transactional media delete (DB-04, D13) is no longer reported
  by the next save.

#### CNT-05 · Medium · content / gastronomy

- **Location**: `content/src/service/service.ts:792` (publish validates references in draft mode);
  `gastronomy/src/content.ts:342` (delivery drops non-published dishes).
- **Finding**: a page with a `required` dish reference publishes while the dish is a draft; the dish
  is then silently omitted from `included`. Deleting or unpublishing a dish later has the same
  effect, with no reference check (unlike media).
- **Evidence**: C + existing unit test (`service.test.ts`, `pageInput` with `DISH_DRAFT`) shows
  publish succeeds.
- **Impact**: published menu/allergen pages silently incomplete.
- **Remediation**: at publish, fail or warn when a reference would not resolve in published mode;
  reverse-reference check before dish/entry delete or unpublish (DB-05 table).
- **Blocker**: No (product decision; matters for allergen and price pages). · **Prior**: —.

#### CNT-06 · Medium · content

- **Location**: `content/src/service/service.ts:188-264` (`applyFieldFlags`), `:272-284`,
  `:354-407` (`checkFineGrainedAccess`); `content/src/engine/registry.ts:285-302` (nested `access`
  and `localized` accepted at any depth).
- **Finding**: field flags can be bypassed by restructuring data: a new block id resets a read-only
  block field to its default; `details: null` drops a read-only nested value; nested `access` is
  accepted at registration but not enforced (an editor without `content:publish` changed a nested
  field declaring `access: { update: 'content:publish' }`). Arrays/repeatable components and restore
  are not enforced (documented).
- **Evidence**: R (`probe.mts` steps 1–2).
- **Impact**: authorization bypass for any schema that uses nested `access` (no built-in schema does
  today); read-only values resettable.
- **Remediation**: enforce `access` recursively or reject nested `access`/`localized` at seal time;
  treat container removal as a change to its read-only children; stable ids for array items.
- **Interim guard** (Phase 1): reject nested `access` and `localized` at registration (seal time)
  until they are enforced. The silent acceptance is the real bug.
- **Blocker**: No today; Yes (cond.: before any schema with nested `access` ships). · **Prior**: L11.

#### CNT-07 · Medium · content

- **Location**: `content/src/engine/registry.ts:932-957` (`migrateForDelivery`, top-level blocks
  only), `:570-573` ("Unknown field"), `:708`, `:789`; `rich-text.ts:17` (`SAFE_URL_PATTERN`).
- **Finding**: stored JSON is never migrated; `schemaVersion` is recorded only; a removed/renamed
  top-level field breaks the next save while delivery serves the stale shape; a throwing block
  migration becomes a 500 for the whole page; tightened validators make old values unsaveable
  (stored link with a space blocks an unrelated title-only save).
- **Evidence**: R (`probe.mts` step 6).
- **Impact**: schema evolution is unsafe; latent today (no released data).
- **Remediation**: content-type migrations keyed by `schemaVersion`, a migration CLI that rewrites
  `data`/`published_data`, validate only changed paths or accept untouched legacy values, isolate
  per-block migration errors.
- **Blocker**: No for 0.x; Yes (cond.: before tenant-evolving or admin-defined schemas). · **Prior**: R5.

#### CNT-08 · Low · content

- **Location**: `0002:133-134` (versions `ON DELETE CASCADE`), `service.ts:849-856`.
- **Finding**: deleting an entry hard-deletes it and its whole version history; no reference check
  for entries that link to it.
- **Remediation**: soft delete/archive plus reference check. **Blocker**: No. · **Prior**: —.
- **Status (P3-06, decision D7)**: Partially resolved. Deleting an entry that the draft or published
  data of another entry references fails with 409 (no cascade), atomically against concurrent
  saves (same locking as GAS-03; references from the entry itself are ignored). Still open: an
  unreferenced entry is hard-deleted with its version history (no soft delete or archive; CNT-09).

#### CNT-09 · Low · content

- **Finding**: `archived` status is unreachable for entries (no use case); branches at `service.ts:432`,
  `:724`, `:779`, `:874` are dead code. Roadmap acknowledges it.
- **Remediation**: implement archive/restore or remove the state. **Blocker**: No. · **Prior**: —.

#### CNT-10 · Low · content / api

- **Location**: `content/src/service/service.ts:781`.
- **Finding**: `revision` is optional on publish, so a client can publish whatever the draft
  currently is, bypassing the stale-draft check. The admin always sends it.
- **Evidence**: R (`probe.mts` step 9).
- **Remediation**: require it on the API. **Blocker**: No. · **Prior**: L12 (part).
- **Status (D12 stage 1)**: Partially resolved. Publishing without a revision (content body
  `revision`, dish `If-Match`) still works but is deprecated: the response carries a `Deprecation`
  header (RFC 9745) and the server logs one warning per organization and kind; the SDK requires the
  revision; the admin already sends it. A stale revision is refused (content 409, dish 412),
  including under concurrent publishes (API and real-server tests). Stage 2 (content 400, dish
  428 when missing) follows after the migration window (`PHASE3_CONTINUATION.md` section 12).

#### CNT-11 · Informational · content

- **Finding**: delete and unpublish permissions are coherent: unpublish clears `publishedData`, then
  delete needs only `content:delete`; delete-while-published needs `content:publish`. Only the admin
  gating diverges (ADM-04).
- **Evidence**: R (`probe.mts` 8a/8b). **Blocker**: No. · **Prior**: R6 (resolved as "by design").

#### CNT-12 · Informational · content

- `resolveLocalized` (`localization.ts:21-31`) uses `in` (prototype keys; unreachable for validated
  locales, unused in the repo; use `Object.hasOwn`); values of inactive conditional fields are kept
  and delivered (`registry.ts:579`); text `pattern` is an arbitrary regex (`fields.ts:96`, ReDoS once
  schemas are admin-defined); the preview-token route ignores the content type's `preview: false`
  (`api/routes/content.ts:427-439`). **Blocker**: No. · **Prior**: L12 (part).

### Gastronomy domain (GAS)

#### GAS-01 · High · gastronomy / api / admin

- **Location**: `gastronomy/src/ports.ts:22-47` (create/find/list only for organizations, brands,
  locations), `gastronomy/src/service.ts:166-284`, `api/src/routes/locations.ts`,
  `routes/organizations.ts` (no PATCH/DELETE), `apps/admin/src/pages/LocationsPage.tsx:104-128` (no
  opening-hours input); `permissions/src/rbac.ts:58-86` grants unused `brand:update`,
  `location:update`, `menu:write`; `docs/roadmap.md:17`, `:37`.
- **Finding**: brands, locations and organizations cannot be updated or deleted through any service,
  route or UI. Admin-created locations always deliver `openingHours: []`. The roadmap calls the area
  "Fully implemented" and refers to deleting brands/locations, for which no operation exists.
- **Evidence**: C + V (ports grep).
- **Impact**: a restaurant cannot correct an address, time zone or opening hours after creation; the
  `opening-hours` block is empty for admin-created locations.
- **Remediation**: update/delete use cases, routes and admin forms (delete together with DB-06);
  correct the roadmap status.
- **Classification note** (from the independent review): this is a scope gap plus a documentation
  overclaim, not a coding defect. It is linked to DOC-01, so the roadmap status gets corrected even if
  the feature work slips.
- **Blocker**: Yes (for a hospitality production release). · **Prior**: —.
- **Status (2026-12-11)**: **Fixed** in PR #6 (branch `claude/gas-01-hospitality-lifecycle`, ADR
  0017), approved by the independent reviewer, CI green, squash-merged as `4798f17`.
  - _Fix_: update use cases, routes, SDK methods and admin forms for organizations (name, locale,
    currency; `organization:update`), brands (`brand:update` at the brand) and locations (name,
    slug, time zone, address, opening hours; `location:update` at the location), all
    compare-and-set on a new `revision` (`If-Match`, `ETag`, `412`/`409`). Admin opening-hours
    editor. Brands and locations are **archived and restored instead of deleted** (migration
    `0007_hospitality_lifecycle`): archived records are read-only and take no new locations,
    dishes, content entries or media; a brand with active locations cannot be archived, enforced
    with row locks so concurrent writes cannot break it. Nothing is deleted, so DB-06 stays latent.
  - _Product decisions to confirm_ (ADR 0017): archive keeps published content delivered; location
    edits are public immediately and editors hold `location:update`; organizations are not
    archived or deleted.
  - _Roadmap_: the "Fully implemented" row is split and states the scope; the reference to
    deleting brands and locations is corrected (DOC-01, GAS-01 part).
  - _Tests_: `gastronomy/src/hospitality-lifecycle.test.ts` (authorization matrices, 404 across
    organizations, 412/409, archive rules, scope write guard),
    `database/src/repositories/hospitality-lifecycle.integration.test.ts` (compare-and-set, tenant
    boundaries, archive filters, both lock orders and a concurrent archive/create race),
    `database/src/migrations.integration.test.ts` (0007 up and down with data),
    `api/src/api.test.ts` (PATCH/archive/restore over HTTP, ETags, OpenAPI),
    `tests/integration/src/tenancy.test.ts` (GAS-01 over HTTP + PostgreSQL), and E2E Scenario E
    (opening hours, refused and successful brand archive, restore, organization rename).

#### GAS-02 · High · gastronomy / permissions

- **Location**: `gastronomy/src/service.ts:287-374`, `gastronomy/src/dish.ts:42`, `:63` (status
  accepted on create/update), `permissions/src/rbac.ts:47-50` (editor documented "no publishing"),
  `:77-79` (editor has `dish:create/update/delete`); no `dish:publish` permission exists.
- **Finding**: dishes have no publication permission, snapshot or concurrency control. Any role with
  `dish:update` (including `editor`) can set `status: 'published'`. Edits to a published dish (price,
  allergens) go live immediately on every published page that references it.
- **Evidence**: C + V.
- **Impact**: allergen information (EU 1169/2011-relevant) can be changed live without review by a
  role documented as unable to publish; combined with DB-03 changes can also be lost.
- **Remediation**: a `dish:publish` permission (or reuse `content:publish`), compare-and-set
  revision, and an owner decision on draft/published snapshots for dishes.
- **Interim guard** (Phase 1, does not wait for decision D2): require `content:publish`, or a new
  `dish:publish` permission, whenever a dish's status is set to `published` or a published dish is
  changed. An editor then cannot change live allergen or price data.
- **Blocker**: Yes, unless the owner explicitly accepts the risk. · **Prior**: —.
- **Status (2026-12-11)**: **Fixed** in PR #4 (branch `claude/gas-02-dish-publication`), the full
  model of ADR 0015 rather than the interim guard; approved by the independent reviewer, CI green,
  squash-merged as `f0da583`.
  - _Fix_: new permission `dish:publish` (owner, admin, manager; not editor or viewer). The dish
    row is the working copy; publishing writes an immutable snapshot (`dish_versions`, migration
    `0006_dish_publication`) in the same transaction, and delivery reads only the latest snapshot
    of a published dish. `dish:update` edits the working copy only; any status change (the
    deprecated `status` field, `POST …/publish`, `…/unpublish`, `…/versions/{n}/restore`) and
    deleting a dish that has been published require `dish:publish`, at the working copy's scope
    and at the delivered snapshot's scope. States are `draft`, `published`, `unpublished`.
  - _Regression tests_: `packages/gastronomy/src/dish-publication.test.ts` (reproductions: an
    editor publishing through `status`, creating a published dish, changing delivered allergens,
    unpublishing, restoring and deleting; organization, brand and location scopes; cross-
    organization 404s; snapshot immutability); `packages/api/src/api.test.ts` (`dish publication
over HTTP`); `tests/integration/src/tenancy.test.ts` (`GAS-02: …`, real server and PostgreSQL:
    an editor's allergen change is not delivered until a manager publishes);
    `packages/database/src/repositories/gastronomy.integration.test.ts` and the `0006` upgrade test
    in `migrations.integration.test.ts`.
  - _Not covered_: deleting a dish still removes it from pages that reference it (GAS-03); the
    admin does not yet hide publish actions from roles without `dish:publish` (ADM-04; the server
    refuses them).

#### GAS-03 · Medium · gastronomy

- **Location**: `gastronomy/src/service.ts:376-382`.
- **Finding**: dish deletion is a hard delete with no reference check; content references are plain
  JSON ids without FKs. Pages silently drop the dish and drafts become unsaveable (CNT-04).
- **Remediation**: reference check via the DB-05 table. **Blocker**: No. · **Prior**: —.
  (Phase 3 note: the "DB-05 table" does not exist yet; the available primitive is
  `entries.referencesId`, already used by media delete.)
- **Status (Phase 3 verification at `ef33bd0`)**: **Open**. Location now
  `gastronomy/src/service.ts:905-925`. Editors can delete never-published draft dishes that drafts
  reference; users with `dish:publish` can delete published dishes used on live pages.
- **Status (P3-06, decision D7)**: Resolved. Deleting a dish that the draft or published data of
  any content entry references fails with 409 and deletes nothing (no cascade). The PostgreSQL
  repository locks the dish (`FOR UPDATE`) before looking for references, and every content write
  locks the dishes it references (`FOR KEY SHARE`) and fails with 409 if one is gone, so a reference
  added concurrently is never lost. Verified by `referenced-delete.integration.test.ts` (held-lock
  interleavings both ways, 25-round save/delete races; removing any one of the three locks fails at
  least one test, as the independent review re-checked), the content service test that every write
  path (create, save, publish, restore, shared-field sync) passes its references to the repository
  (dropping them at any of the five call sites fails it), the API test and the real-server
  `tenancy.test.ts` (409 until the page is deleted). Not covered: stored
  versions of entries are not searched (restoring such a version fails validation instead), and
  unpublishing a referenced dish still drops it from delivery (CNT-05, P3-16).

#### GAS-04 · Medium · gastronomy

- **Location**: `gastronomy/src/{dish,brand,location}.ts`; resolvers ignore `locale`
  (`gastronomy/src/content.ts:339-377`); `gastronomy/src/menu.ts:1-8` ("Prepared", refers to a
  non-existent persistence in `@orven/storage` at :6).
- **Finding**: domain text (names, descriptions) is not localized, so a `de` page delivers English
  dish names. Menus, categories, ingredients, availability and multi-price exist only as unpersisted
  Zod schemas.
- **Remediation**: design localized domain text (translation table per entity or localized schema)
  before menus; persist menus relationally.
- **Blocker**: Yes (cond.: multilingual sites); otherwise product decision. · **Prior**: —.

#### GAS-05 · Low · gastronomy / admin

- **Location**: `apps/admin/src/lib/format.ts:4-16` (`*100`/`/100`), `0001_initial.ts:78-79`.
- **Finding**: money assumes two minor units (wrong for JPY, BHD, KWD); dish currency not tied to the
  organization default; no per-location prices or tax; DB checks currency length only.
- **Remediation**: ISO 4217 minor-unit exponents. **Blocker**: No. · **Prior**: —.

#### GAS-06 · Low · gastronomy / database

- **Finding**: dish slugs unique per organization, not brand (`0001:86`); `allergens text[]` without
  DB CHECK; empty allergen list conflates "none declared" and "unknown" (admin shows "None declared");
  no "may contain traces"; overlapping opening periods accepted (`opening-hours.ts:18-30`); no
  holiday/special hours. The EU-14 list itself is correct.
- **Remediation**: model decisions listed in `CONTENT_ENGINE_AUDIT.md`. **Blocker**: No. · **Prior**: —.
- **Status (Phase 3 verification at `ef33bd0`)**: **Open, more reachable**: the opening-hours editor
  added in PR #6 accepts overlapping periods.

#### GAS-07 · Informational · gastronomy

- Opening hours are not duplicated: `opening-hours`/`location-info` blocks store only a location
  reference plus a note (`gastronomy/src/content.ts:133-170`). `showPrices`/`showAllergens` are
  presentation hints; prices and allergens are always in `included`. No action.

### Admin UI (ADM)

#### ADM-01 · High · admin / api / sdk

- **Location**: `apps/admin/src/lib/organization.tsx:39-46` (uses `access.permissions` only),
  `packages/sdk/src/client.ts:244` (no scope headers), `api/src/routes/members.ts:110-121` (returns
  `tenant.permissions`), `permissions/src/tenant-context.ts:163` (`permissionsAt(scoped, scope)` at the
  resolved, i.e. organization, scope); consumers `components/Shell.tsx:107-110`,
  `components/Guards.tsx`, `pages/EntryEditorPage.tsx:210-211`, `components/content/{DynamicZoneEditor,FieldEditor}.tsx`.
- **Finding**: the admin evaluates permissions at organization scope. A brand-scoped manager receives
  `permissions: []` although `can('content:update', brandScope)` is true; navigation is hidden,
  Content and Media show "No access", the editor is read-only. `/access` does return `grants`, but
  the admin ignores them.
- **Evidence**: R (`access.mts`) + V.
- **Impact**: brand and location roles (a headline feature) cannot use the admin; mixed-role users
  are under-granted. Server-side enforcement is unaffected (no security impact).
- **Remediation**: evaluate `can(permission, scopeOfResource)` on the client from `grants` (share the
  `can` logic via the SDK), or make `/access` return per-scope permissions.
- **Blocker**: Yes. · **Prior**: —.
- **Status (2026-12-11)**: **Fixed** in PR #5 (branch `claude/adm-01-scoped-admin`), approved by
  the independent reviewer, CI green, squash-merged as `7dfe315`.
  - _Fix_: the server computes per-scope permissions (`describeAccessByScope` in
    `@orven/permissions`, from `tenant.permissionsAt`). `/access` returns them as `scopes` and
    `permissionsAnywhere`. The admin (`apps/admin/src/lib/access.ts`, `canAt`) shows navigation
    by `permissionsAnywhere` and checks each action at the resource's scope; it has no role logic
    of its own. No permission is widened to the organization.
  - _Found while fixing_: `members.list` required organization-wide `organization:read`, so a
    brand manager holding `member:manage` for its brand got `403` on the Members page. It now
    returns the assignments inside scopes the caller manages (organization-wide readers still see
    all; no `member:manage` anywhere stays `403`).
  - _Tests_: `permissions/src/tenant-context.test.ts` (per-scope description, no other brands, no
    organization widening, agreement with `can`), `apps/admin/src/lib/access.test.ts`,
    `api/src/api.test.ts` (scoped `/access`, 403 in another brand, 404 for another organization),
    `accounts/src/service.test.ts` (scoped member list), `tests/integration/src/tenancy.test.ts`
    (ADM-01 over HTTP + PostgreSQL), and E2E Scenario D: a brand manager added through Members signs
    in, sees Content, Media and Members, sees only its brand's members, is offered only brand and
    location levels and only its brand, and creates, edits and publishes a brand page.

#### ADM-02 · Medium · admin

- **Location**: `apps/admin/src/lib/session.tsx:69-80`, `App.tsx:55-79`.
- **Finding**: any 401 flips the auth gate to signed-out and unmounts the editor; unsaved work is
  discarded (`beforeunload` does not cover in-app state changes).
- **Remediation**: re-authentication dialog that preserves the draft. **Blocker**: No. · **Prior**: —.

#### ADM-03 · Medium · admin

- **Finding**: core workflows missing: no translation creation (`ContentPage.tsx:86-96` has no
  `documentId`), no dish editing beyond status toggle/delete (`DishesPage.tsx:189-212`), no
  brand/location editing or opening hours, `entry` relationships without `contentTypes` offer no
  options (`content-data.ts:61-75`); no pagination anywhere (200-item cap) and `MediaPicker` labels
  selected assets beyond the first 200 as "Missing".
- **Remediation**: product scope plus fixing the 200-cap correctness bug. **Blocker**: No (the
  200-cap is a correctness bug to fix before larger tenants). · **Prior**: —.
- **Status (Phase 3 verification at `ef33bd0`)**: **Partially fixed**: brand and location editing
  and the opening-hours editor shipped in PR #6 (`4798f17`). Translation creation, dish editing and
  pagination remain open.

#### ADM-04 · Low · admin

- Dish Publish/Delete always enabled, even for viewers (`DishesPage.tsx:189-212`); "Delete entry"
  checks only `content:delete` while the server also needs `content:publish` for published entries
  (`EntryEditorPage.tsx:595-600`). Server rejects both; UX only. **Blocker**: No.
- **Status (Phase 3 verification at `ef33bd0`)**: **Open, wider than recorded**: PR #6 added brand,
  location and organization edit and archive forms that are shown regardless of permissions; the
  dish create form and the Dishes navigation item are also ungated. The server rejects every one of
  these actions.
- **Status (Phase 3, P3-07)**: **Fixed** (UI only; server enforcement unchanged). Every action on
  the Dishes, Locations and Organizations pages is gated with `canAt(permission, scope)` at the
  record's brand or location (`apps/admin/src/lib/hospitality-permissions.ts`): dish publish and
  unpublish need `dish:publish`, deleting a published dish also needs it, create forms list only
  permitted targets, brand and location dialogs become read-only without `brand:update` /
  `location:update`, archive needs the create permission one level up, the organization settings
  form needs `organization:update`, and the Locations and Dishes navigation items need
  `location:read` / `dish:read`. "Delete entry" also needs `content:publish` for a published entry.
  Tests: `hospitality-permissions.test.ts` (per role), E2E Scenario D (brand manager) and F
  (organization-wide editor), and HTTP checks that the server still answers 403 for the hidden
  actions (`tests/integration/src/tenancy.test.ts`). The New organization card stays visible with a
  note: `platform:create-organization` is not exposed in `/access`.
- **Status (Phase 3, P3-07 follow-up)**: **Resolved** for dishes. The residual gap (a published dish
  moved to another brand: the admin checked only the working brand, so it offered publish,
  unpublish and delete to a manager of the new brand, and the server answered 403) is closed by
  server-computed capabilities. Every dish response and list item now carries `capabilities`
  (`update`, `publish`, `unpublish`, `delete`, `restoreVersion`), computed by
  `GastronomyService.dishes.capabilities` with the same scope function (`publicationScopesFor`)
  as enforcement and one batched snapshot-brand query per page. The admin uses them instead of
  re-deriving rules. Responses are `Cache-Control: private, no-cache`. Tests: an agreement matrix
  (5 dish states × 7 roles × 5 actions) that compares each capability with the server's actual
  decision (`dish-publication.test.ts`), API tests, a PostgreSQL repository test and a real-server
  brand-change test (`tenancy.test.ts`). Brands, locations and organizations still use the
  client-side rules, which have no hidden server state.
  Known residual (independent review of PR #16, Low): for a published dish whose working copy was
  moved to another brand, the server also requires `dish:publish` at the published snapshot's brand
  (`publicationScopes`, ADR 0015), which the dish DTO does not expose. A user with `dish:publish`
  only at the new brand is offered publish, unpublish and delete, and the server answers 403. The
  proposed API change is in `PHASE3_CONTINUATION.md` section 6.

#### ADM-05 · Low · admin

- If the access request fails, the UI shows "Checking access…" forever (`organization.tsx:43` drops
  the error). **Blocker**: No.
- **Status (Phase 3, P3-07)**: **Fixed**. The organization context exposes the access error and a
  retry; pages behind `RequirePermission` show "Could not check your access" with a Retry button
  (E2E Scenario F simulates a 503 on `/access`).

#### ADM-06 · Low · admin

- The upload hint advertises SVG (`MediaPicker.tsx:89`), which the server rejects (`MEDIA_LIMITS`,
  `content/src/service/service.ts:115-122`). **Blocker**: No.
- **Status (Phase 3, P3-07)**: **Fixed**. The hint and the file input's `accept` list match
  `MEDIA_LIMITS` (no SVG, 10 MB). They are kept in sync by hand: the server does not publish the
  list, and adding an endpoint for it was out of scope.

#### ADM-07 · Low · admin

- Rich-text editor has no mark/link controls and editing a paragraph's text drops existing marks and
  links (`RichTextEditor.tsx:17-21`). **Blocker**: No.

#### ADM-08 · Low · admin

- Choosing "brand" without picking a brand creates an organization-level entry
  (`ContentPage.tsx:93`); the form edits unmigrated old-version block data against the new schema
  (`DynamicZoneEditor.tsx:263-276`); removing a component in the UI resets read-only children
  (CNT-06). **Blocker**: No.

#### ADM-09 · Informational · admin

- Positive: labelled inputs, `fieldset`/`legend`, `role=alert/status`, roving tabindex tabs, native
  `<dialog>`, `aria-live` block moves, button alternatives for drag actions, skip link, problem+json
  issue paths mapped to fields. No action.

### Architecture, API, SDK, plugins (ARC)

#### ARC-01 · Low · build system (originally Medium)

- **Location**: `turbo.json:12-21` (`typecheck`, `lint`, `test` have no `dependsOn`) (V).
- **Finding**: packages consume each other's `src/` through the `@orven/source` condition, but Turbo's
  task hash for these tasks covers only the package's own files. A change in `@orven/content/src` does
  not invalidate cached `@orven/api` typecheck/test/lint results.
- **Evidence**: R (`turbo --dry=json` hashes of `@orven/api#typecheck/test/lint` identical before and
  after editing `packages/content/src/index.ts` in a copy). A stale pass was not demonstrated end to
  end. CI does not persist a Turbo cache, so CI is unaffected.
- **Impact**: local `pnpm check` can replay a cached pass after a dependency broke a consumer;
  undermines "never claim a test passed without running it".
- **Remediation**: a `transit` task (`"dependsOn": ["^transit"]`) and `dependsOn: ["transit"]` on
  typecheck/lint/test; fix before enabling remote caching.
- **Blocker**: No. · **Prior**: —.

#### ARC-02 · Medium · plugins / server

- **Location**: `apps/server/src/main.ts:9` (no `plugins`/`pluginConfig`), `config.ts` (no plugin
  setting), `Dockerfile:106`; `docs/guides/plugin-development.md:85` (imports private
  `@orven/server`); `api/src/app.ts:45` (`API_VERSION = '0.1.0'` used as `ORVEN_VERSION`) vs packages at
  `0.0.1`, `plugins/src/manifest.ts:53` hint `"^0.0.1"`, `plugins.test.ts:47`.
- **Finding**: the shipped server/image cannot load plugins; the only path is a custom entry point
  (fork). A plugin written to the manifest's own hint (`orven: '^0.0.1'`) is rejected by the real
  server (0.1.0).
- **Evidence**: C + V.
- **Impact**: the plugin system is unusable in the distributed artifact; inconsistent versioning.
- **Remediation**: an operator-controlled plugin list (e.g. `ORVEN_PLUGINS` resolved from mounted
  modules plus a config file) or a published runtime entry API; single version source; fix hint and
  tests; or label plugins _Prepared_.
- **Blocker**: Yes (cond.: if plugins are advertised as a 0.x feature). · **Prior**: M12.

#### ARC-03 · Low · plugins

- **Location**: `packages/plugins/src/plugin.ts:91`, `:135-138`, `:156-173`;
  `apps/server/src/application.ts:138-145`, `:241`; `core/src/runtime.ts:110-120`.
- **Finding**: duplicates detected by `name` only while config is keyed by `id` (two plugins with the
  same id share config; R); unknown `pluginConfig` keys ignored (R); plugin `content.register` runs
  before version/capability/dependency/config checks; no subscription cleanup on failed start; no
  lifecycle timeouts.
- **Remediation**: single manifest validation pass before any plugin code runs; host-tracked
  subscriptions; timeouts. **Blocker**: No. · **Prior**: L16.

#### ARC-04 · Low · core / plugins

- **Location**: `core/src/events.ts:48-61`; `gastronomy/src/service.ts:182`, `:215`, `:261`, `:311`,
  `:372`, `:381`.
- **Finding**: events are awaited sequentially inside the request; payloads are the same object the
  API serializes (a subscriber can mutate the response); a plugin with `events:emit` can emit core
  event types with arbitrary payloads (R); events are not persisted; the content service emits no
  events; setup emits no `organization.created`.
- **Impact**: weak foundation for POS/delivery integrations (ADR 0008's stated purpose); slow handlers
  add latency.
- **Remediation**: freeze/clone payloads; namespace plugin emits; dispatch after response or via a
  transactional outbox; content lifecycle events. **Blocker**: No. · **Prior**: — (also PERF-06).

#### ARC-05 · Low · plugins / content

- **Location**: `content/src/engine/registry.ts:60-78`, `:176-181`, `:764`; `fields.ts:33-47`.
- **Finding**: plugin content contributions have no namespace (a future core block with the same name
  breaks startup on upgrade); field-type functions run in the request validation path; a plugin can
  set `source: 'core'`; behaviour of stored content after a plugin is removed is undefined ("Unknown
  block type"; not verified end to end).
- **Remediation**: host-enforced `<pluginId>.` prefixes and `source`; document uninstall behaviour.
- **Blocker**: No. · **Prior**: —.

#### ARC-06 · Medium · architecture (accounts ↔ gastronomy)

- **Location**: `accounts/src/service.ts:27-36`, `:239-293`; `database/src/repositories/accounts.ts:114-128`
  vs `repositories/gastronomy.ts:77`, `:115`, `:153`; `api/src/app.ts:301`; `gastronomy/src/common.ts:69-83`.
- **Finding**: accounts imports gastronomy schemas and re-implements organization/brand/location
  construction; setup inserts these rows directly, duplicating the gastronomy repository, and emits no
  events. Root cause: the tenant root (`organizations`, `tenancy.resolve`, paging primitives) lives
  inside the hospitality vertical. ADR 0013 records the edge as follow-up.
- **Impact**: invariants must change in three places; plugins miss the first tenant's creation
  events.
- **Remediation**: extract a small `tenancy`/`organizations` module below accounts and gastronomy, or
  the `OrganizationProvisioner` port proposed in ADR 0013.
- **Blocker**: No (do before menus). · **Prior**: ADR 0013 note.

#### ARC-07 · Medium · api / sdk

- **Location**: `api/src/openapi.ts:11` (claims a contract snapshot test), `api/src/api.test.ts:137-140`;
  `routes/content.ts:17`, `:31`, `:84`, `:195`; `sdk/src/types.ts:8-11`, `sdk/src/client.ts:205`,
  `sdk/src/index.ts:16-28`.
- **Finding**: no committed OpenAPI baseline (the only test compares the document with itself at
  runtime); content payloads are `z.record(z.string(), z.unknown())`; SDK types are hand-written,
  cast with `as T`, and re-export domain types; paths mix `/v1`, `/delivery/v1` and unversioned
  `/preview`, `/media/*`, `/health`.
- **Impact**: breaking changes cannot be detected; external developers get no typed delivery contract.
- **Remediation**: commit `openapi.json` and diff in CI; generate or test SDK types against it; one
  versioning policy before 1.0; optional typed delivery codegen.
- **Blocker**: Yes (cond.: before claiming a stable public API); No for 0.x. · **Prior**: —.
- **Status (P3-14)**: **Partly remediated** (`f550fd5`, independently reviewed). The generated document is
  committed as `packages/api/openapi.json` and `src/openapi.snapshot.test.ts` (part of `pnpm test`
  and CI) fails on any difference, so contract changes appear in pull request diffs. Still open:
  SDK types are hand-written and not tested against the document, content payloads stay untyped,
  and there is no single path-versioning policy.

#### ARC-08 · Medium · api

- **Location**: `api/src/security.ts:14-60`, `api/src/app.ts:148-149`; `routes/public.ts:60`, `:85`.
- **Finding**: rate limiting is in-process (per replica, reset on restart) and applied only to login,
  setup and password change; public delivery, `/preview`, `/media/*`, uploads and the authenticated
  API are unlimited; delivery has no optional per-organization key.
- **Impact**: limits multiply with replicas; unauthenticated endpoints (see PERF-01) can be abused.
- **Remediation**: pluggable limiter port (memory, PostgreSQL or Redis) on all routes with
  per-organization quotas; optional delivery keys; document required edge/proxy limits.
- **Blocker**: No for self-hosted 0.x (document proxy limits); Yes (cond.: cloud). · **Prior**: — (also OPS-11).

#### ARC-09 · Low · api / database

- **Location**: `api/src/app.ts:254`, `database/src/repositories/identity.ts:15-37`.
- **Finding**: every bearer-authenticated request runs `INSERT … ON CONFLICT DO UPDATE` on `users`.
- **Impact**: GETs write; WAL and row-lock contention; no read replicas.
- **Remediation**: read first; upsert only on change or after a threshold. **Blocker**: No.

#### ARC-10 · Low · packages

- `export *` from `gastronomy`, `core`, `content`, `plugins` exposes helpers and "Prepared" schemas
  (`gastronomy/src/menu.ts`) as public API. Remediation: explicit exports for externally consumed
  packages. **Blocker**: No.

#### ARC-11 · Informational · docs (ADR process)

- ADR 0008 received an in-place "Update (Phase 2)" section (original text unchanged, status
  "Accepted"), while ADR 0003 was amended via the superseding ADR 0013. Move the Phase 2 plugin
  decisions to a new ADR amending 0008. **Prior**: L17.

### Production readiness, performance, documentation (OPS, PERF, DOC)

#### OPS-01 · High · deployment / supply chain

- **Location**: `templates/self-hosted/docker-compose.yml:15` (`image: ${ORVEN_IMAGE:-orvencms/server:latest}`),
  `templates/self-hosted/README.md:5-8` (quick start runs `up -d` before the build step at :26), `:42`
  (`docker compose pull && docker compose up -d # upgrade`), `docs/guides/docker-deployment.md:142`,
  `orven.env.example:62`; no `pull_policy` (V).
- **Finding**: the project publishes no image and has no release workflow; the `orvencms` Docker Hub
  namespace returned 404 for both the repository and user endpoints. That is not conclusive for
  private or organization namespaces, so the accurate statement is that the name is **not owned by this
  project**; whether anyone else owns it is unknown. Compose's default pull behaviour and the documented upgrade pull
  `orvencms/server:latest` from Docker Hub. Whoever owns or registers the namespace controls the image that
  runs `migrate` with full `DATABASE_URL` access and receives every secret in `orven.env`.
- **Evidence**: C + V + Docker Hub API responses.
- **Impact**: supply-chain compromise of self-hosted installs following the docs.
- **Remediation**: default to a non-pullable local tag or enable `build:`; `pull_policy: never`/`build`;
  build first in the quick start; replace "`docker compose pull`" with rebuild instructions until a
  signed, digest-pinned image exists in a registry the project controls; register the namespace
  defensively.
- **Blocker**: Yes. · **Prior**: M11 (severity raised).
- **Status (2026-12-11)**: **Fixed in templates, Dockerfile, CI and docs** in commit `d3bcf45`
  (branch `claude/production-hardening-phase1-1797002952`, PR #2); the last stale reference was fixed
  in `163cc02` on the same branch, both included in the PR #2 squash `941c376`.
  - _Fix_: the template builds the image from the checkout (`image: ${ORVEN_IMAGE:-orven-server:local}`,
    `build:`, `pull_policy: build`), so nothing is pulled for the server; docs describe build,
    upgrade (`git pull` + `docker compose build`) and rollback without a registry; node and postgres
    pinned by tag and sha256 digest in the Dockerfile, templates, dev compose and the CI service
    containers (GitHub Actions are still pinned by tag only: OPS-03 stays open); the
    unverifiable `minio/minio:latest` dev service was removed; no registry ownership is claimed
    (ADR 0016).
  - _Regression check_: `scripts/check-image-references.mjs` with `scripts/check-image-references.test.mjs`
    (`pnpm check:images`, part of `pnpm check` and the CI quality job) fails on the unowned namespace,
    unpinned images, `latest` and `${VAR:-default}` fallbacks. Production build with the pinned base
    image and compose smoke test (build, migrate, health, readiness, setup 201/409, platform grants,
    database outage, persistence across `down`/`up`, `down -v`) passed on 2026-12-11; image runs as
    `node` (uid 1000), `docker history` shows no secrets.
  - _Remaining limitations_: the `orvencms` namespace is not registered (owner action). The CI
    Docker job (WP-5.1) is not yet implemented. (The earlier note about a stale image reference in
    the self-hosted template's environment example is obsolete: `163cc02` changed it, and
    `pnpm check:images` passes on `main`.)

#### OPS-02 · Medium · CI / deployment

- **Location**: `.github/workflows/ci.yml` (jobs `quality`, `integration`, `e2e` only);
  `docs/development/docker-validation-report.md:66` (only migrations 0001–0002 applied; 0003 and 0004
  exist); `docs/roadmap.md:29`.
- **Finding**: CI never builds the image or runs the compose stack; the "validated" image predates the
  current schema; cold build without the CA secret and arm64 never verified.
- **Remediation**: CI job: `docker buildx build`, `docker compose config`, `up --wait` with generated
  secrets, `/health/ready`, setup smoke, `down -v`, image scan, multi-arch build.
- **Blocker**: **Owner decision** (recommended: Yes). The owner earlier accepted "Docker is not
  built in CI" as a known limitation. Making it a blocker overrides that acceptance, so it is
  recorded as decision D6 in Phase 0, not upgraded silently. · **Prior**: — (also DOC-03).
- **Status (Phase 3, P3-03b, decisions D3/D4/D15)**: **Partially resolved**. The `Docker` workflow
  (`.github/workflows/docker.yml`) builds the image with BuildKit from digest-pinned mirror images,
  runs the compose stack with generated secrets (`infrastructure/docker/smoke-test.mjs`: compose
  config, migrations twice, hardening, readiness, setup, login, organization, media upload, database
  outage and restart, persistence, clean stop, no secrets in logs), attaches an SPDX SBOM and SLSA
  provenance, scans the image with Trivy (fails on fixable High/Critical; exceptions in
  `infrastructure/docker/image-exceptions.json` must expire) and keeps the evidence for 30 days.
  Still open: the job becomes a required check only when the owner applies the ruleset (D1 runbook);
  no release workflow exists yet to block; arm64 is not built.

#### OPS-03 · Medium · CI supply chain

- **Location**: `ci.yml:24-26`, `:56-58`, `:82-84`, `:92` (tag-pinned actions); `.github/` contains only
  `workflows/ci.yml`. Good: `permissions: contents: read` (`ci.yml:8-9`), concurrency settings.
- **Finding**: no SHA pinning, Dependabot/Renovate, CodeQL, `pnpm audit` gate, SBOM, coverage,
  `CODEOWNERS` or release automation. Branch protection was not checked via the GitHub API.
- **Remediation**: SHA-pin actions with Dependabot; CodeQL; audit gate at `high`; required checks and
  review on `main`; coverage thresholds.
- **Blocker**: Public. · **Prior**: —.
- **Status (Phase 3, P3-02)**: **Partially fixed**. Every action in `.github/workflows/ci.yml` is
  pinned to a full commit SHA with the release tag as a comment; `pnpm check:actions`
  (`scripts/check-actions-pinned.mjs`, run by `pnpm check` and CI) fails on any tag- or
  branch-pinned `uses:`. `.github/dependabot.yml` proposes weekly updates for GitHub Actions and
  npm, so pins do not go stale; its Docker entry is unverified until the first run (the Dockerfile
  uses `FROM ${NODE_IMAGE}`), and the compose template's PostgreSQL image is not covered. Still
  open: CodeQL, a `pnpm audit` gate, SBOM in CI, coverage, `CODEOWNERS`, release automation, and
  required checks/review on `main` (repository settings: owner decision, not changed here).

#### OPS-04 · Medium · database (reliability)

- **Location**: `packages/database/src/connection.ts:26-31` (only `max`, `application_name`,
  `statement_timeout: 30_000`) (V); `apps/server/src/config.ts:36`; `application.ts:132-135`.
- **Finding**: no `connectionTimeoutMillis` (node-postgres default 0 = wait forever when the pool is
  exhausted or the database is unreachable), no `lock_timeout`, no
  `idle_in_transaction_session_timeout`, statement timeout not configurable from env; no guidance tying
  pool size to `max_connections` across replicas.
- **Impact**: requests pile up during database trouble; `/health/ready` can hang (the 4 s probe timeout
  hides it).
- **Remediation**: `connectionTimeoutMillis` ≈ 5 s, `lock_timeout` ≈ 5 s,
  `idle_in_transaction_session_timeout` ≈ 60 s; make them configurable.
- **Blocker**: Yes (small change; pairs with DB-02). · **Prior**: —.
- **Status (2026-12-11)**: **Fixed** with DB-02 (`fef4119`). `connectionTimeoutMillis` (5 s),
  `idle_in_transaction_session_timeout` (60 s), `lock_timeout` (10 s), statement timeout (30 s),
  idle timeout and connection lifetime are set and configurable through `ORVEN_DATABASE_*`
  (`apps/server/src/config.ts`, `docs/guides/self-hosted-setup.md`). Tests:
  `packages/database/src/connection.test.ts`, `database-resilience.test.ts` (requests answer
  promptly during an outage). The root `.env.example` was not updated: reading it was not permitted
  in this session.

#### OPS-05 · Medium · database (migrations)

- **Location**: `apps/server/src/cli/migrate.ts:14`.
- **Finding**: migrations inherit the 30 s statement timeout and set no lock timeout; large index
  builds (e.g. 0003 `CREATE UNIQUE INDEX`) can exceed 30 s; an `ALTER TABLE` can queue behind locks and
  block all traffic.
- **Remediation**: migration-specific timeouts (`statement_timeout=0`, short `lock_timeout` with retry);
  `CREATE INDEX CONCURRENTLY` for large tables; documented maintenance window.
- **Blocker**: No (before large tenants). · **Prior**: —.
- **Status (Phase 3 verification at `ef33bd0`)**: **Partially fixed**: the migrate CLI uses
  configurable lock and statement timeouts (`ORVEN_DATABASE_LOCK_TIMEOUT_MS`,
  `ORVEN_DATABASE_STATEMENT_TIMEOUT_MS`, `apps/server/src/cli/migrate.ts`). No `CREATE INDEX
CONCURRENTLY` or retry strategy.

#### OPS-06 · Low · deployment (originally Medium)

- **Location**: `templates/self-hosted/docker-compose.yml` (no `logging:`, memory/CPU/pids limits).
- **Finding**: one JSON log line per request (`api/src/app.ts:59-64`) with Docker's non-rotating
  default driver fills the disk that usually also holds `postgres-data`; no memory limits while media
  is buffered in memory (PERF-03).
- **Remediation**: `json-file` with `max-size`/`max-file`; memory/CPU/pids limits; heap sizing guidance.
- **Blocker**: Public. Log rotation is also an operator and Docker daemon concern; adding a
  `logging:` block to the template is cheap hygiene, not a release gate (independent review). ·
  **Prior**: —.

#### OPS-07 · Low · container image

- Base images not digest-pinned (`Dockerfile:18`, `:23`, `:81`, `node:22-alpine`; `postgres:16-alpine`);
  runtime keeps npm, corepack and yarn; no SBOM, provenance, signing or scan. Strengths: multi-stage,
  offline frozen install, CA as build secret, root-owned app files, `USER node`, healthcheck, exec-form
  CMD, `read_only`, `cap_drop: ALL`, `no-new-privileges`. **Blocker**: Public.
- **Status (Phase 3 verification at `ef33bd0`)**: **Partially fixed**: base images are digest-pinned
  (OPS-01, `941c376`). npm, corepack and yarn remain in the runtime stage; Trivy 0.58.1 found 51
  vulnerabilities (1 Critical, 34 High), all in the bundled npm (Phase 3 assessment). No SBOM,
  provenance or signing.
- **Status (Phase 3, P3-03a)**: **Partially fixed**. The runtime stage deletes npm, npx, corepack
  and yarn; a clean rebuild scans with Trivy 0.58.1 (default filesystem scan) as 0 OS and 0 Node.js
  vulnerabilities (51 before; the files remain in the base layer, so all-layer scanners may still
  report them), the CycloneDX SBOM lists only `/app` packages, and the non-root, read-only and
  no-build-secret checks pass (`docs/development/docker-validation-report.md`). Still open: SBOM,
  scan, provenance and signing in CI (P3-03b).
- **Status (Phase 3, P3-03b)**: **Partially resolved**. CI now produces an SBOM and provenance
  attestation for every build and gates on a Trivy image scan (see OPS-02). Image signing is not
  done, because nothing is published (D4).

#### OPS-08 · Low · server

- SIGTERM handler has no drain deadline (`apps/server/src/main.ts:12-26`); readiness not flipped to 503
  before close (`application.ts:289-300`); no explicit `requestTimeout`/`headersTimeout`/`keepAliveTimeout`
  (`application.ts:278`); event handlers awaited in the request without timeout. **Blocker**: Public.
- **Status (Phase 3 verification at `ef33bd0`)**: **Partially fixed**: shutdown has a deadline
  (`ORVEN_SHUTDOWN_TIMEOUT_MS`, `apps/server/src/main.ts`; verified clean SIGTERM exit in the
  image). Readiness is not flipped before close and HTTP server timeouts are not set.

#### OPS-09 · Low · logger

- Redaction matches exact key names (`packages/logger/src/logger.ts:45-55`, `:96`); `csrfToken`,
  `sessionToken`, `tokenHash`, `setupToken`, `previewToken`, `set-cookie`, `connectionString`,
  `databaseUrl`, `passwordHash` would not be redacted. No current log call passes these keys; query
  strings are deliberately not logged (`app.ts:164`). Remediation: pattern-based redaction with tests.
  **Blocker**: No.
- **Status (Phase 3 verification at `ef33bd0`)**: **Open, understated**: redaction is disabled
  inside `error.cause` (`packages/logger/src/logger.ts:82` passes an empty set; reproduced), and a
  custom `redactKeys` option replaces the defaults instead of extending them (`logger.ts:106`).
- **Status (Phase 3, P3-04)**: **Fixed** in `packages/logger/src/logger.ts`. Error causes (at every
  level) get the same redaction as other fields; custom `redactKeys` extend the defaults; keys are
  also matched case-insensitively by pattern (password/passwd/passphrase, secret, token, cookie,
  session, authorization, api key, private key, credential, csrf, connection string, database url,
  dsn); `scheme://user:password@host` in messages, string values, error messages and stacks becomes
  `scheme://***@host` (URL userinfo only: a `/` in the password or `password=…` text in a message is
  not masked; the pattern is bounded so it runs in linear time on request paths). Regression tests
  in `logger.test.ts` (`redaction (OPS-09)`) cover every key from assessment 5.2, two-level causes,
  circular causes, URL masking and fields that must stay readable (`requestId`, `status`, `path`,
  …). Call sites are unchanged.

#### OPS-10 · Medium · observability

- Logs, request IDs (validated, echoed) and liveness/readiness probes exist. No metrics, tracing or
  error reporting; request ID not propagated to the database or plugins; admin static requests are not
  logged. Remediation: OpenTelemetry HTTP + pg instrumentation or `/metrics`; optional error-reporting
  hook. **Blocker**: No for a single self-hosted node; Yes (cond.: hosted/cloud).

#### OPS-11 · Low · api

- Merged into ARC-08 (rate-limit coverage and shared store) and SEC-05 (per-email lockout DoS).

#### OPS-12 · Low · deployment

- Compose passes the whole `orven.env` to the server, including `POSTGRES_PASSWORD`
  (`docker-compose.yml:64-66`); `POSTGRES_PASSWORD=change-me` and `ORVEN_PUBLIC_URL=https://cms.example.com`
  are accepted unchanged. Partly a false positive (independent review): the server already receives
  `DATABASE_URL`, which embeds the same password, so passing `POSTGRES_PASSWORD` exposes nothing new.
  The placeholder half overlaps DOC-02 and is handled in WP-1.4. Remediation: production pre-flight
  that rejects placeholders; split env files as hygiene. **Blocker**: No.

#### OPS-13 · Low · operations

- Backups are documented and were exercised manually (`docker-deployment.md:152-189`); no scheduled
  backups, retention, WAL/PITR guidance or consistent DB + media snapshot. **Blocker**: No.

#### OPS-14 · Low · server config

- `ORVEN_PUBLIC_URL` optional and not required to be https in production (`config.ts:31`; media URLs
  become relative, preview links get an empty base, `app.ts:333`); `maxUploadBytes`, `maxBodyBytes` and
  statement timeout not exposed as settings (`application.ts:194-215`). Good: mandatory deployment mode,
  32-character preview secret, secure cookies, local auth blocked, setup token required in production.
  **Blocker**: Public.
- **Status (Phase 3 verification at `ef33bd0`)**: **Partially fixed**: the database statement
  timeout is configurable (`ORVEN_DATABASE_STATEMENT_TIMEOUT_MS`). `ORVEN_PUBLIC_URL` is still
  optional; body and upload limits are not configurable.

#### OPS-15 · Informational (operational) · repository settings

- **Finding**: the GitHub default branch is still `claude/orvencms-turborepo-foundation-dkvy2j`, not
  `main`. An earlier attempt to change it failed (proxy 403 "Repository settings writes are not
  permitted"). Branch protection on `main` was not verified.
- **Impact**: new clones, PR targets and GitHub UI default to the feature branch.
- **Remediation**: repository owner sets `main` as default in GitHub Settings and adds branch
  protection (OPS-03). Not changed by this audit, as instructed.
- **Blocker**: Yes (operational; trivial, owner-only).
- **Status (Phase 3 verification at `ef33bd0`)**: **Partially fixed**: the default branch is `main`.
  `main` has no branch protection or rulesets, there is no CODEOWNERS file, and secret scanning and
  push protection are disabled (GitHub API). Owner action (decisions D1, D2 in
  `PHASE3_EXECUTION_PLAN.md`).
- **Status (2026-12-12 read-back)**: **Not yet addressed.** The owner approved D1 and D2, but
  nothing is applied yet. Read back on 2026-12-12: rulesets `[]`, no rule on `main`,
  `protected: false`, and secret scanning, push protection and Dependabot security updates all
  `disabled`. The session's proxy refuses every settings write, and the owner applies the settings
  through `docs/operations/repository-settings.md`. Until then the review and CI policy is a manual
  process gate, not technical enforcement.

#### PERF-01 · Medium · database / api

- **Location**: `database/src/repositories/content.ts:243-256` (`listPublished` `selectAll()`),
  `content/src/service/service.ts:957-975` (returns only list fields), `limits.ts:8` (512 KiB per
  document).
- **Finding**: an unauthenticated delivery list reads `data` and `published_data` for up to 200 rows
  it never returns; predicates cannot use an index (DB-09).
- **Impact**: worst case about 200 MB read from the database per request; no rate limit (ARC-08);
  `public, max-age=60` helps only behind a CDN.
- **Remediation**: column projection; `=`/`IS NULL` branches; partial index (DB-09).
- **Blocker**: Public. · **Prior**: —.

#### PERF-02 · Medium · database

- Merged into DB-05 (`referencesId` full scan on media delete). · **Prior**: R3.

#### PERF-03 · Medium · media / api

- **Location**: `storage/src/local.ts:48-56`, `api/src/app.ts:340-360`, `api/src/routes/content.ts:499-514`,
  `apps/server/src/admin-static.ts:57`.
- **Finding**: media is fully buffered in both directions (`readFile`, copies, `formData()` →
  `arrayBuffer()` → `Uint8Array`); no streaming, Range, ETag, 304 or HEAD; admin static files read per
  request. The S3 adapter exists (`storage/src/s3.ts`) but is wired only programmatically and files are
  still proxied through `/media/*`.
- **Impact**: memory = concurrency × file size; event-loop time spent on bytes.
- **Remediation**: stream with Range/ETag; recommend proxy/CDN offload; S3 via config; memory limits
  (OPS-06). **Blocker**: Public. · **Prior**: — (also MED-05).

#### PERF-04 · Low · content

- Merged into CNT-01 (shared-field sync updates siblings one by one, at most 100).

#### PERF-05 · Informational · api

- Each authenticated request makes several round trips (session lookup with throttled `touch`,
  `roleAssignments.listForUser`, `tenancy.resolve`). Reference resolution is batched per target type (no
  N+1). Measure with benchmark B3 before optimizing.

#### PERF-06 · Informational · core

- Merged into ARC-04 (event handlers in the request path).

#### DOC-01 · Low · docs

- Off-vocabulary statuses: `roadmap.md:28` "Architecture defined only"; `:29` "Fully implemented
  (validated locally, not in CI)" (should be _Foundation created_ until OPS-02);
  `PLUGIN_ARCHITECTURE.md:24-27`; `templates/self-hosted/README.md:51`; audit log listed in both Next
  (`:53`) and Later (`:61`); roadmap "Fully implemented" for gastronomy despite GAS-01.
  **Blocker**: Yes (cheap; status claims must match reality). · **Prior**: L14.
- **Status (Phase 3)**: **Fixed** in the Phase 3 register-corrections PR: Docker status is
  _Foundation created_ until OPS-02 (`roadmap.md`, `templates/self-hosted/README.md`); "Architecture
  defined only" and "Not implemented" mapped to the four status terms (`roadmap.md`,
  `PLUGIN_ARCHITECTURE.md`); the duplicated audit-log entry under "Later" removed. Gastronomy
  statuses are accurate since GAS-01.

#### DOC-02 · Low · docs

- `docker-deployment.md:69-71` says the server refuses `change-me` values; only length checks do
  (preview secret ≥ 32, setup token ≥ 16); `POSTGRES_PASSWORD=change-me` and `example.com` URLs are
  accepted; cross-field config checks stop at the first problem (`:76` says all). **Blocker**: Yes
  (cheap). · **Prior**: L15.

#### DOC-03 · Low · docs

- `docs/development/docker-validation-report.md` covers migrations 0001–0002 only and is cited as
  evidence for "Fully implemented". Re-run or generate in CI (OPS-02). **Blocker**: Yes (with OPS-02).
- **Status (Phase 3, P3-03b)**: **Partially resolved**. Every Docker workflow run regenerates the
  evidence against the current schema (all migrations, smoke test, SBOM, scan) and keeps it as the
  `docker-image-evidence` artifact; `docker-validation-report.md` points there. The roadmap keeps
  Docker at _Foundation created_ until the check is required.

## Traceability of previously deferred items (PR #1 review)

| Prior                           | Now                 | Status at `e357133`                                                                                                             |
| ------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| M5                              | SEC-03              | Still present (refined)                                                                                                         |
| M7                              | CNT-01, DB-04a      | Still present                                                                                                                   |
| M8                              | DB-07 (CNT-03)      | Still present; rated Low (no reachable bypass)                                                                                  |
| M9                              | CNT-04              | Still present                                                                                                                   |
| M11                             | OPS-01              | Still present; severity raised to High (namespace not owned by the project)                                                     |
| M12                             | ARC-02              | Still present                                                                                                                   |
| L1                              | SEC-06              | Still present (worse than reported: affects `can`)                                                                              |
| L2                              | SEC-08              | Still present                                                                                                                   |
| L3                              | SEC-13              | Still present                                                                                                                   |
| L4                              | SEC-09, DB-04b      | Still present                                                                                                                   |
| L5                              | DB-06               | Still present (latent)                                                                                                          |
| L6                              | DB-08               | Still present                                                                                                                   |
| L8                              | MED-02              | Still present                                                                                                                   |
| L9                              | MED-03              | Still present                                                                                                                   |
| L11                             | CNT-06              | Still present; raised to Medium (nested `access` not enforced)                                                                  |
| L12                             | CNT-10, CNT-12      | Still present                                                                                                                   |
| L13                             | SEC-10              | Still present                                                                                                                   |
| L14                             | DOC-01              | Still present                                                                                                                   |
| L15                             | DOC-02              | Still present                                                                                                                   |
| L16                             | ARC-03              | Still present                                                                                                                   |
| L17                             | ARC-11              | Still present                                                                                                                   |
| R1                              | SEC-02 (and SEC-01) | Still present; chained into a High takeover (SEC-01)                                                                            |
| R2                              | SEC-07              | Still present                                                                                                                   |
| R3                              | DB-05               | Still present                                                                                                                   |
| R4                              | SEC-05              | Still present (extended: per-IP counter counts successes)                                                                       |
| R5                              | CNT-07              | Still present                                                                                                                   |
| R6                              | CNT-11              | Behaviour coherent; closed as by-design                                                                                         |
| M1–M4, M6, M10, L7, L10, H1, H2 | —                   | Fixes still in place (H1's narrow pre-hijack path stays closed; SEC-01 is a different path through cross-organization vouching) |
