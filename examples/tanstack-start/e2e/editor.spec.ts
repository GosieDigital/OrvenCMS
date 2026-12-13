import { expect, open, test } from './fixtures';

test('create, save and publish an entry', async ({ page }) => {
  await open(page, '/content/new');
  await page.locator('#field-title').fill('E2E: a quiet table by the window');
  await page.locator('#field-body').fill('## Notes\n\nA **short** body written by the e2e suite.');
  await page.keyboard.press('ControlOrMeta+s');

  await expect(page).toHaveURL(/\/content\/ent_[0-9a-f-]{36}$/);
  await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published', { exact: true }).first()).toBeVisible();

  await open(page, '/content?q=quiet%20table');
  await expect(page.getByRole('link', { name: /a quiet table by the window/ })).toBeVisible();
});

test('leaving with unsaved changes asks for confirmation', async ({ page }) => {
  await open(page, '/content/new');
  await page.locator('#field-title').fill('Unsaved draft');
  await expect(page.getByText('Unsaved changes')).toBeVisible();

  await page.getByRole('link', { name: 'Content', exact: true }).first().click();
  await expect(page.getByText('Leave without saving?')).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page).toHaveURL(/\/content\/new$/);
});

test('validation blocks saving an empty title', async ({ page }) => {
  await open(page, '/content/new');
  await page.locator('#field-body').fill('Body without a title');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page).toHaveURL(/\/content\/new$/);
  await expect(page.locator('#field-title')).toHaveAttribute('aria-invalid', 'true');
});
