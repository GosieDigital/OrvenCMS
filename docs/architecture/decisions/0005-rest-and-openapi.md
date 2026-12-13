# 0005 – REST and OpenAPI from Zod schemas

- Status: Accepted
- Date: 2026-12-08

## Context

OrvenCMS is API-first. Frontends in any framework (Next.js, Nuxt, Astro, SvelteKit, native apps)
and third-party integrations (POS, delivery platforms) must consume it. The contract has to be
documented, versioned, and impossible to drift from the implementation.

## Decision

- **REST over HTTP/JSON**, versioned by path (`/v1`). Resources are nested under their tenant:
  `/v1/organizations/{organizationId}/dishes/{dishId}`.
- **Hono** with **`@hono/zod-openapi`**: each route is declared with `createRoute` using Zod schemas
  for params, query, body and responses. Runtime validation and the generated **OpenAPI 3.1**
  document come from the same schemas. Named components use Zod's native `.meta({ id })`.
- The domain package (`@orven/gastronomy`) owns the input and DTO schemas. The API adds only
  transport concerns.
- **Errors** follow **RFC 9457** (`application/problem+json`) with a stable `code`, a `requestId`,
  and validation `issues`. An optional stable `reason` refines `code` (e.g. `slug_taken` or
  `stale_revision` for `conflict`), and an allowlisted `details` object carries public context
  (`field`, `currentRevision`). Internal details such as constraint names are never exposed.
  Clients branch on `code` and `reason`, never on `detail` text.
- **Pagination** is cursor-based (keyset on UUIDv7): `?limit=&cursor=` returns `{ data, nextCursor }`.
- The document is served at `GET /openapi.json`, rendered to static docs by `apps/docs`, and the
  typed client lives in `@orven/sdk`.

## Consequences

- Requests are validated exactly as documented, and the OpenAPI document is tested.
- The SDK is currently hand-written on top of shared DTO types. Generating it from the OpenAPI
  document is a possible later step.
- GraphQL is not offered. If it is ever needed, it would be another adapter over the same domain
  services.

## Alternatives considered

- **GraphQL first**: flexible reads, but caching, authorization per field, and multi-tenant query
  cost are harder, and integrators in hospitality usually expect REST.
- **tRPC**: good TypeScript ergonomics, but no language-neutral contract.
- **Fastify + separate OpenAPI spec**: the spec and the code drift apart.
