# Architecture audit

Baseline `main` @ `e357133`. Covers audit sections 3 (architecture), 8 (plugins), 10 (API and SDK),
14 (external comparison) and 16 (strategic assessment). Finding records are in
`FINDINGS_REGISTER.md`.

## Architecture verdict: **SOUND WITH REQUIRED IMPROVEMENTS**

The modular monolith, the enforced package graph, ports and adapters, and server-side tenancy are
fundamentally sound and do not need a structural redesign. Required improvements are concentrated in
a few places:

- account linking: invitations (SEC-01);
- content concurrency and document aggregate: DB-01, CNT-01, DB-07;
- the tenant root living in the hospitality vertical (ARC-06);
- the gastronomy domain's missing lifecycle operations and publication model (GAS-01, GAS-02);
- an API contract baseline (ARC-07);
- plugin loadability (ARC-02).

"Sound" is not "production ready": see `PRODUCTION_READINESS_AUDIT.md`.

## Classification of architectural areas

| Area                                        | Classification                                        | Basis                                                                                                                                                                                                |
| ------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo and build (pnpm + Turborepo)       | **IMPROVE**                                           | Clean, enforced graph; Turbo cache invalidation gap (ARC-01).                                                                                                                                        |
| Package boundaries and dependency direction | **IMPROVE**                                           | Imports match manifests (verified for all 18 workspaces), no cycles, ESLint bans deep imports; `accounts → gastronomy` edge and the tenant root in the vertical (ARC-06); broad `export *` (ARC-10). |
| Core boundaries / domain independence       | **IMPROVE**                                           | Content and gastronomy import no infrastructure; database implements ports; one composition root. Tenancy primitives belong below both accounts and gastronomy (ARC-06).                             |
| Technology choices                          | **ACCEPT**                                            | TypeScript 6 strict/NodeNext, Node 22, Hono + zod-openapi, Zod 4, Kysely/pg, React 19/Vite, pnpm 10, Turbo 2 are coherent and current.                                                               |
| Multi-tenancy without RLS                   | **ACCEPT** for data scoping; **IMPROVE** for identity | See `SECURITY_AUDIT.md`.                                                                                                                                                                             |
| Content engine (registry, JSON model)       | **IMPROVE**                                           | See `CONTENT_ENGINE_AUDIT.md`.                                                                                                                                                                       |
| Content concurrency and document aggregate  | **REDESIGN (targeted)**                               | Revision semantics (DB-01), non-transactional sync (CNT-01), document invariants (DB-07). A `content_documents` aggregate plus a revision rule fixes all three.                                      |
| Gastronomy domain model                     | **REDESIGN (targeted)**                               | Missing update/delete (GAS-01), dish publication and concurrency (GAS-02, DB-03), localization of domain text (GAS-04) need design before menus. Tenancy within the domain is sound.                 |
| Plugin architecture                         | **IMPROVE**                                           | Honest trust model; not loadable in the shipped server (ARC-02); validation order and identity (ARC-03); weak event bus (ARC-04); no namespacing (ARC-05). No isolation work now.                    |
| API (REST/OpenAPI, problem+json)            | **IMPROVE**                                           | Solid conventions; no committed contract baseline, untyped content payloads, mixed versioning (ARC-07); narrow in-process rate limiting (ARC-08); write on every bearer request (ARC-09).            |
| SDK                                         | **IMPROVE**                                           | Hand-written types cast with `as T`, re-exported domain types (ARC-07).                                                                                                                              |
| Admin UI                                    | **IMPROVE**                                           | Accessible and well structured; scope-unaware permissions (ADM-01) and missing workflows (ADM-03).                                                                                                   |
| Media delivery                              | **IMPROVE** now; **REDESIGN** for confidential media  | See `DATABASE_AUDIT.md` §Private media design.                                                                                                                                                       |
| Deployment (Docker/compose/CI)              | **IMPROVE**                                           | See `PRODUCTION_READINESS_AUDIT.md`.                                                                                                                                                                 |

## 3. Monorepo, packages and boundaries

**Verified as working**

- `scripts/check-package-graph.mjs` (ADR 0003 as amended by ADR 0013) passes: 21 packages. It checks
  manifests only. Actual imports were compared with manifests by grep for every workspace: they
  match, with no cycles, no deep imports and no relative cross-package paths. ESLint enforces the
  boundary rule.
- Domain packages (`content`, `gastronomy`, `permissions`, `core`) import no infrastructure; only
  `core/ids.ts` uses a `node:` module.
