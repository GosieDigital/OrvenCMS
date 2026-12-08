# Roadmap

Status labels used throughout the project:

- **Fully implemented**: working end to end and covered by automated tests.
- **Foundation created**: the core abstractions exist and are tested, but not every feature built on
  them does yet.
- **Prepared**: schemas, interfaces or placeholders exist so the feature can be added without
  redesign.
- **Not yet implemented**: planned, nothing usable exists yet.

## Current state (0.0.x)

| Area                                                                | Status                                          |
| ------------------------------------------------------------------- | ----------------------------------------------- |
| Monorepo, tooling, CI, package boundaries                           | Fully implemented                               |
| Organizations, brands, locations, dishes (REST + DB + RBAC)         | Fully implemented                               |
| Tenant isolation (service layer + composite FKs)                    | Fully implemented                               |
| OIDC and local JWT authentication                                   | Fully implemented (API side)                    |
| OpenAPI document and static API reference                           | Fully implemented                               |
| Admin: shell, dashboard, organizations, locations, dishes, settings | Foundation created                              |
| Content types, localization, publication workflow                   | Foundation created (domain only, not persisted) |
| Plugin system (manifest, lifecycle, capabilities, compatibility)    | Foundation created                              |
| Storage adapters (local, S3)                                        | Foundation created (not wired to HTTP)          |
| Menus, categories, prices, availability, media references           | Prepared (schemas only)                         |
| Framework examples (Next.js, Nuxt, Astro, SvelteKit)                | Prepared (placeholders)                         |
| Docker image and self-hosted template                               | Prepared (not built or run in CI)               |

## Next

1. **Menus end to end**: migrations, repositories, service, REST routes, admin UI for menus,
   categories and menu items with location availability and price overrides.
2. **Role management and admin login**: endpoints to invite members and assign and revoke roles; OIDC
   authorization-code + PKCE login in the admin instead of pasting a token.
3. **Media**: an upload endpoint on top of `@orven/storage`, media library table, image metadata,
   dish/location media references.
4. **Public delivery API**: read-only delivery tokens per organization or brand, published content
   only, HTTP caching (ETag), so frontends never ship user tokens.
5. **Persisted content types and entries** from `@orven/content` (custom types, localized fields,
   publication workflow).

## Later

- PostgreSQL row-level security as defense in depth for tenancy.
- Audit log of who changed what.
- Webhooks and outbound events (plugin and integration triggers).
- Plugin isolation for untrusted plugins (out-of-process or isolate host with enforced permissions)
  and a plugin registry.
- Generated SDK from the OpenAPI document; framework examples as real apps.
- Publishing packages to npm, versioning with Changesets, signed container images.
- POS and delivery platform integrations as plugins.
