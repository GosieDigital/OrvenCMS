import { expect, open, test } from './fixtures';

test('sidebar navigation reaches every section', async ({ page }) => {
  await open(page, '/');
  // The sidebar is the first place each label appears; breadcrumbs repeat some of them.
  for (const [label, path] of [
    ['Content', '/content'],
    ['Media Library', '/media'],
    ['Collections', '/collections'],
    ['Categories', '/categories'],
    ['Tags', '/tags'],
    ['Authors', '/authors'],
    ['Users', '/users'],
    ['Activity Log', '/activity'],
    ['Developer Tools', '/developer'],
    ['Settings', '/settings'],
    ['Overview', '/'],
  ] as const) {
    await page.getByRole('link', { name: label, exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`${path === '/' ? '/$' : path}`));
  }
});

test('sequence hotkeys navigate and Mod+K opens the command palette', async ({ page }) => {
  await open(page, '/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.locator('html[data-shell-hotkeys]').waitFor({ state: 'attached' });

  await page.keyboard.press('g');
  await page.keyboard.press('c');
  await expect(page).toHaveURL(/\/content$/);

  await page.keyboard.press('g');
  await page.keyboard.press('d');
  await expect(page).toHaveURL(/\/$/);

  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByPlaceholder('Search entries, media, collections, or type a command…');
  await expect(palette).toBeVisible();
  await palette.fill('media library');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/media$/);
});

test('theme toggle switches to dark mode', async ({ page }) => {
  await open(page, '/');
  await page.getByRole('button', { name: /^Theme:/ }).click();
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
});

test('demo mode needs no sign-in: the sign-in page sends visitors to the app', async ({ page }) => {
  await open(page, '/sign-in?reason=expired&redirect=%2Fmedia');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('button', { name: /^Account:/ })).toBeVisible();
  expect((await page.context().cookies()).map((cookie) => cookie.name)).not.toContain(
    '__Host-orven_showcase_session',
  );
});

test('switching workspace updates the header without a reload', async ({ page }) => {
  await open(page, '/');
  const switcher = page.locator('header').getByRole('button', { name: 'Harbour & Hearth' });
  await switcher.click();
  await page.getByRole('menuitemradio').filter({ hasText: 'Orven Docs' }).click();
  await expect(page.getByText('Switched to Orven Docs')).toBeVisible();
  await expect(page.locator('header').getByRole('button', { name: 'Orven Docs' })).toBeVisible();
});
