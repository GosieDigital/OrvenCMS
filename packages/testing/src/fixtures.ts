import type {
  CreateDishInput,
  CreateLocationInput,
  CreateOrganizationInput,
} from '@orven/gastronomy';

/** Realistic sample inputs for the hospitality domain. */
export const fixtures = {
  organization: (overrides: Partial<CreateOrganizationInput> = {}): CreateOrganizationInput => ({
    name: 'Alpenblick Gastronomie GmbH',
    defaultLocale: 'de',
    defaultCurrency: 'EUR',
    ...overrides,
  }),
  location: (overrides: Partial<CreateLocationInput> = {}): CreateLocationInput => ({
    name: 'Alpenblick München',
    timeZone: 'Europe/Berlin',
    address: { line1: 'Marienplatz 1', postalCode: '80331', city: 'München', countryCode: 'DE' },
    openingHours: [
      { day: 'tuesday', opens: '11:30', closes: '22:00' },
      { day: 'friday', opens: '11:30', closes: '01:00' },
    ],
    ...overrides,
  }),
  dish: (overrides: Partial<CreateDishInput> = {}): CreateDishInput => ({
    name: 'Kaspressknödel',
    description: 'Cheese dumplings with brown butter and chives',
    allergens: ['gluten', 'eggs', 'milk'],
    dietaryTags: ['vegetarian'],
    basePrice: { amountMinor: 1490, currency: 'EUR' },
    ...overrides,
  }),
};
