# OrvenCMS

**An open-source, API-first headless CMS for hospitality.** It manages organizations, brands,
locations and dishes, with allergens, dietary information and prices, and delivers them through a
documented REST API to any frontend.

> Status: **early foundation (0.0.x)**. The core architecture and one end-to-end vertical slice
> (organization → brand → location → dish, over REST and PostgreSQL, with tenant isolation and RBAC)
> work and are tested. Much of the product is still ahead: see the [roadmap](docs/roadmap.md).
> Not ready for production use.

## Highlights

- **Multi-tenant by design**: Organization → Brand → Location. Isolation is enforced on the server
  (service layer + composite foreign keys) and proven by integration tests.
- **Bring your own identity provider**: any OpenID Connect provider authenticates users. OrvenCMS
  owns the roles and permissions (owner, admin, editor, viewer) at organization, brand or location
  scope.
- **REST + OpenAPI 3.1** generated from the same Zod schemas that validate requests, with
  RFC 9457 problem responses and a typed TypeScript SDK.
- **Hospitality domain**: the EU-14 allergens, dietary tags, opening hours, prices in minor units,
  localized content and a publication workflow.
- **Modular monolith** in a pnpm + Turborepo monorepo, with enforced package boundaries, strict
  TypeScript, Vitest and Playwright.
- **Extensible**: plugin manifest, lifecycle, capabilities and version compatibility. (Plugins are
  **not sandboxed**: see [ADR 0008](docs/architecture/decisions/0008-plugin-system.md).)

## Quick start

```bash
corepack enable && pnpm install
cp .env.example .env
pnpm infra:up && pnpm db:migrate && pnpm db:seed   # prints a dev token
pnpm dev                                           # API :3000, admin :5173
```

Paste the token under **Settings** in the admin. Full guide: [docs/guides/getting-started.md](docs/guides/getting-started.md).

## Repository layout

```
apps/         server (API), admin (React), docs (API reference), playground (SDK demo)
packages/     core, logger, permissions, auth, content, gastronomy, database, api,
              storage, plugins, sdk, testing, config
tests/        integration (server + PostgreSQL), e2e (Playwright), conformance (storage)
examples/     Next.js, Nuxt, Astro, SvelteKit (prepared)
infrastructure/ docker (server image), development (docker compose)
templates/    self-hosted (compose template)
docs/         architecture overview, ADRs, guides, roadmap
.claude/      agent definitions for AI-assisted development
```

## Commands

| Command                 | Description                              |
| ----------------------- | ---------------------------------------- |
| `pnpm dev`              | Start the server and admin in watch mode |
| `pnpm build`            | Build all packages and apps              |
| `pnpm lint`             | Lint everything                          |
| `pnpm typecheck`        | Type-check everything                    |
| `pnpm test`             | Unit tests                               |
| `pnpm test:integration` | Integration tests (needs PostgreSQL)     |
| `pnpm test:e2e`         | Browser end-to-end tests                 |
| `pnpm check`            | Everything CI runs in the quality job    |
| `pnpm clean`            | Remove build output                      |

## Documentation

- [Architecture overview](docs/architecture/overview.md)
- [Architecture decision records](docs/architecture/decisions/README.md)
- [Roadmap](docs/roadmap.md)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of Conduct](CODE_OF_CONDUCT.md)
- AI-assisted development: [CLAUDE.md](CLAUDE.md), [AGENTS.md](AGENTS.md), [.claude/agents](.claude/agents)

## License

[Apache License 2.0](LICENSE)
