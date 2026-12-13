/**
 * Prerequisites of the connected and live suites (a viewer account, a second organization, a
 * running OrvenCMS). A local run may skip a test whose prerequisite is missing. A CI job that is
 * a required check must not: a skipped test reports green, so a missing account or grant would
 * silently turn a gate off. Those jobs set ORVEN_E2E_STRICT=true, and a missing prerequisite then
 * fails the test instead.
 *
 * Plain TypeScript without Playwright or Vitest imports, so both suites and the unit tests in
 * `scripts/test-prerequisites.test.ts` use the same rule.
 */

/** Set to `true` by every CI job that must run all connected and live tests. */
export const STRICT_ENV = 'ORVEN_E2E_STRICT';

export class MissingPrerequisiteError extends Error {
  override name = 'MissingPrerequisiteError';
}

/** Whether a missing prerequisite fails (CI) instead of skipping (local runs). */
export function prerequisitesRequired(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env[STRICT_ENV] === 'true';
}

/**
 * Returns when the prerequisite is present. Otherwise throws in strict mode, or calls `skip`
 * (which, for Playwright's `test.skip(true, reason)`, ends the test as skipped).
 */
export function checkPrerequisite(
  present: boolean,
  reason: string,
  options: { strict: boolean; skip: (reason: string) => void },
): void {
  if (present) return;
  if (options.strict) {
    throw new MissingPrerequisiteError(
      `Missing test prerequisite: ${reason}. ${STRICT_ENV}=true, so this fails instead of skipping.`,
    );
  }
  options.skip(reason);
}
