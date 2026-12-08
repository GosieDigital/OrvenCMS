# Contributing to OrvenCMS

Thank you for helping build OrvenCMS. This guide covers how to set up, how we work, and what a
change needs before it can be merged.

## Setup

See [docs/guides/getting-started.md](docs/guides/getting-started.md). In short:
`corepack enable && pnpm install && cp .env.example .env && pnpm infra:up`.

## Workflow

1. Open or pick an issue. For larger changes, discuss the approach first. Architecture-relevant
   changes need an ADR in `docs/architecture/decisions/`.
2. Create a branch from `main` (`feat/menu-routes`, `fix/dish-slug-conflict`, ...).
3. Make focused commits with [Conventional Commits](https://www.conventionalcommits.org/) messages:
   `feat(gastronomy): add menu categories`, `fix(api): return 404 for foreign brands`.
4. Run `pnpm check`, and `pnpm test:integration` if you touched the database, API or server.
5. Open a pull request that describes _what_ and _why_, how you tested it, and any follow-ups.

## Standards

- **TypeScript strict** everywhere. No `any`, no non-null assertions without a comment, no
  `@ts-ignore`.
- **Package boundaries** ([ADR 0003](docs/architecture/decisions/0003-package-boundaries.md)): import
  only through package names, respect the dependency table, and keep domain packages free of
  infrastructure. `pnpm check:graph` must pass.
- **Validate at the edges with Zod**. Domain input schemas live in the domain package.
- **Tenancy** ([ADR 0006](docs/architecture/decisions/0006-multi-tenancy.md)): every tenant-owned
  table has `organization_id` with composite FKs. Every use case checks membership, permission, and
  applies an access filter. Never rely on the frontend for scoping.
- **Errors**: throw `OrvenError` subclasses from `@orven/core`. The API maps them to problem+json.
- **No secrets** in code, tests, fixtures or logs. Use `.env` (git-ignored) and `.env.example`
  with placeholders.
- **Formatting**: Prettier (`pnpm format`). Linting: `pnpm lint` (type-aware typescript-eslint).

## Tests

| Kind        | Where                                           | Runs with               |
| ----------- | ----------------------------------------------- | ----------------------- |
| Unit        | `packages/*/src/**/*.test.ts`                   | `pnpm test`             |
| Integration | `**/*.integration.test.ts`, `tests/integration` | `pnpm test:integration` |
| Conformance | `tests/conformance`                             | `pnpm test`             |
| E2E         | `tests/e2e`                                     | `pnpm test:e2e`         |

New behavior needs tests. Security-relevant behavior (authentication, authorization, tenant
isolation) needs a negative test that proves access is denied.

## Definition of Done

- [ ] `pnpm check` passes (graph, format, lint, typecheck, unit tests, build)
- [ ] Integration and E2E tests pass where relevant
- [ ] Tests cover the change, including failure and authorization paths
- [ ] OpenAPI document and SDK are updated for API changes
- [ ] Docs, READMEs or ADRs are updated
- [ ] `CHANGELOG.md` has an entry under "Unreleased" for user-visible changes

## License

By contributing, you agree that your contributions are licensed under the
[Apache License 2.0](LICENSE).
