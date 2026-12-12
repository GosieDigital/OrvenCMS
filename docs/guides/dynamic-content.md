# Dynamic content: drafts, publishing and delivery

This guide shows the life of a content entry with the content service (`createContentService`
from `@orven/content`). The REST routes that expose these use cases are being built; their
intended shape is listed in
[CONTENT_ARCHITECTURE.md](../architecture/content-engine/CONTENT_ARCHITECTURE.md#http-surface-being-built).

## Setup

```ts
import {
  coreContentModule,
  createContentReferenceResolvers,
  createContentService,
  createSchemaRegistry,
} from '@orven/content';
import {
  createGastronomyReferenceResolvers,
  createGastronomyScopeResolver,
  gastronomyContentModule,
} from '@orven/gastronomy';

const registry = createSchemaRegistry().use(coreContentModule).use(gastronomyContentModule).seal();

const content = createContentService({
  registry,
  entries, // ContentEntryRepository
  media, // optional { repository: MediaRepository, store: MediaStore }
  resolvers: [
    ...createGastronomyReferenceResolvers(gastronomyRepositories),
    ...createContentReferenceResolvers({ entries, media }),
  ],
  resolveScope: createGastronomyScopeResolver(gastronomyRepositories),
});
```

For tests, `@orven/content/testing` provides `createInMemoryContentEntryRepository`,
`createInMemoryMediaRepository` and `createInMemoryMediaStore`.

Every editor operation takes a verified `TenantContext` (from `@orven/permissions`); the
organization is always taken from it.

## Create a draft

```ts
const entry = await content.entries.create(tenant, {
  contentType: 'page',
  locale: 'en',
  title: 'Berlin Mitte',
  slug: 'berlin-mitte',
  template: 'locationPage',
  brandId: brand.id,
  locationId: location.id,
});
// entry.status === 'draft', entry.revision === 1
// entry.data.layout holds the template's default blocks with fresh ids
```

Drafts are validated in `draft` mode: structure, types and limits must be right, required fields
may still be empty. References (dishes, locations, media, entries) that a save adds must exist in
the organization and be visible to the editor. References the stored draft already contains are
not checked for visibility again, so a brand or location editor can edit an entry that an owner
linked to media or entries outside their scope; entry references still have to match their
field's allowed content types. Publishing checks every reference that is not live yet against the
publisher's scope, so the first publication of such an entry needs someone who can see what it
references.

## Edit

```ts
const updated = await content.entries.update(tenant, entry.id, {
  revision: entry.revision, // the revision you loaded
  data: {
    layout: [
      { id: heroId, type: 'restaurant-hero', version: 1, data: { heading: 'Trattoria Berlin' } },
      { id: infoId, type: 'location-info', version: 1, data: { location: { id: location.id } } },
    ],
  },
});
```

`update` replaces `data` as a whole (send the full document). A stale `revision` fails with
`ConflictError`; reload and reapply. Keep block ids stable when reordering or editing.

## Publish, unpublish, versions

```ts
await content.entries.publish(tenant, entry.id, { revision: updated.revision });
await content.entries.versions(tenant, entry.id); // published history, newest first
await content.entries.restoreVersion(tenant, entry.id, 2); // copies version 2 into the draft
await content.entries.unpublish(tenant, entry.id); // stops delivery, keeps the draft
```

Always pass the `revision` you reviewed: a stale one fails with `ConflictError` (HTTP 409), so you
never publish someone else's newer edit. Over HTTP, publishing without it is deprecated (the
response has a `Deprecation` header and a `Link` to
[the migration notes](publish-revision-migration.md)) and will be refused with 400; dish publish
uses `If-Match` the same way (stale 412, missing will be 428).

Publishing requires `content:publish` and validates in `publish` mode: required fields, template
rules (required, first and unique blocks), minimum counts. Errors come back as a
`ValidationError` with paths such as `data.layout.0.data.heading`.

## Preview and delivery

```ts
const draft = await content.entries.preview(tenant, entry.id); // current draft, editor's view

const page = await content.delivery.get(organization.id, {
  contentType: 'page',
  locale: 'en',
  slug: 'berlin-mitte',
  brandId: brand.id,
  locationId: location.id,
});
page.data.layout; // blocks (hidden and removed block types are left out)
page.included.dish; // live dish records by id: name, price, allergens, … (published only)
page.included.location; // address and opening hours
page.unavailableBlocks; // blocks skipped because their type no longer exists
```

A frontend renders `data` and looks up referenced records in `included`. A reference missing from
`included` (deleted, unpublished, not visible) should be skipped, not treated as an error.

Referenced dishes and entries cannot be deleted: `DELETE` answers **409** while the draft or
published data of any entry still references them (nothing is cascaded). Remove the reference, or
delete the referencing entry, first. Unpublishing a dish is still possible and removes it from
delivery.

See [PREVIEW_ARCHITECTURE.md](../architecture/content-engine/PREVIEW_ARCHITECTURE.md) for the
differences between preview and delivery and the planned preview tokens.

## Media

```ts
const asset = await content.media.upload(tenant, {
  fileName: 'pasta.png',
  contentType: 'image/png',
  data: bytes, // Uint8Array
  alt: 'Tagliatelle al ragù',
});
// use it in content as { id: asset.id }
```

Allowed: JPEG, PNG, WebP, GIF, AVIF, PDF up to 10 MiB, verified by file signature. SVG is not
accepted.
