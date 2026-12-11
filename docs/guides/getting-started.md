# Getting started

## Requirements

- Node.js 22.12 or newer (`.nvmrc`)
- pnpm 10 (`corepack enable` picks up the version from `package.json`)
- PostgreSQL 16+, either via Docker (`pnpm infra:up`) or a local installation

## First run

```bash
corepack enable
pnpm install
cp .env.example .env          # local development defaults; set ORVEN_PREVIEW_SECRET
pnpm infra:up                 # PostgreSQL on 127.0.0.1:5432 (orven/orven)
pnpm db:migrate               # apply migrations
pnpm dev                      # server on :3000, admin on :5173
```

Open http://localhost:5173. On a fresh database the admin shows the **setup wizard**: create the
first administrator, organization and, optionally, a brand and a location. You are then signed in
with a session cookie. The admin calls the API through the Vite proxy at `/api`, so cookies stay
same-origin. Local HTTP development needs `ORVEN_COOKIE_SECURE=false`, which is the default outside
production.

Required settings: `ORVEN_DEPLOYMENT_MODE` (`self-hosted` locally) and `ORVEN_PREVIEW_SECRET`
(≥ 32 characters). Startup lists every missing or invalid value. See
[self-hosted setup](self-hosted-setup.md) for the full reference.

### Optional: bearer tokens and demo data

With `ORVEN_AUTH_MODE=local` and `ORVEN_LOCAL_AUTH_SECRET` set, API clients can use local
development tokens. `pnpm db:seed` then creates a demo tenant owned by the token user `dev` and
prints a 30-day token:

```bash
pnpm db:seed
pnpm --filter @orven/server token -- --sub alice --name "Alice"
TOKEN=...
curl -s localhost:3000/v1/organizations -H "authorization: Bearer $TOKEN"
curl -s localhost:3000/openapi.json | head
```

The seeded `dev` user is a bearer-token identity without a password, so it cannot sign in to the
admin. To give a browser account access to the demo organization, use
`pnpm --filter @orven/server admin grant-owner --email you@example.com --organization <id>`.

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
`pnpm --filter @orven/test-e2e exec playwright install chromium`. If an older Chromium is already
installed, point `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` at its executable instead.

## Troubleshooting

- **`DATABASE_URL: Expected a postgres:// connection string`**: copy `.env.example` to `.env`.
- **`ORVEN_DEPLOYMENT_MODE: must be set explicitly`**: add `ORVEN_DEPLOYMENT_MODE=self-hosted` to
  `.env`.
- **Signed out right after login (local HTTP)**: `ORVEN_COOKIE_SECURE` must be `false` without HTTPS.
- **Locked out locally**: `pnpm --filter @orven/server admin reset-password --email …`.
- **A new environment variable is ignored in tests**: Turborepo runs in strict env mode. Add the
  variable to the task's `env` in `turbo.json`.
