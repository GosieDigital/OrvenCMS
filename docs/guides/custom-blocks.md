# Custom blocks

Developers and plugin authors add page-builder blocks by registering them in a `ContentModule`.
This guide builds a `promo-banner` block, evolves it with a migration and adds a template.

## 1. Write a content module

```ts
// src/content.ts
import type { ContentModule } from '@orven/content';

export const promotionsContentModule: ContentModule = {
  name: 'acme-promotions', // unique module name
  register(registry) {
    registry.registerBlock({
      type: 'promo-banner', // kebab-case, unique across all modules
      label: 'Promotion banner',
      description: 'Time-limited offer with featured dishes',
      icon: 'percent',
      category: 'Conversion',
      source: 'acme-promotions',
      version: 1,
      fields: [
        { name: 'title', type: 'text', label: 'Title', required: true, maxLength: 80 },
        { name: 'validUntil', type: 'date', label: 'Valid until' },
        {
          name: 'dishes',
          type: 'relationship',
          target: 'dish', // registered by gastronomyContentModule
          multiple: true,
          maxItems: 6,
          label: 'Dishes',
        },
        { name: 'action', type: 'component', component: 'button', label: 'Button' },
        {
          name: 'tone',
          type: 'select',
          label: 'Tone',
          options: ['neutral', 'highlight'],
          defaultValue: 'highlight',
        },
      ],
      config: { variants: ['banner', 'card'] },
    });
  },
};
```

Rules worth knowing:

- Field names are camelCase; options are strict (typos fail at startup).
- Reference other records by id with `relationship` (`dish`, `location`, `brand`, `entry`) or
  `media`. Never copy prices or allergens into block fields; delivery resolves them live.
- Blocks cannot contain dynamic zones; use components, groups and arrays (nesting depth ≤6 per
  entry).
- Set `permission: 'content:publish'` to restrict who may add, change or remove the block, or
  `access: { update: 'content:publish' }` on a top-level block field.
- `config` is exposed in the schema description (`describe()`) as a rendering hint; it is not
  copied into each delivered block.

## 2. Register the module

Add the module to the registry in the composition root. Order does not matter, but every
component and reference target the block uses must be registered by some module before `seal()`:

```ts
const registry = createSchemaRegistry()
  .use(coreContentModule) // provides the 'button' component
  .use(gastronomyContentModule) // provides the 'dish' reference target
  .use(promotionsContentModule)
  .seal(); // throws ConfigurationError listing every problem
```

Plugins contributing content modules through their manifest (`definePlugin`) is _Prepared_ but not
implemented yet; until then, register plugin modules in the composition root. Plugins are not
sandboxed (ADR 0008): only install plugins you trust.

The block now appears in `describe().blocks` with `source: 'acme-promotions'`, can be used in any
dynamic zone that does not restrict `blocks`, and in templates without an `allowedBlocks` list.

## 3. Change the block safely: versions and migrations

Renaming `title` to `headline` would break stored pages. Bump the version and add a migration keyed
by the version it upgrades **from**:

```ts
registry.registerBlock({
  type: 'promo-banner',
  // …same metadata…
  version: 2,
  fields: [
    { name: 'headline', type: 'text', label: 'Headline', required: true, maxLength: 80 },
    // …other fields unchanged…
  ],
  migrations: {
    1: (data) => {
      const { title, ...rest } = data;
      return title === undefined ? rest : { ...rest, headline: title };
    },
  },
});
```

- Stored blocks with `version: 1` are migrated when the entry is validated (saved, published,
  restored) and when it is delivered or previewed. Published pages keep working without
  republishing.
- Migrations get a cloned object and must return plain JSON. Keep them pure and total: handle
  missing fields.
- Keep old migrations forever (`1`, `2`, …) so any stored version can be upgraded.
- Adding an optional field needs no version bump. Adding a required field does not break drafts
  but blocks publishing until editors fill it, so consider a default via migration.

## 4. Optional: a template using the block

```ts
registry.registerTemplate({
  name: 'promotionPage',
  label: 'Promotion page',
  contentTypes: ['page'], // offer it on the core page type
  requiredBlocks: ['promo-banner'],
  uniqueBlocks: ['promo-banner'],
  firstBlock: ['hero', 'promo-banner'],
  defaultBlocks: [{ type: 'promo-banner', data: {} }],
  maxBlocks: 20,
  layout: { width: 'full' },
  source: 'acme-promotions',
});
```

## 5. Test it

```ts
import { coreContentModule, createSchemaRegistry } from '@orven/content';
import { gastronomyContentModule } from '@orven/gastronomy';
import { describe, expect, it } from 'vitest';
import { promotionsContentModule } from './content.js';

const registry = createSchemaRegistry()
  .use(coreContentModule)
  .use(gastronomyContentModule)
  .use(promotionsContentModule)
  .seal();

describe('promo-banner', () => {
  it('migrates version 1 data', () => {
    const result = registry.validateEntry(
      'page',
      {
        layout: [
          { id: 'promo-1', type: 'promo-banner', version: 1, data: { title: 'Pasta week' } },
        ],
      },
      { mode: 'publish', template: 'standard' },
    );
    expect(result.issues).toEqual([]);
    expect(result.data.layout).toEqual([
      expect.objectContaining({
        version: 2,
        data: expect.objectContaining({ headline: 'Pasta week' }),
      }),
    ]);
  });
});
```

Also test: sealing succeeds, required fields fail in `publish` mode, unsafe URLs are rejected, and
removing the module makes `migrateForDelivery` report the block in `unavailableBlocks`.

Frontends render the block by `type`, read `data`, and look up `dishes[].id` in
`included.dish`.
