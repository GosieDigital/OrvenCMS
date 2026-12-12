import type { Page, Request } from '@playwright/test';
import { expect, open, test } from './fixtures';

/**
 * Request-level protections from `src/start.ts`, against the real server (vite preview). They
 * apply in both modes; the demo suite runs them on React and on Redact.
 */

/** A real server-function request the app made, to replay with other headers. */
async function captureServerFunctionCall(page: Page): Promise<Request> {
  await open(page, '/');
  const call = page.waitForRequest((request) => request.url().includes('/_serverFn/'));
  await page.getByRole('link', { name: 'Content', exact: true }).first().click();
  return call;
}

test('server functions refuse cross-site, foreign-origin and header-less requests', async ({
  page,
}) => {
  const call = await captureServerFunctionCall(page);
  const url = call.url();
  const method = call.method();
  const replay = (headers: Record<string, string>) =>
    page.request.fetch(url, {
      method,
      headers: { ...headers, 'content-type': call.headers()['content-type'] ?? 'application/json' },
      ...(method === 'POST' ? { data: call.postData() ?? '' } : {}),
      failOnStatusCode: false,
    });

  // What a browser sends for a request from another site.
  expect((await replay({ 'sec-fetch-site': 'cross-site' })).status()).toBe(403);
  expect((await replay({ 'sec-fetch-site': 'same-site' })).status()).toBe(403);
  // Older browsers without Sec-Fetch-Site: the Origin decides.
  expect((await replay({ origin: 'https://evil.example' })).status()).toBe(403);
  expect((await replay({ referer: 'https://evil.example/page' })).status()).toBe(403);
  // No signal at all is refused, not waved through.
  expect((await replay({})).status()).toBe(403);

  // The same request from this origin is served.
  const origin = new URL(url).origin;
  expect((await replay({ 'sec-fetch-site': 'same-origin' })).status()).toBe(200);
  expect((await replay({ origin })).status()).toBe(200);
});

test('pages and server functions forbid framing', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toBe("frame-ancestors 'none'");
  expect(response?.headers()['x-frame-options']).toBe('DENY');

  const call = await captureServerFunctionCall(page);
  const answer = await call.response();
  expect(answer?.headers()['content-security-policy']).toBe("frame-ancestors 'none'");
});

test('another page cannot frame the showcase', async ({ page, baseURL, pageErrors }) => {
  const target = new URL('/', baseURL).href;
  await page.setContent(`<iframe src="${target}" width="800" height="600"></iframe>`);
  // Chromium refuses the frame and reports why; the app never renders inside it.
  await expect
    .poll(() => pageErrors.some((message) => message.includes("frame-ancestors 'none'")))
    .toBe(true);
  const child = page.frames().find((candidate) => candidate !== page.mainFrame());
  expect(child?.url()).not.toBe(target);
  await expect(page.frameLocator('iframe').getByRole('heading')).toHaveCount(0);
  // The refusal is the expected outcome here, not a page error.
  pageErrors.length = 0;
});
