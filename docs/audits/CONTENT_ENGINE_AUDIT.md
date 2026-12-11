# Content engine, gastronomy domain and admin UI audit

Baseline `main` @ `e357133`. This covers audit sections 6 (content engine and gastronomy domain) and 11 (admin UI). The full finding records are in `FINDINGS_REGISTER.md`.

## Method

- Read the content engine (`packages/content/src/engine/*`, `service/service.ts`), the gastronomy package, the content and gastronomy repositories, the migrations, and the admin pages and components listed below.
- Wrote an executable probe (`probe.mts`) that runs the content service against the in-memory repositories. It covers flags, access, shared-field sync, restore, references, legacy values, delete/unpublish and publish without a revision.
- Wrote a second probe (`access.mts`) for how `TenantContext` computes permissions at different scopes.
- Unit tests passed: content (69), gastronomy (18), admin (25).
- PostgreSQL behaviour used in this report comes from `DATABASE_AUDIT.md`.

## Assessments

| Area               | Classification                                   | Summary                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema registry    | **IMPROVE**                                      | Strengths: strict definition validation, cross-reference and cycle checks, a sealed read-only registry, block versions and migrations, and JSON-describable definitions. To support admin-defined types it still needs a per-tenant registry, persisted definitions, versioned data migrations and bounded regexes.                                 |
| JSON content model | **IMPROVE**                                      | The split is right: relational tenancy and metadata, JSONB for page data, domain records referenced by id rather than copied. It lacks reference integrity (CNT-04/05, GAS-03, DB-05), indexing, and migration of stored JSON (CNT-07).                                                                                                             |
| Lifecycle          | **IMPROVE**; concurrency **REDESIGN (targeted)** | Publish is an atomic compare-and-set plus a version insert, and delivery reads only published snapshots. However, publish does not advance the revision (DB-01), shared-field sync is not transactional (CNT-01/02), delete is a cascading hard delete (CNT-08), the publish revision is optional (CNT-10), and there is no archive state (CNT-09). |
| Field semantics    | **IMPROVE**                                      | Server and documentation mostly agree. Gaps: nested `access` is not enforced, block-id and container resets are possible, arrays and restore are not covered, and unsupported flag positions are accepted silently (CNT-06).                                                                                                                        |
| Gastronomy domain  | **REDESIGN (targeted)**                          | See GAS-01 to GAS-06.                                                                                                                                                                                                                                                                                                                               |
| Admin UI           | **IMPROVE**                                      | Accessible and clearly structured, but the permission model is scope-unaware (ADM-01) and key workflows are missing (ADM-03).                                                                                                                                                                                                                       |

## 6. Content engine

### Schema registry

- **Strengths:**
  - Definitions are validated with Zod at registration.
  - Components, blocks, templates and content types are cross-checked, and cycles are rejected.
  - The registry is sealed after startup.
  - Block versions with migrations are applied at delivery (top-level dynamic-zone blocks only).
- **Limits:**
  - The registry is global and sealed at boot, so there are no per-tenant definitions.
  - Definitions are code, not data.
  - The text `pattern` option accepts any regex (CNT-12). That is a ReDoS risk once definitions come from users.
  - Plugin contributions share the global namespace (ARC-05).

### JSON model and references

- Entry `data` is JSONB, capped at 512 KiB (`engine/limits.ts:8`).
- References to media, dishes, locations and entries are stored as ids inside the JSON and resolved per request, batched by target type. There is no N+1 query pattern.
- There is no reverse index of references, which causes three problems:
  - Media delete uses a `LIKE` scan that is racy and incomplete (DB-05).
  - Dish delete performs no check at all (GAS-03).
  - Every save re-validates every reference, so an editor can be blocked by references they never touched (CNT-04).
- At publish time, references are checked in _draft_ mode, so pages can publish with dishes that delivery then drops silently (CNT-05).
- **Recommendation:** add a `content_references(organization_id, entry_id, target_type, target_id)` table, maintained in the same transaction as each save. It serves several purposes at once: deletion safety, an FK with `RESTRICT` for media, validating only changed references, publish-time checks, and orphan-blob reconciliation.

### Lifecycle

