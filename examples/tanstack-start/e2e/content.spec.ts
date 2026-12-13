import { expect, open, test } from './fixtures';

test('search narrows the list and highlights matches', async ({ page }) => {
  await open(page, '/content');
  const rows = page.getByRole('region', { name: 'Entries' }).getByRole('row');
  await expect(rows.nth(1)).toBeVisible();

  await page.getByLabel('Search titles, slugs, excerpts and authors').fill('mussels');
  await expect(page).toHaveURL(/q=mussels/);
  await expect(page.locator('mark').first()).toHaveText(/mussels/i);
});

test('selecting rows reveals bulk actions', async ({ page }) => {
  await open(page, '/content');
  const checkboxes = page.getByRole('checkbox', { name: /^Select “/ });
  await checkboxes.nth(0).check();
  await checkboxes.nth(1).check();
  await expect(page.getByRole('toolbar', { name: 'Bulk actions' })).toContainText('2 selected');
});

test('pagination moves to the next page', async ({ page }) => {
  await open(page, '/content');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page).toHaveURL(/page=2/);
});
