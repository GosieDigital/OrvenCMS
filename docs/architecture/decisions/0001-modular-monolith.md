# 0001 – Modular monolith

- Status: Accepted
- Date: 2026-12-08

## Context

OrvenCMS is a headless CMS for hospitality: multi-tenant gastronomy data (organizations, brands,
locations, dishes, menus), generic content, media, and plugins. The project is early, the team is
small, and most self-hosters run a single server and a PostgreSQL database. We need strong internal
boundaries so the code base can grow, but not the operational cost of distributed systems.

## Decision

OrvenCMS is a **modular monolith**: one deployable Node.js process (`apps/server`) composed from
independent workspace packages with explicit public APIs.

- Each domain capability lives in its own package (`gastronomy`, `content`, `permissions`, `auth`,
  `storage`, `plugins`, ...).
- Packages talk through exported functions and ports (TypeScript interfaces), never through each
  other's internals or tables.
- The server composes modules through the `OrvenModule` lifecycle in `@orven/core` (dependency
  ordered start, rollback on failure, reverse-order stop).
- Domain logic depends on ports. Infrastructure (`@orven/database`, storage adapters) implements
  them. `apps/server` is the only place that wires concrete implementations together.

## Consequences

- Simple to run: one process, one database, one container image.
- Refactoring across modules is a normal type-checked change, not a cross-service migration.
- Boundaries are kept by tooling (see ADR 0003), not by the network. Without that enforcement they
  would erode, so the package-graph check and lint rules are part of CI.
- If a module needs to scale on its own later (for example image processing), its port can get a
  remote implementation without changing domain code.

## Alternatives considered

- **Microservices**: independent deployment and scaling, but far too much operational and
  consistency cost for the current stage and for self-hosters.
- **Unstructured monolith**: fastest at first, but tenancy and permission rules would spread across
  the code base, which is unacceptable for a multi-tenant product.
