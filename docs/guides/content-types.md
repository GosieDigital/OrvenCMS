# Content types

A **content type** describes one kind of content: its fields, whether it has many entries or one,
which page templates it offers and where in the organization it can live. Content types are
defined in code (see [content schema development](../development/content-schema-development.md));
this guide explains the built-in types and how to define a new one.

## Built-in content types

| Type           | Kind       | Fields                                                                                         | Templates                                          |
| -------------- | ---------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `page`         | collection | `layout` (dynamic zone, ≤100 blocks), `seo` (component)                                        | `standard`, `landing`, `locationPage`, `brandHome` |
| `blogPost`     | collection | `excerpt`, `coverImage`, `body` (rich text, required), `related` (other blog posts, ≤6), `seo` | –                                                  |
| `event`        | collection | `startsAt` (required), `endsAt`, `image`, `description`, `ticketUrl`, `seo`                    | –                                                  |
| `siteSettings` | single     | `siteName` (required), `logo`, `defaultSeo`, `socialLinks` (≤10)                               | –                                                  |

`locationPage` and `brandHome` come from the gastronomy module.

## Collection and single types

- **Collection** types (`kind: 'collection'`, default) have many entries. Each entry needs a
  `slug` that is unique per content type, locale, brand and location.
- **Single** types (`kind: 'single'`) have at most one entry per organization/brand/location and
  locale, and no slug. `siteSettings` can therefore differ per brand and per location.

## Where an entry lives

Every entry belongs to an organization and optionally a brand, or a brand and a location. The
content type's `scopes` option (default: all three levels) limits that. Who may see and edit an
entry follows the roles at that scope: a brand editor sees and edits only that brand's entries; a
location manager can publish only at their location. Editors (`editor` role) can create and
change content but not publish; managers, admins and owners can publish.

## Entry metadata

Besides its fields, each entry has `title` (1–300 characters), `slug`, `locale`, `template`,
`status` (`draft`, `published`, `archived`), `revision`, `documentId` (shared by translations),
`publishedAt` and audit fields (`createdBy`, `updatedBy`, timestamps).

## Defining a content type

```ts
registry.registerContentType({
  name: 'jobPosting', // camelCase, unique
  label: 'Job posting',
  pluralLabel: 'Job postings',
  description: 'Open positions per restaurant',
  icon: 'briefcase',
  kind: 'collection',
  version: 1, // bump when fields change; stored as schemaVersion
  scopes: ['brand', 'location'], // not at organization level
  localized: true,
  preview: true,
  source: 'acme-careers',
  fields: [
    { name: 'role', type: 'text', label: 'Role', required: true, maxLength: 120 },
    {
      name: 'employment',
      type: 'select',
      label: 'Employment',
      options: [
        { value: 'full-time', label: 'Full time' },
        { value: 'part-time', label: 'Part time' },
      ],
      required: true,
    },
    { name: 'description', type: 'richText', label: 'Description', required: true },
    { name: 'applyUrl', type: 'url', label: 'Apply link' },
    { name: 'location', type: 'relationship', target: 'location', label: 'Restaurant' },
    { name: 'seo', type: 'component', component: 'seo', label: 'SEO' },
  ],
});
```

The `location` reference target is registered by the gastronomy module, so that module must be
part of the registry. All field types and options are listed in
[FIELD_SYSTEM.md](../architecture/content-engine/FIELD_SYSTEM.md).

Field flags the server enforces: `readOnly` (clients cannot set or change the value),
`hidden` (not shown in the editor; omitted values are kept) and `localized: false` (one value
shared by all translations). Details are in
[FIELD_SYSTEM.md](../architecture/content-engine/FIELD_SYSTEM.md). The content-type options
`localized` and `preview` are metadata.

To make a type a page builder, add a top-level `dynamicZone` field and, optionally, `templates`
(see [page builder](page-builder.md) and
[PAGE_TEMPLATES.md](../architecture/content-engine/PAGE_TEMPLATES.md)).
