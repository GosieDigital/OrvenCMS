# JSON content model

Content entries store their fields as validated JSON (`jsonb`) in PostgreSQL. Business data that
other features query, join or constrain stays relational. This page explains the split, the
limits and the safety rules. _Fully implemented_ (migration
`packages/database/src/migrations/0002_setup_auth_content.ts`, validation in
`packages/content/src/engine`).

## What is JSONB and what is relational

| Data                                                                                                                       | Storage                                    | Why                                                                       |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------- |
| Entry metadata: organization, brand, location, type, document, locale, template, title, slug, status, revision, timestamps | Columns of `content_entries`               | Tenancy, uniqueness, listing and lookups need SQL constraints and indexes |
| Entry fields (working copy)                                                                                                | `content_entries.data` (`jsonb`, object)   | Shape is defined by code-registered content types; no migration per type  |
| Published snapshot                                                                                                         | `content_entries.published_data` (`jsonb`) | Delivery reads one row; drafts never leak                                 |
| Published history                                                                                                          | `content_entry_versions.data` (`jsonb`)    | Immutable copies per published revision                                   |
| Dishes, prices, allergens, locations, opening hours, brands                                                                | Gastronomy tables                          | Owned by the domain; content references them by id                        |
| Media metadata                                                                                                             | `media_assets` (bytes in a `MediaStore`)   | Relational metadata, tenant key, unique storage key                       |

**Rule: content JSON stores ids only.** A `featured-dishes` block stores
`{ "dishes": [{ "id": "…" }] }`, never a name or price. The service resolves ids at read time
through `ReferenceResolver`s and returns the records in `included`, so prices, allergens and
opening hours are always live and a dish is maintained in exactly one place.

Consequences:

- There is no foreign key from JSON to the referenced row. References are verified on every save
  and publish (`assertReferencesExist`); at delivery, a reference whose record was deleted or is
  not visible is simply missing from `included`. Frontends must tolerate that.
- Querying inside content JSON (for example "all pages that show dish X") is not supported by an
  index today.

## Table constraints

`content_entries`:

- `organization_id` references `organizations`; `(organization_id, brand_id)` references `brands`
  and `(organization_id, brand_id, location_id)` references `locations` (composite keys: an entry
  cannot be attached to another tenant's brand or location). `location_id` requires `brand_id`.
- `UNIQUE (organization_id, document_id, locale)`: one entry per document and locale.
- `content_entries_slug_key`: unique `(organization_id, content_type, locale, brand_id, location_id, slug)`
  where `slug IS NOT NULL`, `NULLS NOT DISTINCT` (collection types).
- `content_entries_single_key`: unique `(organization_id, content_type, locale, brand_id, location_id)`
  where `slug IS NULL` (single types: one per scope and locale).
- Checks: `data` and `published_data` are JSON objects; `status = 'published'` requires
  `published_data`; `content_type`, `locale` and `slug` match the same patterns as the Zod schemas.

- `content_entries_published_slug_key`: unique `(organization_id, content_type, locale, brand_id,
location_id, published_slug)` where `published_slug IS NOT NULL`, `NULLS NOT DISTINCT`. Delivery
  looks entries up by `published_slug`, the slug of the published snapshot, so renaming a draft
  takes effect only on the next publish (migration `0003_published_slug`).

`content_entry_versions` references `(organization_id, entry_id)` and is unique per
`(entry_id, revision)`. `media_assets` is unique per `storage_key` and `(organization_id, id)`, and
has optional `brand_id` / `location_id` with the same composite foreign keys and scope check as
entries (migration `0004_media_scope`).

## Limits

All limits are in `CONTENT_LIMITS` (`engine/limits.ts`) and are part of `describe()`:

| Limit               | Value   | Enforced                                          |
| ------------------- | ------- | ------------------------------------------------- |
| `maxEntryBytes`     | 512 KiB | Serialized `data`, before validation              |
| `maxDepth`          | 6       | Groups, arrays, components and blocks per entry   |
| `maxComponentDepth` | 4       | Component nesting at seal time                    |
| `defaultMaxBlocks`  | 50      | Per zone without explicit `maxBlocks`             |
| `maxBlocks`         | 200     | Absolute per zone                                 |
| `maxArrayItems`     | 200     | Arrays and repeatable components                  |
| `maxFields`         | 100     | Per content type, component, block or group       |
| `maxJsonFieldBytes` | 32 KiB  | Upper bound of a `json` field's `maxBytes`        |
| `maxJsonFieldDepth` | 10      | `json` fields, `defaultValue`, conditions, config |

Changing a limit is a compatibility decision: lowering one can make stored content invalid.

## Safety

- **No HTML, no executable code.** Rich text is a structured document with strict node shapes;
  the `json` field is data only and never evaluated. Frontends render content with their own
  components.
- **Safe URLs.** `url` fields and rich text links accept only `http(s)://`, `mailto:`, `tel:`,
  relative paths (`/…`, not `//…`) and `#anchors` (`SAFE_URL_PATTERN`). `javascript:` and `data:`
  are rejected.
- **Plain JSON only.** `isJsonValue` rejects functions, class instances, symbols, `undefined`,
  non-finite numbers and `__proto__` keys. `isPlainObject` accepts only plain or null-prototype
  objects.
- **Strict shapes.** Unknown keys in entry data, block instances, rich text nodes and field options
  are issues, not silently dropped.
- **Bounded size and depth** (above), so validation and delivery cost is predictable.
- **Media.** Uploads accept JPEG, PNG, WebP, GIF, AVIF and PDF up to 10 MiB (`MEDIA_LIMITS`),
  verified by magic bytes (`matchesSignature`). SVG is rejected because it can carry scripts. The
  storage key is `media/<organizationId>/<assetId>.<ext>`; the original file name is metadata only.
