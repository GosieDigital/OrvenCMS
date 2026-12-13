# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### API contract and showcase (Phase 3A, TanStack Start example)

- **Conflict reasons (additive)**: `409 conflict` problem documents may carry a stable `reason`
  (`slug_taken`, `published_slug_taken`, `stale_revision`, `locale_exists`,
  `single_entry_exists`, `media_in_use`, `already_exists`, `reference_conflict`) and an
  allowlisted `details` object (`field`, `currentRevision`). `code` stays `conflict`, so existing
  clients keep working. Clients should branch on `code` and `reason`, never on `detail` text.
  Stale writes to dishes and gastronomy records carry `stale_revision`; deleting a dish or entry
  that content still references carries `reference_conflict`.
  `@orven/sdk` exposes `OrvenApiError.reason` and the `ConflictReason` type; the SDK README's
  `entries.create` example is corrected and tested.
- **Media embedding**: `GET`/`HEAD /media/*` now send `Cross-Origin-Resource-Policy:
  cross-origin`, so public media can be embedded by sites on other origins (the handler's header
  was overwritten by the global security headers before). Every other route keeps `same-origin`
  and all other security headers.
- **Showcase (`examples/tanstack-start`)**: connected mode signs each visitor in with their own
  OrvenCMS password session (backend-for-frontend) instead of one shared `ORVEN_TOKEN`, which is
  now refused. CI runs the showcase's demo suites on React and Redact and a connected job against
  a local OrvenCMS.

### Security and reliability (production hardening Phase 3)

- **U1, trusted proxies (breaking configuration)**: `X-Forwarded-For` is read only when the
  socket peer is listed in the new `ORVEN_TRUSTED_PROXIES` (IP addresses and CIDR ranges, empty by
  default). The header is walked from the right through trusted hops; entries a client added are
  ignored, malformed entries stop the walk, and `/0` ranges or invalid entries stop the server.
  `ORVEN_TRUST_PROXY=true`, which trusted every peer, is now refused at start-up; `false` is still
  accepted. See ADR 0018. The showcase's connected CI job now trusts only the showcase server on
  the runner (`ORVEN_TRUSTED_PROXIES: '127.0.0.1,::1'`), and the showcase guides name
  `ORVEN_TRUSTED_PROXIES` instead of the refused setting.
- **D10, shared sign-in limits (ARC-08 for sign-in, OPS-11)**: login, setup and password-change
  limits are counted in PostgreSQL (migration `0009_rate_limit_counters`, keys hashed), so they
  hold across replicas and restarts. Counting is one atomic upsert on the database clock. If the
  store cannot count, the attempt fails closed with `503`; a failed refund leaves the attempt
  counted. New `ORVEN_RATE_LIMIT_STORE` (`postgres` default; `memory` is refused in production).
  Limits, windows, lockout and known-device rules are unchanged. `RateLimiter` methods are now
  async, and `LoginAttemptLimiter.reserve`/`release` may return promises. See ADR 0019 and the
  runbook `docs/operations/rate-limit-store.md`.
- **P3-09 follow-up**: a sign-in from a known device no longer clears an account lock that other
  clients set while that sign-in was in progress; the lock is checked in the same database
  statement that resets the failure count.
- **CNT-04, unchanged references (P3-16a)**: saving or restoring an entry checks only the
  references it adds, and publishing only those that are not live yet. A brand or location editor
  can now edit an entry that an owner linked to media or entries outside their scope; references
  they add are still checked against what they can read.
- **P3-06 follow-up (tests only)**: a content service test now fails if any entry write path
  stops passing the references of its data to the repository, which would silently disable the
  D7 locks. The in-memory content repository records its writes (`writes`) for such checks.
- **CNT-10, publishing names the reviewed revision (D12, stage 1)**: publishing a dish without
  `If-Match`, or a content entry without `revision` in the body, still works but is **deprecated**:
  the response carries a `Deprecation` header (RFC 9745) and the server logs one warning per
  organization. A later release will refuse it (dishes `428`, content `400`); stale revisions are
  already refused (`412` / `409`). **SDK breaking change (types)**: `dishes.publish` and
  `content.entries.publish` now require `{ revision }`.
