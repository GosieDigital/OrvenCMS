# Localization

OrvenCMS content uses a **document-per-locale** model: each locale of a page is its own entry row
with its own slug, template, blocks, status and revision. Entries that are translations of each
other share a `documentId`.

| Part                                                                       | Status                                         |
| -------------------------------------------------------------------------- | ---------------------------------------------- |
| Document-per-locale entries, `documentId`, translation creation rules      | _Fully implemented_                            |
| Locale codes and fallback helpers (`packages/content/src/localization.ts`) | _Fully implemented_ (not used by delivery yet) |
| Locale fallback in delivery, per-organization locale settings              | _Not yet implemented_                          |
| Field-level `localized: false` synchronization across translations         | _Fully implemented_ (top-level fields)         |

## Why document-per-locale

- Pages in different languages often differ in structure, not only in text (different blocks,
  different order, a promotion only in one market). Per-locale documents allow that.
- Each translation is published independently; a missing German page does not block the English
  one.
- Slugs are per locale (`/en/menu`, `/de/speisekarte`), enforced by the unique slug index on
  `(organization, type, locale, brand, location, slug)`.
- Validation, permissions and versioning stay per row and simple.

The trade-off: shared values (an image used by all locales) are duplicated per translation, and
keeping structures in sync is an editorial task.

## Creating a translation

Pass the `documentId` of an existing entry to `service.entries.create`:

```ts
const english = await content.entries.create(tenant, {
  contentType: 'page',
  locale: 'en',
  title: 'Home',
  slug: 'home',
  template: 'standard',
});

const german = await content.entries.create(tenant, {
  contentType: 'page',
  locale: 'de',
  title: 'Startseite',
  slug: 'startseite',
  template: 'standard',
  documentId: english.documentId,
});
```

Rules (enforced by the service and the database):

- The document must exist **for the same content type** in the caller's organization and be
  readable by the caller (`content:read`), otherwise `NotFoundError`.
- The translation must have the **same brand and location** as the document
  (`ValidationError` "Translations share the scope of their document").
- Only one entry per document and locale: `UNIQUE (organization_id, document_id, locale)`
  (`ConflictError`).
- Without `documentId`, a new document id (UUIDv7) is generated.
- The translation's `data` is independent. Without `data`, it starts from the template defaults;
  it is not copied from the source locale (an editor can copy it client-side).

List all locales of a document with `entries.list(tenant, { contentType, documentId })`.

## Locale codes and helpers

`localeCodeSchema` accepts a pragmatic BCP 47 subset: a 2–3 letter language with an optional
region (`en`, `de`, `de-AT`, `en-GB`). The same pattern is a check constraint on
`content_entries.locale`.

`localization.ts` also contains generic helpers for **value-level** localized maps
(`{ en: …, de: … }`). They are exported for modules and plugins; neither content entries nor the
gastronomy domain use them yet:

```ts
import { localizedSchema, resolveLocalized } from '@orven/content';
import { z } from 'zod';

const name = localizedSchema(z.string().min(1)); // record of locale → value, at least one
resolveLocalized({ de: 'Speisekarte', en: 'Menu' }, 'de-AT', 'en'); // 'Speisekarte'
```

`resolveLocalized(value, locale, fallbackLocale?)` tries the exact locale, then the language part
(`de-AT` → `de`), then `fallbackLocale`, else `undefined`.

## Definition options

- Content types have `localized` (default `true`) and fields have `localized` (default `true`).
- A top-level field with `localized: false` is shared by all locale variants of a document: a new
  translation takes the value from the document it joins (a value sent by the client is replaced),
  and saving any locale copies changed shared values into the other locales' drafts with a new
  revision each. Published snapshots change only when each locale is published. The copies are
  separate writes, not one transaction.
- Content-type-level `localized: false` is still metadata: the service does not prevent
  translations of such a type.
- Single types (`kind: 'single'`, e.g. `siteSettings`) exist once per scope **and locale**.

## Not yet implemented

- Delivery with locale fallback (today `delivery.get` needs an exact locale match).
- Per-organization configuration of enabled and default locales.
- Translation overview (which locales exist and their status) beyond listing by `documentId`.
- Synchronizing `localized: false` fields nested in groups, arrays, components or blocks.