- Apps use public exports only; the admin depends only on `@orven/sdk`.
- Build configs clear `customConditions`, so `dist/` does not depend on `src/`.
- Size: 14 libraries for roughly 20k lines of code is not over-fragmented.

**Problems**

- ARC-01: Turbo does not invalidate consumers' typecheck/lint/test caches when a dependency's `src`
  changes. CI is unaffected because it has no persisted cache. Local `pnpm check` can replay a stale
  pass.
- ARC-06: the tenant root (organizations, `tenancy.resolve`, paging primitives) lives in
  `@orven/gastronomy`. This forces `accounts → gastronomy` and duplicated
  organization/brand/location creation in accounts and the database setup repository, which emits no
  events. **Recommendation:** extract `@orven/tenancy` (organization entity, brand/location scope
  lookup, `tenancy.resolve`, paging primitives) below both packages. Do it before menus land.
- ARC-10: `export *` makes helpers and "Prepared" schemas public API.

## 8. Plugin architecture

**Current state**

- In-process, trusted plugins.
- Manifest with semver compatibility, dependency ordering, config schema, capability labels (an
  accident guard, not enforcement) and content contributions.
- ADR 0008 and `PLUGIN_ARCHITECTURE.md` are honest that there is no sandbox. This audit confirms
  that: plugins share the process, database credentials, the file system and the network.

**Gaps**

- ARC-02 (M12): the distributed server cannot load plugins, and the versions conflict (`0.1.0` vs
  `^0.0.1`).
- ARC-03 (L16): duplicate detection by `name` while config is keyed by `id`; unknown config keys are
  ignored; plugin code runs before compatibility checks; no subscription cleanup or timeouts.
- ARC-04: events are awaited in the request path. Payloads are mutable (a subscriber can change the
  HTTP response), core events can be spoofed, nothing is persisted, and content emits no events.
- ARC-05: no namespace for contributed blocks or field types. A plugin can claim `source: 'core'`.

### Isolation models compared

| Model                                                   | Security boundary                                                                                                                  | Complexity                                                     | Performance                         | Ops cost                                         | Fit for OrvenCMS                                                        |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| In-process (today)                                      | None                                                                                                                               | Lowest                                                         | Best                                | None                                             | Trusted first-party and operator-built code only                        |
| Worker threads                                          | Weak: same process and permissions, shared native heap. `resourceLimits` cap memory only. Node's permission model is process-wide. | Medium (RPC over `MessagePort`)                                | Good                                | Low                                              | Crash/CPU containment, **not** security                                 |
| Child processes + Node `--permission` + RPC             | Moderate to good: OS process, fs/net/child_process restrictions, no database credentials, egress through a host proxy              | Medium–high (validated RPC, lifecycle, restarts)               | IPC per hook; fine for async events | Low–medium (same container)                      | Best next step **if** untrusted in-server code becomes a requirement    |
| Containers per plugin                                   | Strong (namespaces, cgroups, network policy)                                                                                       | High (orchestration, images)                                   | Network RPC                         | High; poor fit for single-container self-hosting | Cloud or marketplace tier only                                          |
| WebAssembly (WASI components, Extism) / V8 isolates     | Strong, capability-based; fuel and memory limits                                                                                   | High toolchain cost for JS authors; host APIs bound one by one | Excellent for small pure functions  | Low                                              | Sandboxed pure extensions: field validators, transforms, renderers      |
| External services (signed webhooks + scoped API tokens) | Strong: out of process, existing RBAC/tenancy apply                                                                                | Low–medium (outbox, signing, retries, scoped tokens)           | Async; off the request path         | Plugin author hosts it                           | **Best default for third-party integrations** (POS, delivery platforms) |

**Recommendation (no isolation work now; ADR 0008 stays):**

1. **Now**: keep in-process plugins for trusted code. Fix ARC-02 to ARC-05. Make plugin context APIs
   RPC-shaped (serializable inputs and outputs, no shared mutable objects) to keep later isolation
   possible.
2. **Next**: make external integrations (transactional outbox → signed webhooks with stored delivery
   attempts, plus tenant-bound scoped API tokens) the third-party extension model. It reuses the
   tenancy and RBAC that already exist and gives a real boundary cheaply.
3. **Later, only if untrusted in-server code becomes a requirement** (a marketplace, or customer code
   in a managed cloud): child-process plugins with `--permission`, no secrets, and a host-issued
   tenant handle.
4. **Narrow use**: WebAssembly for pure, sandboxed extension points. Containers only in a managed
   cloud.

## 10. API and SDK

**Strengths**

