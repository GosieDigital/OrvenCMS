import type {
  JsonObject,
  PublicationStatus,
  RegistryDescription,
  RichTextDocument,
} from '@orven/content';

/**
 * Wire types (DTOs) of the OrvenCMS REST API that are not exported by a
 * domain package the SDK may depend on. They mirror the response schemas in
 * `@orven/api` (the source of truth for the HTTP contract).
 */

export type DeploymentMode = 'self-hosted' | 'cloud';

export interface SetupStatus {
  deploymentMode: DeploymentMode;
  installed: boolean;
  /** True only in self-hosted mode before the first administrator exists. */
  setupAvailable: boolean;
  requiresSetupToken: boolean;
  /** Email/password sign-in is offered (self-hosted). Cloud uses the cloud IdP. */
  passwordLogin: boolean;
}

export interface SetupAddressInput {
  line1: string;
  line2?: string | null;
  postalCode: string;
  city: string;
  region?: string | null;
  countryCode: string;
}

export interface SetupInput {
  admin: { name: string; email: string; password: string };
  organization: { name: string; slug?: string };
  brand?: { name: string } | null;
  location?: { name: string; address: SetupAddressInput } | null;
  defaultLocale: string;
  timeZone: string;
  setupToken?: string;
}

export type ScopeLevel = 'organization' | 'brand' | 'location';

export interface ResourceScopeDto {
  level: ScopeLevel;
  organizationId: string;
  brandId?: string;
  locationId?: string;
}

export interface MembershipDto {
  id: string;
  organizationId: string;
  role: string;
  scope: ResourceScopeDto;
}

export interface SessionDto {
  user: { id: string; email: string | null; displayName: string | null };
  authMethod: 'session' | 'bearer' | 'cloud' | 'system';
  /** Sent back automatically by the SDK in `X-Orven-CSRF` (cookie sessions). */
  csrfToken: string | null;
  expiresAt: string | null;
  memberships: MembershipDto[];
  /** Every permission the server knows (labels); effective ones come from `access()`. */
  permissions: string[];
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

/** Effective access of the caller in one organization, computed by the server. */
export interface AccessDto {
  organizationId: string;
  brandId: string | null;
  locationId: string | null;
  roles: string[];
  grants: { role: string; scope: ResourceScopeDto }[];
  /** Effective permissions at the active scope (organization unless narrowed). */
  permissions: string[];
  /**
   * Effective permissions at the organization and at every scope the caller
   * has a grant at, computed by the server. For a resource, use the entry of
   * its location, else of its brand, else of the organization.
   */
  scopes: { scope: ResourceScopeDto; permissions: string[] }[];
  /** Permissions held at some scope of the organization (for navigation). */
  permissionsAnywhere: string[];
}

export interface MemberDto {
  /** Role assignment id. */
  id: string;
  userId: string;
  email: string | null;
  displayName: string | null;
  role: string;
  scope: ResourceScopeDto;
}

/**
 * Grant a role. Give either `email` or `userId`. Existing accounts are found
 * only among the organization's members (or by `userId` with the platform
 * permission `platform:provision-membership`); an email address never links
 * an account that is not a member yet.
 */
export interface AddMemberInput {
  email?: string;
  userId?: string;
  role: string;
  brandId?: string | null;
  locationId?: string | null;
  displayName?: string;
  /** Self-hosted only: creates a new local account (409 if the address is in use). */
  password?: string;
}

/** Description of the server-side schema registry (`GET /v1/content/schema`). */
export type ContentSchemaDto = RegistryDescription;
export type ContentTypeDto = RegistryDescription['contentTypes'][number];
export type BlockDefinitionDto = RegistryDescription['blocks'][number];
export type ComponentDefinitionDto = RegistryDescription['components'][number];
export type TemplateDefinitionDto = RegistryDescription['templates'][number];
export type FieldDefinitionDto = ContentTypeDto['fields'][number];
export type { JsonObject, PublicationStatus, RichTextDocument };

/** One block inside a dynamic zone. */
export interface BlockInstanceDto {
  id: string;
  type: string;
  version: number;
  data: JsonObject;
  hidden?: boolean;
}

export interface ContentEntryDto {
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
  /** Draft data. */
  data: JsonObject;
  schemaVersion: number;
  /** Send back when saving (optimistic concurrency). */
  revision: number;
  status: PublicationStatus;
  publishedRevision: number | null;
  /** Slug used by public delivery; changes only when the entry is published. */
  publishedSlug: string | null;
  publishedAt: string | null;
  hasUnpublishedChanges: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ContentEntrySummaryDto = Omit<ContentEntryDto, 'data'>;

export interface ContentEntryFilter {
  contentType: string;
  locale?: string;
  status?: PublicationStatus;
  brandId?: string;
  locationId?: string;
  documentId?: string;
  limit?: number;
  cursor?: string;
}

export interface CreateContentEntryInput {
  contentType: string;
  locale: string;
  title: string;
  slug?: string | null;
  template?: string | null;
  brandId?: string | null;
  locationId?: string | null;
  /** Create a translation of this document. */
  documentId?: string;
  /** Omit to start from the template defaults. */
  data?: JsonObject;
}

export interface UpdateContentEntryInput {
  /** The revision the change is based on; 409 if it changed meanwhile. */
  revision: number;
  title?: string;
  slug?: string | null;
  template?: string | null;
  data?: JsonObject;
}

export interface ContentVersionDto {
  id: string;
  revision: number;
  schemaVersion: number;
  template: string | null;
  title: string;
  slug: string | null;
  publishedBy: string | null;
  publishedAt: string;
}

export interface ResolvedContentDto {
  entry: {
    id: string;
    documentId: string;
    contentType: string;
    locale: string;
    title: string;
    slug: string | null;
    template: string | null;
    layout: JsonObject;
    brandId: string | null;
    locationId: string | null;
    revision: number;
    status: PublicationStatus;
    publishedAt: string | null;
    updatedAt: string;
  };
  data: JsonObject;
  /** Referenced records keyed by target (dish, location, brand, media, entry) and id. */
  included: Record<string, Record<string, JsonObject>>;
  unavailableBlocks: { zone: string; id: string; type: string }[];
}

export interface PreviewTokenDto {
  token: string;
  /** Absolute when the server has a public URL configured, otherwise relative to the API. */
  url: string;
  expiresAt: string;
}

export interface MediaAssetDto {
  id: string;
  /** Owning brand; null for organization-wide assets. */
  brandId: string | null;
  /** Owning location; null unless the asset belongs to one location. */
  locationId: string | null;
  url: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  alt: string | null;
  createdAt: string;
}

export interface MediaUploadInput {
  file: Blob;
  /** Defaults to the file's name (for `File`) or "upload". */
  fileName?: string;
  alt?: string;
  /** Upload into a brand (and optionally one of its locations); omit for organization-wide. */
  brandId?: string | null;
  locationId?: string | null;
}

export interface DeliveryQuery {
  locale: string;
  brandId?: string;
  locationId?: string;
}

export interface DeliveryListItem {
  id: string;
  documentId: string;
  contentType: string;
  locale: string;
  title: string;
  slug: string | null;
  publishedAt: string | null;
}

/** Active brand/location sent as `X-Orven-Brand` / `X-Orven-Location`. */
export interface ActiveScope {
  brandId?: string | null;
  locationId?: string | null;
}
