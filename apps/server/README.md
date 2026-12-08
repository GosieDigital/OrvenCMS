# @orven/server

The runnable OrvenCMS modular monolith. It puts the packages together into one Node.js process:

```
config (Zod-validated env) → database module → migrations (optional auto-migrate)
  → plugins → HTTP (Hono app from @orven/api on @hono/node-server)
```

Modules start in dependency order, roll back if startup fails, and stop in reverse order on
`SIGINT`/`SIGTERM` (see `createRuntime` in `@orven/core`).

## Commands

| Command                                            | What it does                                           |
| -------------------------------------------------- | ------------------------------------------------------ |
| `pnpm --filter @orven/server dev`                  | Watch mode from TypeScript sources (reads `.env`)      |
| `pnpm --filter @orven/server build`                | Compile to `dist/`                                     |
| `pnpm --filter @orven/server start`                | Run the compiled server                                |
| `pnpm db:migrate [up\|down\|status]`               | Apply, roll back or list migrations                    |
| `pnpm db:seed`                                     | Idempotent demo tenant + 30-day dev token (local auth) |
| `pnpm --filter @orven/server token -- --sub alice` | Sign a local development token                         |

## Configuration

All configuration comes from environment variables, validated at startup (`src/config.ts`). See
`/.env.example` for the full list. Notable rules:

- In production (`NODE_ENV=production`), `ORVEN_AUTH_MODE` must be set explicitly.
- `local` auth (HS256 tokens signed with `ORVEN_LOCAL_AUTH_SECRET`) is refused in production unless
  `ORVEN_ALLOW_LOCAL_AUTH_IN_PRODUCTION=true`.
- `oidc` auth needs `ORVEN_OIDC_ISSUER`. The JWKS URI is discovered from the issuer unless
  `ORVEN_OIDC_JWKS_URI` is given.

## Endpoints

- `GET /health` reports liveness; `GET /health/ready` also checks that the database is reachable.
- `GET /openapi.json` serves the OpenAPI 3.1 document.
- `/v1/...` is the authenticated REST API (organizations, brands, locations, dishes).
