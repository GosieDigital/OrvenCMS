import { expect, open, test } from '../fixtures';
import { API, signIn } from './session';

/**
 * The Content-Security-Policy in connected mode. Images also load from the OrvenCMS API's
 * origin; nothing else does. `connected.spec.ts` loads uploaded media from the API under this
 * policy, and the `pageErrors` fixture fails any test on a violation.
 */

function directive(policy: string | undefined, name: string): string[] | undefined {
  const part = (policy ?? '')
    .split(';')
    .map((entry) => entry.trim().split(/\s+/))
    .find(([key]) => key === name);
  return part?.slice(1);
}

test('the sign-in page and the workspace enforce the policy with the API as image origin', async ({
  page,
}) => {
  const apiOrigin = new URL(API).origin;
  const signInPage = await page.goto('/sign-in');
  const policy = signInPage?.headers()['content-security-policy'];
  expect(signInPage?.headers()['content-security-policy-report-only']).toBeUndefined();
  expect(directive(policy, 'img-src')).toEqual(["'self'", 'blob:', apiOrigin]);
  // The browser talks only to the showcase; the API is called by its server.
  expect(directive(policy, 'connect-src')).toEqual(["'self'"]);
  expect(directive(policy, 'form-action')).toEqual(["'self'"]);
  expect(directive(policy, 'frame-ancestors')).toEqual(["'none'"]);

  await signIn(page);
  const workspace = await page.goto('/orven/content');
  expect(directive(workspace?.headers()['content-security-policy'], 'img-src')).toEqual([
    "'self'",
    'blob:',
    apiOrigin,
  ]);
  await open(page, '/orven/media');
});