- **States:** draft → published (snapshot columns plus a version row) → unpublished. `archived` exists in the type but cannot be reached (CNT-09).
- **Concurrency:**
  - Optimistic, by `revision`.
  - **DB-01 (Medium; originally High):** publish keeps the revision unchanged, so an update that is in flight during a publish can overwrite publication state. This was reproduced against PostgreSQL. A stale _client_ cannot trigger it, because `update` re-checks the client's revision against a fresh row.
  - **CNT-01:** shared-field sync runs after the primary entry has committed, with a separate compare-and-set per sibling. The client receives a false 409 and sees "not saved".
  - **CNT-02:** restore does not sync shared fields.
- **Delete:** hard delete that cascades to the version history (CNT-08). Deleting a published entry requires `content:publish` (CNT-11, coherent).
- **Recommended target model:**
  - A `content_documents` row per document holds `content_type`, scope and the shared fields. It is enforced by a composite FK and closes DB-07.
  - Locale entries hold the localized fields.
  - Every write that changes publication state advances `revision`.
  - The primary write and the shared-field write happen in one transaction.

### Field semantics (see `docs/architecture/content-engine/FIELD_SYSTEM.md`)

All seven "open decisions" listed in `FIELD_SYSTEM.md` describe the current behaviour accurately. Item 5 understates its impact: the client receives a 409 after the commit, and the admin reports "not saved". The list also omits four things:

- (a) Nested `access` is accepted but not enforced. This is a real authorization gap for any schema that uses it (CNT-06).
- (b) Restore does not sync shared fields (CNT-02).
- (c) The registry silently _accepts_ nested `localized` and `access`, while item 7 says they are "ignored".
- (d) Containers can be reset by giving a block a new id or sending a `null` group, which resets read-only children.

### Schema evolution

- Stored JSON is never migrated, and `schemaVersion` is only recorded (CNT-07).
- Removing or renaming a top-level field breaks the next save, while delivery keeps serving the old shape.
- Tightening a validator makes existing values unsaveable (R5: a stored link containing a space).
- A block migration that throws turns the whole page into a 500.
- **Recommendation, required before any tenant-evolving schema:**
  - per-content-type migrations keyed by `schemaVersion`;
  - a CLI that rewrites `data` and `published_data`;
  - validate only the paths that changed;
  - catch migration errors per block.

## Gastronomy domain

| ID     | Sev    | Summary                                                                                                                                                                                                          |
| ------ | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GAS-01 | High   | Organizations, brands and locations cannot be updated or deleted, and there is no admin input for opening hours.                                                                                                 |
| GAS-02 | High   | Dishes have no publish permission, snapshot or concurrency control. Editors can publish them, and allergen changes go live immediately.                                                                          |
| DB-03  | Medium | Dish updates are last-write-wins and can lose allergen changes.                                                                                                                                                  |
| GAS-03 | Medium | Deleting a dish checks no references.                                                                                                                                                                            |
| GAS-04 | Medium | Domain text is not localized, and menus are not persisted.                                                                                                                                                       |
| GAS-05 | Low    | Money assumes 2 decimal places, and there are no per-location prices or tax.                                                                                                                                     |
| GAS-06 | Low    | Dish slugs are unique per organization rather than per brand. Allergens have no constraint, no "unknown" vs "none" distinction and no traces field. Opening periods may overlap, and there are no holiday hours. |
| GAS-07 | Info   | Opening hours are not duplicated into content (correct).                                                                                                                                                         |

**Coherence:**

- The entities are correctly tenant-scoped: composite FKs, scope checks on moves, and a 404 for other tenants.
- The EU-14 allergen list is correct.
- The model is incomplete for production hospitality use:
  - no lifecycle operations on brands and locations;
  - no review step for allergen and price changes;
  - no localization;
  - no menus.

**Decisions for the owner** (these are required inputs to the roadmap, not findings to fix blindly):

