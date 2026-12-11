# Content versioning

Three independent version concepts exist. All are _Fully implemented_ in `@orven/content` unless
noted.

| Concept               | Where                                     | Purpose                                                 |
| --------------------- | ----------------------------------------- | ------------------------------------------------------- |
| Entry `revision`      | `content_entries.revision`                | Optimistic concurrency and history numbering            |
| Published versions    | `content_entry_versions`                  | Immutable history of every publish                      |
| Block `version`       | `BlockInstance.version`, block definition | Evolving block schemas with migrations                  |
| Entry `schemaVersion` | `content_entries.schema_version`          | Content type `version` at the last save (recorded only) |

## Draft working copy and published snapshot

Each entry row holds two copies:

- `data`, `title`, `template`: the **working copy** edited by `update`.
- `publishedData`, `publishedTitle`, `publishedSlug`, `publishedTemplate`, `publishedRevision`,
  `publishedAt`: the **published snapshot**, written only by `publish` and cleared by `unpublish`.
  Delivery finds entries by `publishedSlug`, so a slug change in the draft does not move the public
  URL until it is published.

Delivery reads only the snapshot, so editing a published entry never changes what the public sees
until the next publish.

## Revision and optimistic concurrency

- `create` sets `revision: 1`.
- `update`, `unpublish` and `restoreVersion` increment it.
- `update` requires the `revision` the change is based on. If it does not equal the stored
  revision, the service throws `ConflictError` (409) with `details.currentRevision`. Repositories
  repeat the check atomically: `ContentEntryRepository.update(entry, expectedRevision)` and
  `publish(entry, version, expectedRevision)` must fail with `ConflictError` when the stored
  revision differs.
- `publish(tenant, id, { revision })` accepts an optional revision with the same check, so an
  editor publishes exactly what they reviewed.
- `publish` does **not** increment the revision; the published version is recorded under the
  entry's current revision.

Clients (the admin) send the revision they loaded with every save; on 409 they reload and let the
user merge.

## Published versions

`publish` validates the working copy in `publish` mode and, in one repository call, saves the entry
and appends a `ContentEntryVersion`:

```ts
{
  (id,
    organizationId,
    entryId,
    revision,
    schemaVersion,
    template,
    title,
    slug,
    data,
    publishedBy,
    publishedAt);
}
```

- `content_entry_versions` is unique per `(entry_id, revision)`, so the same revision cannot be
  published twice.
- `service.entries.versions(tenant, id)` lists versions, newest first.
- Versions are deleted with their entry (cascade). Drafts are not versioned.

### Restoring a version

`service.entries.restoreVersion(tenant, id, revision)` requires `content:update`, validates the
version's data in `draft` mode against the **current** schema (migrating old block versions),
applies block- and field-level permission checks and copies `title`, `template` and `data` into
the working copy (revision + 1). It does not publish; publish the entry to make the restored content
live. A version that contains blocks whose type no longer exists fails validation and cannot be
restored as is.

## Block versions and migrations

Block definitions have a `version` (default 1). When a block's fields change incompatibly:

1. Increment `version`.
2. Add a migration keyed by the **previous** version: `migrations: { 1: (data) => newData }`.
   Migrations receive a clone of the data and must return plain JSON.
3. Keep every older migration so any stored version can reach the current one.

Migrations are applied by `migrateBlockData(block, version, data)`:

- on every validation (create, update, publish, restore), so stored data is upgraded on the next
  save and the normalized instance carries the current `version`;
- on delivery and preview (`migrateForDelivery`), so older published snapshots are delivered in the
  current shape without republishing.

Data with a `version` newer than the registered block is rejected on write (for example after a
rollback of the code).

## `schemaVersion`

Content types have a `version` (default 1). The service stores it as `schemaVersion` on create and
update, and in each published version. It is metadata today: content-type-level data migrations
keyed by `schemaVersion` are _Not yet implemented_. Change content type fields compatibly (add
optional fields) or ship a data migration script; see
[content schema development](../../development/content-schema-development.md).

## Not yet implemented

- Archiving through the service: `archived` is a valid status (`publication.ts`) and archived
  entries cannot be edited or published, but no `archive` / `restore` use case exists yet.
- Draft autosave history, diffing between versions and scheduled publishing.
