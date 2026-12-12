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

const MANAGER = {
  email: 'luca@trattoria.example',
  password: 'brand manager passphrase 42',
};

test('Scenario D: a brand manager works in the admin within the brand only (ADM-01)', async ({
  page,
}) => {
  const consoleErrors = collectConsoleErrors(page);
  await signIn(page);
  const organizations = await json<{ data: { id: string }[] }>(
    await page.request.get('/v1/organizations'),
  );
  const organizationId = organizations.data[0]?.id ?? '';

  // A second brand the manager must not reach.
  await page.getByRole('link', { name: 'Locations', exact: true }).click();
  await page.getByLabel('Brand name').fill('Sushi Bar');
  await page.getByRole('button', { name: 'Add brand' }).click();
  await expect(page.getByLabel('Brand name')).toHaveValue('');

  // The administrator adds a brand manager for "Trattoria".
  await page.getByRole('link', { name: 'Members', exact: true }).click();
  await page.getByLabel('Email').fill(MANAGER.email);
  await page.getByLabel('Role', { exact: true }).selectOption('manager');
  await page.getByLabel('Scope', { exact: true }).selectOption('brand');
  await page.getByLabel('Brand', { exact: true }).selectOption({ label: 'Trattoria' });
  await page.getByText('New user without an account?').click();
  await page.getByLabel('Display name').fill('Luca');
  await page.getByLabel('Initial password').fill(MANAGER.password);
  await page.getByRole('button', { name: 'Add member' }).click();
  await expect(page.getByRole('row', { name: new RegExp(MANAGER.email) })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('status')).toContainText('You have been signed out');

  // The brand manager signs in: the areas of the role are available (before ADM-01 they
  // were hidden because permissions were read at organization scope only).
  await page.getByLabel('Email').fill(MANAGER.email);
  await page.getByLabel('Password').fill(MANAGER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  for (const area of ['Content', 'Media', 'Members']) {
    await expect(navigation.getByRole('link', { name: area, exact: true })).toBeVisible();
  }

  // Members lists only the roles the manager may manage: their own brand, not the owner.
  await navigation.getByRole('link', { name: 'Members', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Members', level: 1 })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(MANAGER.email) })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(ADMIN.email) })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);

  // Hospitality pages offer only what the role may do there (ADM-04); the server checks again.
  for (const area of ['Organizations', 'Locations', 'Dishes']) {
    await expect(navigation.getByRole('link', { name: area, exact: true })).toBeVisible();
  }
  await navigation.getByRole('link', { name: 'Locations', exact: true }).click();
  // Its own brand can be edited (brand:update at the brand); the other brand is not listed
  // at all (no brand:read there). Creating and archiving brands needs an organization-wide grant.
  await expect(page.getByRole('button', { name: 'Edit brand Trattoria' })).toBeVisible();
  await expect(page.getByRole('button', { name: /brand Sushi Bar/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add brand' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit brand Trattoria' }).click();
  await expect(page.getByRole('button', { name: 'Save brand' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Archive brand' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // New locations only under the manager's brand.
  await expect(page.getByLabel('Brand', { exact: true }).locator('option')).toHaveText([
    'Trattoria',
  ]);
  // Organization settings need organization:update.
  await navigation.getByRole('link', { name: 'Organizations', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Organizations', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save organization' })).toHaveCount(0);
  // New dishes only in the manager's brand, never organization-wide.
  await navigation.getByRole('link', { name: 'Dishes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dishes', level: 1 })).toBeVisible();
  await expect(page.getByLabel('Brand', { exact: true }).locator('option')).toHaveText([
    'Trattoria',
  ]);

  // The server describes access per scope, naming only the manager's own brand.
  const access = await json<{
    permissions: string[];
    scopes: { scope: { level: string; brandId?: string }; permissions: string[] }[];
  }>(await page.request.get(`/v1/organizations/${organizationId}/access`));
  expect(access.permissions).not.toContain('content:create');
  const brandScopes = access.scopes.filter((entry) => entry.scope.level === 'brand');
  expect(brandScopes).toHaveLength(1);
  expect(brandScopes[0]?.permissions).toContain('content:publish');

  // Creating a page offers only the brand (and its locations), never the whole organization.
  await navigation.getByRole('link', { name: 'Content', exact: true }).click();
  await page.getByRole('link', { name: /Pages/ }).click();
  const appliesTo = page.getByLabel('Applies to');
  await expect(appliesTo.locator('option')).toHaveText(['One brand', 'One location']);
  await appliesTo.selectOption('brand');
  await expect(page.getByLabel('Brand', { exact: true }).locator('option')).toHaveText([
    'Choose a brand…',
    'Trattoria',
  ]);
  await page.getByLabel('Brand', { exact: true }).selectOption({ label: 'Trattoria' });
  await page.getByLabel('Title', { exact: true }).fill('Trattoria news');
  await page.getByLabel('Template', { exact: true }).selectOption({ label: 'Standard page' });
  await page.getByRole('button', { name: 'Create page' }).click();
  await expect(page.getByRole('heading', { name: 'Trattoria news' })).toBeVisible();

  // The editor is editable and publishable at the brand's scope.
  await page
    .locator('.block-list > li[data-block-type="rich-text"]')
    .getByLabel('Text: paragraph 1')
    .fill('Truffle season has started.');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText(/^Published\. The page is now delivered/)).toBeVisible();

  expect(consoleErrors).toEqual([]);
});

test('Scenario E: edit opening hours, archive and restore (GAS-01)', async ({ page }) => {
  const consoleErrors = collectConsoleErrors(page);
  await signIn(page);
  const organizations = await json<{ data: { id: string }[] }>(
    await page.request.get('/v1/organizations'),
  );
  const organizationId = organizations.data[0]?.id ?? '';

  // Opening hours of the setup location, including a period past midnight.
  await page.getByRole('link', { name: 'Locations', exact: true }).click();
  await page.getByRole('button', { name: 'Edit location Berlin Mitte' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Location: Berlin Mitte' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Add period' }).click();
  await dialog.getByLabel('Day of period 1').selectOption('friday');
  await dialog.getByLabel('Opens, period 1').fill('18:00');
  await dialog.getByLabel('Closes, period 1').fill('02:00');
  await dialog.getByRole('button', { name: 'Save location' }).click();
  await expect(dialog).toBeHidden();
  const locations = await json<{ data: { openingHours: unknown; revision: number }[] }>(
    await page.request.get(`/v1/organizations/${organizationId}/locations`),
  );
  expect(locations.data[0]).toMatchObject({
    openingHours: [{ day: 'friday', opens: '18:00', closes: '02:00' }],
    revision: 2,
  });

  // A brand with an active location cannot be archived; the reason is shown.
  await page.getByRole('button', { name: 'Edit brand Trattoria' }).click();
  await dialog.getByRole('button', { name: 'Archive brand' }).click();
  await expect(dialog.getByRole('alert')).toContainText('active locations');
  await dialog.getByRole('button', { name: /close/i }).click();
  await expect(dialog).toBeHidden();

  // "Sushi Bar" (Scenario D) has none: archive it, find it under archived, restore it.
  await page.getByRole('button', { name: 'Edit brand Sushi Bar' }).click();
  await dialog.getByRole('button', { name: 'Archive brand' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Edit brand Sushi Bar' })).toHaveCount(0);
  await page.getByLabel('Show archived (1)').check();
  await page.getByRole('button', { name: 'Edit brand Sushi Bar' }).click();
  await expect(dialog.getByLabel('Brand name')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Restore brand' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Show archived (0)')).toBeVisible();
  const brands = await json<{ data: { name: string; archivedAt: string | null }[] }>(
    await page.request.get(`/v1/organizations/${organizationId}/brands`),
  );
  expect(brands.data.map((brand) => brand.name).sort()).toEqual(['Sushi Bar', 'Trattoria']);

  // The organization name is editable in place.
  await page.getByRole('link', { name: 'Organizations', exact: true }).click();
  await page.getByLabel('Organization name').fill('Trattoria Group GmbH');
  await page.getByRole('button', { name: 'Save organization' }).click();
  await expect(page.getByText('Organization saved.')).toBeVisible();

  // The only error is the browser's log of the refused archive above.
  expect(consoleErrors).toEqual([
    'Failed to load resource: the server responded with a status of 409 (Conflict)',
  ]);
});

const EDITOR = {
  email: 'giulia@trattoria.example',
  password: 'organization editor passphrase 7',
};

test('Scenario F: an editor is offered no publishing or settings actions (ADM-04, ADM-05)', async ({
  page,
}) => {
  await signIn(page);
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });

  // The administrator publishes a dish and adds an organization-wide editor.
  await navigation.getByRole('link', { name: 'Dishes', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Tiramisu');
  await page.getByRole('button', { name: 'Create dish' }).click();
  const dishRow = page.getByRole('row', { name: /Tiramisu/ });
  await dishRow.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(dishRow.getByRole('button', { name: 'Unpublish' })).toBeVisible();
  await navigation.getByRole('link', { name: 'Members', exact: true }).click();
  await page.getByLabel('Email').fill(EDITOR.email);
  await page.getByLabel('Role', { exact: true }).selectOption('editor');
  await page.getByLabel('Scope', { exact: true }).selectOption('organization');
  await page.getByText('New user without an account?').click();
  await page.getByLabel('Display name').fill('Giulia');
  await page.getByLabel('Initial password').fill(EDITOR.password);
  await page.getByRole('button', { name: 'Add member' }).click();
  await expect(page.getByRole('row', { name: new RegExp(EDITOR.email) })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('status')).toContainText('You have been signed out');

  await page.getByLabel('Email').fill(EDITOR.email);
  await page.getByLabel('Password').fill(EDITOR.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(navigation.getByRole('link', { name: 'Dishes', exact: true })).toBeVisible();

  // Editors may create and edit dishes but not publish: a published dish offers no Unpublish,
  // no Publish and no Delete (deleting it would take it offline).
  await navigation.getByRole('link', { name: 'Dishes', exact: true }).click();
  const row = page.getByRole('row', { name: /Tiramisu/ });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create dish' })).toBeVisible();
  // No organization settings form without organization:update.
  await navigation.getByRole('link', { name: 'Organizations', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Organizations', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save organization' })).toHaveCount(0);

  // If the access request fails, the page says so and offers a retry instead of waiting forever.
  await page.route('**/v1/organizations/*/access', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/problem+json',
      body: JSON.stringify({ title: 'Service Unavailable', status: 503 }),
    }),
  );
  await page.reload();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', {
      name: 'Content',
      exact: true,
    })
    .click();
  await expect(page.getByRole('alert')).toContainText('Could not check your access');
  await page.unroute('**/v1/organizations/*/access');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Content', level: 1 })).toBeVisible();
});
