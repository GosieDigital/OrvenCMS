# Architecture Decision Records

Significant architecture decisions are recorded here in a lightweight
[MADR](https://adr.github.io/madr/)-style format: context, decision, consequences and alternatives.

| #                                                    | Decision                                                 | Status   |
| ---------------------------------------------------- | -------------------------------------------------------- | -------- |
| [0001](0001-modular-monolith.md)                     | Modular monolith                                         | Accepted |
| [0002](0002-turborepo-and-pnpm.md)                   | Turborepo and pnpm workspaces                            | Accepted |
| [0003](0003-package-boundaries.md)                   | Package boundaries and dependency direction              | Accepted |
| [0004](0004-postgresql-and-kysely.md)                | PostgreSQL and Kysely                                    | Accepted |
| [0005](0005-rest-and-openapi.md)                     | REST and OpenAPI from Zod schemas                        | Accepted |
| [0006](0006-multi-tenancy.md)                        | Organization → Brand → Location tenancy                  | Accepted |
| [0007](0007-authentication-and-authorization.md)     | OIDC authentication, Orven-owned RBAC                    | Accepted |
| [0008](0008-plugin-system.md)                        | In-process plugin system without sandbox                 | Accepted |
| [0009](0009-tenancy-without-rls.md)                  | Tenancy via application-level authorization, no RLS      | Accepted |
| [0010](0010-setup-and-admin-authentication.md)       | Deployment modes, setup wizard, sessions                 | Accepted |
| [0011](0011-dynamic-content-engine.md)               | Dynamic content engine                                   | Accepted |
| [0012](0012-container-image-and-migrations.md)       | Container image and migration strategy                   | Accepted |
| [0013](0013-package-graph-phase-2.md)                | Package graph after Phase 2 (amends 0003)                | Accepted |
| [0014](0014-organization-creation-and-membership.md) | Organization creation, membership trust, platform grants | Accepted |
| [0015](0015-dish-publication.md)                     | Dish publication model                                   | Accepted |
| [0016](0016-container-supply-chain-and-docker-ci.md) | Container supply chain and Docker CI                     | Accepted |
| [0017](0017-hospitality-lifecycle.md)                | Organization, brand and location lifecycle               | Accepted |
| [0018](0018-trusted-proxies.md)                      | Trusted reverse proxies for client IPs                   | Accepted |
| [0019](0019-shared-rate-limit-store.md)              | Shared store for sign-in rate limits                     | Accepted |
| [0020](0020-user-session-list-and-revoke.md)         | Users list and revoke their own sessions (U2)            | Proposed |
| [0021](0021-session-deadlines-in-the-api.md)         | Session deadlines in the API (U3)                        | Proposed |

To propose a change, add a new ADR with the next number and status `Proposed`. When it replaces an
earlier decision, mark the old ADR `Superseded by NNNN` instead of rewriting it.
