import type { BrowserContext, Page } from '@playwright/test';
import { expect, open, test } from '../fixtures';
import {
  API,
  OWNER,
  VIEWER,
  apiSession,
  apiSessionOf,
  sessionCookie,
  signIn,
  submitSignIn,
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

async function entriesTitled(title: string) {
  const api = await apiSession();
  try {
    const { data: orgs } = await api.get<{ data: { id: string }[] }>('/v1/organizations');
    const found: { id: string; status: string }[] = [];
    for (const { id } of orgs) {
      const { data } = await api.get<{
        data: { id: string; title: string | null; status: string }[];
      }>(`/v1/organizations/${id}/content/entries?contentType=blogPost&limit=100`);
      found.push(...data.filter((e) => e.title === title));
    }
    return found;
  } finally {
    await api.logout();
  }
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

test('an interrupted publish is not replayed: after signing in, the user confirms it', async ({
  page,
  context,
}) => {
  const title = `Reauth publish ${String(Date.now())}`;
  await writeDraft(page, title);
  await revoke(context);

  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByTestId('reauth-dialog');
  await expect(dialog).toContainText('Nothing was published');
  try {
    await dialog.getByLabel('Password').fill(OWNER.password);
    await dialog.getByRole('button', { name: 'Sign in' }).click();
    await expect(dialog).toBeHidden();

    // Signing in did not publish (or save) anything; the user is asked instead.
    const confirm = page.getByRole('alertdialog', { name: 'Publish now?' });
    await expect(confirm).toBeVisible();
    await expect(page).toHaveURL(/\/orven\/content\/new/);
    expect(await entriesTitled(title)).toEqual([]);

    // Declining keeps the changes in the page and publishes nothing.
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toBeHidden();
    await expect(page.locator('#field-title')).toHaveValue(title);
    expect(await entriesTitled(title)).toEqual([]);

    // An explicit publish is a fresh request through the normal path.
    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(page).toHaveURL(/\/orven\/content\/[0-9a-f-]{36}$/);
    await expect
      .poll(async () => (await entriesTitled(title)).map((e) => e.status))
      .toEqual(['published']);
  } finally {
    await deleteByTitle(title);
  }
});

test('a role lost while signed out: the confirmation reads fresh permissions and publishes nothing', async ({
  page,
  context,
}) => {
  test.skip(!VIEWER, 'Set ORVEN_E2E_VIEWER_EMAIL and ORVEN_E2E_VIEWER_PASSWORD for this test.');
  if (!VIEWER) return;
  const viewer = VIEWER;
  const title = `Reauth demoted ${String(Date.now())}`;
  // The viewer account is made a manager (content:publish) for this test only.
  const api = await apiSession();
  let grant: { organizationId: string; id: string } | undefined;
  try {
    const { data: orgs } = await api.get<{ data: { id: string }[] }>('/v1/organizations');
    for (const { id } of orgs) {
      const { data: members } = await api.get<{ data: { email: string | null }[] }>(
        `/v1/organizations/${id}/members`,
      );
      if (!members.some((m) => m.email === viewer.email)) continue;
      const response = await api.call('POST', `/v1/organizations/${id}/members`, {
        email: viewer.email,
        role: 'manager',
      });
      expect(response.status).toBe(201);
      grant = { organizationId: id, id: ((await response.json()) as { id: string }).id };
      break;
    }
    expect(grant, 'the viewer account is a member of an organization').toBeDefined();

    // The viewer signs in in a fresh tab while holding the manager role and writes a page.
    await page.goto('about:blank');
    await context.clearCookies();
    await context.setExtraHTTPHeaders({ 'x-forwarded-for': testAddress() });
    const tab = await context.newPage();
    await open(tab, '/sign-in');
    await submitSignIn(tab, viewer);
    await writeDraft(tab, title);
    await expect(tab.getByRole('button', { name: 'Publish', exact: true })).toBeEnabled();

    // The session ends, and the role is taken away before the viewer signs in again.
    await revoke(context);
    if (grant) {
      const revoked = await api.call(
        'DELETE',
        `/v1/organizations/${grant.organizationId}/members/${grant.id}`,
      );
      expect(revoked.status).toBe(204);
      grant = undefined;
    }

    await tab.getByRole('button', { name: 'Publish', exact: true }).click();
    const dialog = tab.getByTestId('reauth-dialog');
    await dialog.getByLabel('Password').fill(viewer.password);
    await dialog.getByRole('button', { name: 'Sign in' }).click();
    await expect(dialog).toBeHidden();

    // The confirmation uses the permissions loaded after the sign-in, not those from before.
    const confirm = tab.getByRole('alertdialog', { name: 'Publish now?' });
    await expect(confirm).toContainText('can no longer publish');
    await expect(confirm.getByRole('button', { name: 'Publish' })).toHaveCount(0);
    await confirm.getByRole('button', { name: 'Close' }).click();
    await expect(tab.locator('#field-title')).toHaveValue(title);
    expect(await entriesTitled(title)).toEqual([]);
  } finally {
    if (grant) {
      await api.call('DELETE', `/v1/organizations/${grant.organizationId}/members/${grant.id}`);
    }
    await api.logout();
    await deleteByTitle(title);
  }
});

test('"Not now" during a publish drops it: a later sign-in publishes nothing', async ({
  page,
  context,
}) => {
  const title = `Reauth publish later ${String(Date.now())}`;
  await writeDraft(page, title);
  await revoke(context);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByTestId('reauth-dialog');
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await page.locator('#field-body').fill('Changed after walking away from the publish.');

  await page.getByRole('button', { name: 'Sign in again' }).click();
  try {
    await dialog.getByLabel('Password').fill(OWNER.password);
    await dialog.getByRole('button', { name: 'Sign in' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('alertdialog', { name: 'Publish now?' })).toHaveCount(0);
    await expect(page).toHaveURL(/\/orven\/content\/new/);
    await expect(page.locator('#field-body')).toHaveValue(
      'Changed after walking away from the publish.',
    );
    expect(await entriesTitled(title)).toEqual([]);
  } finally {
    await deleteByTitle(title);
  }
});

test('a sign-out in another tab keeps unsaved changes and asks to sign in again', async ({
  page,
  context,
}) => {
  const title = `Reauth other tab ${String(Date.now())}`;
  await writeDraft(page, title);
  const other = await context.newPage();
  await open(other, '/orven/content');
  await other.getByRole('button', { name: /^Account:/ }).click();
  await other.getByRole('menuitem', { name: /sign out/i }).click();
  await expect(other).toHaveURL(/\/sign-in/);

  // The editor tab stays, with its text, and offers the re-sign-in for the same account.
  const dialog = page.getByTestId('reauth-dialog');
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/orven\/content\/new/);
  await expect(page.locator('#field-title')).toHaveValue(title);
  await expect(dialog.getByLabel('Email')).toHaveValue(OWNER.email);
  try {
    await dialog.getByLabel('Password').fill(OWNER.password);
    await dialog.getByRole('button', { name: 'Sign in' }).click();
    await expect(dialog).toBeHidden();
    // Nothing was pending, so nothing is sent until the user saves.
    expect(await entriesTitled(title)).toEqual([]);
    await page.keyboard.press('ControlOrMeta+s');
    await expect(page).toHaveURL(/\/orven\/content\/[0-9a-f-]{36}$/);
  } finally {
    await deleteByTitle(title);
  }
});
