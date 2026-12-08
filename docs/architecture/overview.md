# Architecture overview

OrvenCMS is an API-first, multi-tenant headless CMS for hospitality, built as a **modular monolith**
in a pnpm + Turborepo monorepo. Decisions and their reasons are in [decisions/](decisions/README.md).

## Runtime view

```
 Browser (apps/admin, React SPA)      Frontends / integrations (@orven/sdk, any HTTP client)
            │  /api proxy                              │
            └──────────────────┬───────────────────────┘
                               ▼  HTTPS, Bearer JWT
 ┌──────────────────────────── apps/server ────────────────────────────┐
 │  @orven/api (Hono, zod-openapi)                                     │
 │   request id · secure headers · CORS · body limit · problem+json    │
 │   auth middleware: Authenticator (OIDC | local) → upsert user →     │
 │                    load role assignments → actor                    │
 │                               ▼                                     │
 │  @orven/gastronomy service (use cases)                              │
 │   membership (404) → permission (403) → access filter → validate    │
 │                               ▼ ports                               │
 │  @orven/database (Kysely repositories, migrations)                  │
 │                                                                     │
 │  @orven/core runtime: modules database → migrations → plugins → http│
 └───────────────────────────────┬─────────────────────────────────────┘
                                 ▼
                         PostgreSQL 16+
```

## Packages

| Package              | Responsibility                                                                  |
| -------------------- | ------------------------------------------------------------------------------- |
| `@orven/config`      | Shared tsconfig bases, ESLint flat config, Vitest presets (private)             |
| `@orven/logger`      | Structured JSON logging with redaction                                          |
| `@orven/core`        | Errors, UUIDv7 ids, tenancy scopes, typed event bus, module runtime             |
| `@orven/permissions` | Roles, permissions, scoped role assignments, access resolution                  |
| `@orven/auth`        | `Authenticator` port; OIDC (JWKS) and local HS256 adapters                      |
| `@orven/content`     | Publication workflow, localization, content-type definitions                    |
| `@orven/gastronomy`  | Organizations, brands, locations, dishes, allergens, menus (schemas), use cases |
| `@orven/database`    | PostgreSQL connection, migrations, repositories, test database helper           |
| `@orven/api`         | REST routes, OpenAPI 3.1 document, RFC 9457 errors                              |
| `@orven/storage`     | `StorageAdapter` port; local filesystem and S3-compatible adapters              |
| `@orven/plugins`     | Plugin manifest, registration, lifecycle, capabilities, compatibility           |
| `@orven/sdk`         | Typed `fetch` client for the REST API                                           |
| `@orven/testing`     | Test auth, fixtures, storage conformance suite (private)                        |

| App / test package  | Responsibility                                                            |
| ------------------- | ------------------------------------------------------------------------- |
| `apps/server`       | Composition root, config, CLI (migrate, seed, token)                      |
| `apps/admin`        | React admin: shell, dashboard, organizations, locations, dishes, settings |
| `apps/docs`         | Static API reference built from the OpenAPI document                      |
| `apps/playground`   | Script that runs the vertical slice through the SDK                       |
| `tests/integration` | Server + real PostgreSQL: vertical slice, tenancy, RBAC, auth             |
| `tests/conformance` | Storage adapter conformance                                               |
| `tests/e2e`         | Playwright against built server and admin                                 |

Dependency rules are in [ADR 0003](decisions/0003-package-boundaries.md) and enforced by
`pnpm check:graph`.

## Request lifecycle (example: `POST /v1/organizations/{id}/dishes`)

1. The request id middleware assigns `x-request-id`. Secure headers, CORS and the body limit apply.
2. The auth middleware extracts the bearer token, the `Authenticator` verifies it, the user is
   upserted by `(issuer, subject)`, and role assignments are loaded into the `actor`.
3. Hono + zod-openapi validate params and body against the documented schemas (400 on failure).
4. `gastronomy.dishes.create(actor, organizationId, input)`:
   membership (else 404) → `dish:create` at the dish's scope (else 403) → if a brand is given, it
   must exist in the organization → a UUIDv7 id is assigned → repository insert → `dish.created`
   event.
5. The repository inserts with Kysely. Composite FKs make the database reject a foreign brand.
6. The DTO is serialized and validated against the response schema. Errors anywhere become
   `application/problem+json`.

## Data model (migration `0001_initial`)

`users`, `organizations`, `brands`, `locations`, `dishes`, `role_assignments`. Every tenant table has
`organization_id`, and children reference parents through `(organization_id, id)` composite keys.
Slugs are unique per parent. Allergens and dietary tags are checked text arrays. Prices are integer
minor units plus an ISO currency.

## Where to go next

- [Getting started](../guides/getting-started.md)
- [Roadmap](../roadmap.md)
- [API reference](../../apps/docs/README.md) (`pnpm --filter @orven/docs build`)
