import { describe, expect, it } from 'vitest';
import { ConflictError, ValidationError } from '@orven/core';
import { translateDatabaseError } from './errors.js';

describe('translateDatabaseError', () => {
  it('maps unique violations to ConflictError', () => {
    const translated = translateDatabaseError({
      code: '23505',
      constraint: 'dishes_organization_slug_key',
    });
    expect(translated).toBeInstanceOf(ConflictError);
    expect((translated as ConflictError).message).toBe('The slug is already in use');
  });

  it('maps foreign key and check violations', () => {
    expect(translateDatabaseError({ code: '23503' })).toBeInstanceOf(ConflictError);
    expect(translateDatabaseError({ code: '23514' })).toBeInstanceOf(ValidationError);
  });

  it('passes through everything else unchanged', () => {
    const error = new Error('connection refused');
    expect(translateDatabaseError(error)).toBe(error);
    const deadlock = { code: '40P01' };
    expect(translateDatabaseError(deadlock)).toBe(deadlock);
  });
});