- **SEC-05, SEC-10, login abuse (P3-09)**: someone who knows an address can no longer keep its
  owner out by failing on purpose.
  - A successful password sign-in sets a known-device cookie (`__Host-orven_device`, or
    `orven_device` on local HTTP; HttpOnly, `SameSite=Strict`, 30 days). Only its SHA-256 hash is
    stored (new table `known_devices`, migration `0008`).
  - Attempts with a valid device cookie for that account skip the account lock and the per-IP
    limit; such a sign-in does not lift the lock for other clients. Five wrong passwords from a device revoke it; a password change or operator reset
    revokes all devices of the user; at most 10 devices per user are kept.
  - Every other client keeps the full protection: 10 failed attempts per 15 minutes per IP, and the
    15-minute lock after 10 failures. **Behaviour change**: a successful sign-in now gives its
    per-IP attempt back, so only failures use up the per-IP budget (every attempt counts while it
    is in flight), and the per-email limit is removed (the account lock bounds guessing).
  - Every attempt is counted before its password is checked (per IP, per account and per device),
    and successes are refunded, so concurrent bursts get no more password checks than serial ones.
  - Unknown and locked addresses perform the same write as an unlocked one, and the dummy password
    hash is computed at start-up, removing the timing differences of SEC-10.
- **GAS-03, CNT-08, referenced deletes (P3-06, decision D7)**: deleting a dish or content entry
  that the draft or published data of any content entry references now fails with **409** and
  deletes nothing; remove the reference first. The check is atomic in PostgreSQL: a delete locks
  the row before looking for references, and content saves lock the dishes and entries they
  reference and fail with 409 if one was deleted meanwhile. **Behaviour change** for API clients
  that deleted referenced dishes or entries.
- **SEC-07, SEC-11, identity hardening (P3-08)**:
  - OIDC: when a token carries an `email` that is not verified, the address stored for that user
    is now cleared (it was kept before), so a stale address no longer identifies the member when
    roles are added by email. A token without an `email` claim keeps the stored address, as before.
  - The issuer `orven:local` is reserved for password accounts. The server refuses it at startup
    for `ORVEN_LOCAL_AUTH_ISSUER` and `ORVEN_OIDC_ISSUER`.
  - **Behaviour change in local bearer mode** (development/tests): tokens live at most 7 days.
    `pnpm --filter @orven/server token --expires` refuses longer lifetimes, and the server refuses
    local tokens without `iat` or issued more than 7 days ago. Re-mint long-lived local tokens.
    Emails in local tokens are still stored as given.
- **ADM-04 follow-up, dish capabilities (P3-07)**: dish responses and list items gain an additive
  `capabilities` object (`update`, `publish`, `unpublish`, `delete`, `restoreVersion`) that the
  server computes for the caller with the same rules it enforces, including ADR 0015's rule that
  publishing a dish moved to another brand also needs `dish:publish` at the brand of its delivered
  snapshot. The admin uses it, so it no longer offers actions the server would refuse. Dish
  responses are now `Cache-Control: private, no-cache`. Existing clients can ignore the field.
- **OPS-02, OPS-07, DOC-03, Docker CI (P3-03b; decisions D3, D4, D15)**: a new `Docker` workflow
  builds the server image from digest-pinned `mirror.gcr.io` images (no Docker Hub credentials),
  runs a compose smoke test (migrations, hardening, setup, login, media, database outage, restart,
  persistence, no secrets in logs), produces an SPDX SBOM and SLSA provenance, and fails on fixable
  High or Critical findings from a Trivy image scan. Exceptions live in
  `infrastructure/docker/image-exceptions.json`; each needs an id, package, reason, owner and an
  expiry at most 180 days ahead, and an expired one fails CI. The Dockerfile `# syntax=` frontend is
  now pinned by digest. Nothing is published. The job becomes a required check only once the owner
  applies the ruleset.
- **D1/D2, repository protection (P3-00)**: `.github/rulesets/main.json` is the reviewed ruleset for
  `main` (no direct or force pushes, no deletion, linear history, pull requests with resolved
  conversations, squash only, required CI checks bound to GitHub Actions, empty bypass list).
  `pnpm check:ruleset` (also in CI) keeps it consistent with the workflow job names and fails if a
  protection is removed. The owner applies it and the D2 security features in GitHub settings
  (`docs/operations/repository-settings.md`); the automation cannot write repository settings.
