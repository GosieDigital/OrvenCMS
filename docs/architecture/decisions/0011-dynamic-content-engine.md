# 0011 – Code-defined dynamic content engine with JSON documents

- Status: Accepted
- Date: 2026-12-08

## Context

Restaurants need more than dishes and locations: home pages, location pages, landing pages for
promotions, blog posts, events and site settings. Editors want to compose pages from blocks (hero,
text, featured dishes, opening hours) without a developer, while developers need predictable,
typed content that frontends can render safely. Hospitality data (dishes, prices, allergens,
opening hours) already lives in relational tables and must not be duplicated into pages. The
platform is multi-tenant (ADR 0006), so content, references and permissions must respect
organization, brand and location scopes.

Questions to answer: how content types are defined, how flexible page content is stored, how it
relates to domain data, and how drafts, publishing, preview and schema evolution work.

## Decision

1. **Code-defined schema registry.** Content types, components, blocks, templates, field types and
   reference targets are registered in code through `ContentModule`s (`coreContentModule`,
   `gastronomyContentModule`, later plugins) on `createSchemaRegistry()`. `seal()` validates every
   definition and cross-reference at startup and returns a read-only `SchemaRegistry`. The admin
   reads the schema through `describe()`; **the frontend can never define or change schemas**.
2. **Content as validated JSON.** Entry fields are stored in `content_entries.data` (`jsonb`) and
   validated by the registry with Zod on every write. Metadata that needs constraints (tenant,
   scope, type, locale, slug, status, revision) is relational. Content stores **ids only** for
   dishes, locations, brands, media and other entries; references are verified on save and
   resolved at read time through `ReferenceResolver` ports into an `included` map.
3. **Page building with dynamic zones, components and templates.** A dynamic zone is an ordered
   list of typed block instances with stable ids and per-block versions. Components are reusable
   field groups. Templates constrain a zone (allowed, required, unique, first and default blocks,
   counts) and carry layout hints. Hard limits bound size, depth and counts.
4. **Drafts, snapshots and versions.** Each entry has a working copy and a published snapshot in
   the same row; publishing validates strictly (required fields, template rules), writes the
   snapshot and appends an immutable version. Updates use optimistic concurrency on `revision`.
5. **Evolution through block migrations.** Blocks carry a `version`; migrations upgrade stored data
   on validation and on delivery. Blocks of removed types are dropped from delivery and reported
   in `unavailableBlocks`.
6. **Document-per-locale localization.** Each locale is its own entry; translations share a
   `documentId`.
7. **Security by construction.** No HTML (rich text is a structured document), safe URL schemes,
   plain JSON only, block- and field-level permissions, tenancy checks in every use case, public
   delivery from published snapshots and publicly visible references only, preview through
   short-lived HMAC-signed tokens that re-check the issuing user's access.

## Consequences

- New content types and blocks need no database migration, only code and a deploy. Schemas are
  reviewed, tested and versioned with the frontends that render them.
- A misconfigured definition fails at startup with all problems listed, not at runtime.
- Prices, allergens and opening hours are always live in delivered pages; content cannot drift
  from the menu. The cost is a resolver call per reference target on each read and no database
  foreign keys from JSON, so deleted records disappear from `included` instead of failing.
- Querying inside content JSON is limited; listing and lookups use the relational columns.
- Removing or changing a block requires a migration or tolerating `unavailableBlocks`; changing
  content type fields incompatibly needs a data migration (content-type migrations keyed by
  `schemaVersion` are not implemented yet).
- Tenants cannot create their own content types. This is a deliberate limitation for now.
- Per-locale documents duplicate shared values across translations.

## Alternatives considered

- **Table per content type** (generated columns/migrations per type): strong typing in SQL, but a
  migration for every schema change, hard to support plugins and page-builder blocks.
- **Entity–attribute–value tables**: flexible but slow, hard to validate and to query, and complex
  for nested blocks.
- **Admin-created schemas stored in the database** (as offered by Strapi's content-type builder):
  editors can add types without a developer, but schemas drift per tenant, escape code review and
  require runtime migrations and a powerful privileged UI. Definitions are plain JSON, so a hybrid
  model (code-defined core plus stored tenant extensions) remains possible and would get its own
  ADR.
- **Rich text as HTML or Markdown**: familiar, but HTML needs sanitizing on every render and
  allows executable markup; a structured document lets every frontend render safely.
- **Copying domain data into content** (denormalized pages): faster reads, but stale prices and
  allergens, which is a legal risk for restaurants.
- **Field-level localization** (one document with per-field locale maps): good for identical
  structures, but pages in different markets often differ in structure and publish independently.
