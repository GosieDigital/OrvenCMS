import { z } from 'zod';
import {
  countryCodeSchema,
  idSchema,
  nameSchema,
  slugSchema,
  timeZoneSchema,
  timestampSchema,
} from './common.js';
import { openingHoursSchema, type OpeningHours } from './opening-hours.js';

export const addressSchema = z.object({
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).nullable().default(null),
  postalCode: z.string().trim().min(1).max(20),
  city: z.string().trim().min(1).max(100),
  region: z.string().trim().max(100).nullable().default(null),
  countryCode: countryCodeSchema,
});
export type Address = z.infer<typeof addressSchema>;

/** Domain entity: a physical venue of a brand. */
export interface Location {
  id: string;
  organizationId: string;
  brandId: string;
  name: string;
  slug: string;
  timeZone: string;
  address: Address;
  openingHours: OpeningHours;
  createdAt: Date;
  updatedAt: Date;
}

export const createLocationInputSchema = z.object({
  name: nameSchema,
  slug: slugSchema.optional(),
  timeZone: timeZoneSchema,
  address: addressSchema,
  openingHours: openingHoursSchema.default([]),
});
export type CreateLocationInput = z.input<typeof createLocationInputSchema>;

export const locationDtoSchema = z.object({
  id: idSchema,
  organizationId: idSchema,
  brandId: idSchema,
  name: z.string(),
  slug: z.string(),
  timeZone: z.string(),
  address: addressSchema,
  openingHours: openingHoursSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type LocationDto = z.infer<typeof locationDtoSchema>;

export function toLocationDto(location: Location): LocationDto {
  return {
    ...location,
    createdAt: location.createdAt.toISOString(),
    updatedAt: location.updatedAt.toISOString(),
  };
}
