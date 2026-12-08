import type { ColumnType } from 'kysely';

/**
 * Database models (row shapes). Column names are snake_case in PostgreSQL and
 * camelCase here via Kysely's CamelCasePlugin. These types are internal to
 * @orven/database – other packages only see domain entities.
 */

/** JSONB columns: read as parsed objects, written as serialized JSON strings. */
type Jsonb<T> = ColumnType<T, string, string>;

export interface UsersTable {
  id: string;
  issuer: string;
  subject: string;
  email: string | null;
  displayName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrganizationsTable {
  id: string;
  name: string;
  slug: string;
  defaultLocale: string;
  defaultCurrency: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface BrandsTable {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AddressColumn {
  line1: string;
  line2: string | null;
  postalCode: string;
  city: string;
  region: string | null;
  countryCode: string;
}

export interface OpeningPeriodColumn {
  day: 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
  opens: string;
  closes: string;
}

export interface LocationsTable {
  id: string;
  organizationId: string;
  brandId: string;
  name: string;
  slug: string;
  timeZone: string;
  address: Jsonb<AddressColumn>;
  openingHours: Jsonb<OpeningPeriodColumn[]>;
  createdAt: Date;
  updatedAt: Date;
}

export interface DishesTable {
  id: string;
  organizationId: string;
  brandId: string | null;
  name: string;
  slug: string;
  description: string | null;
  allergens: string[];
  dietaryTags: string[];
  basePriceAmountMinor: number | null;
  basePriceCurrency: string | null;
  status: 'draft' | 'published' | 'archived';
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RoleAssignmentsTable {
  id: string;
  userId: string;
  role: 'owner' | 'admin' | 'editor' | 'viewer';
  organizationId: string;
  brandId: string | null;
  locationId: string | null;
  createdAt: ColumnType<Date, Date | undefined, never>;
}

export interface OrvenDatabase {
  users: UsersTable;
  organizations: OrganizationsTable;
  brands: BrandsTable;
  locations: LocationsTable;
  dishes: DishesTable;
  roleAssignments: RoleAssignmentsTable;
}
