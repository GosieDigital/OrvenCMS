import { expect, open, test } from '../fixtures';
import { prerequisitesRequired } from '../prerequisites';
import {
  API,
  SESSION_COOKIE,
  apiSession,
  apiSessionOf,
  requirePrerequisite,
  requireViewer,
  sessionCookie,
  signIn,
  testAddress,
} from './session';

/**
 * Sign-in, sessions and organizations against a real local OrvenCMS server. Every request goes
 * browser → showcase server function → @orven/sdk (as the signed-in user) → OrvenCMS.
 */

test.describe.configure({ mode: 'serial' });

const SECOND_ORG = 'Showcase Second Org';
const TWO_ORGANIZATIONS =
  'the account must belong to two organizations (grant platform:create-organization to the owner)';

test.beforeAll(async () => {
  // A second organization for the switcher. Needs the platform:create-organization grant on
  // the owner (`pnpm --filter @orven/server admin platform-grant`). Without it the switch tests
  // skip locally and fail under ORVEN_E2E_STRICT=true (CI).
  const api = await apiSession();
  const { data } = await api.get<{ data: { name: string }[] }>('/v1/organizations');
  if (!data.some((org) => org.name === SECOND_ORG)) {
    const created = await api.call('POST', '/v1/organizations', { name: SECOND_ORG });
    if (!created.ok && prerequisitesRequired()) {
      throw new Error(
        `Creating "${SECOND_ORG}" failed with ${String(created.status)}: the owner needs platform:create-organization.`,
      );
    }
  }
  await api.logout();
});

test.beforeEach(async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': testAddress() });
});

test('protected pages send visitors to sign-in and back', async ({ page, context }) => {
  await open(page, '/orven/content?type=blogPost');
  await expect(page).toHaveURL(/\/sign-in\?/);
  const url = new URL(page.url());
  expect(url.searchParams.get('reason')).toBe('signed-out');
  expect(url.searchParams.get('redirect')).toBe('/orven/content?type=blogPost');

  // A wrong password: the API's answer, no session, the password field cleared.
  await page.getByLabel('Email').fill(process.env.ORVEN_E2E_EMAIL ?? '');
  await page.getByLabel('Password').fill('definitely-wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Invalid email or password.' }),
  ).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveValue('');
  expect(await sessionCookie(context)).toBeUndefined();

  await page.getByLabel('Password').fill(process.env.ORVEN_E2E_PASSWORD ?? '');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/orven\/content\?type=blogPost$/);
  await page.getByRole('button', { name: /^Account:/ }).click();
  await expect(page.getByRole('menu').getByText(process.env.ORVEN_E2E_EMAIL ?? '')).toBeVisible();
  await page.keyboard.press('Escape');

  // The session lives in one HttpOnly, Secure, SameSite=Lax, host-only cookie.
  const cookie = await sessionCookie(context);
  expect(cookie).toMatchObject({
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    domain: 'localhost',
  });
  expect(cookie?.expires).toBe(-1);
  // Nothing about it is visible to page scripts or stored in Web Storage.
  const exposed = await page.evaluate(() =>
    JSON.stringify([document.cookie, { ...localStorage }, { ...sessionStorage }]),
  );
  expect(exposed).not.toContain(SESSION_COOKIE);
  expect(exposed).not.toContain(apiSessionOf(cookie?.value ?? '').csrfToken);
});

test('the sign-in page does not disclose the OrvenCMS host to signed-out visitors', async ({
  page,
}) => {
  // The API may sit on an internal address. The server-rendered page, which also carries the
  // sign-in status in its hydration data, and the hydrated page must not name it.
  const host = new URL(API).host;
  const response = await page.goto('/sign-in');
  expect(await response?.text()).not.toContain(host);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  expect(await page.content()).not.toContain(host);
  await expect(page.getByText('Use your OrvenCMS account.')).toBeVisible();
});

test('an off-site redirect target is ignored', async ({ page }) => {
  await open(page, '/sign-in?redirect=//evil.example/steal');
  await page.getByLabel('Email').fill(process.env.ORVEN_E2E_EMAIL ?? '');
  await page.getByLabel('Password').fill(process.env.ORVEN_E2E_PASSWORD ?? '');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/^http:\/\/localhost:3101\/$/);
  // Signed in, the sign-in page forwards home instead of showing the form.
  await open(page, '/sign-in');
  await expect(page).toHaveURL(/^http:\/\/localhost:3101\/$/);
});

test('organizations: only memberships count, and switching clears the cache', async ({
  page,
  context,
}) => {
  await signIn(page);
  // A forged preference for an organization the user does not belong to is ignored.
  await context.addCookies([
    {
      name: 'orven_organization',
      value: '01a00000-0000-7000-8000-0000000000ff',
      domain: 'localhost',
      path: '/',
    },
  ]);
  await open(page, '/');
  await expect(page.getByText('Connected to OrvenCMS at')).toBeVisible();
  const switcher = page
    .locator('header')
    .getByRole('button')
    .filter({ hasText: /Group|Org/ })
    .first();
  const current = (await switcher.textContent())?.trim() ?? '';
  expect(current).not.toBe('');

  // Drop the forged cookie: as a domain cookie it would shadow the host-only one the server
  // sets next (it could only ever select an organization the user belongs to).
  await context.clearCookies({ name: 'orven_organization' });

  await switcher.click();
  const options = page.getByRole('menuitemradio');
  requirePrerequisite((await options.count()) >= 2, TWO_ORGANIZATIONS);
  await options.filter({ hasText: SECOND_ORG }).click();
  await expect(page.getByText(`Switched to ${SECOND_ORG}`)).toBeVisible();
  await expect(switcher).toContainText(SECOND_ORG);
  // The server now resolves the other organization for every request.
  await open(page, '/orven/content?type=blogPost');
  await expect(switcher).toContainText(SECOND_ORG);

  // Switch back for the other tests.
  await switcher.click();
  await page.getByRole('menuitemradio').filter({ hasText: current }).click();
  await expect(switcher).toContainText(current);
});

