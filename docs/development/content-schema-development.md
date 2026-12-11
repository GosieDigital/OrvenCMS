# Content schema development

How to add and change content types, blocks, components and templates without breaking stored or
published content. Background: [SCHEMA_REGISTRY.md](../architecture/content-engine/SCHEMA_REGISTRY.md)
and [CONTENT_VERSIONING.md](../architecture/content-engine/CONTENT_VERSIONING.md).

## Where definitions live

| Definitions                                          | File                                          | Owner            |
| ---------------------------------------------------- | --------------------------------------------- | ---------------- |
| Generic components, blocks, content types, templates | `packages/content/src/library/core-module.ts` | content-engineer |
| Hospitality blocks, templates, reference targets     | `packages/gastronomy/src/content.ts`          | gastronomy owner |
| Plugin blocks                                        | the plugin's own `ContentModule`              | plugin author    |

Hospitality concepts never go into `@orven/content`. Definitions are data plus pure migration
functions: no I/O, no environment access.

## Safe and unsafe changes

| Change                                                   | Safe?  | What to do                                                                                   |
| -------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------- |
| Add a block, component, content type or template         | yes    | Register it; add tests                                                                       |
| Add an optional field                                    | yes    | No version bump needed                                                                       |
| Relax a limit (longer `maxLength`, more `maxItems`)      | yes    |                                                                                              |
| Add a `required` field                                   | partly | Drafts stay valid; publishing fails until filled. Prefer a block migration that sets a value |
| Rename or restructure a **block** field                  | no     | Bump block `version`, add a migration from the previous version                              |
| Remove a block field                                     | no     | Bump `version`, add a migration that deletes the key (unknown keys fail validation)          |
| Tighten a limit or remove a select option                | no     | Migration for blocks; data migration for content type fields                                 |
| Rename or remove a **content type** field                | no     | Bump content type `version` and ship a data migration (no engine support yet; see below)     |
| Remove a block type                                      | partly | Delivery drops it (`unavailableBlocks`); editors must remove it before the next save         |
| Rename a block type, component, content type or template | no     | Treat as remove + add with a data migration                                                  |
| Change `CONTENT_LIMITS`                                  | no     | Compatibility decision; lowering can invalidate stored content                               |

Content-type-level migrations keyed by `schemaVersion` are _Not yet implemented_. Until they are,
rename or remove top-level fields only with a one-off data migration over `content_entries.data`
(and decide explicitly about `published_data` and `content_entry_versions`), reviewed by the
database-engineer. Note that delivery passes unknown top-level keys of old published snapshots
through unchanged.

## Block migration rules

- Key by the version you upgrade **from**; keys must be `1..version-1` (checked at seal).
- Never edit or delete an old migration once released.
- Pure, total functions on plain JSON; handle missing keys; no I/O.
- The result is validated against the new fields, so a migration bug shows up as a validation issue
  with a path.

## Checklist for a change

1. Change the definition in the owning module.
2. Bump block `version` (with migration) or content type `version` when the change is not
   backwards compatible.
3. Run the registry: `createSchemaRegistry().use(...).seal()` must not throw. Every unit test that
   seals the registry covers this.
4. Write tests (below).
5. Check `describe()` output changes, since the admin generates editors from it and the schema
   endpoint exposes it. If the REST schema changes, the OpenAPI test in `@orven/api` must pass.
6. Update the docs in `docs/architecture/content-engine/` and `CHANGELOG.md`.

## Tests to write

Put them next to the module (`*.test.ts`), using `@orven/content/testing` for repositories:

- **Seal**: the module seals together with the modules it depends on; invalid variants
  (unknown component, bad option) throw `ConfigurationError`.
- **Draft vs publish**: missing required fields pass in `draft` and fail in `publish`, with the
  expected `path`.
- **Template rules**: required, unique, first and allowed blocks; `createDefaults` produces the
  expected block types.
- **Migrations**: data stored at every old version validates and has the expected shape at the
  current version; `migrateForDelivery` upgrades published data.
- **Safety**: unsafe URLs, unknown keys and HTML-like input in rich text are rejected.
- **References**: ids of another organization or unknown ids are rejected on save
  (`Invalid references`); in delivery, unpublished records are absent from `included`.
- **Permissions**: blocks or fields with `permission` / `access` reject callers without that
  permission.

Commands:

```bash
pnpm --filter @orven/content test
pnpm --filter @orven/gastronomy test
pnpm check:graph && pnpm lint && pnpm typecheck
```

Existing examples: `packages/content/src/engine/registry.test.ts`,
`packages/content/src/service/service.test.ts`, `packages/gastronomy/src/content.test.ts`.
