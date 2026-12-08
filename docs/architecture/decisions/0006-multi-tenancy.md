# 0006 – Organization → Brand → Location multi-tenancy

- Status: Accepted
- Date: 2026-12-08

## Context

Hospitality groups operate several brands (concepts), and each brand has several locations
(venues). A single OrvenCMS installation hosts many independent groups. Data must never leak
between groups, and access inside a group must be scoped (for example, a brand manager edits only
their brand).

## Decision

### Model

- **Organization** is the tenant boundary. Every tenant-owned row carries `organization_id`.
- **Brand** belongs to one organization.
- **Location** belongs to one brand (and, denormalized, to its organization).
- Catalog data such as **dishes** belongs to the organization, optionally narrowed to a brand
  (`brand_id` nullable = organization-wide).

### Enforcement: server side only

1. **Routing**: every tenant resource is addressed under `/v1/organizations/{organizationId}/...`.
2. **Service layer** (`@orven/gastronomy`): every use case takes the authenticated actor and
   - checks membership in the organization (`requireMembership`). Non-members get **404**, so the
     existence of other tenants is not disclosed;
   - checks the permission for the action (`authorize`). Members without it get **403**;
   - derives an **access filter** from the actor's role assignments (`resolveAccess`: whole
     organization, specific brands, or nothing). Repositories apply it in SQL, so lists and lookups
     only return rows the actor may see.
3. **Database**: composite foreign keys including `organization_id` make cross-tenant references
   impossible even if application code has a bug.
4. The admin UI and SDK only reflect these rules. Tenant scoping **never** relies on frontend
   filtering.

### Proof

`tests/integration/src/vertical-slice.test.ts` runs against a real PostgreSQL database and checks
that a user of one organization gets 404 on another organization's resources (read, list, update,
delete). It also checks that a brand-scoped editor cannot read or write another brand's data (403
or filtered). `packages/database` integration tests check the same for the repositories directly.

## Consequences

- Each new tenant-owned table must carry `organization_id`, use composite FKs to its parents, and
  accept an `AccessFilter` in its repository. Code review and the database-engineer agent
  definition enforce this.
- Row-level security in PostgreSQL is a planned addition for defense in depth. It would need a
  per-request `SET LOCAL` of the tenant context.
- Location-scoped roles exist in the model (`ResourceScope`) but are resolved conservatively: a
  location assignment does not yet grant access to brand-level catalog data.
