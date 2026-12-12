# OrvenCMS

**An open-source, API-first headless CMS for hospitality.** It manages organizations, brands,
locations and dishes, with allergens, dietary information and prices, and delivers them through a
documented REST API to any frontend.

> Status: **early (0.x)**. The core architecture, the gastronomy domain (organization → brand →
> location → dish), the self-hosted setup wizard with cookie sessions, the dynamic content engine
> (blocks, templates, draft/publish, preview, delivery) and tenant isolation work over REST and
> PostgreSQL and are tested. Much of the product is still ahead: see the
> [roadmap](docs/roadmap.md). Not ready for production use.

## Highlights

- **Multi-tenant by design**: Organization → Brand → Location. OrvenCMS enforces multi-tenancy
  through centralized application-level authorization and tenant-aware data access (PostgreSQL RLS
  is not required; see [ADR 0009](docs/architecture/decisions/0009-tenancy-without-rls.md)),
  backed by composite foreign keys and integration tests.
- **Self-hosted or cloud**: a first-run setup wizard, secure server-side sessions with CSRF
  protection and an operator recovery CLI for self-hosting; any OpenID Connect provider for cloud
  and API clients. OrvenCMS owns the roles (owner, admin, manager, editor, viewer) at
  organization, brand or location scope.
- **Dynamic content engine**: code-defined content types, components, dynamic zones (blocks) and
  page templates, with JSONB storage, validation, versions, preview links and a page builder.
  Gastronomy blocks reference real dishes, locations and brands.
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
# set ORVEN_PREVIEW_SECRET in .env (see the comment there)
pnpm infra:up && pnpm db:migrate
pnpm dev                                           # API :3000, admin :5173
```

Open http://localhost:5173 and complete the setup wizard. Full guide: [docs/guides/getting-started.md](docs/guides/getting-started.md).

## Repository layout

```
apps/         server (API), admin (React), docs (API reference), playground (SDK demo)
packages/     core, logger, permissions, auth, accounts, content, gastronomy, database,
              api, storage, plugins, sdk, testing, config
tests/        integration (server + PostgreSQL), e2e (Playwright), conformance (storage)
examples/     Next.js, Nuxt, Astro, SvelteKit (prepared); tanstack-start (CMS UI showcase: local demo, or connected via @orven/sdk)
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
- Guides: [self-hosted setup](docs/guides/self-hosted-setup.md),
  [admin authentication](docs/guides/admin-authentication.md),
  [Docker deployment](docs/guides/docker-deployment.md),
  [content types](docs/guides/content-types.md), [page builder](docs/guides/page-builder.md),
  [plugin development](docs/guides/plugin-development.md)
- [Content engine](docs/architecture/content-engine/CONTENT_ARCHITECTURE.md) ·
  [Plugins](docs/architecture/plugins/PLUGIN_ARCHITECTURE.md)
- [Architecture decision records](docs/architecture/decisions/README.md)
- [Roadmap](docs/roadmap.md)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of Conduct](CODE_OF_CONDUCT.md)
- AI-assisted development: [CLAUDE.md](CLAUDE.md), [AGENTS.md](AGENTS.md), [.claude/agents](.claude/agents)

## License

[Apache License 2.0](LICENSE)
