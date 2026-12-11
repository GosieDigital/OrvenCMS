# @orven/api

REST API of OrvenCMS. Owner: **api-engineer**.

- Built on [Hono](https://hono.dev) – a Fetch-API handler that runs on Node.js (via `@hono/node-server`), Bun, Deno or edge runtimes.
- Routes are declared with `@hono/zod-openapi`: the same Zod contracts validate requests **and** generate the OpenAPI 3.1 document (`GET /openapi.json`, `generateOpenApiDocument()`).
- The generated document is committed as `openapi.json` (the reviewed contract). `src/openapi.snapshot.test.ts` fails when routes or schemas change it; after an intended change, run `pnpm --filter @orven/api test -u` and commit the updated file with the change.
- Errors are RFC 9457 problem documents (`application/problem+json`) with a stable `code` and `requestId`.
- Every `/v1` route requires `Authorization: Bearer <token>`. The authentication adapter establishes identity, users are provisioned just-in-time, role assignments come from Orven's own store.
- Authorization and tenant scoping are enforced by `@orven/gastronomy`'s service layer, not by the transport.

```ts
const app = createApi({ gastronomy, authenticator, users, roleAssignments, logger });
```

| Method             | Path                                                            |
| ------------------ | --------------------------------------------------------------- |
| GET                | `/health`, `/health/ready`, `/openapi.json`                     |
| POST, GET          | `/v1/organizations`                                             |
| GET                | `/v1/organizations/{organizationId}`                            |
| POST, GET          | `/v1/organizations/{organizationId}/brands`                     |
| GET                | `/v1/organizations/{organizationId}/brands/{brandId}`           |
| POST               | `/v1/organizations/{organizationId}/brands/{brandId}/locations` |
| GET                | `/v1/organizations/{organizationId}/locations[/{locationId}]`   |
| POST, GET          | `/v1/organizations/{organizationId}/dishes`                     |
| GET, PATCH, DELETE | `/v1/organizations/{organizationId}/dishes/{dishId}`            |
