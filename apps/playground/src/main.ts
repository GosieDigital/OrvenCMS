/**
 * SDK walkthrough: runs the OrvenCMS vertical slice against a running server.
 *
 *   pnpm dev                                   # start the server (in another terminal)
 *   ORVEN_TOKEN=$(pnpm --filter @orven/server -s token) pnpm --filter @orven/playground start
 */
import { createOrvenClient, OrvenApiError } from '@orven/sdk';

const baseUrl = process.env.ORVEN_API_URL ?? 'http://localhost:3000';
const token = process.env.ORVEN_TOKEN;
if (!token) {
  process.stderr.write('Set ORVEN_TOKEN (e.g. `pnpm --filter @orven/server -s token`).\n');
  process.exit(1);
}

const orven = createOrvenClient({ baseUrl, token });
const log = (message: string, value?: unknown) => {
  process.stdout.write(
    `${message}${value === undefined ? '' : ` ${JSON.stringify(value, null, 2)}`}\n`,
  );
};

try {
  const suffix = Date.now().toString(36);
  const organization = await orven.organizations.create({ name: `Playground ${suffix}` });
  log('✔ organization', { id: organization.id, slug: organization.slug });

  const brand = await orven.brands.create(organization.id, { name: 'Playground Bistro' });
  log('✔ brand', { id: brand.id });

  const location = await orven.locations.create(organization.id, brand.id, {
    name: 'Playground Bistro Hamburg',
    timeZone: 'Europe/Berlin',
    address: { line1: 'Elbchaussee 1', postalCode: '22763', city: 'Hamburg', countryCode: 'DE' },
    openingHours: [{ day: 'saturday', opens: '10:00', closes: '23:00' }],
  });
  log('✔ location', { id: location.id, timeZone: location.timeZone });

  const dish = await orven.dishes.create(organization.id, {
    brandId: brand.id,
    name: 'Fischbrötchen',
    allergens: ['fish', 'gluten', 'mustard'],
    basePrice: { amountMinor: 650, currency: 'EUR' },
    status: 'published',
  });
  log('✔ dish created', { id: dish.id });

  log('✔ dish retrieved via REST', await orven.dishes.get(organization.id, dish.id));
} catch (error) {
  if (error instanceof OrvenApiError)
    log(`✘ API error ${String(error.status)} ${error.code}:`, error.problem);
  else throw error;
  process.exitCode = 1;
}