- Zod-derived OpenAPI 3.1.
- Consistent RFC 9457 problem+json with no leakage of internal errors.
- Cookie+CSRF versus bearer separation.
- Cursor pagination (`{ data, nextCursor }`) validated as UUIDs.
- Preview tokens are HMAC-signed, purpose-bound and re-check access.

**Gaps**

- ARC-07: no committed OpenAPI baseline. The comment at `openapi.ts:11` claims a contract snapshot
  test that does not exist in that form. There is no breaking-change detection, content payloads are
  `Record<string, unknown>`, SDK types are hand-written and cast, and paths are versioned
  inconsistently.
- ARC-08: rate limits cover login, setup and password change only, per process. Delivery has no
  optional key.
- ARC-09: every bearer request writes the `users` row.
- PERF-01: the delivery list over-reads JSONB.
- SEC-08: 403 vs 404 oracle in gastronomy routes.
- Hospitality data (dishes) is reachable in delivery only through content references. There is no
  dish or menu delivery endpoint.

## 14. External reference comparison (Payload, Strapi, Marble CMS)

Sources are official documentation and, for Marble, its public repository's `package.json` files.
URLs are listed below. These are **external observations, not OrvenCMS findings**. "[V]" means
verified on the cited page; "[GK]" means general knowledge, not verified in this audit.

| Topic                  | Payload                                                                                                                                              | Strapi v5                                                                               | Marble                                                                   | OrvenCMS today                                                          | Recommendation for OrvenCMS                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime                | Code-first config inside a Next.js app; Local, REST and GraphQL APIs [V]                                                                             | Koa server [GK] + React admin; REST, GraphQL, Document Service [V]                      | Hono on Cloudflare Workers, Next.js dashboard, Drizzle/Postgres [V]      | Hono + Node, Kysely/Postgres, React SPA                                 | Keep. Marble shows a near-identical stack works.                                                                                                           |
| Schema source of truth | TypeScript config → generated types [V]                                                                                                              | `schema.json` (generated by the Content-Type Builder) → generated types [V]             | Small fixed model plus typed custom fields [V]                           | Zod/registry in code → OpenAPI                                          | Keep code-first; add a committed OpenAPI baseline and generated SDK types (ARC-07).                                                                        |
| Schema changes         | Migrations generated from the config diff; required in production [V]                                                                                | Auto-sync **drops** columns and tables in production "without any warning" [V]          | n/a                                                                      | Append-only reviewed SQL migrations; content JSON not migrated          | Keep SQL migrations. Do **not** copy Strapi's destructive sync. Add content JSON migrations (CNT-07).                                                      |
| Drafts/versions        | Versions plus `_status`; scheduled publish needs a jobs runner [V]                                                                                   | Document groups locales and draft/published variants under one `documentId` [V]         | draft/published/scheduled; `post.published` webhook [V]                  | Per-locale entry with published snapshot; versions table                | Add a document aggregate (`content_documents`) and lifecycle events; plan a scheduler and outbox.                                                          |
| Localization           | Field-level `localized: true`; toggling can lose data [V]                                                                                            | Per type, then per field (shared vs localized) [V]                                      | n/a                                                                      | Per-locale entries, shared fields synced non-atomically                 | Strapi-like shared/localized split suits gastronomy (price/allergens shared, names localized); make the sync transactional; localize domain text (GAS-04). |
| Access control         | Functions returning boolean or `Where` filters; **Local API skips access by default**; field access is boolean and silently drops denied updates [V] | RBAC with field-level and per-locale permissions; conditions; Enterprise audit logs [V] | Owner/Admin/Member; scoped API keys [V]                                  | `require` + SQL `accessFilter`; field-level `access` (top level only)   | Keep "filter + gate". Never skip checks for internal callers. Reject (403) rather than silently drop protected writes. Enforce nested access (CNT-06).     |
| Multi-tenancy          | Plugin adds a `tenant` field and filters; application-level only; cascade delete by default [V]                                                      | None; "one Strapi deployment per site" [V]                                              | Workspace isolation, single level [V]                                    | Organization → Brand → Location; composite FKs; server-side enforcement | OrvenCMS is ahead here. Keep it in the core, not a plugin. Make tenant deletion an explicit operator action (DB-06).                                       |
| Plugins                | Config-transforming functions; no sandbox [V]                                                                                                        | Server/admin plugins with `register`/`bootstrap`; no sandbox [V]                        | n/a                                                                      | In-process, manifest-validated, no sandbox (ADR 0008)                   | Match on honesty. Prefer external integrations for third parties.                                                                                          |
| Media                  | Access control applies to files by default; S3 signed downloads [V]                                                                                  | Private bucket gives signed URLs (15 min default); CDN URLs unsigned [V]                | Public CDN, stable URLs, blurhash metadata [V]                           | Public capability URLs, immutable cache                                 | Implement private-media design; add useful metadata (dimensions, blurhash).                                                                                |
| API keys               | Per-user API keys [GK]                                                                                                                               | API tokens (read-only/full/custom) [GK]                                                 | Public read-only `mpk_` and private scoped `msk_` keys per workspace [V] | OIDC/local JWT only                                                     | Add tenant-bound, scoped delivery and integration keys.                                                                                                    |
| Webhooks               | Hooks in-process [V]                                                                                                                                 | Webhooks [GK]                                                                           | Signed, retried, delivery log [V]                                        | None                                                                    | Outbox-backed signed webhooks (ARC-04).                                                                                                                    |

