# AGENTS.md

How AI agents (and humans) divide work in OrvenCMS. General project guidance is in
[CLAUDE.md](CLAUDE.md). Full agent definitions are in [.claude/agents/](.claude/agents/).

## Agents and ownership

| Agent                                                              | Owns                                                                                         |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| [chief-architect](.claude/agents/chief-architect.md)               | Architecture, ADRs, package graph rules, `docs/architecture`, `CLAUDE.md`, `AGENTS.md`       |
| [core-engineer](.claude/agents/core-engineer.md)                   | `packages/core`, `packages/logger`                                                           |
| [content-engineer](.claude/agents/content-engineer.md)             | `packages/content`                                                                           |
| [gastronomy-engineer](.claude/agents/gastronomy-engineer.md)       | `packages/gastronomy`                                                                        |
| [database-engineer](.claude/agents/database-engineer.md)           | `packages/database`                                                                          |
| [api-engineer](.claude/agents/api-engineer.md)                     | `packages/api`, `packages/sdk`, `apps/docs`                                                  |
| [auth-security-engineer](.claude/agents/auth-security-engineer.md) | `packages/auth`, `packages/permissions`, `packages/accounts`, `SECURITY.md`, security review |
| [admin-ui-engineer](.claude/agents/admin-ui-engineer.md)           | `apps/admin`                                                                                 |
| [plugin-engineer](.claude/agents/plugin-engineer.md)               | `packages/plugins`                                                                           |
| [devops-engineer](.claude/agents/devops-engineer.md)               | Tooling, `packages/config`, CI, `infrastructure`, `templates`, `scripts`                     |
| [qa-engineer](.claude/agents/qa-engineer.md)                       | `tests/*`, `packages/testing`                                                                |

`apps/server` and `apps/playground` are shared. Composition (`application.ts`) changes are
coordinated by the chief-architect, and runtime config and CLIs by the devops-engineer.

## Typical feature flow (example: menus end to end)

1. **chief-architect**: scope, ADR if needed, tasks per agent.
2. **gastronomy-engineer**: schemas, ports, use cases with tenancy checks, unit tests (in-memory).
3. **database-engineer**: migration, `schema.ts`, repositories, integration tests.
4. **api-engineer**: routes, OpenAPI, SDK methods, route tests.
5. **auth-security-engineer**: review permissions and the tenancy path, add negative tests.
6. **admin-ui-engineer**: pages and components via the SDK.
7. **qa-engineer**: integration and E2E coverage of the full slice.
8. **devops-engineer**: CI or infrastructure changes, if any.

## Rules for every agent

- Work only in the files your definition allows. Request changes elsewhere from the owner.
- Port, public export or dependency-graph changes need chief-architect agreement.
- Never weaken tenancy, authentication or authorization. Every security property has a negative test.
- Never commit secrets, `.env` files or personal data.
- Never skip or loosen tests, lint or type checks to get green.
- Report exactly what you ran and what passed. Do not claim results you did not observe.

## Shared Definition of Done

- `pnpm check` passes. `pnpm test:integration` and `pnpm test:e2e` pass where relevant.
- Behavior is tested, including failure and authorization paths.
- API changes are reflected in OpenAPI and the SDK.
- Docs, ADRs and `CHANGELOG.md` are updated as needed.
