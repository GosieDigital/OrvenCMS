import { localeCodeSchema } from '@orven/content';
import { z } from 'zod';
import { currencySchema, idSchema, nameSchema, slugSchema, timestampSchema } from './common.js';

/** Domain entity: the tenant root (restaurant group, franchise, single restaurant). */
export interface Organization {
  id: string;
  name: string;
  slug: string;
  defaultLocale: string;
  defaultCurrency: string;
  /** Incremented by every update (compare-and-set, `If-Match`). */
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

export const createOrganizationInputSchema = z.object({
  name: nameSchema,
  slug: slugSchema.optional(),
  defaultLocale: localeCodeSchema.default('en'),
  defaultCurrency: currencySchema.default('EUR'),
});
export type CreateOrganizationInput = z.input<typeof createOrganizationInputSchema>;

/** The slug is fixed: it identifies the organization outside OrvenCMS. */
export const updateOrganizationInputSchema = z
  .strictObject({
    name: nameSchema.optional(),
    defaultLocale: localeCodeSchema.optional(),
    defaultCurrency: currencySchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { error: 'Nothing to update' });
export type UpdateOrganizationInput = z.input<typeof updateOrganizationInputSchema>;

/** Wire contract (JSON) for an organization. */
export const organizationDtoSchema = z.object({
  id: idSchema,
  name: z.string(),
  slug: z.string(),
  defaultLocale: z.string(),
  defaultCurrency: z.string(),
  revision: z.number().int(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type OrganizationDto = z.infer<typeof organizationDtoSchema>;

export function toOrganizationDto(organization: Organization): OrganizationDto {
  return {
    ...organization,
    createdAt: organization.createdAt.toISOString(),
    updatedAt: organization.updatedAt.toISOString(),
  };
}
