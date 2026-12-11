import type { ResourceScope } from '@orven/core';

/** Stable key of a scope, for uniqueness checks in the in-memory stores. */
export function scopeKey(scope: ResourceScope): string {
  return [
    scope.organizationId,
    scope.level === 'organization' ? '' : scope.brandId,
    scope.level === 'location' ? scope.locationId : '',
  ].join('|');
}
