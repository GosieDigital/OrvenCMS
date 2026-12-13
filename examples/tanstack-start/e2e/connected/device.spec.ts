import { expect, open, test } from '../fixtures';
import {
  DEVICE_COOKIE,
  SESSION_COOKIE,
  deviceCookie,
  sessionCookie,
  signIn,
  testAddress,
} from './session';

/**
 * Known device (ADR-0002) end to end: the showcase keeps the OrvenCMS device token in its own
 * HttpOnly cookie and forwards it on sign-in only. Lockout behaviour itself is covered by the
 * live suite (`known-device.live.test.ts`), which uses throwaway accounts; these tests use the
 * owner and never lock anyone.
 */

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': testAddress() });
});

const DAY_SECONDS = 86_400;
/** A well-formed but unknown device value (tampered or revoked: OrvenCMS knows no such token). */
const UNKNOWN_DEVICE = `v1.h.${'Q'.repeat(43)}`;

test('the first sign-in stores the device in a locked-down cookie', async ({ page, context }) => {
  await context.clearCookies();
  await signIn(page);
  const device = await deviceCookie(context);
  expect(device).toBeDefined();
  expect(device).toMatchObject({
    name: DEVICE_COOKIE,
    httpOnly: true,
    secure: true,
    sameSite: 'Strict',
    path: '/',
    domain: 'localhost',
  });
  expect(device?.value).toMatch(/^v1\.[hp]\.[A-Za-z0-9_-]{20,200}$/);
  // Expires with the OrvenCMS device: about 30 days, never longer.
  const days = ((device?.expires ?? 0) - Date.now() / 1000) / DAY_SECONDS;
  expect(days).toBeGreaterThan(29.9);
  expect(days).toBeLessThanOrEqual(30.01);
  // Not readable by scripts or kept in storage.
  const token = device?.value.split('.')[2] ?? '';
  const exposed = await page.evaluate(() => [
    document.cookie,
    JSON.stringify({ ...localStorage }),
    JSON.stringify({ ...sessionStorage }),
    document.documentElement.outerHTML,
  ]);
  for (const place of exposed) expect(place).not.toContain(token);
});

test('sign-out keeps the device; the next sign-in forwards it through the BFF', async ({
  page,
  context,
}) => {
  await context.clearCookies();
  await signIn(page);
  const before = await deviceCookie(context);
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  expect(await sessionCookie(context)).toBeUndefined();
  const kept = await deviceCookie(context);
  expect(kept?.value).toBe(before?.value);

  // OrvenCMS answers a sign-in that presented its device with the SAME token and expiry. A new
  // token here would mean the showcase did not forward it.
  await signIn(page);
  const after = await deviceCookie(context);
  expect(after?.value).toBe(before?.value);
  expect(Math.abs((after?.expires ?? 0) - (before?.expires ?? 0))).toBeLessThan(2);
});

test('the device outlives an ended session and starts no session by itself', async ({
  page,
  context,
}) => {
  await context.clearCookies();
  await signIn(page);
  const device = await deviceCookie(context);
  // The session ends (expiry or revocation look the same to the browser: the cookie is gone).
  await context.clearCookies({ name: SESSION_COOKIE });
  await open(page, '/orven/content?type=blogPost');
  // A known device never skips sign-in or restores a session.
  await expect(page).toHaveURL(/\/sign-in\?/);
  expect(await sessionCookie(context)).toBeUndefined();
  expect((await deviceCookie(context))?.value).toBe(device?.value);
});

for (const [label, value] of [
  ['unknown (tampered or revoked)', UNKNOWN_DEVICE],
  ['malformed', 'not-a-device-cookie'],
] as const) {
  test(`a ${label} device cookie gives nothing and is replaced on sign-in`, async ({
    page,
    context,
  }) => {
    await context.clearCookies();
    await context.addCookies([
      { name: DEVICE_COOKIE, value, domain: 'localhost', path: '/', secure: true, httpOnly: true },
    ]);
    // Sign-in works as for any new browser: the password decides, not the cookie.
    await signIn(page);
    const replaced = await deviceCookie(context);
    expect(replaced?.value).toMatch(/^v1\.[hp]\.[A-Za-z0-9_-]{20,200}$/);
    expect(replaced?.value).not.toBe(value);
  });
}

test('a cross-site sign-in request is refused and cannot use the device', async ({
  page,
  context,
}) => {
  await context.clearCookies();
  await signIn(page);
  const device = await deviceCookie(context);
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in/);

  // Capture the real sign-in server function call, then replay it as another site would.
  await page.getByLabel('Email').fill(process.env.ORVEN_E2E_EMAIL ?? '');
  await page.getByLabel('Password').fill(process.env.ORVEN_E2E_PASSWORD ?? '');
  const call = page.waitForRequest(
    (request) => request.url().includes('/_serverFn/') && request.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Sign in' }).click();
  const original = await call;
  await expect(page).not.toHaveURL(/\/sign-in/);
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in/);

  const replay = await page.request.post(original.url(), {
    headers: {
      ...original.headers(),
      origin: 'https://evil.example',
      'sec-fetch-site': 'cross-site',
    },
    data: original.postData() ?? '',
  });
  expect(replay.status()).toBe(403);
  expect(await sessionCookie(context)).toBeUndefined();
  // SameSite=Strict also keeps the cookie off cross-site requests in the first place.
  const after = await deviceCookie(context);
  expect(after?.sameSite).toBe('Strict');
  expect(after?.value).toBe(device?.value);
});