- **Hono 5**: `@orven/api` now uses `hono` 5.0.1 (was 4.13.24; Hono 4 receives security fixes
  only until April 2027). The three `createMiddleware` calls, deprecated in Hono 5, are now plain
  `MiddlewareHandler` functions. Hono 5 requires Node.js 22.12 or later, which matches `engines`. No
  API behaviour change is intended: the generated OpenAPI document is unchanged, and Orven uses no
  removed Hono API (signed cookies, runtime adapters, `app.mount`, `req.routePath`).
- **ARC-07, OpenAPI contract snapshot (P3-14)**: the generated OpenAPI document is committed as
  `packages/api/openapi.json`, and a unit test fails when routes or schemas change it, so every API
  contract change is visible in the pull request diff. Update with
  `pnpm --filter @orven/api test -u`. No API behaviour change.
- **OPS-03, GitHub Actions pinning**: every action in `.github/workflows` is pinned to the full
  commit SHA its `v4` tag pointed to when pinned (no behaviour change), with the release as a
  comment. `pnpm check:actions` (part of `pnpm check` and the CI quality job) fails on any
  third-party `uses:` that is not a 40-character SHA. `.github/dependabot.yml` proposes weekly
  updates for GitHub Actions and npm. It also has a Docker entry for the base image, but because the
  Dockerfile names the image through `ARG NODE_IMAGE`, that entry is unverified until Dependabot's
  first run. The PostgreSQL image in the self-hosted compose template is not covered. Dependabot
  alerts and security updates remain repository settings (owner decision).
- **OPS-07, runtime image hardening**: the runtime stage of `infrastructure/docker/Dockerfile`
  deletes npm, npx, corepack and yarn; the server and the migrate CLI only need `node`. A clean
  rebuild scans with Trivy 0.58.1 (default image-filesystem scan) as 0 vulnerabilities (51 before,
  all in the bundled npm). The files still exist in the base image layer, so the image size is
  unchanged and all-layer scanners may still report them. Results:
  `docs/development/docker-validation-report.md`.
- **OPS-09, log redaction**: secrets inside `error.cause` are now redacted like every other field
  (they were printed in clear). A custom `redactKeys` list extends the built-in keys instead of
  replacing them. Keys are also matched by pattern (`csrfToken`, `sessionToken`, `sessionId`,
  `passwordHash`, `set-cookie`, `connectionString`, `databaseUrl`, `x-api-key`, …), and credentials
  in URLs (`postgres://user:pass@host`) are masked to `postgres://***@host` in messages, values and
  error text. Behaviour change: fields with these names, which were printed before, now show
  `[REDACTED]`.
- **DB-01, publish revision**: publishing an entry now advances its `revision` (the published
  revision and the stored version use the new number) in the same compare-and-set statement and
  transaction that stores the version. A save that loaded the entry before a concurrent publish
  now gets 409 instead of silently reverting the publication, and two concurrent publishes give
  one success and one 409 instead of a unique-constraint error. Request and response shapes
  are unchanged. Visible difference: the publish response carries `revision` + 1, and a client must
  use that value (not the one it sent) for its next save or publish, as the admin already does; a
  client that reuses the old value gets 409 and can reload. A version is now numbered with the
  revision the publish created, so version numbers are no longer equal to a draft revision.
- **ADM-04, ADM-05, ADM-06, admin permissions**: the Dishes, Locations and Organizations pages
  only offer actions the signed-in user may perform at that record's brand or location: publish,
  unpublish and delete for dishes, edit and archive for brands and locations, the organization
  settings form, and the create forms and navigation items. Users without a permission see a
  read-only view instead of a button that the server answers with 403. The server's checks are
  unchanged. A failed access request now shows an error with Retry instead of loading forever, and
  the media upload hint no longer lists SVG, which the server refuses.
