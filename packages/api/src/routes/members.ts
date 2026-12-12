import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { AccountsService } from '@orven/accounts';
import { NotFoundError, type ResourceScope } from '@orven/core';
import type { GastronomyService } from '@orven/gastronomy';
import { PERMISSIONS, ROLES, describeAccessByScope } from '@orven/permissions';
import type { ApiEnv } from '../env.js';
import { conflictResponse, errorResponses } from '../problem.js';
import { OrganizationParams } from '../schemas.js';
import { jsonBody, jsonResponse, security, tenantOf } from './helpers.js';

const tags = ['Members'];

const Scope = z
  .object({
    level: z.enum(['organization', 'brand', 'location']),
    organizationId: z.string(),
    brandId: z.string().optional(),
    locationId: z.string().optional(),
  })
  .meta({ id: 'ResourceScope' });

const Member = z
  .object({
    id: z.string().describe('Role assignment id'),
    userId: z.string(),
    email: z.string().nullable(),
    displayName: z.string().nullable(),
    role: z.enum(ROLES as [string, ...string[]]),
    scope: Scope,
  })
  .meta({ id: 'Member' });

const AddMember = z
  .strictObject({
    email: z
      .email()
      .optional()
      .describe(
        'An existing member of this organization, or (with password) the address of a new local account',
      ),
    userId: z
      .uuid()
      .optional()
      .describe(
        'An existing member of this organization; any account with the platform permission platform:provision-membership',
      ),
    role: z.enum(ROLES as [string, ...string[]]),
    brandId: z.uuid().nullable().optional(),
    locationId: z.uuid().nullable().optional(),
    displayName: z.string().min(1).max(120).optional(),
    password: z
      .string()
      .min(1)
      .max(256)
      .optional()
      .describe(
        'Self-hosted only: creates a new local account with this initial password. Fails with 409 when any account already uses the email address',
      ),
  })
  .meta({ id: 'AddMember' });

const PermissionName = z.enum(PERMISSIONS as unknown as [string, ...string[]]);

const Access = z
  .object({
    organizationId: z.string(),
    brandId: z.string().nullable(),
    locationId: z.string().nullable(),
    roles: z.array(z.string()),
    grants: z.array(z.object({ role: z.string(), scope: Scope })),
    permissions: z
      .array(PermissionName)
      .describe('Effective permissions at the active scope (organization unless narrowed)'),
    scopes: z
      .array(z.object({ scope: Scope, permissions: z.array(PermissionName) }))
      .describe(
        'Effective permissions at the organization and at every scope the caller has a grant at. ' +
          'For a resource, use the entry of its location, else of its brand, else of the organization.',
      ),
    permissionsAnywhere: z
      .array(PermissionName)
      .describe('Permissions the caller holds at some scope of the organization (navigation)'),
  })
  .meta({ id: 'TenantAccess' });

const accessRoute = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}/access',
  tags,
  security,
  summary: 'The caller’s roles and effective permissions in this organization',
  description:
    'Permissions are computed on the server for the active scope (optionally narrowed with the X-Orven-Brand / X-Orven-Location headers). Clients use this only to adapt the UI; every request is authorized again on the server.',
  request: { params: OrganizationParams },
  responses: { 200: jsonResponse(Access, 'Access'), ...errorResponses },
});

const listMembers = createRoute({
  method: 'get',
  path: '/organizations/{organizationId}/members',
  tags,
  security,
  summary: 'List role assignments',
  request: { params: OrganizationParams },
  responses: {
    200: jsonResponse(z.object({ data: z.array(Member) }), 'Members'),
    ...errorResponses,
  },
});

const addMember = createRoute({
  method: 'post',
  path: '/organizations/{organizationId}/members',
  tags,
  security,
  summary: 'Grant a role',
  description:
    'Requires member:manage at the target scope, and the caller must hold every permission of the granted role (no privilege escalation). An email address never links an existing account that is not yet a member (ADR 0014): such accounts join only through operator provisioning (platform:provision-membership, by userId) or, in a later release, an invitation they accept.',
  request: { params: OrganizationParams, body: jsonBody(AddMember, 'Role assignment') },
  responses: { 201: jsonResponse(Member, 'Granted'), ...errorResponses, ...conflictResponse },
});

const removeMember = createRoute({
  method: 'delete',
  path: '/organizations/{organizationId}/members/{memberId}',
  tags,
  security,
  summary: 'Revoke a role assignment',
  description: 'The last organization owner cannot be removed.',
  request: { params: OrganizationParams.extend({ memberId: z.uuid() }) },
  responses: { 204: { description: 'Revoked' }, ...errorResponses, ...conflictResponse },
});

export function memberRoutes(accounts: AccountsService, gastronomy: GastronomyService) {
  return new OpenAPIHono<ApiEnv>()
    .openapi(accessRoute, (c) => {
      const tenant = tenantOf(c);
      return c.json(
        {
          organizationId: tenant.organizationId,
          brandId: tenant.brandId,
          locationId: tenant.locationId,
          roles: [...tenant.roles],
          grants: tenant.grants.map((grant) => ({ role: grant.role, scope: grant.scope })),
          permissions: [...tenant.permissions],
          ...describeAccessByScope(tenant),
        },
        200,
      );
    })
    .openapi(listMembers, async (c) => {
      return c.json({ data: await accounts.members.list(tenantOf(c)) }, 200);
    })
    .openapi(addMember, async (c) => {
      const tenant = tenantOf(c);
      // Brand/location ids from the request are verified against the database.
      const verifyScope = async (scope: ResourceScope) => {
        if (scope.level === 'brand') await gastronomy.brands.get(tenant, scope.brandId);
        if (scope.level === 'location') {
          const location = await gastronomy.locations.get(tenant, scope.locationId);
          if (location.brandId !== scope.brandId)
            throw new NotFoundError('Location', scope.locationId);
        }
      };
      const { provisioned, ...member } = await accounts.members.add(
        tenant,
        c.req.valid('json'),
        verifyScope,
      );
      c.get('logger').info(provisioned ? 'membership provisioned' : 'role granted', {
        memberId: member.id,
        targetUserId: member.userId,
        organizationId: tenant.organizationId,
        role: member.role,
        provisioned,
      });
      return c.json(member, 201);
    })
    .openapi(removeMember, async (c) => {
      const { memberId } = c.req.valid('param');
      await accounts.members.revoke(tenantOf(c), memberId);
      c.get('logger').info('role revoked', { memberId });
      return c.body(null, 204);
    });
}
