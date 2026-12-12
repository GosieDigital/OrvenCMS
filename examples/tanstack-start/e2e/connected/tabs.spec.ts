import type { BrowserContext, Page } from '@playwright/test';
import { expect, open, test } from '../fixtures';
import {
  OWNER,
  SECOND_ORG,
  VIEWER,
  apiSession,
  ensureSecondOrganization,
  signIn,
  submitSignIn,
  testAddress,
} from './session';

/**
 * Several tabs of one browser share the session and organization cookies (Phase 3A.1, F7 and
 * F8, docs/ADR-0003-PER-TAB-CONTEXT.md). Each test opens two pages in the same browser context,
 * which is exactly that: two tabs with one cookie jar.
 */

test.describe.configure({ mode: 'serial' });

test.beforeAll(ensureSecondOrganization);

const address = testAddress();
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': address });
});

const switcherOf = (page: Page) =>
  page
    .locator('header')
    .getByRole('button')
    .filter({ hasText: /Group|Org/ })
    .first();

async function secondTab(context: BrowserContext, path: string) {
  const page = await context.newPage();
  await open(page, path);
  return page;
}

async function organizationIds() {
  const api = await apiSession();
  const { data } = await api.get<{ data: { id: string; name: string }[] }>('/v1/organizations');
  return { api, byName: new Map(data.map((org) => [org.name, org.id])) };
}

test('F7: a tab keeps saving into its own organization after another tab switches', async ({
  page,
  context,
}) => {
  await signIn(page, OWNER);
  await open(page, '/orven/content/new?type=blogPost');
  const original = (await switcherOf(page).textContent())?.trim() ?? '';
  expect(original).not.toBe('');

  // Tab 2 switches the browser's organization cookie to the other organization.
  const tab2 = await secondTab(context, '/');
  await switcherOf(tab2).click();
  const options = tab2.getByRole('menuitemradio');
  test.skip((await options.count()) < 2, 'The account belongs to one organization only.');
  await options.filter({ hasText: SECOND_ORG }).click();
  await expect(tab2.getByText(`Switched to ${SECOND_ORG}`)).toBeVisible();

  // Tab 1 still shows its organization, and its save goes there, not into the cookie's one.
  const title = `Tab one ${String(Date.now())}`;
  await page.locator('#field-title').fill(title);
  await page.locator('#field-body').fill('Written in tab one.');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page).toHaveURL(/\/orven\/content\/[0-9a-f-]{36}$/);
  await expect(switcherOf(page)).toContainText(original);
  const entryId = new URL(page.url()).pathname.split('/').pop() ?? '';

  const { api, byName } = await organizationIds();
  const originalId = byName.get(original) ?? '';
  const secondId = byName.get(SECOND_ORG) ?? '';
  try {
    expect(
      (await api.call('GET', `/v1/organizations/${originalId}/content/entries/${entryId}`)).status,
    ).toBe(200);
    expect(
      (await api.call('GET', `/v1/organizations/${secondId}/content/entries/${entryId}`)).status,
    ).toBe(404);

    // Reading in tab 1 also stays in its organization: the new entry is in its list.
    await page.getByRole('link', { name: 'Content', exact: true }).first().click();
    await expect(page.getByRole('link', { name: title })).toBeVisible();
    // Tab 2 shows the other organization, where the entry does not exist.
    await open(tab2, '/orven/content?type=blogPost');
    await expect(switcherOf(tab2)).toContainText(SECOND_ORG);
    await expect(tab2.getByRole('link', { name: title })).toHaveCount(0);
  } finally {
    // Wherever it landed. The organization cookie belongs to this test's browser context only.
    for (const id of [originalId, secondId]) {
      await api.call('DELETE', `/v1/organizations/${id}/content/entries/${entryId}`);
    }
    await api.logout();
  }
});