- **Decision package**: `docs/audits/DECISION_PACKAGE.md` puts D13, D9, D10, D6, CNT-05, D14 and D8
  in priority order by release impact, with code paths, migration risks, cost of delay and
  acceptance criteria, and records why D12 stage 2 cannot start (stage 1 is not released).
  Documentation only; nothing is decided.
- **Field-access regression tests (D6 follow-up)**: `field-access.test.ts` pins where field-level
  `access` is enforced (top-level content-type and block fields on create, update and version
  restore; publish ships the checked draft) and where it is not (inside groups, arrays and block
  groups). Tests only; no behaviour change.
- **Deprecation link (D12 follow-up)**: a publish without a revision now also answers
  `Link: <…/docs/guides/publish-revision-migration.md>; rel="deprecation"; type="text/html"`
  (RFC 9745), pointing at the new migration guide. OpenAPI documents the header. Revision semantics
  are unchanged.
- **D12 warning after success**: the `publish without a revision is deprecated (D12)` warning is
  logged only after the publish succeeded. Refused (403), invalid (400), missing (404) and failed
  (500) publishes log nothing; they still carry the `Deprecation` and `Link` headers. Concurrent
  successes still log once per organization and kind.
- **Ruleset targets `refs/heads/main` (D1)**: `.github/rulesets/main.json` now names `main`
  explicitly instead of `~DEFAULT_BRANCH`. The guard also rejects any other target, unsupported
  top-level properties and missing `pull_request` parameters. The runbook documents every rule,
  the four required checks, the import steps and what GitHub cannot enforce. The ruleset is not
  active until the owner imports it.
- **P3-00 settings read-back (16:07Z)**: the owner's changes are verified live. Merge settings
  are squash only, with head branches deleted after merge, and Dependabot security updates are
  enabled. Secret scanning, push protection, non-provider patterns and validity checks are still
  `disabled`. Dependabot alerts and Actions permissions are not readable from the session.
  `PHASE3_CONTINUATION.md` section 18 has the details. P3-00 stays partially complete.
- **P3-00 final verification**: the owner's new ruleset `main protection` (id `29368260`) replaces
  `29363877` with an identical configuration and equals `.github/rulesets/main.json`. Merge
  settings and D2 are still not applied, and Dependabot alerts and Actions permissions are not
  readable from the session. `PHASE3_CONTINUATION.md` section 17 has the 23-point matrix. P3-00
  stays partially complete.
- **P3-00 hardening attempt**: the session's GitHub proxy refused every settings write (merge
  settings, secret scanning, Dependabot, Actions permissions), so no GitHub setting changed. The
  ruleset file now keeps `require_extra_approval_for_unattributed_changes: true` (owner decision),
  and the guard requires it. The runbook and `PHASE3_CONTINUATION.md` section 16 have the 23-point
  matrix and the owner actions. P3-00 is partially complete.
- **Ruleset read-back (D1, D2)**: the live configuration after the owner imported the ruleset is
  recorded in `PHASE3_CONTINUATION.md` section 15. The `main` ruleset is active and matches the
  file, plus one extra import parameter that has no effect at 0 approvals. The D1 merge settings
  and all D2 security features are not applied yet.
- **Owner decision briefs**: `docs/audits/PHASE3_CONTINUATION.md` section 3 adds briefs for the
  open decisions D6, D8, D9, D10, D13 and D14 (question, current behaviour, alternatives,
  security, compatibility, effort, what is blocked). Documentation only; no decision is taken.
- **Ruleset guard (D1)**: `pnpm check:ruleset` now also fails when a workflow change could let a
  required check be skipped (unnamed job, job-level `if:`, missing or filtered `pull_request`
  trigger, in any workflow file), when stale approvals stop being dismissed, when approvals are
  required without last-push approval, and on duplicate required checks.
  `docs/operations/repository-settings.md` records the 2026-12-12 read-back: no ruleset and no D2
  feature is active yet; the owner applies them.
- **PR ledger and audit reconciliation**: `PHASE3_CONTINUATION.md` section 2 lists PRs #22–#34
  in merge order (approved head, squash commit and CI, all read from GitHub), including the
  cancelled `main` runs. It records that no PR has a GitHub review. The register records OPS-15 as
  not yet addressed and the P3-03b squash commit. The roadmap no longer says the Docker image is
  untested in CI, and it lists the field-access, media-delete and D12 limits.

