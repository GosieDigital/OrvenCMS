import { randomInt, randomUUID } from 'node:crypto';
import type { Browser } from '@playwright/test';
import { expect, open, test } from '../fixtures';
import { OWNER, sessionCookie } from './session';

/**
 * The showcase's per-visitor sign-in pre-limit (Phase 3A.2, S2) against a real OrvenCMS.
 * The suite runs with ORVEN_SHOWCASE_TRUSTED_PROXIES=127.0.0.1,::1, so each test's
 * `X-Forwarded-For` address is a separate visitor. This file uses TEST-NET-1 (192.0.2.0/24),
 * apart from the other files' 198.51.100.0/24, so its failures never spill into their budgets.
 * The default limit is 5 failed attempts per visitor; OrvenCMS's own per-IP limit is 10, so
 * the sixth refusal below can only come from the showcase.
 */

const LIMIT = 5;

/** One attempt in a brand-new browser context: no cookies, no storage, as after a restart. */
async function attempt(
  browser: Browser,
  address: string,
  who: { email: string; password: string },
) {
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': address } });
  const page = await context.newPage();
  await open(page, '/sign-in');
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password').fill(who.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const alert = page.getByRole('alert').filter({ hasText: /Invalid email|Too many/ });
  await alert.waitFor();
  const text = await alert.textContent();
  const session = await sessionCookie(context);
  await context.close();
  return { text: text ?? '', session };
}

test('failed sign-ins are limited per visitor, and fresh cookies do not reset the budget', async ({
  browser,
}) => {
  const address = `192.0.2.${String(randomInt(1, 255))}`;
  // An address no account has: the failures lock no one's account.
  const stranger = { email: `nobody-${randomUUID()}@example.test`, password: 'wrong password!!' };

  for (let index = 0; index < LIMIT; index += 1) {
    expect((await attempt(browser, address, stranger)).text).toContain(
      'Invalid email or password.',
    );
  }
  // The sixth attempt is refused before OrvenCMS, even with the right password and no cookies.
  const refused = await attempt(browser, address, OWNER);
  expect(refused.text).toContain('Too many sign-in attempts');
  expect(refused.session).toBeUndefined();

  // Another visitor is not affected.
  const other = `192.0.2.${String((Number(address.split('.')[3]) % 254) + 1)}`;
  const page = await (
    await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': other } })
  ).newPage();
  await open(page, '/sign-in');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);
  expect(await sessionCookie(page.context())).toBeDefined();
  await page.context().close();
});

test('a successful sign-in gives its slot back', async ({ browser }) => {
  const address = `192.0.2.${String(randomInt(1, 255))}`;
  const stranger = { email: `nobody-${randomUUID()}@example.test`, password: 'wrong password!!' };
  for (let index = 0; index < LIMIT - 1; index += 1) {
    expect((await attempt(browser, address, stranger)).text).toContain(
      'Invalid email or password.',
    );
  }
  // Successes do not use up the budget: several in a row, then the last failure still counts
  // as the fifth, not the ninth.
  for (let index = 0; index < 3; index += 1) {
    const context = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': address } });
    const page = await context.newPage();
    await open(page, '/sign-in');
    await page.getByLabel('Email').fill(OWNER.email);
    await page.getByLabel('Password').fill(OWNER.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).not.toHaveURL(/\/sign-in/);
    await context.close();
  }
  expect((await attempt(browser, address, stranger)).text).toContain('Invalid email or password.');
  expect((await attempt(browser, address, stranger)).text).toContain('Too many sign-in attempts');
});
