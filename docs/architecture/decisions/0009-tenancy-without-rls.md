# 0009 – Multi-tenancy through application-level authorization (no PostgreSQL RLS)

- Status: Accepted
- Date: 2026-12-08
- Refines: [0006](0006-multi-tenancy.md)

## Context

ADR 0006 established Organization → Brand → Location tenancy and enforcement on the server.
Phase 2 adds more tenant data (content entries, versions, media, members, sessions) and more entry
points (session cookies, preview links, public delivery, CLIs). Each new surface is another chance
to forget a tenant check. We had to decide whether to add PostgreSQL Row-Level Security (RLS) as
a second enforcement layer now.

RLS would need a per-request database role or `SET LOCAL` session variables on pooled
connections. It would also need policies on every table, migrations that keep those policies
correct, and a separate strategy for system jobs that legitimately cross tenants. It makes query
behaviour depend on connection state, which is hard to test and easy to misconfigure with
connection pools. At this stage, the cost of that complexity outweighs its benefit.

## Decision

**OrvenCMS enforces multi-tenancy through centralized application-level authorization and
tenant-aware data access. PostgreSQL RLS is not required.**

We do not add RLS policies or RLS migrations. Instead, isolation rests on these layers:

1. **One trusted tenant context.** `createTenantContext` (in `@orven/permissions`) is the only way
   to obtain a `TenantContext`. It is created from the caller's server-side role assignments,
   never from client input. Each context is frozen and registered in a module-private `WeakSet`.
   Since SEC-06 the authorization data inside it is frozen too: the API builds the request's actor
   with `createAuthorizationSubject` (a deep, frozen copy of the role assignments and platform
   grants loaded from the database), and `createTenantContext` makes its own deep, frozen copy of
   the subject and the active scope. Later changes to the source objects do not reach a context,
   and changing the context throws. Unknown roles, platform permissions and malformed scopes are
   rejected. This guards against bugs; it is not a sandbox for trusted in-process code (ADR 0008).
   `assertTenantContext` rejects look-alike objects, so a hand-built `{ organizationId }` cannot
   pass as one.
   - Non-members get `NotFoundError` (404). The existence of other tenants is not disclosed.
   - `GastronomyService.tenancy.resolve` loads and verifies an optional active brand and location
     against the database, and rejects brand/location pairs from different parents.
2. **Trusted middleware.** The API resolves the tenant once per request, for every route under
   `/v1/organizations/:organizationId/*`. The `X-Orven-Brand` and `X-Orven-Location` headers only
   _narrow_ the scope. They are verified like any other ID and can never widen access. Routes read
   the tenant with `tenantOf(c)`, which fails closed when the middleware did not run.
3. **Use cases check every time.** Every service function that touches tenant data runs these
   steps:
   1. It calls `assertTenantContext(tenant)`, which covers direct service calls that bypass HTTP.
   2. It loads the resource **within the organization**, so a foreign ID gives 404.
   3. It checks the permission at the resource's own scope (`tenant.require(permission, scope)`,
      which gives 403).
   4. It applies `tenant.accessFilter()` to list queries.
4. **Tenant-aware repositories.** Every repository method takes `organizationId` as its first
   argument and puts it into the `WHERE` clause, so `findById(orgB, idOfOrgA)` returns `null`. No
   repository method reads tenant data by ID alone.
5. **Schema guarantees.** Every tenant table has `organization_id NOT NULL`. Children reference
   parents through **composite foreign keys** such as `(organization_id, brand_id)` and
   `(organization_id, brand_id, location_id)`. The database therefore rejects a row that points to
   another organization's brand or location, even if application code had a bug. Indexes start with
   `organization_id`.
6. **Escalation guard.** `assertCanManageRole` allows a role to be granted or revoked only when the
   caller holds `member:manage` at the target scope **and** already holds every permission the
   role grants there. The last organization owner cannot be removed; this is checked atomically in
   the repository with `SELECT … FOR UPDATE`.
7. **Transactions** wrap multi-row operations (setup, publish with version snapshot, role
   revocation).

### Roles

| Requested role   | OrvenCMS role | Assigned at scope  |
| ---------------- | ------------- | ------------------ |
| Org Owner        | `owner`       | organization       |
| Org Admin        | `admin`       | organization       |
| Brand Manager    | `manager`     | brand              |
| Location Manager | `manager`     | location           |
| Content Editor   | `editor`      | org/brand/location |
| Read-only        | `viewer`      | org/brand/location |

A role at a scope applies to that node and everything below it. Permissions are listed in
`packages/permissions/src/rbac.ts`.

## Consequences

- One code path to review, test and reason about. Tests cover cross-organization, cross-brand and
  cross-location access, forged IDs and headers, missing tenant context, direct service calls,
  privilege escalation, repository-level isolation and nested resources (unit tests with in-memory
  repositories, integration tests against PostgreSQL).
- A bug in a repository query could still leak data. Composite FKs prevent cross-tenant _writes_
  at the database level, but not cross-tenant _reads_. We mitigate this with the repository
  convention (`organizationId` first), code review and integration tests.
- Anyone who has direct SQL access (operators, migrations, CLIs) bypasses tenancy. That is
  intentional and documented.

## Alternatives considered

- **PostgreSQL RLS now.** Rejected for the reasons above. It remains possible later as
  defence-in-depth: the schema already has `organization_id` on every tenant row, so adding RLS
  would not need a data migration. Revisit this when shared-database cloud hosting with external
  SQL access or reporting replicas makes a second enforcement layer worth its cost.
- **Database per tenant / schema per tenant.** Strong isolation, but heavy operations (migrations ×
  N, connection management). Not justified for the target deployments.