### Security and reliability (production hardening Phase 2)

- **GAS-02 / DB-03, dish publication (ADR 0015)**: editing a dish no longer changes what guests
  see. Publishing needs the new permission `dish:publish` (owner, admin, manager; not editor) and
  writes an immutable snapshot that delivery serves; edits stay in the working copy until the next
  publish. Every dish write is compare-and-set on `revision`: a stale or weak `If-Match` is
  `412 Precondition Failed` (`precondition_failed`), a write that loses a race after that check is
  `409`.
  Migration `0006_dish_publication`: published dishes get snapshot 1 with their current content;
  archived and draft dishes become drafts.
  - New endpoints: `POST …/dishes/{dishId}/publish`, `…/unpublish`, `GET …/versions`,
    `POST …/versions/{version}/restore`. Dish responses add `revision`, `publishedVersion` and
    `hasUnpublishedChanges`, and an `ETag`.
  - **API changes**: dish status `archived` is now `unpublished` (filter and responses). The
    request value `archived` is still accepted but deprecated. Setting `status` in `PATCH` or
    `status: 'published'` on create now requires `dish:publish` (403 for editors), and so does
    deleting a dish that has been published. Unpublished to published is now allowed.
  - SDK: `dishes.publish`, `unpublish`, `versions`, `restoreVersion`, a `revision` option on
    writes, and `DISH_STATUSES`.

- **ADM-01**: brand- and location-scoped roles can use the admin. `GET
  /v1/organizations/{organizationId}/access` adds `scopes` (the caller's permissions at the
  organization and at every scope where it holds a role) and `permissionsAnywhere`; `permissions`
  is unchanged (the active scope). The admin shows navigation by `permissionsAnywhere` and decides
  each action at the resource's own scope, so nothing is widened to the organization. The
  page-create form offers only the levels, brands and locations where the caller may create.
- `GET …/members`: callers without organization-wide `organization:read` now see the members whose
  scope they may manage (`member:manage` there) instead of `403`; without `member:manage` anywhere
  it stays `403`.

- **GAS-01, organization, brand and location lifecycle (ADR 0017)**: organizations, brands and
  locations can be updated, and brands and locations can be archived and restored. Nothing is
  deleted.
  - New endpoints: `PATCH /v1/organizations/{organizationId}` (`organization:update`),
    `PATCH …/brands/{brandId}` (`brand:update`), `PATCH …/locations/{locationId}`
    (`location:update`; name, slug, time zone, address, opening hours; the brand is fixed), and
    `POST …/brands/{brandId}/archive|restore` (`brand:create` at the organization) and
    `POST …/locations/{locationId}/archive|restore` (`location:create` at the brand).
  - Writes are compare-and-set on a new `revision`. Responses carry an `ETag`, a stale or weak
    `If-Match` is `412`, and a lost race is `409`.
  - Archived brands and locations are read-only and take no new locations, dishes, content entries
    or media (`409 invalid_state`). A brand with active locations cannot be archived. Published
    content stays delivered.
  - Brand and location lists omit archived records unless `includeArchived=true`. Responses add
    `revision`, and brands and locations add `archivedAt`.
  - Migration `0007_hospitality_lifecycle` adds the columns. Existing rows stay active at revision
    1.
  - SDK: `organizations.update`, `brands.update|archive|restore`, `locations.update|archive|restore`,
    `includeArchived` on lists, and `WEEKDAYS`.
  - Admin: edit dialogs for brands and locations with an opening-hours editor, archive and restore,
    a "Show archived" filter, and an editable organization name.

### Security and reliability (production hardening Phase 1)

- **SEC-01**: an email address no longer links an existing account to an organization. Creating
  organizations needs the platform permission `platform:create-organization`; adding an existing
  non-member needs `platform:provision-membership` and the `userId` (ADR 0014, migration
  `0005_platform_grants`). Setup grants both to the setup administrator; upgrades grant both to the
  user who completed setup. In cloud mode nobody holds them until provisioning grants them.
  `admin grant-owner` takes `--user-id` for existing accounts (`--existing` was removed); new
  commands `find-users`, `platform-grant`, `platform-revoke`.
