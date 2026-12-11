# Database, data integrity, media and storage audit

Baseline: `main` at `e357133`. This document covers audit section 7 (media and storage) and section 9 (database and data integrity). The full finding records are in `FINDINGS_REGISTER.md`.

## Method

**Scratch database.** I ran all migrations against a scratch PostgreSQL 16.15 database (`audit_db9`) and dropped it afterwards. No `audit_*` or `orven_test_*` databases remain.

**Schema drift.** I compared the live columns of all 12 tables with `packages/database/src/schema.ts`. They match exactly, so there is no drift.

**Constraint probes (`t1.sql`).** These ran inside rolled-back transactions:

- cascade and restrict behaviour on delete;
- invariants the database accepts but should reject.

**Rollback with data.** I migrated 0004, 0003 and 0002 down with rows present, then migrated back up.

**Concurrency and failure probes:**

- `race.mts`: publish and update both based on the same revision.
- `poolerr.mts`: terminate an idle pooled backend connection.

**Query plans.** I ran EXPLAIN on `findPublished`, `listPublished` and `referencesId`, with seqscan disabled.

**Signature probe (`sig.mts`).** I tested `matchesSignature` against crafted file headers.

**Repository suites.** These ran separately as part of the audit validation:

- `pnpm test:integration`: 40 database tests and 36 server tests, all passing on PostgreSQL 16.

## Assessments

| Area                         | Classification                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema and constraints       | **IMPROVE**: composite foreign keys are good. Add the DB-07 CHECKs and foreign keys, and make ON DELETE behaviour consistent (DB-06).                       |
| Transactions and concurrency | **REDESIGN (targeted)**: revision token (DB-01), dish compare-and-set (DB-03), unit of work (DB-04), references table (DB-05).                              |
| Migrations                   | **ACCEPT**: no drift; Kysely applies pending migrations in one transaction under its lock table. Document that the down migrations are destructive (DB-08). |
| Connection management        | **IMPROVE (blocking)**: no pool error listener (DB-02) and no timeouts (OPS-04).                                                                            |
| Media storage                | **IMPROVE**: orphan reconciliation, real format validation and re-encoding, metadata stripping, S3 configured from settings.                                |
| Media delivery               | **IMPROVE** now (accept, as documented, for public imagery); **REDESIGN** for confidential media (design below).                                            |

## 9. Database and data integrity

### Tenant table summary

| Table                                         | `organization_id` | Composite FK to parent                                                  | Unique constraints                                                        | ON DELETE                                 |
| --------------------------------------------- | ----------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------- |
| brands                                        | NOT NULL          | → organizations(id)                                                     | (org, slug), (org, id)                                                    | CASCADE from org                          |
| locations                                     | yes               | (org, brand) → brands                                                   | (brand, slug), (org, brand, id)                                           | CASCADE                                   |
| dishes                                        | yes               | (org, brand) → brands; org → organizations                              | (org, slug)                                                               | **RESTRICT** from brand, CASCADE from org |
| role_assignments                              | yes               | (org, brand) → brands; (org, brand, location) → locations; user → users | NULLS NOT DISTINCT (user, role, org, brand, location)                     | CASCADE                                   |
| content_entries                               | yes               | (org, brand), (org, brand, location); user FKs SET NULL                 | (org, id), (org, document, locale), partial slug keys, published-slug key | CASCADE from org/brand/location           |
| content_entry_versions                        | yes (via entry)   | (org, entry) → content_entries                                          | (entry, revision)                                                         | CASCADE                                   |
| media_assets                                  | yes               | (org, brand), (org, brand, location)                                    | (org, id), storage_key                                                    | CASCADE, **blob not deleted**             |
| installation, users, local_accounts, sessions | not tenant tables | user FK                                                                 | –                                                                         | CASCADE / SET NULL                        |

Composite foreign keys make cross-tenant parent links impossible in every tenant table. Consistency within a document and the owner scope are enforced only in the application (DB-07).

### Findings

