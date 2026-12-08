import { describe, expect, it } from 'vitest';
import { ForbiddenError, brandScope, locationScope, organizationScope } from '@orven/core';
import {
  authorize,
  can,
  isMemberOf,
  isRole,
  resolveAccess,
  roleHasPermission,
  type AuthorizationSubject,
  type RoleAssignment,
} from './index.js';

const assignment = (
  role: RoleAssignment['role'],
  scope: RoleAssignment['scope'],
): RoleAssignment => ({
  id: `${role}-${scope.level}`,
  userId: 'u1',
  role,
  scope,
});

describe('roles', () => {
  it('owner holds every permission, admin cannot delete the organization', () => {
    expect(roleHasPermission('owner', 'organization:delete')).toBe(true);
    expect(roleHasPermission('admin', 'organization:delete')).toBe(false);
    expect(roleHasPermission('admin', 'member:manage')).toBe(true);
  });

  it('viewer can only read', () => {
    expect(roleHasPermission('viewer', 'dish:read')).toBe(true);
    expect(roleHasPermission('viewer', 'dish:create')).toBe(false);
  });

  it('validates role names', () => {
    expect(isRole('editor')).toBe(true);
    expect(isRole('superuser')).toBe(false);
    expect(isRole('toString')).toBe(false);
  });
});

describe('can / authorize', () => {
  const brandEditor: AuthorizationSubject = {
    userId: 'u1',
    assignments: [assignment('editor', brandScope('o1', 'b1'))],
  };

  it('grants permissions inside the assigned scope', () => {
    expect(can(brandEditor, 'dish:create', brandScope('o1', 'b1'))).toBe(true);
    expect(can(brandEditor, 'location:update', locationScope('o1', 'b1', 'l1'))).toBe(true);
  });

  it('denies permissions above or beside the assigned scope', () => {
    expect(can(brandEditor, 'dish:create', organizationScope('o1'))).toBe(false);
    expect(can(brandEditor, 'dish:create', brandScope('o1', 'b2'))).toBe(false);
  });

  it('never grants access to another organization', () => {
    const owner: AuthorizationSubject = {
      userId: 'u1',
      assignments: [assignment('owner', organizationScope('o1'))],
    };
    expect(can(owner, 'dish:read', brandScope('o2', 'b1'))).toBe(false);
    expect(() => {
      authorize(owner, 'dish:read', organizationScope('o2'));
    }).toThrow(ForbiddenError);
  });

  it('denies everything without assignments', () => {
    expect(can({ userId: 'u1', assignments: [] }, 'dish:read', organizationScope('o1'))).toBe(
      false,
    );
  });
});

describe('resolveAccess', () => {
  it('returns organization-wide access for organization roles', () => {
    const subject = { userId: 'u1', assignments: [assignment('viewer', organizationScope('o1'))] };
    expect(resolveAccess(subject, 'dish:read', 'o1')).toEqual({ kind: 'organization' });
    expect(resolveAccess(subject, 'dish:read', 'o2')).toEqual({ kind: 'none' });
  });

  it('collects brand and location scopes for partial access', () => {
    const subject = {
      userId: 'u1',
      assignments: [
        assignment('editor', brandScope('o1', 'b1')),
        assignment('viewer', locationScope('o1', 'b2', 'l9')),
      ],
    };
    expect(resolveAccess(subject, 'location:read', 'o1')).toEqual({
      kind: 'partial',
      brandIds: ['b1'],
      locationIds: ['l9'],
    });
    expect(resolveAccess(subject, 'dish:create', 'o1')).toEqual({
      kind: 'partial',
      brandIds: ['b1'],
      locationIds: [],
    });
    expect(isMemberOf(subject, 'o1')).toBe(true);
    expect(isMemberOf(subject, 'o2')).toBe(false);
  });
});