**Where OrvenCMS should intentionally differ, because the domain is gastronomy:**

- Model dishes, prices, allergens, opening hours and menus as **relational domain entities with
  constraints**, not generic collections. Examples: EU-14 allergen enumeration, currency minor units,
  time-zone-aware opening intervals with exceptions. Generic content types stay for editorial pages
  that **reference** these entities.
- Allergen and price data needs a **publication workflow and audit trail**, because it carries legal
  weight (GAS-02). Generic CMSs treat this as just another field.
- A **brand/location hierarchy** inside one tenant is a first-class concept, not a plugin.

## 16. Strategic assessment

1. **Is the current architecture fundamentally sound?** Yes. Ports and adapters with an enforced
   package graph, a single composition root, server-side tenancy with composite foreign keys, and
   Zod-at-the-edges are a sound foundation. No finding requires a structural redesign. Two targeted
   redesigns are needed: the content document/concurrency model (DB-01, CNT-01, DB-07) and the
   gastronomy lifecycle and publication model (GAS-01, GAS-02, GAS-04).
2. **Can OrvenCMS scale as a modular monolith?** Yes, for the target market (single restaurants up to
   multi-brand groups). The scaling risks found are local and fixable, not architectural:
   - over-reading delivery queries (PERF-01) and missing partial indexes (DB-09);
   - full-scan reference checks (DB-05);
   - buffered media (PERF-03);
   - in-process rate limits (ARC-08);
   - a write on every bearer request (ARC-09).
     Horizontal scaling needs a shared rate-limit store, object storage for media, and pool sizing
     guidance. None of these needs microservices. No benchmark has been run yet; the plan is in
     `PRODUCTION_READINESS_AUDIT.md` §13.
3. **Are package boundaries appropriate?** Mostly. The enforced graph works and actual imports match
   manifests. The one structural flaw is the tenant root inside `@orven/gastronomy` (ARC-06). Extract
   a tenancy module before the domain grows. Narrow the public surfaces (ARC-10).
4. **Is the multi-tenancy model safe without PostgreSQL RLS?** For **data scoping**, yes, as far as
   this audit could determine:
   - consistent organization filters and SQL access filters;
   - a single tenant-context factory;
   - composite foreign keys;
   - no IDOR was found through routes, headers, cursors, filters, references or delivery.

   It is **not yet safe at the identity layer**: SEC-01 is a cross-tenant takeover through account
   linking, which RLS would not have prevented (the membership row would have been legitimately
   created). The residual risk of an application-only model is a future query that forgets
   `organization_id`. Mitigations:
   - repository conformance tests per tenant table;
   - the DB-07 CHECK constraints;
   - optionally, RLS later as defense in depth. It is not required now and was explicitly excluded.

5. **Is the content engine sufficiently flexible?** For code-defined schemas, yes: the registry,
   blocks, components, dynamic zones, templates, block migrations, field flags and references are
   expressive. It is **not yet** ready for admin-defined or tenant-evolving schemas: no stored-JSON
   migrations (CNT-07), nested access not enforced (CNT-06), arbitrary regex, and a global sealed
   registry.
6. **Is the gastronomy domain model coherent?** The entities that exist are coherent and correctly
   tenant-scoped, but the domain is incomplete:
   - organizations, brands and locations cannot be updated or deleted (GAS-01);
   - dishes have no publication permission, snapshot or concurrency control (GAS-02, DB-03);
   - domain text is not localized (GAS-04);
   - money assumes two decimal places (GAS-05);
   - menus exist only as unpersisted schemas.

   It needs targeted design work before menus.

