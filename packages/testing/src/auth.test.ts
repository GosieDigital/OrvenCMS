import { describe, expect, it } from 'vitest';
import { createGastronomyService } from '@orven/gastronomy';
import { createInMemoryGastronomyRepositories } from '@orven/gastronomy/testing';
import { createTestAuthenticator, fixtures, signTestToken } from './index.js';

describe('test helpers', () => {
  it('signs tokens accepted by the test authenticator', async () => {
    const identity = await createTestAuthenticator().authenticate(await signTestToken('tester'));
    expect(identity).toMatchObject({ issuer: 'orven-test', subject: 'tester' });
  });

  it('provides fixtures that pass domain validation', async () => {
    const repositories = createInMemoryGastronomyRepositories();
    const service = createGastronomyService({ repositories });
    const organization = await service.organizations.create(
      { userId: 'u', assignments: [], platformPermissions: ['platform:create-organization'] },
      fixtures.organization(),
    );
    const actor = {
      userId: 'u',
      assignments: [
        {
          id: 'a',
          userId: 'u',
          role: 'owner' as const,
          scope: { level: 'organization' as const, organizationId: organization.id },
        },
      ],
    };
    const tenant = await service.tenancy.resolve(actor, organization.id, {
      auth: { method: 'system' },
    });
    const brand = await service.brands.create(tenant, { name: 'Alpenblick' });
    await expect(
      service.locations.create(tenant, brand.id, fixtures.location()),
    ).resolves.toBeDefined();
    await expect(
      service.dishes.create(tenant, fixtures.dish({ brandId: brand.id })),
    ).resolves.toBeDefined();
  });
});
