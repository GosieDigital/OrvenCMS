# Page templates

_Fully implemented_ in `packages/content/src/engine/definitions.ts` (`templateDefinitionSchema`)
and `registry.ts` (`validateZone`, `createDefaults`).

Templates give editors **controlled flexibility**: an editor composes a page freely from blocks,
but the template decides which blocks are allowed, which are mandatory, how many there may be and
how the page starts. Frontends receive layout hints with the content.

## Definition

```ts
registry.registerTemplate({
  name: 'landing', // camelCase
  label: 'Landing page',
  description: 'Starts with a hero and ends with a call to action',
  icon: 'layout', // default
  zone: 'layout', // dynamic zone the template governs (default 'layout')
  contentTypes: [], // add this template to other content types (see below)
  allowedBlocks: undefined, // omitted = everything the zone allows
  requiredBlocks: ['hero'], // must be present (and not hidden) to publish
  uniqueBlocks: ['hero'], // at most once
  firstBlock: ['hero'], // first non-hidden block must be one of these (publish)
  defaultBlocks: [
    { type: 'hero', data: {} },
    { type: 'call-to-action', data: {} },
  ],
  minBlocks: 0, // checked on publish
  maxBlocks: 30, // ≤200
  layout: { width: 'full' }, // delivered as entry.layout
  source: 'core',
});
```

## Rules

| Option           | Checked              | Effect                                                                     |
| ---------------- | -------------------- | -------------------------------------------------------------------------- |
| `allowedBlocks`  | draft and publish    | Other block types are rejected (in addition to the zone's `blocks`)        |
| `uniqueBlocks`   | draft and publish    | Type may appear at most once (hidden blocks count)                         |
| `maxBlocks`      | draft and publish    | Effective max = min(zone max or 50, template max)                          |
| `minBlocks`      | publish              | Effective min = max(zone min, template min)                                |
| `requiredBlocks` | publish              | A non-hidden block of each type must exist                                 |
| `firstBlock`     | publish              | The first non-hidden block must be one of the listed types                 |
| `defaultBlocks`  | entry creation       | Seeded by `createDefaults` with new block ids; validated as drafts at seal |
| `layout`         | delivery and preview | Returned as `entry.layout` in `ResolvedContent`                            |

A template applies only to its `zone`; other zones of the content type are unaffected.

## Templates and content types

A content type lists its templates in `templates`; the **first is the default** used by
`entries.create` when no template is given. If a content type has templates, every entry must have
one of them (`A template is required` otherwise). Changing an entry's template is an ordinary
update and is validated against the new template's rules.

A module can contribute a template to a content type it does not own by listing it in
`contentTypes`. The gastronomy module does this for the core `page` type:

```ts
registry.registerTemplate({
  name: 'locationPage',
  label: 'Location page',
  contentTypes: ['page'], // page now offers standard, landing, locationPage, brandHome
  requiredBlocks: ['location-info'],
  uniqueBlocks: ['location-info', 'opening-hours'],
  firstBlock: ['restaurant-hero', 'hero'],
  defaultBlocks: [
    { type: 'restaurant-hero', data: {} },
    { type: 'location-info', data: {} },
    { type: 'opening-hours', data: {} },
    { type: 'featured-dishes', data: {} },
  ],
  maxBlocks: 40,
  source: 'gastronomy',
});
```

At seal time the content type must exist and must have a dynamic zone with the template's `zone`
name.

## Registered templates

| Template       | Module     | Content types | Rules                                                                                                           |
| -------------- | ---------- | ------------- | --------------------------------------------------------------------------------------------------------------- |
| `standard`     | core       | `page`        | free composition, default: one `rich-text` block, ≤50 blocks                                                    |
| `landing`      | core       | `page`        | requires and starts with one `hero`, defaults hero + call-to-action, ≤30, `layout: { width: 'full' }`           |
| `locationPage` | gastronomy | `page`        | requires `location-info`; unique `location-info`, `opening-hours`; starts with `restaurant-hero` or `hero`; ≤40 |
| `brandHome`    | gastronomy | `page`        | requires `brand-overview`; unique `brand-overview`, `location-selector`; ≤40                                    |

Default blocks are seeded with empty `data`, so required fields inside them must be filled before
publishing; the draft can be saved right away.