- **DB-02 / OPS-04**: a lost database connection no longer crashes the server. Requests answer
  `503` with `Retry-After`, readiness reports the outage, and the server recovers when the database
  returns. New settings: `ORVEN_DATABASE_CONNECT_TIMEOUT_MS`, `_IDLE_TIMEOUT_MS`,
  `_STATEMENT_TIMEOUT_MS`, `_LOCK_TIMEOUT_MS`, `_IDLE_IN_TRANSACTION_TIMEOUT_MS`,
  `_STARTUP_ATTEMPTS`, `ORVEN_SHUTDOWN_TIMEOUT_MS`. **Behaviour change**: migrations now run with
  a 10 s lock timeout and fail fast on a busy table; raise it for one run with
  `ORVEN_DATABASE_LOCK_TIMEOUT_MS`.
- **OPS-01**: the self-hosted template builds the server image locally (`orven-server:local`,
  `pull_policy: build`); no image is pulled for the server. Base images are pinned by digest, and
  `pnpm check:images` guards against regressions (ADR 0016). **Upgrade note**: if your `orven.env`
  still sets `ORVEN_IMAGE` to the old Docker Hub name, change it to `orven-server:local`.

### Added

- **Tenancy**: verified `TenantContext` (`@orven/permissions`), central tenant resolution with
  active brand/location (`X-Orven-Brand` / `X-Orven-Location`), manager role, escalation guard,
  members API. Application-level enforcement without PostgreSQL RLS (ADR 0009).
- **Setup and authentication** (`@orven/accounts`): required `ORVEN_DEPLOYMENT_MODE`, atomic
  first-run setup wizard (advisory lock), scrypt password hashing and policy, server-side sessions
  in `HttpOnly`/`SameSite=Strict` cookies, CSRF header, login/setup rate limits and lockout,
  operator recovery CLI (`admin reset-password | grant-owner | status | purge-sessions`), cloud
  provisioning contract (ADR 0010).
- **Dynamic content engine** (`@orven/content`): central sealed schema registry with field types,
  components, dynamic zones (versioned blocks with migrations) and page templates; entries as
  JSONB with draft/publish, revisions, version history and restore; signed preview links; public
  delivery with resolved references; media uploads with signature checks; gastronomy blocks
  (ADR 0011).
- **Plugins**: manifest `id`, `author`, `license`, `homepage`; configuration schemas; content
  schema contributions (`content:schema`); reserved `api:routes` / `admin:extensions`.
- Server serves the admin SPA under `/admin`; readiness fails while migrations are pending.
- **Admin**: cookie-session sign-in, setup wizard, session-expiry handling, page builder (dynamic
  zones with drag and drop, move buttons, block picker, SEO, versions, preview, publish), media
  library and members pages. The token-paste login was removed.
- **SDK**: cookie-session mode with automatic CSRF header, `withScope` (brand/location headers),
  and clients for setup, auth, access, members, content, media and delivery.
- Docs: tenancy, setup/auth, content engine and plugin architecture, guides for self-hosting,
  authentication, content, page builder, plugins and Docker.

### Changed

- `ORVEN_DEPLOYMENT_MODE` and `ORVEN_PREVIEW_SECRET` are now required server settings.
  `ORVEN_AUTH_MODE` accepts `none` and defaults to it in self-hosted mode without a local secret.
- Gastronomy use cases take a `TenantContext` instead of `(actor, organizationId)`.
- The legacy `defineContentType` API was replaced by the schema registry.
- **Delivery keeps the published slug**: entries have `publishedSlug` (migration
  `0003_published_slug`). Renaming a published entry's slug only changes its public URL when the
  change is published. Published slugs are unique per type, locale and scope. The upgrade backfills
  `published_slug` from the current slug, which is what delivery used before, so public URLs do not
  change during the upgrade.
- **Field flags are enforced by the content service**: `readOnly` values cannot be set or changed
  by clients (422 `Read-only field`), omitted `hidden` values are kept (top-level fields, groups,
  single components and block fields), and top-level `localized: false` fields are shared by all
  translations of a document. The admin marks shared fields and resets read-only values when
  duplicating a block.