test('F8: signing in to another account in one tab closes the other tabs’ content', async ({
  page,
  context,
}) => {
  test.skip(!VIEWER, 'Set ORVEN_E2E_VIEWER_EMAIL and ORVEN_E2E_VIEWER_PASSWORD for this test.');
  if (!VIEWER) return;
  // A signed-in visitor cannot open the sign-in page, so a second account comes from a sign-in
  // form another tab opened earlier (or after the first session expired).
  const tab2 = await secondTab(context, '/sign-in');
  const tab3 = await secondTab(context, '/sign-in');
  await signIn(page, OWNER);
  await open(page, '/orven/content?type=blogPost');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // The same user signing in again in another tab changes nothing here.
  await submitSignIn(tab3, OWNER);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/orven\/content/);

  // Another account: this tab leaves the owner's content at once.
  await submitSignIn(tab2, VIEWER);
  await expect(page).toHaveURL(/\/session-changed\?reason=account$/);
  await expect(page.getByTestId('session-changed')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(OWNER.email);
  await expect(page.locator('header')).toHaveCount(0);

  // Continue loads the app for the account that is now signed in.
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).not.toHaveURL(/session-changed/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByRole('button', { name: /^Account:/ }).click();
  await expect(page.getByRole('menu').getByText(VIEWER.email)).toBeVisible();
});

test('F8: without the broadcast, the server still refuses the stale tab', async ({
  page,
  context,
}) => {
  test.skip(!VIEWER, 'Set ORVEN_E2E_VIEWER_EMAIL and ORVEN_E2E_VIEWER_PASSWORD for this test.');
  if (!VIEWER) return;
  // An older browser, or a message that never arrives: no BroadcastChannel in any tab.
  await context.addInitScript(() => {
    Reflect.deleteProperty(window, 'BroadcastChannel');
  });
  const tab2 = await secondTab(context, '/sign-in');
  await signIn(page, OWNER);
  await open(page, '/orven/content/new?type=blogPost');
  const title = `Stale tab ${String(Date.now())}`;
  await page.locator('#field-title').fill(title);
  await page.locator('#field-body').fill('Written by the owner.');

  await submitSignIn(tab2, VIEWER);
  // Tab 1 has not noticed.
  await expect(page).toHaveURL(/\/orven\/content\/new/);

  // Its save carries the owner as the tab's user; the cookie now holds the viewer's session.
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page).toHaveURL(/\/session-changed\?reason=account$/);
  await expect(page.locator('body')).not.toContainText(OWNER.email);

  // Nothing was written, in any organization the owner can see.
  const { api, byName } = await organizationIds();
  try {
    for (const id of byName.values()) {
      const { data } = await api.get<{ data: { title: string | null }[] }>(
        `/v1/organizations/${id}/content/entries?contentType=blogPost&limit=100`,
      );
      expect(data.map((entry) => entry.title)).not.toContain(title);
    }
  } finally {
    await api.logout();
  }
});

test("F8: a stale tab's sign-out does not end another account's session", async ({
  page,
  context,
}) => {
  test.skip(!VIEWER, 'Set ORVEN_E2E_VIEWER_EMAIL and ORVEN_E2E_VIEWER_PASSWORD for this test.');
  if (!VIEWER) return;
  // No BroadcastChannel: tab 1 never hears that tab 2 signed in as someone else.
  await context.addInitScript(() => {
    Reflect.deleteProperty(window, 'BroadcastChannel');
  });
  const tab2 = await secondTab(context, '/sign-in');
  await signIn(page, OWNER);
  await submitSignIn(tab2, VIEWER);
  // Tab 1 has not noticed.
  await expect(page).not.toHaveURL(/\/(session-changed|sign-in)/);

  // Tab 1 still shows the owner and asks to sign out. The server sees the owner as the tab's
  // user and the viewer in the cookie, and refuses without revoking anything.
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('menuitem', { name: /sign out/i }).click();
  await expect(page).toHaveURL(/\/session-changed\?reason=account$/);

  // The viewer is still signed in, in tab 2 and after a reload.
  await tab2.reload();
  await tab2.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await expect(tab2).not.toHaveURL(/\/sign-in/);
  await tab2.getByRole('button', { name: /^Account:/ }).click();
  await expect(tab2.getByRole('menu').getByText(VIEWER.email)).toBeVisible();
});
