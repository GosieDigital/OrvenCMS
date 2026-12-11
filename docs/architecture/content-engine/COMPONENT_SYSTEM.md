# Component system

_Fully implemented_ in `packages/content/src/engine/registry.ts` (`registerComponent`) and
`definitions.ts` (`componentDefinitionSchema`).

A **component** is a named, reusable group of fields, for example `seo` or `button`. Content
types, blocks and other components embed it with a `component` field. Unlike a `group` field,
which is defined inline, a component is defined once and reused, so changing it changes every
place that uses it.

## Definition

```ts
registry.registerComponent({
  name: 'button', // kebab-case, ≤64 characters
  label: 'Button',
  icon: 'mouse-pointer', // default 'box'
  category: 'General', // default
  fields: [
    { name: 'label', type: 'text', label: 'Label', required: true, maxLength: 60 },
    { name: 'url', type: 'url', label: 'Link', required: true },
    {
      name: 'style',
      type: 'select',
      options: ['primary', 'secondary', 'link'],
      defaultValue: 'primary',
    },
  ],
});
```

A component needs 1–100 fields. `source` records the module that registered it (default `core`).

## Using a component

```ts
// single: the value is an object
{ name: 'action', type: 'component', component: 'button', label: 'Call to action' }

// repeatable: the value is an array of objects
{ name: 'actions', type: 'component', component: 'button', repeatable: true, maxItems: 2 }
```

Repeatable components accept `minItems` (checked when publishing) and `maxItems` (capped at
`CONTENT_LIMITS.maxArrayItems` = 200). An empty array counts as empty for `required`.

## Core components

`coreContentModule` registers:

| Name          | Fields                                                                            | Used by                                                |
| ------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `seo`         | `metaTitle` (≤70), `metaDescription` (≤160), `ogImage`, `canonicalUrl`, `noIndex` | `page`, `blogPost`, `event`, `siteSettings.defaultSeo` |
| `button`      | `label`, `url`, `style`, `openInNewTab`                                           | `hero`, `call-to-action`, `restaurant-hero`            |
| `image`       | `image` (media), `caption`                                                        | available for modules and plugins                      |
| `social-link` | `network` (select), `url`                                                         | `siteSettings.socialLinks` (repeatable, ≤10)           |

## Rules checked at `seal()`

- **Unknown components**: a `component` field naming an unregistered component fails.
- **Cycles**: the registry walks the component graph (including components nested in `group` and
  `array` fields) and reports cycles such as `Component cycle: a → b → a`.
- **Depth**: components may nest at most `CONTENT_LIMITS.maxComponentDepth` (4) levels.
- **No dynamic zones**: a `dynamicZone` field inside a component (or block) is rejected; zones
  exist only at the top level of content types.
- Field-level rules apply as everywhere: strict options, unique names, known `condition` siblings,
  known `access` permissions.

## Rules checked per entry

Component values are validated like any nested object: unknown keys are issues, `required` applies
in publish mode, and every level counts towards `CONTENT_LIMITS.maxDepth` (6) for the whole entry.

## Compared with other CMSs

The idea matches the "component" concept of Strapi and the reusable field groups of Payload: a
shared schema fragment referenced by name. OrvenCMS components are code-defined, are not
versioned separately (block versioning covers page-builder evolution), and are statically checked
for cycles and depth at startup.
