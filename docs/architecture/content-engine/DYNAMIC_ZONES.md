# Dynamic zones

_Fully implemented_ in `packages/content/src/engine/registry.ts` (`validateZone`,
`migrateForDelivery`) and `service/service.ts` (block-level permissions).

A **dynamic zone** is an ordered list of blocks of different types: the page builder. The core
`page` content type has one zone called `layout`.

```ts
{ name: 'layout', type: 'dynamicZone', label: 'Content', maxBlocks: 100 }
// optionally: blocks: ['hero', 'rich-text'], minBlocks: 1
```

## Block definitions

```ts
registry.registerBlock({
  type: 'call-to-action', // kebab-case
  label: 'Call to action',
  description: 'Short text with one or two buttons',
  icon: 'megaphone', // picker icon (default 'square')
  thumbnail: undefined, // optional URL or data URI for the picker
  category: 'Conversion', // picker grouping (default 'General')
  version: 1, // schema version of the block (default 1)
  fields: [
    { name: 'heading', type: 'text', required: true, maxLength: 120 },
    { name: 'actions', type: 'component', component: 'button', repeatable: true, maxItems: 2 },
  ],
  config: {}, // rendering hints, e.g. { variants: ['default', 'fullscreen'] }
  permission: undefined, // e.g. 'content:publish'
  source: 'core',
  migrations: {}, // { [fromVersion]: (data) => data }
});
```

`config`, `icon`, `thumbnail` and `category` are exposed through `registry.describe()` (and so
through the schema endpoint). They are not copied into delivered block instances.

## Block instance shape

Stored and delivered blocks look like this (`BlockInstance`):

```json
{ "id": "0b9d…", "type": "hero", "version": 2, "data": { "heading": "Welcome" }, "hidden": false }
```

| Key       | Rule                                                                                                                                                  |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`      | `BLOCK_ID_PATTERN` (`[A-Za-z0-9_-]{1,64}`), unique within the zone. Kept across edits, reordering and publishing. `createDefaults` uses random UUIDs. |
| `type`    | A registered block type.                                                                                                                              |
| `version` | Version the `data` conforms to. Older versions are migrated; newer than registered is an error.                                                       |
| `data`    | Object validated against the block's fields.                                                                                                          |
| `hidden`  | Optional. Kept in the document, ignored by required/first-block rules, never delivered.                                                               |

The instance object is strict: other keys are rejected.

## Validation rules

| Rule                                                                   | Draft | Publish |
| ---------------------------------------------------------------------- | :---: | :-----: |
| Instance shape, unique ids, known type                                 |   ✓   |    ✓    |
| Type in the zone's `blocks` list (if set)                              |   ✓   |    ✓    |
| Type in the template's `allowedBlocks` (if set)                        |   ✓   |    ✓    |
| Block count ≤ min(zone `maxBlocks` or 50, template `maxBlocks` or 200) |   ✓   |    ✓    |
| Template `uniqueBlocks`                                                |   ✓   |    ✓    |
| Block field `required`, array `minItems`                               |       |    ✓    |
| Block count ≥ max(zone `minBlocks`, template `minBlocks`)              |       |    ✓    |
| Template `requiredBlocks`, `firstBlock` (non-hidden blocks only)       |       |    ✓    |

Templates are described in [PAGE_TEMPLATES.md](PAGE_TEMPLATES.md). Without an explicit
`maxBlocks`, a zone allows `CONTENT_LIMITS.defaultMaxBlocks` (50); the absolute limit is
`CONTENT_LIMITS.maxBlocks` (200). Block data counts towards the entry depth limit (6).

Dynamic zones are allowed only at the top level of content types (checked at `seal()`), so blocks
cannot contain zones and page structures stay flat and predictable.

## Block versions and migrations

When a block definition changes incompatibly, bump `version` and register a migration keyed by the
version it upgrades **from**:

```ts
version: 2,
migrations: {
  // v1 stored the subheading as "text"
  1: (data) => {
    const { text, ...rest } = data;
    return text === undefined ? rest : { ...rest, subheading: text };
  },
},
```

`migrateBlockData` applies migrations step by step on a `structuredClone`. Migrations run when
data is validated (every save and publish, so stored data is upgraded on the next save) and when
content is delivered or previewed (`migrateForDelivery`), so old published snapshots are delivered
in the current shape. Migration keys must be integers in `1..version-1` (checked at seal); a
missing step leaves the data unchanged for that step. See
[CONTENT_VERSIONING.md](CONTENT_VERSIONING.md).

## Unknown and deleted block types

- **Writing**: an instance of an unregistered type is a validation issue
  (`Unknown block type "…"`). An editor must remove it before the entry can be saved.
- **Delivery and preview**: `migrateForDelivery` drops it and reports it in
  `unavailableBlocks: [{ zone, id, type }]`, so removing a plugin never breaks a published page.

## Block-level permissions

A block definition can set `permission`. The service requires that permission at the entry's
scope when a block of that type is **added, changed or removed** (compared by block id with the
previous data). Fields inside blocks can carry `access.update` for field-level checks. Example from
the tests: an `announcement` block with `permission: 'content:publish'` cannot be added by an
editor (`ForbiddenError`).

## Limits summary

| Limit                       | Value                                 |
| --------------------------- | ------------------------------------- |
| Blocks per zone             | 50 by default, configurable up to 200 |
| Block id                    | 1–64 characters `[A-Za-z0-9_-]`       |
| Fields per block            | 100                                   |
| Nesting depth of entry data | 6                                     |
| Entry size                  | 512 KiB                               |

## Compared with other CMSs

Conceptually this is the "dynamic zone" of Strapi and the "blocks field" of Payload: an ordered
list of typed blocks. OrvenCMS adds stable block ids, per-block schema versions with migrations,
template rules and graceful handling of removed block types at delivery time.
