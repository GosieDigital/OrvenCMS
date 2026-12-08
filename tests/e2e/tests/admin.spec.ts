import { expect, test } from '@playwright/test';
import { signTestToken } from '@orven/testing';

test('an editor sets up a restaurant and publishes a dish through the admin', async ({ page }) => {
  const suffix = Date.now().toString(36);
  const token = await signTestToken(`e2e-${suffix}`);

  await page.goto('/settings');
  await page.getByLabel('Access token').fill(token);
  await page.getByRole('button', { name: 'Save and test connection' }).click();
  await expect(page.getByRole('status')).toContainText('Connected. 0 organization(s) available.');

  await page.getByRole('link', { name: 'Organizations' }).click();
  await page.getByLabel('Name').fill(`E2E Bistro ${suffix}`);
  await page.getByRole('button', { name: 'Create organization' }).click();
  await expect(page.getByRole('cell', { name: new RegExp(`E2E Bistro ${suffix}`) })).toBeVisible();

  await page.getByRole('link', { name: 'Locations' }).click();
  await page.getByLabel('Brand name').fill('Bistro Nord');
  await page.getByRole('button', { name: 'Add brand' }).click();
  await page.getByLabel('Location name').fill('Bistro Nord Hamburg');
  await page.getByLabel('Street address').fill('Jungfernstieg 1');
  await page.getByLabel('Postal code').fill('20095');
  await page.getByLabel('City').fill('Hamburg');
  await page.getByRole('button', { name: 'Create location' }).click();
  await expect(page.getByRole('cell', { name: /Bistro Nord Hamburg/ })).toBeVisible();

  await page.getByRole('link', { name: 'Dishes' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Labskaus');
  await page.getByLabel('Brand').selectOption({ label: 'Bistro Nord' });
  await page.getByLabel(/Base price/).fill('16,90');
  await page.getByLabel('Fish').check();
  await page.getByLabel('Eggs').check();
  await page.getByRole('button', { name: 'Create dish' }).click();

  const row = page.getByRole('row', { name: /Labskaus/ });
  await expect(row).toContainText('Bistro Nord');
  await expect(row).toContainText('Fish');
  await expect(row).toContainText('16.90');
  await expect(row).toContainText('Draft');
  await row.getByRole('button', { name: 'Publish' }).click();
  await expect(row).toContainText('Published');

  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByText('Online')).toBeVisible();
});

test('shows a helpful state when not connected', async ({ page }) => {
  await page.goto('/dishes');
  await expect(page.getByText('Not connected')).toBeVisible();
});
