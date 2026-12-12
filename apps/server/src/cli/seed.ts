/**
 * Seeds a demo tenant for local development: organization, brand, location,
 * dishes and a published demo page, owned by the local development user "dev"
 * (bearer-token user of ORVEN_AUTH_MODE=local). Refuses to run in production.
 * Idempotent: does nothing if the demo organization already exists.
 *
 * Seeding does not complete the installation: in self-hosted mode the setup
 * wizard still creates the first administrator account.
 */
import { signLocalToken } from '@orven/auth';
import { createDatabase, createPostgresRepositories } from '@orven/database';
import { createGastronomyService } from '@orven/gastronomy';
import { createLogger } from '@orven/logger';
import { PLATFORM_PERMISSIONS } from '@orven/accounts';
import { loadConfig } from '../config.js';

const logger = createLogger({ bindings: { service: 'orvencms-seed' } });
const config = loadConfig(process.env);
if (config.environment === 'production') {
  logger.fatal('The demo seed is for development only and refuses to run in production');
  process.exit(1);
}
if (config.auth.mode !== 'local') {
  logger.fatal('The demo seed needs ORVEN_AUTH_MODE=local (it owns data by the "dev" token user)');
  process.exit(1);
}
const database = createDatabase({ connectionString: config.database.url, poolMax: 2 });

try {
  const repositories = createPostgresRepositories(database.db);
  const service = createGastronomyService({ repositories: repositories.gastronomy });
  const auth = config.auth;
  const issuer = auth.issuer;
  const user = await repositories.users.upsertFromIdentity({
    issuer,
    subject: 'dev',
    name: 'Developer',
  });
  // Development only (refused in production above): the "dev" token user may
  // create organizations and provision members, like a setup administrator.
  for (const permission of PLATFORM_PERMISSIONS) {
    await repositories.platformGrants.grant({
      userId: user.id,
      permission,
      grantedBy: null,
      source: 'seed',
    });
  }
  const existing = await database.db
    .selectFrom('organizations')
    .select('id')
    .where('slug', '=', 'demo-restaurant-group')
    .executeTakeFirst();

  if (existing) {
    logger.info('Demo data already present', { organizationId: existing.id });
  } else {
    const organization = await service.organizations.create(
      {
        userId: user.id,
        assignments: [],
        platformPermissions: await repositories.platformGrants.listForUser(user.id),
      },
      {
        name: 'Demo Restaurant Group',
        slug: 'demo-restaurant-group',
        defaultLocale: 'de',
        defaultCurrency: 'EUR',
      },
    );
    const tenant = await service.tenancy.resolve(
      { userId: user.id, assignments: await repositories.roleAssignments.listForUser(user.id) },
      organization.id,
      { auth: { method: 'system' } },
    );
    const brand = await service.brands.create(tenant, { name: 'Trattoria Orven' });
    const location = await service.locations.create(tenant, brand.id, {
      name: 'Trattoria Orven Berlin',
      timeZone: 'Europe/Berlin',
      address: {
        line1: 'Kastanienallee 12',
        postalCode: '10435',
        city: 'Berlin',
        countryCode: 'DE',
      },
      openingHours: ['tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((day) => ({
        day: day as 'tuesday',
        opens: '12:00',
        closes: '23:00',
      })),
    });
    for (const dish of [
      { name: 'Spaghetti Carbonara', allergens: ['gluten', 'eggs', 'milk'] as const, price: 1450 },
      {
        name: 'Pizza Margherita',
        allergens: ['gluten', 'milk'] as const,
        price: 1190,
        vegetarian: true,
      },
      {
        name: 'Tiramisu',
        allergens: ['gluten', 'eggs', 'milk'] as const,
        price: 750,
        vegetarian: true,
      },
    ]) {
      await service.dishes.create(tenant, {
        brandId: brand.id,
        name: dish.name,
        allergens: [...dish.allergens],
        dietaryTags: dish.vegetarian ? ['vegetarian'] : [],
        basePrice: { amountMinor: dish.price, currency: 'EUR' },
        status: 'published',
      });
    }
    logger.info('Demo data created', {
      organizationId: organization.id,
      brandId: brand.id,
      locationId: location.id,
    });
  }

  const token = await signLocalToken({
    ...auth,
    subject: 'dev',
    name: 'Developer',
    // The longest lifetime local tokens may have (SEC-11); re-run the seed or the token CLI for
    // a new one.
    expiresIn: '7d',
  });
  // Printed to stdout, not to the (possibly collected) log stream.
  process.stdout.write(`Development bearer token for user "dev" (valid 7 days):\n${token}\n`);
} catch (error) {
  logger.fatal('Seeding failed', { err: error });
  process.exitCode = 1;
} finally {
  await database.destroy();
}