1. **Dish publication model** (GAS-02): are draft/published snapshots needed? Who may publish dishes and allergen data (`dish:publish` vs reusing `content:publish`)?
2. **Localization of domain entities** (GAS-04): a translation table per entity, or a localized-field schema. Which fields are shared: price, allergens, SKU?
3. **Menus and prices:** prices per location, ISO 4217 minor units, tax, and availability windows.
4. **Reference semantics at publish time** (CNT-05, GAS-03): block on unpublished or deleted dishes, or warn? May a brand page reference another brand's dishes or organization-wide media (CNT-04)?
5. **Shared-field sync** (CNT-01): a transaction, or a document-level row.
6. **Stable ids for array items**, and whether read-only values survive removal of their container (CNT-06).
7. **Soft delete, archive and version retention** (CNT-08/09).
8. **Allergen semantics:** "unknown" vs "none declared", and "may contain traces".
9. **Admin-defined content types:** if planned, the schema-migration design (CNT-07) comes first.

## 11. Admin UI

| ID     | Sev    | Summary                                                                                                                                           |
| ------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADM-01 | High   | Permissions are evaluated at organization scope, so brand and location roles are locked out (UI/backend mismatch; server enforcement is correct). |
| ADM-02 | Medium | When the session expires, unsaved editor work is discarded.                                                                                       |
| ADM-03 | Medium | Missing workflows: translations, dish edit, brand/location edit, opening hours. There is a hard 200-item cap and no pagination.                   |
| ADM-04 | Low    | Dish publish/delete is always enabled; entry delete is gated by the wrong permission.                                                             |
| ADM-05 | Low    | If the access request fails, the UI stays on "Checking access…" forever.                                                                          |
| ADM-06 | Low    | The UI advertises SVG uploads, but the server rejects them.                                                                                       |
| ADM-07 | Low    | Rich text loses marks and links when a paragraph is edited.                                                                                       |
| ADM-08 | Low    | Brand level without a brand creates an organization-level entry. Old block data is edited against the new schema.                                 |
| ADM-09 | Info   | Accessibility and error handling are good.                                                                                                        |

**UI/backend permission mismatches**

| UI behaviour                                                | Server behaviour                               | Effect                                               |
| ----------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------- |
| A brand manager gets `permissions: []` (organization scope) | `can('content:update', brandScope)` is true    | The UI denies what the server allows (ADM-01).       |
| Dish publish and delete buttons always enabled              | Server requires `dish:update` / `dish:delete`  | The UI offers actions the server rejects (ADM-04).   |
| "Delete entry" checks only `content:delete`                 | A published entry also needs `content:publish` | The UI offers an action the server rejects (ADM-04). |
| An editor sees no content publish button                    | An editor can publish _dishes_ via `status`    | Role semantics are inconsistent (GAS-02).            |

**Recommendation:** share the `can(grants, permission, scope)` logic with the client through the SDK. Evaluate it per resource scope (`scopeOfEntry`). Add tests that compare UI gating with server decisions for each role and scope.

## Files inspected

- **Content:** `packages/content/src/engine/{registry,fields,definitions,limits,json,rich-text}.ts`, `localization.ts`, `publication.ts`, `service/service.ts`, `testing/index.ts`
- **Database:** `packages/database/src/repositories/{content,gastronomy}.ts`, migrations 0001–0004
- **Gastronomy:** `packages/gastronomy/src/{content,service,ports,dish,menu,allergens,opening-hours,location,brand,organization,common}.ts`
- **API, permissions and SDK:** `packages/api/src/routes/{public,content,members}.ts` (relevant parts), `packages/permissions/src/{rbac,tenant-context}.ts`, `packages/sdk/src/client.ts` (parts)
- **Admin:** `apps/admin/src/{App.tsx, components/{Guards,Shell}.tsx, lib/{api,session,organization,use-async,content,content-data,format}, pages/{EntryEditorPage,ContentPage,DishesPage,LocationsPage}.tsx, components/content/{FieldEditor,DynamicZoneEditor,MediaPicker,ReferencePicker,RichTextEditor}.tsx}`
- **Docs:** `docs/architecture/content-engine/*` (relevant parts), `docs/roadmap.md`

## Not fully inspected

- **Admin pages only skimmed:** `MembersPage`, `SetupPage`, `LoginPage`, `SettingsPage`, `BlockPicker`, the full `ui.tsx`.
- **Not traced end to end:** DTO mapping (`hasUnpublishedChanges`), and plugin content contributions with removal of a plugin.
- **Not executed against PostgreSQL:** the content probes ran against in-memory repositories. DB-01 was confirmed separately against PostgreSQL.