test('switching organization after the session ended goes to sign-in, not a crash', async ({
  page,
  context,
}) => {
  await signIn(page);
  await open(page, '/orven/content?type=blogPost');
  const switcher = page
    .locator('header')
    .getByRole('button')
    .filter({ hasText: /Group|Org/ })
    .first();
  await switcher.click();
  const options = page.getByRole('menuitemradio');
  requirePrerequisite((await options.count()) >= 2, TWO_ORGANIZATIONS);

  const { cookie, csrfToken } = apiSessionOf((await sessionCookie(context))?.value ?? '');
  const response = await fetch(`${API}/v1/auth/logout`, {
    method: 'POST',
    headers: { cookie, 'x-orven-csrf': csrfToken },
  });
  expect(response.status).toBe(204);

  await options
    .filter({ hasNotText: (await switcher.textContent())?.trim() ?? '' })
    .first()
    .click();
  await expect(page).toHaveURL(/\/sign-in\?/);
  const url = new URL(page.url());
  expect(url.searchParams.get('reason')).toBe('expired');
  expect(url.searchParams.get('redirect')).toBe('/orven/content?type=blogPost');
  await expect(page.getByText('Could not switch workspace.')).toHaveCount(0);
});

test('an ended OrvenCMS session sends the user to sign-in, then back', async ({
  page,
  context,
}) => {
  await signIn(page);
  await open(page, '/orven/content?type=blogPost');

  // End the session on the OrvenCMS server, as a logout elsewhere or an expiry would.
  const revoke = async () => {
    const { cookie, csrfToken } = apiSessionOf((await sessionCookie(context))?.value ?? '');
    const response = await fetch(`${API}/v1/auth/logout`, {
      method: 'POST',
      headers: { cookie, 'x-orven-csrf': csrfToken },
    });
    expect(response.status).toBe(204);
  };
  await revoke();

  // A full page load.
  await open(page, '/orven/media');
  await expect(page).toHaveURL(/\/sign-in\?/);
  const url = new URL(page.url());
  expect(url.searchParams.get('reason')).toBe('expired');
  expect(url.searchParams.get('redirect')).toBe('/orven/media');
  await expect(page.getByTestId('sign-in-notice')).toContainText('Session expired');
  // The dead session's cookie is gone.
  expect(await sessionCookie(context)).toBeUndefined();

  await page.getByLabel('Email').fill(process.env.ORVEN_E2E_EMAIL ?? '');
  await page.getByLabel('Password').fill(process.env.ORVEN_E2E_PASSWORD ?? '');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/orven\/media$/);

  // A write from an open editor after the session ended.
  await open(page, '/orven/content/new?type=blogPost');
  await revoke();
  await page.locator('#field-title').fill('Never saved');
  await page.locator('#field-body').fill('Text');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page).toHaveURL(/\/sign-in\?reason=expired/);
});

test('sign out ends the OrvenCMS session and protects every page again', async ({
  page,
  context,
}) => {
  await signIn(page);
  const before = apiSessionOf((await sessionCookie(context))?.value ?? '');
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in\?reason=signed-out$/);
  await expect(page.getByTestId('sign-in-notice')).toContainText('Signed out');
  expect(await sessionCookie(context)).toBeUndefined();
  expect((await context.cookies()).some((cookie) => cookie.name === 'orven_organization')).toBe(
    false,
  );

  // The old OrvenCMS session is revoked on the server, not just forgotten by the browser.
  const replay = await fetch(`${API}/v1/auth/session`, { headers: { cookie: before.cookie } });
  expect(replay.status).toBe(401);

  for (const path of ['/', '/orven/content', '/orven/media', '/settings']) {
    await open(page, path);
    await expect(page).toHaveURL(/\/sign-in\?/);
  }
});

test('a viewer can read but the API refuses their writes', async ({ page, context }) => {
  const viewer = requireViewer();
  await signIn(page, viewer);
  await page.getByRole('button', { name: /^Account:/ }).click();
  await expect(page.getByRole('menu').getByText(viewer.email)).toBeVisible();
  await expect(
    page
      .getByRole('menu')
      .getByText(/viewer/i)
      .first(),
  ).toBeVisible();
  await page.keyboard.press('Escape');

  await open(page, '/orven/content?type=blogPost');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Direct navigation to the editor: the form opens, but the UI follows the viewer's OrvenCMS
  // permissions and offers no save.
  await open(page, '/orven/content/new?type=blogPost');
  await page.locator('#field-title').fill('Viewer attempt');
  await expect(page.getByRole('button', { name: /^Save/ })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();

  // The UI is not the boundary: the same OrvenCMS session, used directly, is refused by the API.
  const { cookie, csrfToken } = apiSessionOf((await sessionCookie(context))?.value ?? '');
  const headers = { cookie, 'x-orven-csrf': csrfToken, 'content-type': 'application/json' };
  const orgs = (await (await fetch(`${API}/v1/organizations`, { headers })).json()) as {
    data: { id: string; defaultLocale: string }[];
  };
  const organization = orgs.data[0];
  const refused = await fetch(`${API}/v1/organizations/${organization?.id ?? ''}/content/entries`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      contentType: 'blogPost',
      locale: organization?.defaultLocale ?? 'en',
      title: 'Viewer attempt',
    }),
  });
  expect(refused.status).toBe(403);
});