- **Media is scoped**: assets belong to the organization, a brand or a location (migration
  `0004_media_scope`, composite foreign keys). `media:read` / `media:write` are checked at the
  asset's scope, lists apply the access filter in SQL, and assets outside the caller's scope answer
  404. Uploads accept `brandId` / `locationId`; the admin uploads to the edited entry's scope and
  offers a scope choice in the library. Brand and location roles can now use media.
- The page builder inserts blocks at any position ("+ Above" on each block), not only at the end.
- Docker image rebuilt as a multi-stage `node:22-alpine` build with the admin SPA, a
  lockfile-exact `pnpm deploy`, a non-root read-only runtime, a media volume and an optional CA
  build secret (256.3 MB, previously 351.6 MB). The self-hosted compose template runs migrations
  as a one-shot `migrate` job that gates server startup (ADR 0012). The real configuration file
  is now `templates/self-hosted/orven.env`.

### Security (independent review of PR #1)

- **Account pre-hijacking across organizations is blocked.** Adding a member no longer links an
  existing local account by email alone. Only organization owners and admins can create local
  accounts. An existing local account joins only if it is already a member, or if the caller
  manages members at organization level in an organization it belongs to (otherwise `403`). A
  password sent for an existing account is refused with `409` instead of being ignored.
- **OIDC emails are stored only when `email_verified` is true.**
- **`admin grant-owner` shows an existing account's memberships** and requires `--existing` to grant
  it the owner role.
- **Setup stays closed on upgraded data.** A database that already has organizations counts as
  installed (checked again under the setup lock). With `NODE_ENV=production`, setup refuses to run
  until `ORVEN_SETUP_TOKEN` is configured.
- **Block permissions survive a type swap.** Changing a block's type under the same id counts as
  removing the old block, so its permission and restricted fields apply. The restricted fields of
  removed blocks are checked too.
- **Deleting a published entry needs `content:publish`.** Media still used by any entry's draft or
  published data cannot be deleted (`409`).
- **Lockout cannot be renewed with a single failure.** Failures are counted atomically in SQL, and
  the count restarts after an expired lock.
- **The login rate limiter no longer fails closed when full.** It evicts the oldest window, keeps
  IP and email keys apart, and the self-hosted template now ships `ORVEN_TRUST_PROXY=false`.
- **Link URLs** reject whitespace, control characters and backslashes, which browsers rewrite into
  links to other hosts.
- **Malformed `/media/` paths** answer `404` instead of `500`.
- **Published-entry delivery uses the published-slug unique index** (`=`/`IS NULL` instead of
  `IS NOT DISTINCT FROM`).
- **ADR 0013** records the Phase 2 package graph, which ADR 0003's table no longer matched.

### Added (0.0.1 foundation)

- Monorepo foundation: pnpm workspaces, Turborepo tasks, shared TypeScript, ESLint and Vitest config,
  package-graph check, GitHub Actions CI (quality, integration, e2e).
- `@orven/core`: errors, UUIDv7 ids, tenancy scopes, typed event bus, module runtime.
- `@orven/logger`, `@orven/permissions` (scoped RBAC), `@orven/auth` (OIDC + local JWT),
  `@orven/content` (publication, localization, content types).
- `@orven/gastronomy`: organizations, brands, locations, dishes with EU-14 allergens, dietary
  tags, prices and opening hours; menu schemas (prepared).
- `@orven/database`: PostgreSQL schema with composite tenant keys, migrations, Kysely repositories.
- `@orven/api`: REST `/v1` with OpenAPI 3.1 and RFC 9457 errors.
- `@orven/storage` (local + S3-compatible), `@orven/plugins`, `@orven/sdk`, `@orven/testing`.
- Apps: server (with migrate, seed and token CLIs), admin (React), docs (static API reference),
  playground.
- Integration tests for the vertical slice, tenant isolation and RBAC; Playwright E2E tests for
  the admin.
- Development docker compose, production Dockerfile, self-hosted template.
- Architecture overview, 8 ADRs, roadmap, contributor docs, agent definitions.
