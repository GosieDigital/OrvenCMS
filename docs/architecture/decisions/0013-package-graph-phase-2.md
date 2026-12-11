# 0013 – Package graph after Phase 2

- Status: Accepted
- Date: 2026-12-11
- Amends: [0003](0003-package-boundaries.md) (replaces its layer diagram and dependency table)

## Context

ADR 0003 says that adding a dependency edge changes `scripts/check-package-graph.mjs` and the ADR
table together. Phase 2 added a package and several edges to the script, but not to the ADR. The
independent review of PR #1 found the mismatch. This ADR records the graph as the script enforces
it. The rules, enforcement and consequences of ADR 0003 are unchanged.

## Decision

### Layers

```
apps/*  (server, admin, docs, playground)            ← composition, delivery
  api                                                ← HTTP adapter (REST + OpenAPI)
  database                                           ← PostgreSQL adapter (implements ports)
  accounts                                           ← setup, local accounts, sessions, members
  gastronomy                                         ← hospitality domain + use cases
  plugins                                            ← plugin manifest and host
  content                                            ← schema registry, content use cases
  permissions · auth · storage                       ← generic capabilities
  core · logger                                      ← kernel: errors, ids, tenancy, events, runtime
config (tooling only)       sdk (client, depends only on domain contracts)   testing (test helpers)
```

### Allowed dependencies

| Package       | May depend on                                                                |
| ------------- | ---------------------------------------------------------------------------- |
| `config`      | –                                                                            |
| `logger`      | –                                                                            |
| `core`        | `logger`                                                                     |
| `permissions` | `core`                                                                       |
| `auth`        | `core`                                                                       |
| `storage`     | `core`                                                                       |
| `content`     | `core`, `permissions`                                                        |
| `plugins`     | `core`, `content`, `logger`                                                  |
| `gastronomy`  | `core`, `content`, `permissions`, `logger`                                   |
| `accounts`    | `core`, `auth`, `permissions`, `gastronomy`                                  |
| `database`    | `core`, `auth`, `permissions`, `content`, `gastronomy`, `accounts`           |
| `api`         | `core`, `logger`, `auth`, `permissions`, `content`, `gastronomy`, `accounts` |
| `sdk`         | `gastronomy`, `content` (types and reference data only)                      |
| `testing`     | `auth`, `gastronomy`, `storage`                                              |

New edges since ADR 0003, and why:

- `content → permissions`: content use cases take a `TenantContext` and check permissions at the
  entry's scope (ADR 0006, 0011).
- `plugins → content`: plugins contribute blocks, components and content types to the schema
  registry.
- `accounts → core, auth, permissions, gastronomy`: the new package for setup, local accounts,
  sessions and members. It uses `auth` for password and token hashing and `permissions` for role
  management.
- `accounts → gastronomy`: the setup wizard creates the first organization, brand and location in
  one transaction. It reuses gastronomy's input schemas and entity types for that. This puts a
  generic identity package above the hospitality domain. A narrower port (for example an
  `OrganizationProvisioner` interface owned by `accounts` and implemented by `gastronomy`) would
  remove the edge. That refactoring is recorded as a follow-up, not done here.
- `database → content, accounts` and `api → accounts`: the adapters implement and expose the new
  ports.

## Consequences

- The table above is the reference. `scripts/check-package-graph.mjs` must match it, and changes to
  either go together, as ADR 0003 requires.
- `accounts` no longer lists `logger`, which it never used.
