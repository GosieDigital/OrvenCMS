# Security audit

Baseline `main` @ `e357133`. Covers audit sections 4 (multi-tenancy and authorization), 5
(authentication and sessions) and the security aspects of 7 (media) and 12 (supply chain). Full
finding records, with evidence and remediation, are in `FINDINGS_REGISTER.md`. This report gives
context, the request-path trace, the controls that were verified as correct, and the verdict.

## Security verdict: **BLOCKING ISSUES FOUND**

Blocking for the first production release:

| ID             | Severity | Why it blocks                                                                                                |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| SEC-01         | High     | A tenant can gain a role in another tenant through account linking (self-hosted with bearer/OIDC enabled).   |
| OPS-01         | High     | Following the documented install/upgrade can pull an attacker-controllable image that receives every secret. |
| DB-02          | High     | Availability: a routine database restart or failover crashes the server.                                     |
| MED-01         | Medium   | Blocking only for confidential media: every media URL is a public, permanently cacheable capability.         |
| SEC-03, SEC-04 | Medium   | Blocking only for a cloud launch: email enumeration, consent-less membership, unlimited tenant creation.     |

The tenant **data scoping** model itself held up: no IDOR or forged-identifier bypass was found
through routes, headers, cursors, filters, references or delivery. The real cross-tenant weakness is
in **identity and account linking** (SEC-01, SEC-02, SEC-03), not in data access.

## Method

- Code reading of every route, service, repository and migration involved in tenancy and auth
  (file list in "Scope" below).
- Executable probes against `createApi` with in-memory repositories (`ctx.ts`, `poc.ts`, `chain.ts`;
  outside the repository, run with `tsx --conditions=@orven/source`).
- Database-level probes against a scratch PostgreSQL 16 database (`audit_*`, dropped afterwards) for
  constraint behaviour and concurrency (see `DATABASE_AUDIT.md`).
- Repository test suites: unit (`pnpm check`, 75/75 tasks), integration (76 tests on PostgreSQL 16),
  E2E (2 Playwright tests), all passing. `pnpm audit` (all dependencies and `--prod`): no known
  vulnerabilities.
- The lead auditor spot-verified each High finding in the code (marked `V` in the register).

Where a claim depends on PostgreSQL behaviour that the in-memory store does not model (for example
the local-first ordering in `findUserByEmail`), it is labelled "confirmed by reading".

## Request-path trace (API → authorization → service → database)

1. **Authentication** (`packages/api/src/app.ts:248-283`):
   - Bearer: `Authenticator.authenticate` (OIDC or local JWT), then `users.upsertFromIdentity`
     (`database/src/repositories/identity.ts:12-40`).
   - Cookie: `accounts.sessions.authenticate` (`accounts/src/service.ts:363-385`), plus CSRF header
     check for POST/PUT/PATCH/DELETE (`app.ts:269-274`).
   - Role assignments are reloaded from the database on every request (revocation is immediate).
2. **Tenant resolution** (`app.ts:291-302` → `gastronomy/src/service.ts:134-163`): organization id
   validated as UUID; `createTenantContext` (`permissions/src/tenant-context.ts:124-193`) returns 404
   for non-members; optional `X-Orven-Brand`/`X-Orven-Location` checked against the organization and
   against the caller's grants.
3. **Handlers** use only `tenantOf(c)` (`api/src/routes/helpers.ts:316-320`). Services call
   `assertTenantContext`, load the record inside `tenant.organizationId` (404), then
   `tenant.require(permission, scope)` (403) or apply `tenant.accessFilter()` in SQL.
4. **Database**: every tenant query filters by `organization_id`; composite foreign keys
   (`0001_initial.ts:61-107`, `0002:98-134`, `0004`) make cross-organization brand/location/entry
   links impossible.

This matches ADR 0006/0009 and `docs/development/tenant-isolation.md`. RLS is intentionally absent
(ADR 0009); see question 4 of the strategic assessment in `ARCHITECTURE_AUDIT.md`.

## Findings by area

### Multi-tenancy and authorization

