# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Monorepo foundation: pnpm workspaces, Turborepo tasks, shared TypeScript, ESLint and Vitest config,
  package-graph check, GitHub Actions CI (quality, integration, e2e).
- `@orven/core`: errors, UUIDv7 ids, tenancy scopes, typed event bus, module runtime.
- `@orven/logger`, `@orven/permissions` (scoped RBAC), `@orven/auth` (OIDC + local JWT),
  `@orven/content` (publication, localization, content types).
- `@orven/gastronomy`: organizations, brands, locations, dishes with EU-14 allergens, dietary
  tags, prices and opening hours; menu schemas (prepared).
- `@orven/database`: PostgreSQL schema with composite tenant keys, migrations, Kysely repositories.
- `@orven/api`: REST `/v1` with OpenAPI 3.1 and RFC 9457 errors.
- `@orven/storage` (local + S3-compatible), `@orven/plugins`, `@orven/sdk`, `@orven/testing`.
- Apps: server (with migrate, seed and token CLIs), admin (React), docs (static API reference),
  playground.
- Integration tests for the vertical slice, tenant isolation and RBAC; Playwright E2E tests for
  the admin.
- Development docker compose, production Dockerfile, self-hosted template.
- Architecture overview, 8 ADRs, roadmap, contributor docs, agent definitions.
