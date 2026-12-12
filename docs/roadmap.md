# Roadmap

Status labels used throughout the project:

- **Fully implemented**: working end to end and covered by automated tests.
- **Foundation created**: the core abstractions exist and are tested, but not every feature built on
  them does yet.
- **Prepared**: schemas, interfaces or placeholders exist so the feature can be added without
  redesign.
- **Not yet implemented**: planned, nothing usable exists yet.

## Current state (0.x, Phase 2)

| Area                                                                                                | Status                                                                                              |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Monorepo, tooling, CI, package boundaries                                                           | Fully implemented                                                                                   |
| Organizations, brands, locations: create, update, archive/restore, opening hours (ADR 0017)         | Fully implemented (no hard delete by design; organizations are not archived)                        |
| Dishes (REST + DB + RBAC)                                                                           | Fully implemented                                                                                   |
| Dish publication: working copy, published snapshots, `dish:publish`, revisions (ADR 0015)           | Fully implemented                                                                                   |
| Tenant isolation: `TenantContext`, brand/location scope, composite FKs, no RLS (ADR 0009)           | Fully implemented                                                                                   |
| Roles owner/admin/manager/editor/viewer at org/brand/location scope, members API, escalation guard  | Fully implemented                                                                                   |
| Self-hosted setup wizard, sessions, CSRF, rate limits, lockout, recovery CLI (ADR 0010)             | Fully implemented                                                                                   |
| Deployment modes; cloud mode via OIDC                                                               | Fully implemented (self-hosted); cloud provisioning contract defined, control plane not implemented |
| OIDC and local JWT bearer authentication                                                            | Fully implemented (API side)                                                                        |
| Content engine: registry, fields, components, dynamic zones, templates, versions, preview, delivery | Fully implemented                                                                                   |
| Gastronomy blocks with resolved dish/location/brand references                                      | Fully implemented                                                                                   |
| Media uploads (local storage), media library with organization, brand and location scopes           | Fully implemented                                                                                   |
| Admin: setup, login, content editor/page builder, members, media, dishes, locations                 | Fully implemented (core flows; see limits below)                                                    |
| Plugin system: manifest, lifecycle, config, events, content contributions                           | Foundation created                                                                                  |
| Plugin API routes, admin extensions, isolation                                                      | Not yet implemented (architecture defined in ADR 0008)                                              |
| Docker image (built locally, base images pinned by digest), compose template with migration job     | Foundation created (built, smoke-tested and scanned in CI; not yet a required check, see OPS-02)    |
| Menus, categories, availability                                                                     | Prepared (schemas only)                                                                             |
| Framework examples (Next.js, Nuxt, Astro, SvelteKit)                                                | Prepared (placeholders)                                                                             |

Known limits:

- Media files are served publicly under unguessable keys; scopes control the library and the API,
  not access to a file URL (see `docs/development/media-security.md`, which also describes the
  recommended private-media design). Brands and locations are archived, never deleted (ADR 0017),
  so their media rows and files are kept; deleting a single asset removes its file.
- Brand- and location-scoped roles do not see organization-wide media or content (same rule for
  both), so they cannot reference organization-wide images.
- Field flags (`readOnly`, `hidden`) are enforced for top-level fields, groups, single components
  and block fields, but not inside arrays and repeatable components; `localized: false` only for
  top-level fields, and its synchronization across translations is not atomic. Open product
  decisions are listed in `docs/architecture/content-engine/FIELD_SYSTEM.md`.
- Content entries have no archive operation (brands and locations do, ADR 0017).
- Field-level `access` is enforced for top-level fields of a content type and of a block (on create,
  update and version restore; publish publishes the stored draft). `access` inside a group,
  component or array is accepted but not enforced (owner decision D6).
- Deleting a media asset is not transactional, and an entry may keep a reference to a deleted asset
  (DB-04, owner decisions D13 and D14).
- Publishing without the reviewed revision is deprecated but still accepted (D12 stage 1; stage 2
  will require it).
- Location edits (address, time zone, opening hours) are public immediately; locations are not
  versioned like dishes (ADR 0017).
- A stale-revision 409 shares the `conflict` problem code with other conflicts.
- Rate limiting is in-memory, so it is per process.
- There is no email-based password reset.

## Next

1. **Menus end to end** on top of the content and tenancy foundations.
2. **Audit log** of who changed what.
3. **Plugin API routes and declarative admin extensions** (`api:routes`, `admin:extensions`).
4. **Cloud control plane integration** implementing `CloudProvisioningContract`.
5. **Shared rate-limit store** and horizontal scaling guidance.

## Later

- PostgreSQL row-level security as optional defense in depth for tenancy (not required; ADR 0009).
- Webhooks and outbound events (plugin and integration triggers).
- Plugin isolation for untrusted plugins (out-of-process or isolate host with enforced permissions)
  and a plugin registry.
- Generated SDK from the OpenAPI document; framework examples as real apps.
- Publishing packages to npm, versioning with Changesets, signed container images.
- POS and delivery platform integrations as plugins.
