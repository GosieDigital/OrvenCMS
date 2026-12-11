import type { z } from '@hono/zod-openapi';
import { ForbiddenError } from '@orven/core';
import type { TenantContext } from '@orven/permissions';
import type { Context } from 'hono';
import type { ApiEnv } from '../env.js';

export const security: Record<string, string[]>[] = [{ bearerAuth: [] }, { sessionCookie: [] }];

export function jsonBody<TSchema extends z.ZodType>(schema: TSchema, description: string) {
  // `required: true` makes the validator reject requests without a JSON body
  // instead of silently treating them as empty.
  return { required: true, description, content: { 'application/json': { schema } } } as const;
}

export function jsonResponse<TSchema extends z.ZodType>(schema: TSchema, description: string) {
  return { description, content: { 'application/json': { schema } } } as const;
}

/**
 * The verified tenant context of the current request. Fails closed when a
 * route is mounted outside the tenant middleware by mistake.
 */
export function tenantOf(c: Context<ApiEnv>): TenantContext {
  const tenant = c.get('tenant');
  if (!tenant) throw new ForbiddenError('No tenant context for this route');
  return tenant;
}
