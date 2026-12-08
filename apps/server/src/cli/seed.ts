/**
 * Seeds a demo tenant for local development: organization, brand, location and
 * dishes owned by the local development user "dev".
 * Idempotent: does nothing if the demo organization already exists.
 */
import { signLocalToken } from '@orven/auth';
import { createDatabase, createPostgresRepositories } from '@orven/database';
import { createGastronomyService } from '@orven/gastronomy';
import { createLogger } from '@orven/logger';
import { loadConfig } from '../config.js';

const logger = createLogger({ bindings: { service: 'orvencms-seed' } });
const config = loadConfig(process.env);
const database = createDatabase({ connectionString: config.database.url, poolMax: 2 });

try {
  const repositories = createPostgresRepositories(database.db);
  const service = createGastronomyService({ repositories: repositories.gastronomy });
  const issuer = config.auth.issuer;
  const user = await repositories.users.upsertFromIdentity({
    issuer,
    subject: 'dev',
    name: 'Developer',
  });
  const existing = await database.db
    .selectFrom('organizations')
    .select('id')
    .where('slug', '=', 'demo-restaurant-group')
    .executeTakeFirst();

  if (existing) {
    logger.info('Demo data already present', { organizationId: existing.id });
  } else {
    const organization = await service.organizations.create(
      { userId: user.id, assignments: [] },
      {
        name: 'Demo Restaurant Group',
        slug: 'demo-restaurant-group',
        defaultLocale: 'de',
        defaultCurrency: 'EUR',
      },
    );
    const actor = {
      userId: user.id,
      assignments: await repositories.roleAssignments.listForUser(user.id),
    };
    if (
      !actor.assignments.some((assignment) => assignment.scope.organizationId === organization.id)
    ) {
      throw new Error(`Owner assignment missing for organization ${organization.id}`);
    }
    const brand = await service.brands.create(actor, organization.id, { name: 'Trattoria Orven' });
    const location = await service.locations.create(actor, organization.id, brand.id, {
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
      await service.dishes.create(actor, organization.id, {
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

  if (config.auth.mode === 'local') {
    const token = await signLocalToken({
      ...config.auth,
      subject: 'dev',
      name: 'Developer',
      expiresIn: '30d',
    });
    logger.info('Development token for user "dev" (valid 30 days)', { devToken: token });
  }
} catch (error) {
  logger.fatal('Seeding failed', { err: error });
  process.exitCode = 1;
} finally {
  await database.destroy();
}