| ID     | Sev               | Summary                                                                                                                                                |
| ------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SEC-01 | High              | Cross-tenant takeover chain (squatted local account + consent-less membership + cross-organization vouching).                                          |
| SEC-02 | Medium            | Email squatting blocks additions and shadows OIDC users (R1).                                                                                          |
| SEC-03 | Medium            | `members.add` enumerates emails and adds identity-provider users without consent (M5).                                                                 |
| SEC-04 | Medium            | Cloud mode: unlimited organization creation; provisioning contract not implemented.                                                                    |
| SEC-06 | Low               | `TenantContext` internals mutable after creation (in-process only) (L1).                                                                               |
| SEC-08 | Low               | 403 vs 404 existence oracle inside one tenant (L2).                                                                                                    |
| SEC-09 | Low               | Local account and role assignment not atomic (L4).                                                                                                     |
| SEC-13 | Info              | Scope headers authorize but do not filter lists (L3).                                                                                                  |
| ADM-01 | High (functional) | Admin ignores scoped grants. Server enforcement is unaffected, so not a security issue, but it is a UI/backend permission mismatch (audit section 11). |
| GAS-02 | High              | Editors (documented "no publishing") can publish dishes; a role-model inconsistency with food-safety impact.                                           |
| CNT-06 | Medium            | Nested field `access` accepted but not enforced; read-only values resettable by restructuring.                                                         |

**IDOR assessment.** Tested and not exploitable: other organizations' ids (404 everywhere), forged
cursors (UUID-validated keyset after filters, `shared.ts:275-289`), scope headers outside held grants
(403), references to other tenants' media/dishes/entries (resolved inside the organization and the
caller's read scope), moving a dish to a brand outside scope (destination checked,
`gastronomy/src/service.ts:345-352`), translations across scopes (`content/src/service/service.ts:603-623`).
One cross-scope exposure inside a tenant exists: a user with read access to brands A and B can
reference B's media from a published A entry (MED-01).

**Email squatting and invitations.** Identity is installation-wide while roles are per tenant. Today a
membership is created by an email match with no consent from the identity. That is the root cause of
SEC-01/02/03. The recommended model:

1. `POST /members` creates a pending invitation (same response whether or not the email exists).
2. The invitee redeems a single-use, expiring token, signing in with the identity that will hold the
   role (OIDC or local).
3. Local accounts are bound to the creating organization until verified; no cross-organization
   vouching.
4. The open ADR 0010 decision (who may create organizations in self-hosted mode) becomes a setting,
   defaulting to installation owners plus the operator CLI. The bearer-token developer flow keeps
   working through the seed/CLI.

### Authentication and sessions

| ID     | Sev    | Summary                                                                                              |
| ------ | ------ | ---------------------------------------------------------------------------------------------------- |
| SEC-05 | Medium | Login denial of service: account lockout, per-email key, per-IP key that also counts successes (R4). |
| SEC-07 | Low    | Stale email kept after the identity provider unverifies it (R2).                                     |
| SEC-10 | Low    | Small login timing difference (L13).                                                                 |
| SEC-11 | Low    | Local JWT mode: secret holder can impersonate anyone; `orven:local` issuer collision.                |
| SEC-14 | Info   | `NODE_ENV` defaults to development outside Docker.                                                   |
| SEC-15 | Info   | Preview tokens are bearer links in URLs.                                                             |
| SEC-16 | Info   | Session not rotated on password change; slug oracles; OIDC `typ` not checked.                        |

### Media, supply chain, operations (security-relevant)

| ID     | Sev    | Summary                                                                                     |
| ------ | ------ | ------------------------------------------------------------------------------------------- |
| MED-01 | Medium | `/media/*` is an unauthenticated capability URL, cached for a year as immutable.            |
| MED-02 | Low    | Weak AVIF/WebP/JPEG signature checks; PDFs served inline (L8).                              |
| MED-03 | Low    | Control and bidi characters in file names (L9).                                             |
| MED-04 | Low    | EXIF/GPS published.                                                                         |
| OPS-01 | High   | Pullable, apparently unowned default image name (M11).                                      |
| OPS-03 | Medium | CI supply chain not hardened (no SHA pins, CodeQL, Dependabot, audit gate).                 |
| OPS-09 | Low    | Log redaction by exact key name only.                                                       |
| OPS-12 | Low    | Placeholder secrets accepted (the password half is a partial false positive; see register). |
| ARC-08 | Medium | In-process, narrow rate limiting; unauthenticated endpoints unlimited.                      |

## Controls verified as correct