7. **Is the plugin architecture extensible without excessive coupling?** The manifest/host design is
   reasonable and not over-coupled, but in practice it is **not yet extensible**:
   - the shipped server cannot load plugins (ARC-02);
   - events are synchronous, mutable and spoofable (ARC-04);
   - contributions are not namespaced (ARC-05).

   Fix those, add an outbox and lifecycle events, and prefer external integrations for third parties.

8. **What prevents a production release?** All are **Yes** in the register's Blocker column:
   - SEC-01 account takeover chain;
   - DB-02 pool crash;
   - OPS-01 pullable unowned image;
   - ADM-01 scoped roles unusable in the admin;
   - GAS-01 locations and brands not editable;
   - GAS-02 dish publication model (unless explicitly accepted);
   - OPS-02 no CI image build or smoke (an owner decision, recommended Yes: it overrides a limitation the owner had accepted);
   - OPS-04 pool timeouts;
   - OPS-15 default branch;
   - DOC-01/02/03 status claims.

   Conditional blockers: MED-01 (confidential media), SEC-03/SEC-04/ARC-08/OPS-10 (cloud), GAS-04
   (multilingual sites), ARC-02 (if plugins are advertised), DB-06 (when deletes ship), CNT-06/CNT-07
   (schemas with nested access or evolving schemas).

   DB-01 (Medium after the independent review) is not a standalone blocker, but it is in Phase 1 because the fix is trivial.

9. **What should be addressed before the first public release?** Everything in item 8, plus:
   - OPS-06 log rotation and limits;
   - OPS-12 placeholder pre-flight;
   - OPS-03 CI supply chain;
   - OPS-07 image pinning, signing and SBOM;
   - ARC-07 committed OpenAPI baseline and SDK conformance;
   - PERF-01 and PERF-03 delivery and media efficiency;
   - SEC-05 login DoS;
   - OPS-08 shutdown and timeouts;
   - OPS-14 production config strictness;
   - CNT-04 untouched-reference validation;
   - ADM-02 session expiry losing work;
   - ARC-01 Turbo cache correctness.
10. **What should explicitly be deferred?**
    - Plugin isolation (child processes, WebAssembly, containers);
    - PostgreSQL RLS;
    - microservices, distributed caches and message brokers;
    - admin-defined content types (until CNT-07 is designed);
    - custom roles (ADR 0007);
    - GraphQL;
    - multi-region;
    - metrics/tracing beyond a basic hook for self-hosted single nodes (needed before cloud);
    - automated backups (document first);
    - the `hono` 5 upgrade (evaluate later).

## External sources

- **Payload:**
  - https://payloadcms.com/docs/getting-started/concepts
  - https://payloadcms.com/docs/getting-started/installation
  - https://payloadcms.com/docs/plugins/overview
  - https://payloadcms.com/docs/plugins/multi-tenant
  - https://payloadcms.com/docs/access-control/overview
  - https://payloadcms.com/docs/access-control/collections
  - https://payloadcms.com/docs/access-control/fields
  - https://payloadcms.com/docs/configuration/localization
  - https://payloadcms.com/docs/versions/drafts
  - https://payloadcms.com/docs/upload/overview
  - https://payloadcms.com/docs/upload/storage-adapters
  - https://payloadcms.com/docs/fields/blocks
  - https://payloadcms.com/docs/typescript/generating-types
  - https://payloadcms.com/docs/live-preview/overview
  - https://payloadcms.com/docs/database/migrations
- **Strapi:**
  - https://docs.strapi.io/cms/backend-customization/models
  - https://docs.strapi.io/cms/features/internationalization
  - https://docs.strapi.io/cms/features/draft-and-publish
  - https://docs.strapi.io/cms/api/document-service
  - https://docs.strapi.io/cms/database-migrations
  - https://docs.strapi.io/cms/configurations/database
  - https://docs.strapi.io/cms/features/rbac
  - https://docs.strapi.io/cms/features/users-permissions
  - https://docs.strapi.io/cms/plugins-development/developing-plugins
  - https://docs.strapi.io/cms/plugins-development/server-api
  - https://docs.strapi.io/cms/configurations/media-library-providers/amazon-s3
  - https://docs.strapi.io/cms/project-structure
  - https://support.strapi.io/articles/6674305924-how-multi-project-deployments-work-in-strapi
- **Marble:**
  - https://docs.marblecms.com/concepts/content-model
  - https://docs.marblecms.com/concepts/workspaces
  - https://docs.marblecms.com/api/introduction
  - https://docs.marblecms.com/features/media
  - https://docs.marblecms.com/features/custom-fields
  - https://docs.marblecms.com/features/webhooks
  - https://github.com/usemarble/marble (README and `package.json` files)
