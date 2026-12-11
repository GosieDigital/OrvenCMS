import { expect, test, type APIResponse, type Page } from '@playwright/test';

/**
 * End-to-end scenarios of the admin against a freshly installed server
 * (see scripts/start-server.mjs). They run in order: the first one installs
 * OrvenCMS through the setup wizard, the second builds and publishes a page.
 */
test.describe.configure({ mode: 'serial' });

const ADMIN = {
  name: 'Maria Rossi',
  email: 'maria@trattoria.example',
  password: 'fresh pasta every single day',
};

/** A valid 1×1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGM45MgDAALYARBHDarQAAAAAElFTkSuQmCC',
  'base64',
);

interface Delivered {
  data: { layout: { type: string }[] };
  included: Record<string, Record<string, Record<string, unknown>>>;
}

async function json<T>(response: APIResponse): Promise<T> {
  return (await response.json()) as T;
}

async function signIn(page: Page) {
  await page.goto('/admin/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    // 401 from the initial session probe is expected while signed out.
    if (message.type() === 'error' && !message.text().includes('401')) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test('Scenario A: first-run setup, sign out, sign in, setup closed', async ({ page, request }) => {
  const consoleErrors = collectConsoleErrors(page);
  const before = await json<object>(await request.get('/v1/setup/status'));
  expect(before).toMatchObject({ deploymentMode: 'self-hosted', setupAvailable: true });

  await page.goto('/');
  await expect(page).toHaveURL(/\/admin\/$/);
  await expect(page.getByRole('heading', { name: 'Set up OrvenCMS' })).toBeVisible();

  // Step 1: administrator, with client-side password guidance.
  await page.getByLabel('Your name').fill(ADMIN.name);
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill('maria-rossi');
  await page.getByLabel('Confirm password').fill('maria-rossi');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toContainText('Choose a stronger password');
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByLabel('Confirm password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 2: organization.
  await expect(page.getByRole('heading', { name: /Step 2 of 4/ })).toBeVisible();
  await page.getByLabel('Organization name').fill('Trattoria Group');
  await page.getByLabel('Default language').selectOption('en');
  await page.getByLabel('Time zone').selectOption('Europe/Berlin');
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 3: optional brand and location.
  await page.getByLabel('Create a first brand').check();
  await page.getByLabel('Brand name').fill('Trattoria');
  await page.getByLabel('Add a first location').check();
  await page.getByLabel('Location name').fill('Berlin Mitte');
  await page.getByLabel('Street address').fill('Torstraße 1');
  await page.getByLabel('Postal code').fill('10119');
  await page.getByLabel('City').fill('Berlin');
  await page.getByLabel('Country code').fill('DE');
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 4: review and complete; the administrator is signed in right away.
  await expect(page.getByText('Trattoria Group')).toBeVisible();
  await page.getByRole('button', { name: 'Complete setup' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByRole('banner')).toContainText(ADMIN.name);
  await expect(page.getByLabel('Current organization')).toHaveValue(/.+/);

  // The session survives a reload (HttpOnly cookie, nothing in localStorage).
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  expect(stored).not.toContain('token');

  // Sign out, then a wrong password is rejected, then sign in again.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('You have been signed out');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill('not the right password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('Invalid email or password');
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

  // Setup is closed for good.
  const after = await json<object>(await request.get('/v1/setup/status'));
  expect(after).toMatchObject({ installed: true, setupAvailable: false });
  const again = await request.post('/v1/setup', {
    data: {
      admin: { name: 'Mallory', email: 'mallory@example.com', password: 'another long passphrase' },
      organization: { name: 'Evil' },
      defaultLocale: 'en',
      timeZone: 'Europe/Berlin',
    },
  });
  expect(again.status()).toBe(409);

  // An expired or revoked session sends the user back to sign-in.
  await page.context().clearCookies();
  await page.getByRole('link', { name: 'Dishes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Your session has expired');

  expect(consoleErrors).toEqual([]);
});

test('Scenario C: build, preview and publish a page with live gastronomy data', async ({
  page,
  context,
}) => {
  await signIn(page);

  // A real dish, created and published through the UI.
  await page.getByRole('link', { name: 'Dishes', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Tagliatelle al ragù');
  await page.getByLabel('Brand').selectOption({ label: 'Trattoria' });
  await page.getByLabel(/Base price/).fill('14,50');
  await page.getByLabel('Eggs', { exact: true }).check();
  await page.getByLabel('Gluten', { exact: true }).check();
  await page.getByRole('button', { name: 'Create dish' }).click();
  const dishRow = page.getByRole('row', { name: /Tagliatelle al ragù/ });
  await dishRow.getByRole('button', { name: 'Publish' }).click();
  await expect(dishRow).toContainText('Published');

  // An image in the media library, with alt text.
  await page.getByRole('link', { name: 'Media', exact: true }).click();
  await page
    .getByLabel('File')
    .setInputFiles({ name: 'pasta.png', mimeType: 'image/png', buffer: PNG });
  await page.getByLabel('Alternative text').fill('Fresh pasta');
  await page.getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByText('pasta.png', { exact: true })).toBeVisible();

  // A new page with the standard template.
  await page.getByRole('link', { name: 'Content', exact: true }).click();
  await page.getByRole('link', { name: /Pages/ }).click();
  await page.getByLabel('Title', { exact: true }).fill('Berlin');
  await expect(page.getByLabel('Slug', { exact: true })).toHaveValue('berlin');
  await expect(page.getByLabel('Locale', { exact: true })).toHaveValue('en');
  await page.getByLabel('Template', { exact: true }).selectOption({ label: 'Standard page' });
  await page.getByRole('button', { name: 'Create page' }).click();
  await expect(page.getByRole('heading', { name: 'Berlin' })).toBeVisible();

  const blocks = page.locator('.block-list > li');
  const block = (type: string) => page.locator(`.block-list > li[data-block-type="${type}"]`);
  const addBlock = async (name: RegExp, above?: string) => {
    await page
      .getByRole('button', { name: above ? `Insert block above ${above}` : '+ Add block' })
      .click();
    const picker = page.getByRole('dialog', { name: 'Add a block' });
    await expect(picker.getByLabel('Search blocks')).toBeFocused();
    await picker.getByRole('button', { name }).click();
    await expect(picker).toBeHidden();
  };

  // The standard template starts with a rich text block: the introduction.
  await expect(blocks).toHaveCount(1);
  await block('rich-text').getByLabel('Text: paragraph 1').fill('Fresh pasta, made every morning.');

  await addBlock(/^Hero/);
  await block('hero').getByLabel('Heading', { exact: true }).fill('Welcome to Trattoria');

  await addBlock(/^Image gallery/);
  await block('image-gallery').getByRole('button', { name: 'Choose media…' }).click();
  const library = page.getByRole('dialog', { name: /Media library/ });
  await library.getByRole('button', { name: /pasta\.png/ }).click();
  await library.getByRole('button', { name: /Done/ }).click();
  await expect(block('image-gallery')).toContainText('pasta.png');

  await addBlock(/^Featured dishes/);
  const dishes = block('featured-dishes');
  await dishes.getByLabel('Add dish to Dishes').selectOption({ label: 'Tagliatelle al ragù' });
  await dishes.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dishes.getByRole('listitem')).toContainText('Tagliatelle al ragù');

  // Insert between existing blocks, not only at the end.
  await addBlock(/^Opening hours/, 'Featured dishes (block 4)');
  await expect(
    page.getByRole('status').filter({ hasText: 'Opening hours added at position 4 of 5' }),
  ).toHaveCount(1);
  await block('opening-hours')
    .getByLabel('Location')
    .selectOption({ label: 'Berlin Mitte (Berlin)' });

  // Reorder with the keyboard-accessible move buttons: hero first.
  await page.getByRole('button', { name: 'Move Hero (block 2) up' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'moved to position 1' })).toHaveCount(1);
  const expectedOrder = ['hero', 'rich-text', 'image-gallery', 'opening-hours', 'featured-dishes'];
  for (const [index, type] of expectedOrder.entries()) {
    await expect(blocks.nth(index)).toHaveAttribute('data-block-type', type);
  }

  // Save the draft.
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved.')).toBeVisible();
  await expect(page.getByText('Unsaved changes')).toBeHidden();

  // Preview opens the signed preview link in a new tab and shows the draft.
  const [preview] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: 'Preview' }).click(),
  ]);
  await preview.waitForURL(/\/preview\?token=/);
  const previewBody = await preview.locator('body').innerText();
  expect(previewBody).toContain('Welcome to Trattoria');
  expect(previewBody).toContain('Tagliatelle al ragù');
  await preview.close();

  // Not delivered before publishing.
  const organizations = await json<{ data: { id: string }[] }>(
    await page.request.get('/v1/organizations'),
  );
  const organizationId = organizations.data[0]?.id ?? '';
  const deliveryPath = `/delivery/v1/${organizationId}/page/berlin?locale=en`;
  expect((await page.request.get(deliveryPath)).status()).toBe(404);

  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText(/^Published\. The page is now delivered/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Berlin' })).toBeVisible();

  // The version history shows the published revision.
  await page.getByRole('tab', { name: 'Versions' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('Live');

  // The delivery API resolves the referenced dish and location.
  const delivered = await page.request.get(deliveryPath);
  expect(delivered.status()).toBe(200);
  const body = await json<Delivered>(delivered);
  expect(body.data.layout.map((instance) => instance.type)).toEqual(expectedOrder);
  expect(Object.values(body.included.dish ?? {})).toEqual([
    expect.objectContaining({
      name: 'Tagliatelle al ragù',
      basePrice: { amountMinor: 1450, currency: 'EUR' },
    }),
  ]);
  expect(Object.values(body.included.location ?? {})).toEqual([
    expect.objectContaining({ name: 'Berlin Mitte' }),
  ]);
  expect(Object.values(body.included.media ?? {})).toEqual([
    expect.objectContaining({ alt: 'Fresh pasta' }),
  ]);
});
