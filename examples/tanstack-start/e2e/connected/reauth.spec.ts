import type { BrowserContext, Page } from '@playwright/test';
import { expect, open, test } from '../fixtures';
import {
  API,
  OWNER,
  apiSession,
  apiSessionOf,
  sessionCookie,
  signIn,
  testAddress,
} from './session';

/**
 * F5 (Phase 3A.1): the OrvenCMS session ends while someone edits. The editor keeps the unsaved
 * changes in the page, asks for the password in place and saves afterwards. Nothing is written
 * to browser storage.
 */

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': testAddress() });
  await signIn(page);
});

/** Ends the session on the OrvenCMS server, as an expiry or a revocation elsewhere would. */
async function revoke(context: BrowserContext) {
  const { cookie, csrfToken } = apiSessionOf((await sessionCookie(context))?.value ?? '');
  const response = await fetch(`${API}/v1/auth/logout`, {
    method: 'POST',
    headers: { cookie, 'x-orven-csrf': csrfToken },
  });
  expect(response.status).toBe(204);
}

async function writeDraft(page: Page, title: string) {
  await open(page, '/orven/content/new?type=blogPost');
  await page.locator('#field-title').fill(title);
  await page.locator('#field-body').fill('Kept in the page while signed out.');
}

async function expectNotInStorage(page: Page, text: string) {
  const stored = await page.evaluate(() =>
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]),
  );
  expect(stored).not.toContain(text);
}

async function deleteByTitle(title: string) {
  const api = await apiSession();
  try {
    const { data: orgs } = await api.get<{ data: { id: string }[] }>('/v1/organizations');
    for (const { id } of orgs) {
      const { data } = await api.get<{ data: { id: string; title: string | null }[] }>(
        `/v1/organizations/${id}/content/entries?contentType=blogPost&limit=100`,
      );
      for (const entry of data.filter((e) => e.title === title)) {
        await api.call('DELETE', `/v1/organizations/${id}/content/entries/${entry.id}`);
      }
    }
  } finally {
    await api.logout();
  }
}

test('an expired session while editing: sign in again in place, then the save goes through', async ({
  page,
  context,
}) => {
  const title = `Reauth ${String(Date.now())}`;
  await writeDraft(page, title);
  await revoke(context);

  await page.keyboard.press('ControlOrMeta+s');
  const dialog = page.getByTestId('reauth-dialog');
  await expect(dialog).toBeVisible();
  // Still the editor, with the unsaved text; nothing went to browser storage.
  await expect(page).toHaveURL(/\/orven\/content\/new/);
  await expect(page.locator('#field-title')).toHaveValue(title);
  await expectNotInStorage(page, title);
  // The email is fixed to this tab's account.
  await expect(dialog.getByLabel('Email')).toHaveValue(OWNER.email);
  await expect(dialog.getByLabel('Email')).toHaveAttribute('readonly', '');

  // A wrong password: the dialog says so and stays.
  await dialog.getByLabel('Password').fill('definitely-wrong');
  await dialog.getByRole('button', { name: 'Sign in' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Invalid email or password.');
  await expect(page.locator('#field-title')).toHaveValue(title);

  try {
    await dialog.getByLabel('Password').fill(OWNER.password);
    await dialog.getByRole('button', { name: 'Sign in' }).click();
    await expect(dialog).toBeHidden();
    // The save that failed is retried with the same text.
    await expect(page).toHaveURL(/\/orven\/content\/[0-9a-f-]{36}$/);
    await expect(page.getByText(/revision 1/)).toBeVisible();
    await expect(page.locator('#field-title')).toHaveValue(title);
    expect(await sessionCookie(context)).toBeDefined();
  } finally {
    await deleteByTitle(title);
  }
});

test('"Not now" keeps the changes in the page; saving later asks again', async ({
  page,
  context,
}) => {
  const title = `Reauth later ${String(Date.now())}`;
  await writeDraft(page, title);
  await revoke(context);
  await page.keyboard.press('ControlOrMeta+s');
  const dialog = page.getByTestId('reauth-dialog');
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('signed-out-notice')).toBeVisible();
  await expect(page.locator('#field-title')).toHaveValue(title);
  await expectNotInStorage(page, title);

  await page.getByRole('button', { name: 'Sign in again' }).click();
  try {
    await dialog.getByLabel('Password').fill(OWNER.password);
    await dialog.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/orven\/content\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('signed-out-notice')).toHaveCount(0);
  } finally {
    await deleteByTitle(title);
  }
});

test('without unsaved changes, an ended session still goes to the sign-in page', async ({
  page,
  context,
}) => {
  await open(page, '/orven/content/new?type=blogPost');
  await revoke(context);
  // A request from a clean editor (the cover picker lists media).
  await page.getByRole('button', { name: 'Choose image' }).click();
  await expect(page).toHaveURL(/\/sign-in\?reason=expired/);
  await expect(page.getByTestId('reauth-dialog')).toHaveCount(0);
});
