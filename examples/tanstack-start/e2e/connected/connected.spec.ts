import { expect, open, test } from '../fixtures';

/**
 * Connected mode against a real local OrvenCMS server (see playwright.connected.config.ts).
 * Every step goes browser → showcase server function → @orven/sdk → OrvenCMS.
 */
/** A 1×1 PNG, generated here so the suite needs no binary fixtures. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const run = Date.now().toString(36);
const title = `E2E post ${run}`;
const fileName = `e2e-${run}.png`;

/** Removes anything this run created, through the OrvenCMS API, even after a failure. */
test.afterAll(async () => {
  const api = process.env.ORVEN_E2E_API_URL ?? '';
  const headers = { authorization: `Bearer ${process.env.ORVEN_E2E_TOKEN ?? ''}` };
  const get = async <T>(p: string) => (await (await fetch(`${api}${p}`, { headers })).json()) as T;
  const { data: orgs } = await get<{ data: { id: string }[] }>('/v1/organizations');
  for (const org of orgs) {
    const base = `/v1/organizations/${org.id}`;
    const entries = await get<{ data: { id: string; title: string }[] }>(
      `${base}/content/entries?contentType=blogPost&limit=200`,
    );
    for (const entry of entries.data.filter((e) => e.title.startsWith(`E2E post ${run}`))) {
      await fetch(`${api}${base}/content/entries/${entry.id}`, { method: 'DELETE', headers });
    }
    const media = await get<{ data: { id: string; fileName: string }[] }>(
      `${base}/media?limit=200`,
    );
    for (const asset of media.data.filter((m) => m.fileName === fileName)) {
      await fetch(`${api}${base}/media/${asset.id}`, { method: 'DELETE', headers });
    }
  }
});

test.describe.configure({ mode: 'serial' });

test('the shell shows only what OrvenCMS offers', async ({ page }) => {
  await open(page, '/');
  const nav = page.getByRole('navigation').first();
  await expect(page.getByText('Connected to OrvenCMS at')).toBeVisible();
  for (const hidden of ['Collections', 'Categories', 'Tags', 'Authors', 'Activity Log']) {
    await expect(nav.getByRole('link', { name: hidden })).toHaveCount(0);
  }
  // Demo-only routes redirect instead of reading the local database.
  await open(page, '/collections');
  await expect(page).toHaveURL(/\/$/);
  await open(page, '/content');
  await expect(page).toHaveURL(/\/orven\/content$/);
});

test('upload an image, write a post with Ctrl+S, publish, clean up', async ({ page }) => {
  await open(page, '/orven/media');
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: fileName, mimeType: 'image/png', buffer: PIXEL });
  await expect(page.getByText(fileName)).toBeVisible();

  await open(page, '/orven/content/new?type=blogPost');
  await page.locator('#field-title').fill(title);
  await page.getByLabel('Excerpt').fill('Written by the connected e2e suite');
  await page.locator('#field-body').fill('## Hello\n\nSome **bold** text.\n\n- one\n- two');
  await page.getByRole('button', { name: 'Choose image' }).click();
  await page.getByRole('dialog').getByText(fileName).click();
  // Save right after typing: the shortcut must not be lost while validation runs.
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page).toHaveURL(/\/orven\/content\/[0-9a-f-]{36}$/);
  await expect(page.getByText(/revision 1/)).toBeVisible();
  await expect(page.locator('aside img')).toBeVisible();

  // Unsupported Markdown is refused on the field, nothing is saved.
  await page.locator('#field-body').fill('# Level one');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByText(/rich text cannot store/).first()).toBeVisible();
  await page.locator('#field-body').fill('## Hello again');

  await page.getByRole('button', { name: /^Publish/ }).click();
  await expect(page.locator('[data-status="published"]').first()).toBeVisible();
  await expect(page.getByText(/revision 2/)).toBeVisible();

  await open(page, '/orven/content?type=blogPost&status=published');
  await expect(page.getByRole('link', { name: title })).toBeVisible();

  // A file in use cannot be deleted.
  await open(page, '/orven/media');
  await page.getByRole('button', { name: `Delete ${fileName}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('An entry still uses this file.')).toBeVisible();

  // Delete the post from the list, then the file.
  await open(page, '/orven/content?type=blogPost');
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('link', { name: title })).toHaveCount(0);

  await open(page, '/orven/media');
  await page.getByRole('button', { name: `Delete ${fileName}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText(fileName)).toHaveCount(0);
});

test('a duplicate slug is reported on the slug field', async ({ page }) => {
  await open(page, '/orven/content/new?type=blogPost');
  await page.locator('#field-title').fill(`${title} dup`);
  await page.locator('#field-body').fill('Text');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page).toHaveURL(/\/orven\/content\/[0-9a-f-]{36}$/);

  await open(page, '/orven/content/new?type=blogPost');
  await page.locator('#field-title').fill(`${title} dup`);
  await page.locator('#field-body').fill('Text');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByText('Slug already in use').first()).toBeVisible();
  await expect(page).toHaveURL(/\/orven\/content\/new/);
});
