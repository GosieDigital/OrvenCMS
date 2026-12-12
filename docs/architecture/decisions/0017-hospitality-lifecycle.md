# 0017 – Organization, brand and location lifecycle

- Status: Accepted; implemented (migration `0007_hospitality_lifecycle`, GAS-01)
- Date: 2026-12-11
- Extends: [0006](0006-multi-tenancy.md), [0009](0009-tenancy-without-rls.md),
  [0015](0015-dish-publication.md)
- Resolves: GAS-01 of the production readiness audit (`docs/audits/`), and the roadmap overclaim
  linked to it (DOC-01)

## Context

Organizations, brands and locations could only be created. Nothing could correct a typo in a brand
name, a moved address, a time zone or opening hours, and admin-created locations always delivered
`openingHours: []`. The roles already held `brand:update` and `location:update`, but no operation
used them.

Deleting is the obvious counterpart, but it is unsafe today. The schema cascades content, versions,
media rows and role assignments from brands and locations, restricts dishes, and never deletes
stored media files (DB-06). A delete would either fail on dishes or silently destroy content and
history, and leave public files behind.

## Decision

### Update

- `PATCH /v1/organizations/{organizationId}` (`organization:update` at the organization): name,
  default locale and default currency. The slug is fixed, because it is the organization's stable
  identifier.
- `PATCH …/brands/{brandId}` (`brand:update` at the brand): name, slug, description.
- `PATCH …/locations/{locationId}` (`location:update` at the location): name, slug, time zone,
  address, opening hours. A location's brand is fixed; moving a venue to another brand would move
  its content, media and roles between scopes, and is out of scope.
- All three carry a `revision` and use compare-and-set, as dishes do (ADR 0015): responses send
  `ETag: "<revision>"`, a stale or weak `If-Match` is `412 Precondition Failed`, and a write that
  loses a race after that check is `409`. Slug clashes are `409`.

### Archive instead of delete

Brands and locations get `archived_at`. Archiving is reversible and deletes nothing.

- `POST …/brands/{brandId}/archive` and `/restore` need `brand:create` at the organization: whoever
  may create brands may retire them. Brand managers may not archive their own brand.
- `POST …/locations/{locationId}/archive` and `/restore` need `location:read` at the location and
  `location:create` at its brand: whoever may open venues for a brand may close them.
- An archived brand or location is read-only (`409 invalid_state` on update) and accepts nothing
  new: no locations, dishes (create, move into, or restore a version into it), content entries or
  media uploads. Only the location rule is atomic (below). The dish, entry and media checks are
  best-effort: they run before the write without locking the brand or location, so an item created
  concurrently with an archive can still land in the just-archived scope, where it stays visible
  and editable. Locking those writes like location writes is a possible follow-up. The content engine enforces this through an optional `assertScopeWritable` hook
  that the gastronomy package provides (`createGastronomyScopeWriteGuard`), called after the
  permission check, so state never leaks to callers without permission.
- A brand cannot be archived while it has active locations (`409`). The rule is atomic in
  PostgreSQL: location create and update (to an active state) take `FOR SHARE` on the brand row and
  require it to be active; brand archive takes `FOR UPDATE` and counts active locations afterwards.
  Concurrent requests therefore never leave an active location under an archived brand. A location
  can only be restored while its brand is active.
- Lists return active records by default; `includeArchived=true` adds archived ones. Archived
  records stay readable by id and keep their slug reserved.
- **Role assignments** into an archived brand or location are not refused, so people can still be
  given (read) access to its history.
- **Organizations** are not archived or deleted. That needs a decision on billing, members and
  cloud provisioning, and stays out of scope.

### What archive does not do (product decisions)

- **Published content stays delivered.** Archiving a brand or location does not unpublish its
  pages or dishes, and existing entries remain editable and publishable. Unpublishing is a separate,
  explicit action by someone with the publish permission. This keeps archive non-destructive and
  avoids a single click taking pages offline.
- **Draft content can still reference archived brands and locations** (block references are
  checked for existence, not for archive state); with the rule above, those references keep
  resolving.
- **Slugs and organization defaults take effect immediately.** Changing a brand slug or the
  organization's default locale or currency changes delivery and URLs at once, with no redirect or
  history.
- **Location data is not versioned.** Unlike dishes, a location edit is visible in delivery
  immediately. Editors hold `location:update`, so an editor can change public opening hours and
  addresses without review. This matches the existing role table; if review is wanted, a
  `location:publish` permission and snapshots like ADR 0015 are the follow-up.

## Consequences

- DB-06 (inconsistent cascades, orphaned files) stays latent: no delete of a brand, location or
  organization is exposed. A future hard delete must fix DB-06 first.
- Migration `0007_hospitality_lifecycle` adds `revision` (default 1, `CHECK >= 1`) to the three
  tables and `archived_at` to brands and locations. Existing rows stay active at revision 1.
  Rolling back drops the columns; archived records become active again.
- The API change is additive. Default brand and location lists now omit archived records, which
  could not exist before.

## Alternatives considered

- **Hard delete with cascades.** Rejected: silent loss of content, history and media rows, and
  orphaned public files (DB-06).
- **Hard delete with `RESTRICT` everywhere.** Safe but unusable: a brand with any page could never
  be removed, and it does not let a restaurant close a venue while keeping its history.
- **Archive that unpublishes everything below it.** Rejected for now: it is a bulk content change
  hidden inside a gastronomy action, and it would need the content publish permission at every
  affected scope.
- **Version locations like dishes.** Deferred; see the product decision above.
