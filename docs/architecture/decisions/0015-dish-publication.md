# 0015 – Dish publication model

- Status: Accepted; implemented (migration `0006_dish_publication`, GAS-02 and DB-03)
- Date: 2026-12-11
- Extends: [0007](0007-authentication-and-authorization.md),
  [0011](0011-dynamic-content-engine.md)
- Resolves: owner decision D2 of the production readiness audit (`docs/audits/`), for findings
  GAS-02 and DB-03

## Context

Dishes carry food-safety data: allergens, additives and dietary labels. Today a dish has a single
row with a `status` field (`draft`, `published`, ...). The `editor` role, documented as "no
publishing", holds `dish:update`, so an editor can set `status` to `published`. Any change to a
published dish is visible to guests immediately, including allergen changes. Updates are
last-write-wins (DB-03).

The content engine (ADR 0011) already separates working versions from published versions and has a
`content:publish` permission. Dishes do not use it.

## Decision

### States

| State         | Meaning                                                                       |
| ------------- | ----------------------------------------------------------------------------- |
| `draft`       | Never published. Not visible in delivery.                                     |
| `published`   | A published snapshot exists and is delivered.                                 |
| `unpublished` | Was published, withdrawn. Not delivered; the last snapshot is kept for audit. |

Transitions: `draft → published`, `published → unpublished`, `unpublished → published`. Deleting a
published dish first unpublishes it.

### Working copy, versions and published snapshots

- The dish row is the **working copy**. Editing it never changes what guests see.
- **Publishing** copies the working copy into an immutable **published snapshot** (a version row
  with a version number, the publishing user and time). Delivery reads only the latest published
  snapshot.
- So a change to a published dish is not visible until someone with `dish:publish` publishes again.
  This applies to allergen, additive and dietary-label changes too.
- Every state-changing write (update, publish, unpublish, restore) advances a `revision`. Updates
  and publishes take the expected revision (compare-and-set, `If-Match` in the API). A stated
  revision that is not current fails with 412 (RFC 9110; a weak `W/` validator never matches); a
  write that loses a race after that check fails with 409 (DB-03). A missing row is 404.
- The admin shows when the working copy differs from the published snapshot.

### Permissions

| Permission     | Allows                                                     |
| -------------- | ---------------------------------------------------------- |
| `dish:read`    | Read working copies and snapshots                          |
| `dish:create`  | Create a draft                                             |
| `dish:update`  | Edit the working copy (never what is delivered)            |
| `dish:delete`  | Delete (published dishes are unpublished first)            |
| `dish:publish` | Publish, unpublish and restore a snapshot (new permission) |

- `dish:publish` is a separate permission, not `content:publish`, so restaurants can let content
  editors publish pages without letting them publish allergen data, and the reverse.
- Built-in roles: `owner`, `admin` and `manager` get `dish:publish`. `editor` and `viewer` do not.
- Without `dish:publish`, setting `status` to `published` or `unpublished` is 403. Status is no
  longer writable through `dish:update`.
- Allergen review: a separate review step for allergen changes is not part of this decision.
  Publishing already requires `dish:publish`. A four-eyes rule can be added later as a policy on
  publish.

### Interim guard

Until the model is implemented (roadmap WP-4.3), the interim guard WP-1.8 applies: require
`dish:publish` (or `content:publish`, if `dish:publish` is not yet defined) whenever a dish's
status becomes `published` or a published dish is changed. GAS-02 stays open until either the
guard or the full model is implemented and tested.

### Implementation notes

- API: `POST /v1/organizations/{organizationId}/dishes/{dishId}/publish`, `…/unpublish`,
  `GET …/versions`, `POST …/versions/{version}/restore`. Dish responses carry `revision`,
  `publishedVersion` and `hasUnpublishedChanges`, and the revision as `ETag`; writes accept
  `If-Match`.
- The request value `archived` is deprecated: on update it means `unpublished` (or nothing for a
  draft), on create it means `draft`. `status` in `PATCH` stays accepted as a deprecated way to
  publish or unpublish, with the same `dish:publish` requirement.
- Publication checks `dish:publish` at the working copy's scope and at the scope of the delivered
  snapshot, so moving a dish to another brand does not let that brand withdraw or replace the
  first brand's public dish.
- Deleting a dish that has ever been published needs `dish:publish`, because it also removes the
  kept snapshots.
- Dish responses carry `capabilities` (`update`, `publish`, `unpublish`, `delete`,
  `restoreVersion`) for the caller, computed with the same scope rules as enforcement (Phase 3,
  P3-07). Clients use them to decide which actions to offer, instead of repeating the two-brand
  rule above. Restoring a snapshot of another brand also needs both permissions at that brand;
  `restoreVersion` does not cover that per-version case.
- Publishing an unpublished dish without edits writes a new snapshot identical to the previous
  one, so the history grows by one version per unpublish/publish cycle. This is accepted.
- Restoring the currently published snapshot onto a working copy with unpublished changes still
  reports `hasUnpublishedChanges` until the next publish (the flag compares revisions, not
  content). This is cosmetic.
- `dish.created` and `dish.updated` events carry the working copy, unpublished edits included.
  Events are in-process only today; a future outbox or webhooks must expose only the publication
  events (`dish.published`, `dish.unpublished`) as delivered data.
- Upgrade: published dishes get snapshot 1 with their current content (delivery does not change).
  `archived` and `draft` dishes were not delivered and become drafts; no snapshot is invented.

## Consequences

- One migration adds `revision` to dishes, a `dish_versions` table for snapshots and the new
  permission. Delivery switches from the dish row to the latest snapshot.
- Editors keep editing dishes but cannot change what guests see.
- Menus that reference dishes (later work) reference the published snapshot in delivery.

## Alternatives considered

- **Reuse `content:publish`**: simpler, but couples page publishing to food-safety data. Rejected.
- **No snapshots, permission only**: blocks editors from publishing, but changes to a published
  dish would still go live immediately. Rejected because allergen changes must not go live
  unreviewed.
- **Store dishes as content entries**: reuses the content engine's versions, but loses the typed
  domain model and its validation (allergen codes, prices). Rejected for now.
