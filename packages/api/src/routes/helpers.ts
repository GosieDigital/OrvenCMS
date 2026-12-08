import type { z } from '@hono/zod-openapi';

export const security = [{ bearerAuth: [] }];

export function jsonBody<TSchema extends z.ZodType>(schema: TSchema, description: string) {
  // `required: true` makes the validator reject requests without a JSON body
  // instead of silently treating them as empty.
  return { required: true, description, content: { 'application/json': { schema } } } as const;
}

export function jsonResponse<TSchema extends z.ZodType>(schema: TSchema, description: string) {
  return { description, content: { 'application/json': { schema } } } as const;
}
