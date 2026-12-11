import { describe, expect, it } from 'vitest';
import { stepOfIssue, toSetupInput } from './SetupPage';

const state = {
  name: ' Maria ',
  email: 'maria@example.com ',
  password: 'a long and unique passphrase',
  confirm: 'a long and unique passphrase',
  organization: 'Trattoria Group',
  slug: '',
  locale: 'en',
  timeZone: 'Europe/Berlin',
  withBrand: true,
  brand: 'Trattoria',
  withLocation: true,
  location: 'Berlin Mitte',
  line1: 'Torstraße 1',
  postalCode: '10119',
  city: 'Berlin',
  countryCode: 'de',
  setupToken: ' token ',
};

describe('setup wizard', () => {
  it('builds the setup request', () => {
    expect(toSetupInput(state, false)).toEqual({
      admin: { name: 'Maria', email: 'maria@example.com', password: state.password },
      organization: { name: 'Trattoria Group' },
      brand: { name: 'Trattoria' },
      location: {
        name: 'Berlin Mitte',
        address: { line1: 'Torstraße 1', postalCode: '10119', city: 'Berlin', countryCode: 'DE' },
      },
      defaultLocale: 'en',
      timeZone: 'Europe/Berlin',
    });
    const minimal = toSetupInput({ ...state, withBrand: false, withLocation: false }, true);
    expect(minimal).toMatchObject({ brand: null, location: null, setupToken: 'token' });
  });

  it('maps server issues to wizard steps', () => {
    expect(stepOfIssue({ path: ['admin', 'password'], message: 'weak' })).toBe(0);
    expect(stepOfIssue({ path: ['timeZone'], message: 'x' })).toBe(1);
    expect(stepOfIssue({ path: ['location', 'address', 'city'], message: 'x' })).toBe(2);
    expect(stepOfIssue({ path: ['setupToken'], message: 'x' })).toBe(3);
  });
});
