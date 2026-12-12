# Tenant isolation for contributors

**OrvenCMS enforces multi-tenancy through centralized application-level authorization and
tenant-aware data access. PostgreSQL RLS is not required.** The rationale is in
[ADR 0009](../architecture/decisions/0009-tenancy-without-rls.md). This page covers the rules you
follow when you add code that touches tenant data.

## The request path

```text
HTTP request
 └─ authenticate            bearer token (OIDC / local) or session cookie (+ CSRF for unsafe methods)
 └─ resolveTenant           /v1/organizations/:organizationId/*
     └─ gastronomy.tenancy.resolve(actor, organizationId, { brandId?, locationId? })
         ├─ createTenantContext → 404 if not a member
         └─ brand/location loaded inside the organization → 404 if foreign or mismatched
 └─ route handler           tenant = tenantOf(c)   (fails closed without middleware)
     └─ use case            assertTenantContext → load in org → tenant.require(permission, scope)
                            → list queries with tenant.accessFilter()
         └─ repository      every method takes organizationId first; WHERE organization_id = $1
             └─ PostgreSQL  composite FKs (organization_id, brand_id[, location_id])
```

Authorization data is immutable once it has been loaded (SEC-06): the request's `actor` is created
with `createAuthorizationSubject` and the `TenantContext` keeps its own deep, frozen copy. Never
build an actor from request input, and never try to add a role or permission to an existing actor or
context; load assignments from the database and create a new one instead.

## Checklist for a new use case

1. Accept a `TenantContext`, never a bare `organizationId` from the caller. Start with
   `assertTenantContext(tenant)`.
2. Load the target **within** `tenant.organizationId`. If it is not found, throw `NotFoundError`
   (404), never `ForbiddenError`, so foreign IDs reveal nothing.
3. Check the permission **at the resource's scope** (`scopeOfEntry`, `brandScope(...)`,
   `locationScope(...)`), not at the tenant's active scope:
   `tenant.require('content:update', scope)`.
4. For lists, apply `tenant.accessFilter()` (organization-wide, a set of brands, or a set of
   locations) in the repository query.
5. When the input references other tenant objects (brand, location, dish, media, entries), verify
   each one inside the organization. Composite FKs back this up for writes.
6. When you grant or revoke roles, call `assertCanManageRole(tenant, role, scope)`.
7. Write tests:
   - another organization's ID gives 404;
   - another brand or location inside the same organization gives 403 or 404, depending on
     visibility;
   - a viewer gets 403 on writes;
   - forged `X-Orven-Brand` / `X-Orven-Location` headers give 404;
   - a call with a fake context object gives `ForbiddenError`.

## Checklist for a new table

- `organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE`
- `UNIQUE (organization_id, id)` so children can reference `(organization_id, id)`.
- Foreign keys to brands and locations are composite and include `organization_id`.
- Indexes start with `organization_id`.
- The repository never offers a lookup by ID alone.
- Add the table to `schema.ts` and write integration tests for cross-tenant reads that return
  `null`.

## Where the tests live

| Level                                                    | File                                                                                                                               |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Tenant context, escalation guard                         | `packages/permissions/src/*.test.ts`                                                                                               |
| Use cases (in-memory repositories, direct service calls) | `packages/gastronomy/src/service.test.ts`, `packages/content/src/service/service.test.ts`, `packages/accounts/src/service.test.ts` |
| HTTP (in-memory)                                         | `packages/api/src/api.test.ts`                                                                                                     |
| Repositories against PostgreSQL                          | `packages/database/src/**/*.integration.test.ts`                                                                                   |
| Full server + PostgreSQL                                 | `tests/integration/src/*.test.ts`                                                                                                  |

## Things that bypass tenancy on purpose

- Operator CLIs (`apps/server/src/cli/*`) and migrations: they have direct database access.
- Public delivery (`/delivery/v1/{organizationId}/…`) reads **published** snapshots of one
  organization without authentication. It never returns drafts.
- Preview links carry a signed, short-lived token, and the issuing user's access is checked again
  when the link is used.

## Scoped roles in the admin

The admin never decides access itself; it only hides what the server would refuse. `GET …/access`
returns the permissions at every scope where the caller holds a role (`scopes`, computed with
`tenant.permissionsAt`) and their union (`permissionsAnywhere`). The admin shows an area if the
permission is held anywhere and enables an action only at the resource's own scope (location
entry, else brand entry, else organization entry). A brand manager is therefore not shown other
brands and is not granted anything at the organization (ADM-01). Member listing follows the same
rule: organization-wide readers see every member, member managers see the roles inside scopes
they manage.

## Accounts across organizations

Users are installation-wide; roles belong to one organization. Emails of local accounts are not
verified, and whoever creates a local account knows its password. So `members.add`
([ADR 0014](../architecture/decisions/0014-organization-creation-and-membership.md)) **never links
an account that is not yet a member on email alone**:

- An `email` target only matches accounts that are already members of the organization. A `userId`
  target matches a member, or any account if the caller holds the platform permission
  `platform:provision-membership`. Everything else gets the same `404 Member`, whether the account
  exists elsewhere or not.
- Only owners and admins (organization-level `member:manage`) create local accounts. The account
  and its first role are created in one transaction; an address used by any account is `409`.
- Platform permissions (`platform:create-organization`, `platform:provision-membership`) are
  explicit grants in `platform_grants`. No organization role implies them, so being owner of one
  organization gives no authority over accounts or organizations outside it.
- Identity-provider emails are stored only when the provider verified them, and are never used to
  link accounts either.

Regression tests: `tests/integration/src/account-takeover.test.ts` (the SEC-01 chain over HTTP,
the CLI and concurrency), `packages/accounts/src/service.test.ts` and
`packages/database/src/repositories/*.integration.test.ts`.

## Media files

Media metadata follows the same rules as entries (organization, brand or location scope;
`media:read` / `media:write` at that scope). The stored files are not covered: `/media/*` serves
any file whose URL is known. See [media-security.md](media-security.md).
