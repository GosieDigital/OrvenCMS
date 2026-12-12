import type { AccessDto } from '@orven/sdk';

/** Where a resource sits in the organization: no ids for organization-wide resources. */
export interface ResourceLocation {
  brandId?: string | null | undefined;
  locationId?: string | null | undefined;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The permissions the server reported for a resource's scope (ADM-01). The
 * server lists the organization and every scope the caller has a grant at,
 * each with what the caller may do there (enclosing grants included). This
 * only looks the resource's scope up: its location, else its brand, else the
 * organization. Roles are never evaluated here, and nothing is widened: a
 * brand grant never applies to another brand or to the organization. The one
 * rule mirrored from the server is in `levelsWith` (a grant applies at its own
 * level and below), used only to choose which creation targets to offer.
 *
 * Only used to adapt the UI; the server authorizes every request.
 */
export function permissionsFor(
  access: AccessDto | undefined,
  resource: ResourceLocation = {},
): ReadonlySet<string> {
  if (!access) return NONE;
  const scopes = access.scopes;
  const entry =
    (resource.locationId
      ? scopes.find(
          (candidate) =>
            candidate.scope.level === 'location' &&
            candidate.scope.locationId === resource.locationId,
        )
      : undefined) ??
    (resource.brandId
      ? scopes.find(
          (candidate) =>
            candidate.scope.level === 'brand' && candidate.scope.brandId === resource.brandId,
        )
      : undefined) ??
    scopes.find((candidate) => candidate.scope.level === 'organization');
  return new Set(entry?.permissions ?? []);
}

/** Permissions held at some scope of the organization: decides which areas the admin shows. */
export function permissionsAnywhere(access: AccessDto | undefined): ReadonlySet<string> {
  return access ? new Set(access.permissionsAnywhere) : NONE;
}

/** The scopes at which the caller holds `permission`, e.g. to offer only valid targets. */
export function scopesWith(
  access: AccessDto | undefined,
  permission: string,
): AccessDto['scopes'][number]['scope'][] {
  return (access?.scopes ?? [])
    .filter((entry) => entry.permissions.includes(permission))
    .map((entry) => entry.scope);
}

type Level = 'organization' | 'brand' | 'location';
const DEPTH: Record<Level, number> = { organization: 0, brand: 1, location: 2 };

/**
 * The levels of `levels` at which the caller can act with `permission`
 * somewhere: a grant applies at its own level and below (an organization
 * grant everywhere, a brand grant at the brand and its locations, a location
 * grant only there). Used to offer only creation targets the server accepts.
 */
export function levelsWith(
  access: AccessDto | undefined,
  permission: string,
  levels: readonly Level[],
): Level[] {
  const granted = scopesWith(access, permission).map((scope) => DEPTH[scope.level]);
  return levels.filter((level) => granted.some((depth) => depth <= DEPTH[level]));
}
