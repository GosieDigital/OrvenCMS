# Getting started

## Requirements

- Node.js 22.12 or newer (`.nvmrc`)
- pnpm 10 (`corepack enable` picks up the version from `package.json`)
- PostgreSQL 16+, either via Docker (`pnpm infra:up`) or a local installation

## First run

```bash
corepack enable
pnpm install
cp .env.example .env          # local development defaults
pnpm infra:up                 # PostgreSQL on 127.0.0.1:5432 (orven/orven)
pnpm db:migrate               # apply migrations
pnpm db:seed                  # demo tenant; prints a 30-day dev token for user "dev"
pnpm dev                      # server on :3000, admin on :5173
```

Open http://localhost:5173, go to **Settings**, and paste the token printed by `pnpm db:seed`. The
admin calls the API through the Vite proxy at `/api`.

You can mint more tokens for other local users:

```bash
pnpm --filter @orven/server token -- --sub alice --name "Alice"
```

Try the API directly:

```bash
TOKEN=...   # from db:seed
curl -s localhost:3000/v1/organizations -H "authorization: Bearer $TOKEN"
curl -s localhost:3000/openapi.json | head
```

Or run the SDK playground, which creates an organization, brand, location and dish and reads the
dish back:

```bash
ORVEN_TOKEN=$TOKEN pnpm --filter @orven/playground start
```

## Everyday commands

| Command                 | What it does                                                     |
| ----------------------- | ---------------------------------------------------------------- |
| `pnpm dev`              | All dev servers in watch mode                                    |
| `pnpm build`            | Build every package and app                                      |
| `pnpm lint`             | ESLint (type-aware) everywhere                                   |
| `pnpm typecheck`        | `tsc --noEmit` everywhere                                        |
| `pnpm test`             | Unit tests (no database needed)                                  |
| `pnpm test:integration` | Integration tests against PostgreSQL (`ORVEN_TEST_DATABASE_URL`) |
| `pnpm test:e2e`         | Playwright tests against built server and admin                  |
| `pnpm check`            | Graph check, formatting, lint, typecheck, test, build            |
| `pnpm format`           | Prettier                                                         |
| `pnpm clean`            | Remove build output and caches                                   |

Integration tests create a throwaway database (`orven_test_*`) per suite on the server named by
`ORVEN_TEST_DATABASE_URL` and drop it afterwards. The user needs the `CREATEDB` privilege.

For E2E tests on a machine without the bundled Playwright browser, install it once with
`pnpm --filter @orven/test-e2e exec playwright install chromium`.

## Troubleshooting

- **`DATABASE_URL: Expected a postgres:// connection string`**: copy `.env.example` to `.env`.
- **401 in the admin**: the token expired or was minted with a different `ORVEN_LOCAL_AUTH_SECRET`.
  Run `pnpm db:seed` again to get a new one.
- **A new environment variable is ignored in tests**: Turborepo runs in strict env mode. Add the
  variable to the task's `env` in `turbo.json`.