| ID      | Sev               | Summary                                                                                                                                                                                                      | Evidence                |
| ------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| DB-01   | Medium (was High) | Publish does not advance `revision`, so a concurrent in-flight update silently unpublishes or reverts published content. The window is narrow: `update` re-checks the client's revision against a fresh row. | R-PG (`race.mts`), V    |
| DB-02   | **High**          | No `pool.on('error')`, so a terminated idle connection crashes the process.                                                                                                                                  | R-PG (`poolerr.mts`), V |
| DB-03   | Medium            | Dish updates are last-write-wins; a vanished row returns 500.                                                                                                                                                | C                       |
| DB-04   | Medium            | Shared-field sync, `members.add` and media blob+row writes are not transactional.                                                                                                                            | C                       |
| DB-05   | Medium            | The media-delete reference check is racy, does not search versions, and is a full scan.                                                                                                                      | C + EXPLAIN             |
| DB-06   | Medium            | ON DELETE is inconsistent (RESTRICT vs CASCADE); cascades orphan public blobs. Latent today.                                                                                                                 | R-PG (`t1.sql`)         |
| DB-07   | Low               | Document, owner-scope, media-key and published-column invariants are enforced only in the application.                                                                                                       | R-PG (`t1.sql`)         |
| DB-08   | Low               | Down migrations 0004 and 0002 widen access or lose data.                                                                                                                                                     | R-PG                    |
| DB-09   | Low               | Missing partial and foreign-key-side indexes; session purge has no index.                                                                                                                                    | EXPLAIN                 |
| OPS-04  | Medium            | No `connectionTimeoutMillis`, `lock_timeout` or `idle_in_transaction_session_timeout`.                                                                                                                       | C, V                    |
| OPS-05  | Medium            | Migrations run under the 30 s statement timeout with no lock timeout.                                                                                                                                        | C                       |
| PERF-01 | Medium            | The delivery list selects full JSONB for up to 200 rows.                                                                                                                                                     | C                       |

### What is done correctly

- **Setup.** `completeSetup` runs in one transaction under `pg_advisory_xact_lock`. "Installed" means an installation row or any organization exists, which closes the Phase 1 upgrade path (H2).
- **Publish.** The entry and its version row are written in one transaction.
- **Owner revocation.** It locks every organization-level owner with `FOR UPDATE` in id order. This is correct under READ COMMITTED.
- **Login failures.** They are recorded with a single atomic SQL statement (the M3 fix).
- **Pagination.** Keyset pagination uses `id > cursor` and `limit + 1`, and cursors are validated as UUIDs.
- **Delivery slug lookup.** It uses `content_entries_published_slug_key` (the M6 fix, confirmed with EXPLAIN).
- **Tenant queries.** Every one I reviewed filters by `organization_id`.
- **Migrator.** Kysely runs all pending migrations in one transaction under its lock table, so automatic migration across several replicas is serialized.

### Recommended target changes, in dependency order

1. **Make the pool safe.**
   - Add `pool.on('error')` (DB-02).
   - Add the timeouts (OPS-04).
2. **Revision semantics.**
   - Every state-changing write advances `revision` (DB-01).
   - Add a regression test for the publish/update race.
3. **Content document aggregate.**
   - Add a `content_documents(organization_id, id, content_type, brand_id, location_id, shared_data, revision)` table with a composite foreign key from entries (DB-07, CNT-01).
   - Sync shared fields in one transaction.
4. **`content_references` table**, maintained on save.
   - Media references get a foreign key with `ON DELETE RESTRICT` (DB-05, CNT-04/05, GAS-03).
5. **Consistent deletes.**
   - Scope foreign keys use RESTRICT.
   - Deletes go through the service and remove blobs.
   - Add a reconciliation job (DB-06, DB-04c).
6. **CHECK constraints** from DB-07.
7. **Dish revision and compare-and-set** (DB-03, together with GAS-02).
8. **Indexes** from DB-09 and PERF-01, verified with the benchmark plan.

## 7. Media and storage

### Current behaviour (verified)

**Upload:**

- The body limit (10 MiB + 64 KiB) is enforced before parsing, and the size is checked again in the service.
- Allowed MIME types are an allowlist; each file is checked against a magic-number signature (weak for AVIF, WebP and JPEG; MED-02).
- The storage key is `media/<organization>/<asset>.<ext>`.
- The local adapter is safe against path traversal and writes files atomically.

**Download:**

- `GET /media/*` checks the key against a strict regex and serves the bytes with:
  - `cache-control: public, max-age=31536000, immutable`
  - `nosniff`
  - CSP `default-src 'none'; sandbox`
  - `cross-origin-resource-policy: cross-origin`
- There is no authentication, scope check or database lookup (MED-01).

**Storage adapters:**

- Local and S3 adapters exist.
- S3 is configured only in code, not through settings.
- Files are always proxied through `/media/*`, buffered in memory (PERF-03).

**Lifecycle:**

- Delete removes the row first, then the blob.
- Upload writes the blob first, then the row.
- Database cascades never delete blobs (DB-04c, DB-06).

### Public media URL bypass (MED-01)

The media URL is a **bearer capability**: anyone holding `/media/<org>/<asset>.<ext>` can read the file. The following do not matter to the media route:

- the asset's scope (brand or location);
- whether the content that references it is a draft;
- whether the requester is still a member;
- whether the database row still exists.

URLs leak through several channels:

- preview links;
- browser history;
- proxy and CDN logs;
- `Referer` headers;
- former members.

Deleting an asset cannot revoke copies cached under `immutable` for up to a year. Inside a tenant, a user who can read brands A and B can reference B's media from a published A entry, and delivery will expose it. UUIDv7 carries 74 random bits, so URLs cannot be guessed, but they reveal the upload time.

**Classification:** acceptable for public website imagery if the documentation states this prominently. A release blocker for any confidential use.

