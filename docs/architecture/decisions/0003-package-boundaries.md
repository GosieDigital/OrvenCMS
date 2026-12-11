# 0003 – Package boundaries and dependency direction

- Status: Accepted
- Date: 2026-12-08

## Context

A modular monolith (ADR 0001) only stays modular if dependencies point in one direction and nobody
reaches into another package's internals. We want this enforced automatically, not by review.

## Decision

### Layers

```
apps/*  (server, admin, docs, playground)          ← composition, delivery
  api                                              ← HTTP adapter (REST + OpenAPI)
  database                                         ← PostgreSQL adapter (implements ports)
  gastronomy                                       ← hospitality domain + use cases
  content · permissions · auth · storage · plugins ← generic capabilities
  core · logger                                    ← kernel: errors, ids, tenancy, events, runtime
config (tooling only)       sdk (client, depends only on domain contracts)   testing (test helpers)
```

### Allowed dependencies

| Package       | May depend on                                                    |
| ------------- | ---------------------------------------------------------------- |
| `config`      | –                                                                |
| `logger`      | –                                                                |
| `core`        | `logger`                                                         |
| `permissions` | `core`                                                           |
| `auth`        | `core`                                                           |
| `content`     | `core`                                                           |
| `storage`     | `core`                                                           |
| `plugins`     | `core`, `logger`                                                 |
| `gastronomy`  | `core`, `content`, `permissions`, `logger`                       |
| `database`    | `core`, `auth`, `permissions`, `gastronomy`                      |
| `api`         | `core`, `logger`, `auth`, `permissions`, `content`, `gastronomy` |
| `sdk`         | `gastronomy`, `content` (types and reference data only)          |
| `testing`     | `auth`, `gastronomy`, `storage`                                  |

Apps and `tests/*` may depend on any library. Libraries never depend on apps or tests.

### Rules

1. Import other packages only through their package name and public `exports`. Never use
   `@orven/x/src/...`, `@orven/x/dist/...` or relative paths into another package.
2. Domain packages define **ports** (interfaces). Adapters (`database`, storage adapters) implement
   them. Domain packages never import infrastructure.
3. `api` does not contain business rules. It validates and maps HTTP to the domain service.
4. No cycles.
5. Every library has `"type": "module"`, an Apache-2.0 license, an `exports` map with the
   `@orven/source` condition, and uses `workspace:*` for internal dependencies.

### Enforcement

- `pnpm check:graph` (`scripts/check-package-graph.mjs`) checks the dependency table, cycles,
  naming, licenses, exports and workspace ranges. It runs in CI.
- ESLint `no-restricted-imports` (in `@orven/config/eslint`) blocks deep and cross-package relative
  imports.
- pnpm's strict `node_modules` makes undeclared imports fail at runtime and at typecheck.

## Consequences

- Adding a dependency edge is a deliberate change to `scripts/check-package-graph.mjs` and to this
  table, which makes it visible in review.
- Some duplication is accepted. For example, `sdk` re-exports reference data instead of depending
  on server-only packages, and a drift test keeps them in sync.

## Amendment (2026-12-11)

The layer diagram and dependency table above are superseded by
[ADR 0013](0013-package-graph-phase-2.md), which records the Phase 2 graph that
`scripts/check-package-graph.mjs` enforces. The rules and enforcement here still apply.
