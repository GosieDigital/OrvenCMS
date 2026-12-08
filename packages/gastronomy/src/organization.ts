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

/** Wire contract (JSON) for an organization. */
export const organizationDtoSchema = z.object({
  id: idSchema,
  name: z.string(),
  slug: z.string(),
  defaultLocale: z.string(),
  defaultCurrency: z.string(),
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