### Private media design (backward compatible; do not implement before roadmap approval)

This extends `docs/development/media-security.md`, which is mostly sound. Everything below is additive.

**1. Schema** (new migration; existing rows are unchanged):

```
media_assets.visibility   text not null default 'public' check (visibility in ('public','private'))
media_assets.key_version  integer not null default 1
```

Existing assets stay `public` and keep their current URLs and behaviour.

**2. Storage layout:**

- Private objects live under `private/<organization>/<asset>-v<key_version>.<ext>`.
- `/media/*` never serves that prefix; its key regex already excludes it.

**3. Access:**

- `GET /v1/organizations/{org}/media/{id}/url` returns a short-lived signed URL. The server issues one only after `tenant.require('media:read', scopeOf(asset))`.
- The signature is an HMAC-SHA256 over `(organization_id, asset_id, key_version, brand_id, location_id, content_type, exp)`, using a dedicated secret `ORVEN_MEDIA_SIGNING_SECRET`.
- The signature carries a key id (`kid`) so the secret can be rotated.
- Expiry defaults to 5 minutes with bounded clock skew.
- The server compares signatures in constant time.

**4. Delivery route:**

- Private files are served from `GET /media-private/<org>/<asset>?v=&exp=&kid=&sig=`.
- Response headers: `cache-control: private, no-store`, `referrer-policy: no-referrer`, the same `nosniff` and sandbox CSP as public media, and `content-disposition: attachment` for non-image types.
- On S3, use presigned GET URLs with `response-content-disposition` and `response-content-type` overrides, and keep the bucket non-public.

**5. Revocation:**

- Increment `key_version` on any scope or visibility change, and on explicit revoke.
- Move the object to its new key in a transaction-safe order: copy, update the row, delete the old key.

**6. Publishing rules:**

- Publishing content that references a private asset is refused.
- Published references are checked against the **entry's** scope as well as the editor's read rights. This closes the cross-scope gap in MED-01.

**7. Changing an asset from public to private:**

- The documentation must state that copies already cached under `immutable` cannot be revoked.
- Require a CDN purge hook.
- From that change onward, issue public URLs only with a shorter, configurable cache lifetime.

**8. Signed URLs stay out of public responses.**

- Never include them in public or cacheable responses.
- Never write them to logs.

**9. Lifecycle cleanup** (mandatory):

- A reconciliation job between storage and the database.
- RESTRICT foreign keys (DB-06).
- Correct delete ordering with retries (DB-04c).

**10. Hardening for both visibilities:**

- Decode and re-encode images, which also strips EXIF/GPS (MED-02, MED-04).
- Validate the AVIF/AVIS brand.
- Reject control, format and bidi characters in file names (MED-03).
- Stream responses with Range and ETag support (PERF-03).

**Compatibility:** existing URLs, API fields and delivery output are unchanged for public assets. Only new optional fields (`visibility`) are added.

### Media findings

| ID             | Sev    | Summary                                                                                      |
| -------------- | ------ | -------------------------------------------------------------------------------------------- |
| MED-01         | Medium | Public capability URLs; no revocation; cross-scope exposure on publish.                      |
| MED-02         | Low    | Weak AVIF, WebP and JPEG signature checks; polyglot files accepted; PDFs served inline (L8). |
| MED-03         | Low    | Control and bidi characters allowed in file names (L9).                                      |
| MED-04         | Low    | EXIF and GPS metadata published.                                                             |
| PERF-03        | Medium | Media buffered fully in memory; no streaming or Range support.                               |
| DB-04c / DB-06 | Medium | Orphaned blobs stay publicly served.                                                         |

## Files inspected

- **Database package:**
  - `packages/database/src/{schema.ts, connection.ts, index.ts, errors.ts}`
  - `migrations/0001–0004`, `migrations/index.ts`
  - `repositories/{content, gastronomy, accounts, identity, shared}.ts`
  - `testing/index.ts`
  - Kysely 0.29.9 migrator and Postgres driver sources
- **Content service:** `packages/content/src/service/service.ts`, the parts covering scope, sync, lifecycle and media.
- **Storage:** `packages/storage/src/{types, local, s3}.ts`
- **API:**
  - `packages/api/src/app.ts` (body limits, `/media/*`)
  - `routes/content.ts` (media routes)
  - `schemas.ts`
- **Services:**
  - `packages/accounts/src/service.ts` (`members.add`)
  - `packages/gastronomy/src/service.ts` (dish update and delete)
- **Server:** `apps/server/src/{application, config}.ts`
- **Docs:** `docs/development/media-security.md`

## Not fully inspected

- How `apps/admin` renders file names.
- The gastronomy scope resolver.
- How plugins interact with media.
- Media volume layout with multiple replicas.
- Whether the in-memory fakes reproduce DB-01. The in-memory store implements the same compare-and-set rule, so DB-01 likely reproduces there too, but I did not run it.
- How browsers handle PDFs under the sandbox CSP.
