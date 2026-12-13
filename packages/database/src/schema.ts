import type { JsonObject } from '@orven/content';
import type { ColumnType } from 'kysely';

/**
 * Database models (row shapes). Column names are snake_case in PostgreSQL and
 * camelCase here via Kysely's CamelCasePlugin. These types are internal to
 * @orven/database – other packages only see domain entities.
 */

/** JSONB columns: read as parsed objects, written as serialized JSON strings. */
type Jsonb<T> = ColumnType<T, string, string>;
/** Nullable JSONB column. */
type NullableJsonb<T> = ColumnType<T | null, string | null, string | null>;
/** Column with a database default: optional on insert. */
type WithDefault<T> = ColumnType<T, T | undefined, T>;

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
  revision: WithDefault<number>;
  createdAt: Date;
  updatedAt: Date;
}

export interface BrandsTable {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: string | null;
  revision: WithDefault<number>;
  archivedAt: WithDefault<Date | null>;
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
  revision: WithDefault<number>;
  archivedAt: WithDefault<Date | null>;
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
  status: 'draft' | 'published' | 'unpublished';
  publishedAt: Date | null;
  revision: number;
  publishedVersion: number | null;
  publishedRevision: number | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Immutable published snapshots of a dish (ADR 0015). */
export interface DishVersionsTable {
  organizationId: string;
  dishId: string;
  version: number;
  snapshot: Jsonb<JsonObject>;
  publishedBy: string | null;
  publishedAt: Date;
}

export interface RoleAssignmentsTable {
  id: string;
  userId: string;
  role: 'owner' | 'admin' | 'manager' | 'editor' | 'viewer';
  organizationId: string;
  brandId: string | null;
  locationId: string | null;
  createdAt: ColumnType<Date, Date | undefined, never>;
}

export interface PlatformGrantsTable {
  userId: string;
  permission: 'platform:create-organization' | 'platform:provision-membership';
  grantedBy: string | null;
  source: string;
  grantedAt: ColumnType<Date, Date | undefined, never>;
}

export interface InstallationTable {
  /** Singleton key; always true. */
  id: ColumnType<boolean, boolean | undefined, never>;
  deploymentMode: 'self-hosted' | 'cloud';
  settings: ColumnType<Record<string, unknown>, string | undefined, string>;
  completedBy: string | null;
  completedAt: WithDefault<Date>;
}

export interface LocalAccountsTable {
  userId: string;
  /** Unique case-insensitively (index on lower(email)). */
  email: string;
  passwordHash: string;
  passwordChangedAt: WithDefault<Date>;
  failedLoginCount: WithDefault<number>;
  lockedUntil: Date | null;
  createdAt: WithDefault<Date>;
  updatedAt: WithDefault<Date>;
}

export interface SessionsTable {
  id: string;
  userId: string;
  tokenHash: string;
  csrfToken: string;
  createdAt: WithDefault<Date>;
  lastSeenAt: WithDefault<Date>;
  idleExpiresAt: Date;
  expiresAt: Date;
  userAgent: string | null;
}

/** Browsers that signed in before (P3-09); only the token hash is stored. */
export interface KnownDevicesTable {
  id: string;
  userId: string;
  tokenHash: string;
  failedCount: WithDefault<number>;
  createdAt: WithDefault<Date>;
  lastUsedAt: WithDefault<Date>;
  expiresAt: Date;
}

/** Shared fixed-window rate-limit counters (D10). Keys are `<class>:<HMAC-SHA-256>`. */
export interface RateLimitCountersTable {
  key: string;
  hits: number;
  windowEndsAt: Date;
}

export interface ContentEntriesTable {
  id: string;
  organizationId: string;
  brandId: string | null;
  locationId: string | null;
  contentType: string;
  documentId: string;
  locale: string;
  template: string | null;
  title: string;
  slug: string | null;
  data: Jsonb<JsonObject>;
  schemaVersion: number;
  revision: WithDefault<number>;
  status: 'draft' | 'published' | 'archived';
  publishedData: NullableJsonb<JsonObject>;
  publishedTitle: string | null;
  publishedSlug: string | null;
  publishedTemplate: string | null;
  publishedRevision: number | null;
  publishedAt: Date | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: WithDefault<Date>;
  updatedAt: WithDefault<Date>;
}

export interface ContentEntryVersionsTable {
  id: string;
  organizationId: string;
  entryId: string;
  revision: number;
  schemaVersion: number;
  template: string | null;
  title: string;
  slug: string | null;
  data: Jsonb<JsonObject>;
  publishedBy: string | null;
  publishedAt: WithDefault<Date>;
}

export interface MediaAssetsTable {
  id: string;
  organizationId: string;
  /** Owning brand; null for organization-wide assets. */
  brandId: string | null;
  /** Owning location (requires `brandId`). */
  locationId: string | null;
  storageKey: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  alt: string | null;
  createdBy: string | null;
  createdAt: WithDefault<Date>;
}

export interface OrvenDatabase {
  users: UsersTable;
  organizations: OrganizationsTable;
  brands: BrandsTable;
  locations: LocationsTable;
  dishes: DishesTable;
  dishVersions: DishVersionsTable;
  roleAssignments: RoleAssignmentsTable;
  platformGrants: PlatformGrantsTable;
  installation: InstallationTable;
  localAccounts: LocalAccountsTable;
  sessions: SessionsTable;
  knownDevices: KnownDevicesTable;
  rateLimitCounters: RateLimitCountersTable;
  contentEntries: ContentEntriesTable;
  contentEntryVersions: ContentEntryVersionsTable;
  mediaAssets: MediaAssetsTable;
}
