import { ConflictError, ValidationError } from '@orven/core';

interface PostgresError {
  code: string;
  constraint?: string;
  detail?: string;
}

function isPostgresError(error: unknown): error is PostgresError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[0-9A-Z]{5}$/.test(error.code)
  );
}

/**
 * Translates PostgreSQL constraint violations into domain errors. Any other
 * error is returned unchanged so it surfaces as an internal error.
 */
export function translateDatabaseError(error: unknown): unknown {
  if (!isPostgresError(error)) return error;
  const details = error.constraint === undefined ? undefined : { constraint: error.constraint };
  switch (error.code) {
    case '23505':
      return new ConflictError(
        error.constraint?.includes('slug') === true
          ? 'The slug is already in use'
          : 'A record with the same unique values already exists',
        { cause: error, ...(details && { details }) },
      );
    case '23503':
      return new ConflictError('A referenced record does not exist or is still referenced', {
        cause: error,
        ...(details && { details }),
      });
    case '23514':
    case '22P02':
      return new ValidationError('The data violates a database constraint', [], {
        cause: error,
        ...(details && { details }),
      });
    default:
      return error;
  }
}

/** Runs a database operation and rethrows constraint violations as domain errors. */
export async function withErrorTranslation<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw translateDatabaseError(error);
  }
}
