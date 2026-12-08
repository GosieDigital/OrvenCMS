/**
 * Tenant model shared by every package.
 *
 *   Organization
 *     └── Brand
 *           └── Location
 *
 * Every tenant-owned record belongs to exactly one organization. A scope
 * identifies the position of a resource (or a role assignment) in that
 * hierarchy. Scopes are always resolved server-side – never trust a scope sent
 * by a client without verifying it against persisted data.
 */

export type ScopeLevel = 'organization' | 'brand' | 'location';

export type ResourceScope =
  | { level: 'organization'; organizationId: string }
  | { level: 'brand'; organizationId: string; brandId: string }
  | { level: 'location'; organizationId: string; brandId: string; locationId: string };

export function organizationScope(organizationId: string): ResourceScope {
  return { level: 'organization', organizationId };
}

export function brandScope(organizationId: string, brandId: string): ResourceScope {
  return { level: 'brand', organizationId, brandId };
}

export function locationScope(
  organizationId: string,
  brandId: string,
  locationId: string,
): ResourceScope {
  return { level: 'location', organizationId, brandId, locationId };
}

/**
 * True when `ancestor` is the same scope as `descendant` or one of its parents.
 * An organization scope contains all of its brands and locations; a brand scope
 * contains its locations.
 */
export function scopeContains(ancestor: ResourceScope, descendant: ResourceScope): boolean {
  if (ancestor.organizationId !== descendant.organizationId) return false;
  switch (ancestor.level) {
    case 'organization':
      return true;
    case 'brand':
      return descendant.level !== 'organization' && descendant.brandId === ancestor.brandId;
    case 'location':
      return descendant.level === 'location' && descendant.locationId === ancestor.locationId;
  }
}
