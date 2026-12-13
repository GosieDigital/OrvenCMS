import { expect, open, test } from './fixtures';

// A 1×1 transparent PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

test('upload an image and find it in the library', async ({ page }) => {
  await open(page, '/media');
  await page.locator('input[type=file]').setInputFiles({
    name: 'e2e-pixel.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(page.getByRole('region', { name: 'Uploads' })).toContainText('Uploads finished');

  await page.getByLabel('Search files').fill('e2e-pixel');
  await expect(page.getByText('e2e-pixel.png').first()).toBeVisible();
});

test('switching to list view shows a table', async ({ page }) => {
  await open(page, '/media');
  await page.getByRole('button', { name: 'List view' }).click();
  await expect(page.getByRole('table')).toBeVisible();
});