- **Context integrity**: only `createTenantContext` produces a context (WeakSet registration,
  `tenant-context.ts:196-208`); plain or copied objects are rejected; the organization id always comes
  from the context.
- **Repository scoping**: every gastronomy, content and media query is scoped by `organization_id`;
  access filters are applied in SQL; an empty filter matches nothing (`gastronomy.ts:124-186`,
  `content.ts:147-157`, `:293-309`). Unscoped queries (users, sessions, local accounts, installation,
  `roleAssignments.listForUser`, `organizations.findById/listByIds`) are global by design and keyed by
  trusted ids.
- **Role management**: `assertCanManageRole` requires `member:manage` at the target scope and a
  superset of the role's permissions (`tenant-context.ts:224-236`); owners are organization-wide; the
  last owner cannot be removed (`FOR UPDATE`, `identity.ts:110-156`).
- **Sessions**: 256-bit tokens stored as SHA-256; idle and absolute expiry; new token at login (no
  fixation); password change ends other sessions; operator reset ends all.
- **Cookies**: `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`
  (`api/src/routes/auth.ts:172-185`).
- **CSRF/CORS**: constant-time CSRF header comparison for every unsafe cookie request including
  multipart upload; JSON-only bodies on login/setup; CORS with `credentials: false`.
- **Passwords**: scrypt N=2^15, r=8, p=1, 16-byte salt, NFKC, parameter bounds, automatic rehash,
  12-character minimum with context check (`auth/src/password.ts`). No default credentials anywhere.
- **Setup**: setup token required in production (constant-time compare), advisory lock, "installed" if
  an installation row or any organization exists (`database/src/repositories/accounts.ts:80-139`);
  unavailable in cloud mode; rate-limited. The H2 upgrade fix holds.
- **OIDC**: issuer, audience and expiry checked; asymmetric algorithms only; email stored only when
  verified; JWKS failures return 500 not 401.
- **Errors**: 5xx bodies hidden; `ForbiddenError` details dropped (`api/src/problem.ts:60-92`); health
  endpoints reveal nothing; admin static handler blocks path traversal (`admin-static.ts:88-93`).
- **CLI**: no passwords as arguments; seed refuses production; `grant-owner --existing` shows issuer
  and memberships and asks for confirmation.
- **Media responses**: strict key regex, `nosniff`, `default-src 'none'; sandbox`, malformed paths → 404.
- **Local storage adapter**: traversal defended (segment regex, `..` and `.meta.json` rejected,
  `startsWith(root + sep)`), atomic writes.
- **Dependencies**: `pnpm audit` reports 0 known vulnerabilities (production and all).
- **Checked by the independent reviewer and found sound**:
  - the admin CSP sets `frame-ancestors 'none'`, plus `X-Frame-Options: DENY` (`apps/server/src/admin-static.ts`);
  - `secureHeaders` on the API;
  - CORS uses an explicit origin list and no credentials;
  - there is no `dangerouslySetInnerHTML` in the admin;
  - the admin keeps only connection preferences in `localStorage`, never tokens;
  - the seed CLI's production guard works.
- **Plugins**: documentation is honest that plugins are not sandboxed (ADR 0008); capabilities are
  described as an accident guard, not isolation.

## Assessment of the tenancy model: **IMPROVE** (no redesign)

Application-level enforcement without RLS is applied consistently: one factory for tenant contexts,
an organization filter on every tenant query, access lists in SQL, composite foreign keys as a
database-level second line, and 404 for other tenants. What needs to change is account linking
(SEC-01/02/03 → invitations), cloud tenant provisioning (SEC-04), context immutability (SEC-06) and
login DoS (SEC-05).

## Limits of this audit

- Not inspected in depth: rich-text rendering on consuming front ends (OrvenCMS delivers JSON; XSS
  depends on the consumer's renderer), SDK/admin token handling beyond the CSRF flow, the S3 adapter's
  request signing, the `0003`/`0004` migrations' security implications beyond media scope.
- No external penetration test, fuzzing, or dynamic scanning against a deployed instance.
- GitHub repository settings (branch protection, secret scanning) were not read through the API.
- Docker Hub namespace availability (OPS-01) was inferred from 404 responses, not by attempting a
  registration.
- PDF behaviour under the sandbox CSP was not tested in browsers.
