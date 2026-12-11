# Schema registry

_Fully implemented_ in `packages/content/src/engine/registry.ts`.

The schema registry is the single source of truth for content types, components, blocks,
templates, field types and reference targets. It is built once at startup from code and is
read-only afterwards.

## Building a registry

```ts
import { coreContentModule, createSchemaRegistry } from '@orven/content';
import { gastronomyContentModule } from '@orven/gastronomy';

const registry = createSchemaRegistry() // builtin field types + 'media' and 'entry' targets
  .use(coreContentModule)
  .use(gastronomyContentModule)
  .seal(); // validates everything, returns SchemaRegistry
```

`SchemaRegistryBuilder` methods (all chainable):

| Method                         | Registers                                                        |
| ------------------------------ | ---------------------------------------------------------------- |
| `registerFieldType(def)`       | a field type (`FieldTypeDefinition`)                             |
| `registerReferenceTarget(def)` | a target for `relationship` fields, e.g. `dish`                  |
| `registerComponent(def)`       | a component                                                      |
| `registerBlock(def)`           | a page-builder block (with optional `migrations`)                |
| `registerContentType(def)`     | a content type                                                   |
| `registerTemplate(def)`        | a page template                                                  |
| `use(module)`                  | calls `module.register(builder)`; a module name may be used once |
| `seal()`                       | validates and returns the `SchemaRegistry`                       |

A `ContentModule` is `{ name, register(registry) }`. Duplicate names of any kind, registering after
`seal()` and sealing twice throw `ConfigurationError`. Registration order does not matter: all
cross-references are resolved at seal time.

## What `seal()` validates

All problems are collected and thrown together as one `ConfigurationError` (the first five are in
the message, all are in its details), so a broken definition stops the server at startup:

- Each definition against its Zod schema (`contentTypeDefinitionSchema`, `blockDefinitionSchema`,
  `componentDefinitionSchema`, `templateDefinitionSchema`).
- Each field: known type, strict options (base + type options), unique names, valid `condition`
  sibling, known `access` permission, known `relationship` target, options accepted by the type's
  value schema (for example a valid `pattern`).
- Dynamic zones only at the top level of content types.
- Unknown components, blocks (in zones and templates) and templates.
- Templates: listed `contentTypes` must exist (the template is then added to their `templates`),
  and every content type using a template must have a dynamic zone named as the template's `zone`.
- Component cycles and nesting depth (≤4).
- Block migrations keyed `1..version-1`.
- Template `defaultBlocks` must be valid drafts of their block type.

## The sealed registry

| Member                                                                  | Purpose                                                                            |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `contentTypes`, `blocks`, `components`, `templates`, `referenceTargets` | frozen lists                                                                       |
| `getContentType(name)` / `findContentType(name)`                        | throws `NotFoundError` / returns `undefined`                                       |
| `getBlock`, `getComponent`, `getTemplate`                               | lookups                                                                            |
| `validateEntry(type, data, { mode, template })`                         | returns `{ data, references, blockTypes, issues }`, never throws for data problems |
| `assertValidEntry(...)`                                                 | same, throws `ValidationError` when there are issues                               |
| `createDefaults(type, template?)`                                       | initial data: top-level `defaultValue`s and the template's default blocks          |
| `migrateForDelivery(type, data)`                                        | upgrades block versions, drops hidden and unknown blocks                           |
| `describe()`                                                            | JSON description (`RegistryDescription`)                                           |

### Validation modes

`ValidationMode` is `'draft'` or `'publish'`. Both check structure, types, options, unknown keys,
limits, block types and template allow-lists. Only `publish` checks `required`, `minItems`,
`minBlocks`, template `requiredBlocks` and `firstBlock`. Drafts can therefore be saved incomplete
but never malformed.

`data` in the result is normalized: block versions are upgraded and only known fields are kept.
`references` lists every `media` / `relationship` id with its path; `blockTypes` lists the block
types used.

If the content type has templates, a template is required; it must be one of the type's templates.

### `describe()`

Returns `limits`, `fieldTypes` (type, label, description, kind, source), `referenceTargets`,
`components`, `blocks` (without `migrations`), `contentTypes` and `templates`. The output is plain
JSON; the admin generates editors from it and SDKs can generate types from it. The content service
exposes it as `service.schema()`; the REST route `GET /v1/content/schema` is being built.

## Where schemas come from: code, admin or hybrid

| Approach          | Strengths                                                                                                                       | Weaknesses                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Code-defined**  | Reviewed in pull requests, versioned with the code that renders it, typed, tested, migrations in code, identical across tenants | Changing a schema needs a deploy                                                                                                  |
| **Admin-created** | Editors add types without a developer                                                                                           | Schema drift per tenant, no review, runtime migrations, a privileged UI that can break content and frontends, more attack surface |
| **Hybrid**        | Code defines the platform, tenants extend                                                                                       | Two sources of truth, conflict and migration rules for both                                                                       |

**Chosen: code-defined.** Schemas come from the core module, the gastronomy module and (planned)
plugins through `ContentModule`s. The frontend can never define or change schemas; it only reads
`describe()`. Admin-created schemas are _Not yet implemented_. Definitions are already plain JSON
so a later hybrid model could store additional definitions, but that needs its own ADR (see
[ADR 0011](../decisions/0011-dynamic-content-engine.md)). Code-first configuration is similar in
spirit to Payload; Strapi-style schema building in the admin is deliberately not offered.

## Plugins

`ContentModule` is the intended extension point for plugins (see
[custom blocks guide](../../guides/custom-blocks.md)). Wiring a plugin's content module through
`definePlugin` is _Prepared_ but not implemented: today modules are passed to the registry in the
composition root. Plugins run unsandboxed (ADR 0008).
