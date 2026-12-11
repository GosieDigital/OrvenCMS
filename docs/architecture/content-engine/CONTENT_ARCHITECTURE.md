# Content architecture

The dynamic content engine lets OrvenCMS store structured, page-builder style content (pages, blog
posts, events, site settings and anything a module or plugin defines) without a database migration
per content type. It lives in `@orven/content`; hospitality blocks live in `@orven/gastronomy`.

Decision record: [ADR 0011](../decisions/0011-dynamic-content-engine.md).

## Status

| Part                                                                                  | Status                                                             |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Schema registry, field types, components, dynamic zones, templates                    | _Fully implemented_ (`packages/content/src/engine`)                |
| Core library (`coreContentModule`) and gastronomy library (`gastronomyContentModule`) | _Fully implemented_                                                |
| Content service: drafts, publish, versions, preview, delivery, media                  | _Fully implemented_ (unit-tested with in-memory repositories)      |
| Storage tables (`content_entries`, `content_entry_versions`, `media_assets`)          | _Fully implemented_ (migration `0002_setup_auth_content`)          |
| PostgreSQL repositories, REST routes, preview tokens, admin page builder              | _Foundation created_ (being built; see below)                      |
| Content modules contributed by plugins through the plugin manifest                    | _Prepared_ (the `ContentModule` contract exists; no plugin wiring) |
| Admin-created (database-stored) schemas                                               | _Not yet implemented_ (by design, see ADR 0011)                    |

## Layers

```mermaid
flowchart TB
  subgraph Definitions["Code-defined schema (startup)"]
    core[coreContentModule]
    gastro[gastronomyContentModule]
    plugin["plugin ContentModule (prepared)"]
  end
  core & gastro & plugin -->|use| builder[SchemaRegistryBuilder]
  builder -->|seal| registry[(SchemaRegistry<br/>read-only)]

  subgraph Service["createContentService (@orven/content)"]
    entries[entries: create / update / publish / unpublish / restoreVersion / preview]
    delivery[delivery: get / list]
    media[media: upload / list / get / updateAlt / delete]
  end
  registry --> Service

  Service -->|ContentEntryRepository| db[(PostgreSQL<br/>content_entries JSONB<br/>content_entry_versions)]
  Service -->|ReferenceResolver per target| resolvers[dish / location / brand / entry / media]
  resolvers --> relational[(Relational tables:<br/>dishes, locations, brands, media_assets)]
  Service -->|ScopeResolver| scope[brand / location ownership check]

  api["REST API (being built)"] --> Service
  admin["Admin page builder (being built)"] --> api
  frontend["Public frontends"] -->|delivery + preview| api
```

1. **Definitions** (`engine/definitions.ts`, `engine/fields.ts`): Zod schemas for content types,
   components, blocks, templates and fields. Definitions are plain JSON data (block migrations are
   the only functions).
2. **Registry** (`engine/registry.ts`): `createSchemaRegistry()` returns a builder. Modules register
   definitions, `seal()` validates everything and returns an immutable `SchemaRegistry` that
   validates entry data, creates defaults, migrates blocks and describes itself as JSON.
3. **Service** (`service/service.ts`): `createContentService(deps)` holds the use cases. It performs
   tenancy and permission checks, calls the registry, verifies references through
   `ReferenceResolver` ports and persists through `ContentEntryRepository`.
4. **Ports** (`service/ports.ts`): repositories, resolvers, `ScopeResolver`, `MediaStore`.
   In-memory implementations live under `@orven/content/testing`.
5. **Modules**: `coreContentModule` (`library/core-module.ts`) and `gastronomyContentModule`
   (`packages/gastronomy/src/content.ts`), which also provides
   `createGastronomyReferenceResolvers` and `createGastronomyScopeResolver`.

The composition root (`apps/server`) assembles the registry and the service. That wiring is
being added together with the REST routes.

## Data flow

```text
create ─▶ validate (draft) ─▶ store working copy ─▶ update* ─▶ publish (strict) ─▶ snapshot + version ─▶ deliver
```

**Create** (`service.entries.create(tenant, input)`)

1. `assertTenantContext(tenant)`; the organization comes from the verified context, never from input.
2. `resolveScope` verifies `brandId` / `locationId` belong to the organization; the result must
   match the requested ids exactly. Then `tenant.require('content:create', scope)`.
3. The content type must allow that scope level (`scopes`), collection types need a slug, single
   types must not have one.
