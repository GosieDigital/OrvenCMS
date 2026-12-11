# Architecture overview

OrvenCMS is an API-first, multi-tenant headless CMS for hospitality, built as a **modular monolith**
in a pnpm + Turborepo monorepo. Decisions and their reasons are in [decisions/](decisions/README.md).

## Runtime view

```
 Browser (admin SPA at /admin, same origin)   Frontends / integrations (@orven/sdk, HTTP)
   session cookie + X-Orven-CSRF               Bearer JWT (OIDC | local) · public delivery
            └──────────────────┬───────────────────────┘
                               ▼  HTTPS
 ┌──────────────────────────── apps/server ────────────────────────────┐
 │  /admin/* static SPA (CSP)   /media/* uploaded files (nosniff)       │
 │  @orven/api (Hono, zod-openapi)                                     │
 │   request id · secure headers · CORS · body limit · problem+json    │
 │   authenticate: bearer (Authenticator) or session (@orven/accounts) │
 │                 + CSRF for cookie requests → actor (role assignments)│
 │   resolveTenant: /v1/organizations/:id/* → TenantContext            │
 │                 (membership 404, X-Orven-Brand/Location verified)   │
 │                               ▼                                     │
 │  use cases: @orven/gastronomy · @orven/content · @orven/accounts     │
 │   assertTenantContext → load in org (404) → permission (403) →      │
 │   access filter → validate (Zod, schema registry)                   │
 │                               ▼ ports                               │
 │  @orven/database (Kysely repositories, migrations) · @orven/storage │
 │                                                                     │
 │  runtime modules: database → migrations → sessions → plugins → http │
 └───────────────────────────────┬─────────────────────────────────────┘
                                 ▼
                         PostgreSQL 16+  (no RLS; composite tenant FKs)
```

Tenancy: [ADR 0009](decisions/0009-tenancy-without-rls.md) and
[tenant isolation](../development/tenant-isolation.md). Setup and sessions:
[ADR 0010](decisions/0010-setup-and-admin-authentication.md). Content engine:
[content-engine/](content-engine/CONTENT_ARCHITECTURE.md). Plugins:
[plugins/](plugins/PLUGIN_ARCHITECTURE.md).

## Packages

| Package              | Responsibility                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `@orven/config`      | Shared tsconfig bases, ESLint flat config, Vitest presets (private)                                                 |
| `@orven/logger`      | Structured JSON logging with redaction                                                                              |
| `@orven/core`        | Errors, UUIDv7 ids, tenancy scopes, typed event bus, module runtime                                                 |
| `@orven/permissions` | Roles, permissions, scoped role assignments, `TenantContext`, escalation guard                                      |
| `@orven/auth`        | `Authenticator` port; OIDC (JWKS) and local HS256 adapters; password hashing, tokens                                |
| `@orven/accounts`    | Deployment modes, setup wizard, local accounts, sessions, members, recovery                                         |
| `@orven/content`     | Schema registry (fields, components, blocks, templates, content types), entries, versions, preview, delivery, media |
| `@orven/gastronomy`  | Organizations, brands, locations, dishes, allergens, menus (schemas), tenant resolution, gastronomy blocks          |
| `@orven/database`    | PostgreSQL connection, migrations, repositories, test database helper                                               |
| `@orven/api`         | REST routes, OpenAPI 3.1 document, RFC 9457 errors                                                                  |
| `@orven/storage`     | `StorageAdapter` port; local filesystem and S3-compatible adapters                                                  |
| `@orven/plugins`     | Plugin manifest, lifecycle, capabilities, configuration, content contributions                                      |
| `@orven/sdk`         | Typed `fetch` client for the REST API                                                                               |
| `@orven/testing`     | Test auth, fixtures, storage conformance suite (private)                                                            |

| App / test package  | Responsibility                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `apps/server`       | Composition root, config, admin static serving, CLIs (migrate, seed, token, admin recovery) |
| `apps/admin`        | React admin: shell, dashboard, organizations, locations, dishes, settings                   |
| `apps/docs`         | Static API reference built from the OpenAPI document                                        |
| `apps/playground`   | Script that runs the vertical slice through the SDK                                         |
| `tests/integration` | Server + real PostgreSQL: vertical slice, tenancy, RBAC, auth                               |
| `tests/conformance` | Storage adapter conformance                                                                 |
| `tests/e2e`         | Playwright against built server and admin                                                   |

Dependency rules are in [ADR 0003](decisions/0003-package-boundaries.md) and enforced by
`pnpm check:graph`.

## Request lifecycle (example: `POST /v1/organizations/{id}/dishes`)

1. The request id middleware assigns `x-request-id`. Secure headers, CORS and the body limit apply.
2. The auth middleware verifies a bearer token (user upserted by `(issuer, subject)`) or a session
   cookie (plus the CSRF header for unsafe methods), and loads role assignments into the `actor`.
   The tenant middleware turns actor + organization id (+ optional brand/location headers) into a
   verified `TenantContext`.
3. Hono + zod-openapi validate params and body against the documented schemas (400 on failure).
4. `gastronomy.dishes.create(tenant, input)`:
   verified tenant context (membership already checked, else 404) → `dish:create` at the dish's scope (else 403) → if a brand is given, it
   must exist in the organization → a UUIDv7 id is assigned → repository insert → `dish.created`
   event.
5. The repository inserts with Kysely. Composite FKs make the database reject a foreign brand.
6. The DTO is serialized and validated against the response schema. Errors anywhere become
   `application/problem+json`.

## Data model (migrations `0001_initial`, `0002_setup_auth_content`)

`users`, `organizations`, `brands`, `locations`, `dishes`, `role_assignments`. Every tenant table has
`organization_id`, and children reference parents through `(organization_id, id)` composite keys.
Slugs are unique per parent. Allergens and dietary tags are checked text arrays. Prices are integer
minor units plus an ISO currency. Migration 0002 adds `installation` (single row), `local_accounts`,
`sessions` (token hashes), hierarchical role assignments, `content_entries` (JSONB draft and
published snapshot, revision), `content_entry_versions` and `media_assets`, all tenant-keyed with
composite foreign keys.

## Where to go next

- [Getting started](../guides/getting-started.md)
- [Roadmap](../roadmap.md)
- [API reference](../../apps/docs/README.md) (`pnpm --filter @orven/docs build`)
