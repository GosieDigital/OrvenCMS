import { ConflictError, NotFoundError, OrvenError, ValidationError } from '@orven/core';
import { describe, expect, it } from 'vitest';
import { toProblem } from './problem.js';

describe('toProblem', () => {
  it('exposes the stable conflict reason and allowlisted details', () => {
    const { problem, expected } = toProblem(
      new ConflictError('Slug already in use', {
        reason: 'slug_taken',
        details: { constraint: 'content_entries_slug_key', field: 'slug' },
      }),
      'req-1',
    );
    expect(expected).toBe(true);
    expect(problem).toEqual({
      type: 'urn:orven:problem:conflict',
      title: 'Conflict',
      status: 409,
      detail: 'Slug already in use',
      code: 'conflict',
      requestId: 'req-1',
      reason: 'slug_taken',
      details: { field: 'slug' },
    });
  });

  it('exposes the current revision of a stale revision conflict', () => {
    const { problem } = toProblem(
      new ConflictError('changed', { reason: 'stale_revision', details: { currentRevision: 4 } }),
      'req-2',
    );
    expect(problem.reason).toBe('stale_revision');
    expect(problem.details).toEqual({ currentRevision: 4 });
  });

  it('keeps conflicts without a reason backward compatible', () => {
    const { problem } = toProblem(new ConflictError('OrvenCMS is already set up'), 'req-3');
    expect(problem.code).toBe('conflict');
    expect(problem).not.toHaveProperty('reason');
    expect(problem).not.toHaveProperty('details');
  });

  it('never exposes internal details such as constraint names, ids or resources', () => {
    const conflict = toProblem(
      new ConflictError('x', {
        reason: 'stale_revision',
        details: { id: 'secret-id', expectedRevision: 3, constraint: 'c' },
      }),
      'r',
    ).problem;
    expect(conflict).not.toHaveProperty('details');
    const notFound = toProblem(new NotFoundError('Entry', 'abc'), 'r').problem;
    expect(notFound).not.toHaveProperty('details');
    const wrongTypes = toProblem(
      new ConflictError('x', { details: { field: 7, currentRevision: '7' } }),
      'r',
    ).problem;
    expect(wrongTypes).not.toHaveProperty('details');
  });

  it('does not expose reason or details of internal errors', () => {
    const { problem, expected } = toProblem(
      new OrvenError('internal', 'db password wrong', { reason: 'boom', details: { field: 'x' } }),
      'r',
    );
    expect(expected).toBe(false);
    expect(problem.detail).toBe('An unexpected error occurred');
    expect(problem).not.toHaveProperty('reason');
    expect(problem).not.toHaveProperty('details');
  });

  it('keeps validation issues', () => {
    const { problem } = toProblem(
      new ValidationError('bad', [{ path: ['slug'], message: 'Required' }]),
      'r',
    );
    expect(problem.issues).toEqual([{ path: ['slug'], message: 'Required' }]);
  });
});
