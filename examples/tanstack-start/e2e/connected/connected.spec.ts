import { expect, open, test } from '../fixtures';
import { API, apiSession, signIn, testAddress } from './session';

/**
 * Connected mode against a real local OrvenCMS server (see playwright.connected.config.ts),
 * signed in as the local owner account. Every step goes browser → showcase server function →
 * @orven/sdk (as that user) → OrvenCMS.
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
  const api = await apiSession();
  const { data: orgs } = await api.get<{ data: { id: string }[] }>('/v1/organizations');
  for (const org of orgs) {
    const base = `/v1/organizations/${org.id}`;
    const entries = await api.get<{ data: { id: string; title: string }[] }>(
      `${base}/content/entries?contentType=blogPost&limit=200`,
    );
    for (const entry of entries.data.filter((e) => e.title.startsWith(`E2E post ${run}`))) {
      await api.call('DELETE', `${base}/content/entries/${entry.id}`);
    }
    const media = await api.get<{ data: { id: string; fileName: string }[] }>(
      `${base}/media?limit=200`,
    );
    for (const asset of media.data.filter((m) => m.fileName === fileName)) {
      await api.call('DELETE', `${base}/media/${asset.id}`);
    }
  }
  await api.logout();
});

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': testAddress() });
  await signIn(page);
});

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
  const thumbnail = page.locator('li').filter({ hasText: fileName }).locator('img');
  expect(await thumbnail.getAttribute('src')).toMatch(new RegExp(`^${API}/media/`));
  await expect
    .poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBe(1);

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
  // The cover preview loads straight from the OrvenCMS origin (no same-origin proxy): this
  // needs the API's `Cross-Origin-Resource-Policy: cross-origin` on public media.
  const cover = page.locator('aside img');
  await expect(cover).toBeVisible();
  expect(await cover.getAttribute('src')).toMatch(new RegExp(`^${API}/media/`));
  await expect
    .poll(() => cover.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBe(1);

  // Unsupported Markdown is refused on the field, nothing is saved.
  await page.locator('#field-body').fill('# Level one');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByText(/rich text cannot store/).first()).toBeVisible();
  await page.locator('#field-body').fill('## Hello again');

  await page.getByRole('button', { name: /^Publish/ }).click();
  await expect(page.locator('[data-status="published"]').first()).toBeVisible();
  // Publishing saves the change (revision 2) and publishes it, which is a write too (revision 3).
  await expect(page.getByText(/revision 3/)).toBeVisible();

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
  await expect(page.getByText('Another entry already uses this slug.').first()).toBeVisible();
  await expect(page).toHaveURL(/\/orven\/content\/new/);
});
