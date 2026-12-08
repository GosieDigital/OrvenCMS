import { createLocalJwtAuthenticator, signLocalToken, type Authenticator } from '@orven/auth';

/** Local-auth settings shared by all test suites. Never use outside tests. */
export const TEST_AUTH = {
  secret: 'orven-test-secret-do-not-use-in-production',
  issuer: 'orven-test',
  audience: 'orven-api',
} as const;

export function createTestAuthenticator(): Authenticator {
  return createLocalJwtAuthenticator(TEST_AUTH);
}

/** Signs a short-lived token for `subject` that the test authenticator accepts. */
export function signTestToken(
  subject: string,
  claims: { email?: string; name?: string } = {},
): Promise<string> {
  return signLocalToken({ ...TEST_AUTH, subject, ...claims, expiresIn: '10m' });
}