4. A translation (`documentId` given) must join an existing, readable document of the same type
   and scope.
5. Template defaults to the content type's first template. Without `data`, the registry's
   `createDefaults` seeds field defaults and the template's default blocks.
6. `registry.assertValidEntry(..., { mode: 'draft' })`, block- and field-level permission checks,
   and reference existence checks (draft mode, with the editor's access).
7. Stored with `status: 'draft'`, `revision: 1`, `schemaVersion = contentType.version`.

**Update** requires the `revision` the change is based on; a stale revision is a `ConflictError`.

**Publish** validates the draft in `publish` mode (required fields, template rules, `minBlocks`,
`minItems`), re-checks references and writes the entry plus a `content_entry_versions` row in one
repository call. The published snapshot (`publishedData`, `publishedTitle`, `publishedTemplate`,
`publishedRevision`) is what delivery reads; later draft edits never affect it.

**Deliver** (`service.delivery.get(organizationId, lookup)`) loads the published snapshot,
upgrades old block versions and drops hidden or unregistered blocks (`migrateForDelivery`),
collects references and resolves them in `published` mode into an `included` map:

```json
{
  "entry": {
    "id": "…",
    "contentType": "page",
    "locale": "en",
    "title": "Berlin Mitte",
    "slug": "berlin-mitte",
    "template": "locationPage",
    "layout": {},
    "status": "published",
    "…": "…"
  },
  "data": {
    "layout": [
      {
        "id": "…",
        "type": "featured-dishes",
        "version": 1,
        "data": { "dishes": [{ "id": "0190…" }] }
      }
    ]
  },
  "included": {
    "dish": {
      "0190…": {
        "name": "Tagliatelle al ragù",
        "basePrice": { "amountMinor": 1450, "currency": "EUR" }
      }
    }
  },
  "unavailableBlocks": []
}
```

## HTTP surface (being built)

The following routes are the intended REST surface; they are implemented in `@orven/api` right
now. The OpenAPI document is the source of truth once they land.

| Route                                                             | Purpose                                                               |
| ----------------------------------------------------------------- | --------------------------------------------------------------------- |
| `GET /v1/content/schema`                                          | `registry.describe()` for editors and SDKs                            |
| `/v1/organizations/{organizationId}/content/entries`              | list, create                                                          |
| `/v1/organizations/{organizationId}/content/entries/{id}`         | get, update, delete                                                   |
| `…/entries/{id}/publish`, `…/unpublish`                           | publication                                                           |
| `…/entries/{id}/versions`                                         | published version history                                             |
| `…/entries/{id}/preview-token`                                    | short-lived signed preview token                                      |
| `GET /delivery/{organizationSlug}/{contentType}[/{slug}]?locale=` | public delivery of published snapshots                                |
| `GET /preview?token=`                                             | draft preview, see [PREVIEW_ARCHITECTURE.md](PREVIEW_ARCHITECTURE.md) |

## Security properties

- Tenancy: every use case derives the organization from the verified `TenantContext`; entries
  outside the caller's scope are reported as not found (ADR 0006).
- Content is JSON data only: no HTML, no executable code, safe URL schemes, `__proto__` rejected,
  size and depth limits (see [JSON_CONTENT_MODEL.md](JSON_CONTENT_MODEL.md)).
- Content stores ids of dishes, locations, brands, media and entries; references are verified on
  every save and resolved at read time, so they cannot point into another organization.
- Public delivery only reads published snapshots and resolves only publicly visible records
  (for example published dishes).
- Media uploads are restricted to raster images and PDF, checked by magic bytes; SVG is rejected.

## Further reading

[FIELD_SYSTEM.md](FIELD_SYSTEM.md) · [COMPONENT_SYSTEM.md](COMPONENT_SYSTEM.md) ·
[DYNAMIC_ZONES.md](DYNAMIC_ZONES.md) · [JSON_CONTENT_MODEL.md](JSON_CONTENT_MODEL.md) ·
[SCHEMA_REGISTRY.md](SCHEMA_REGISTRY.md) · [CONTENT_VERSIONING.md](CONTENT_VERSIONING.md) ·
[PAGE_TEMPLATES.md](PAGE_TEMPLATES.md) · [PREVIEW_ARCHITECTURE.md](PREVIEW_ARCHITECTURE.md) ·
[LOCALIZATION.md](LOCALIZATION.md)
