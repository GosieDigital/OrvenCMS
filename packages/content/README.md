# @orven/content

Generic content engine. Owner: **content-engineer**. Architecture:
[docs/architecture/content-engine](../../docs/architecture/content-engine/CONTENT_ARCHITECTURE.md).

- **Schema registry** (`createSchemaRegistry().use(module)…seal()`): field types, components,
  blocks (versioned, with data migrations), page templates and content types. Defined in code on
  the server and sealed at startup; clients cannot define schemas.
- **Validation** of entry data in draft and publish mode, reference extraction, delivery migration.
- **Content service** (`createContentService`): entries with revisions, draft/publish snapshots,
  version history and restore, signed preview, public delivery with resolved references, media.
  Every use case takes a verified `TenantContext`.
- `coreContentModule`: page, blog post, event and site settings types; hero, text, gallery and other
  blocks.
- Publication statuses and locale helpers (`resolveLocalized`).
- In-memory repositories for tests: `@orven/content/testing`.

The 0.0.1 `defineContentType` / `compileEntrySchema` API was replaced by the registry.
