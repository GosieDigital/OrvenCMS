import { describe, expect, it } from 'vitest';
import { formatAddress, formatMoney, humanize, parseAmountToMinor } from './format';
import { matchRoute } from './router';

describe('router', () => {
  it('matches known routes and normalizes trailing slashes', () => {
    expect(matchRoute('/')).toBe('/');
    expect(matchRoute('/dishes/')).toBe('/dishes');
    expect(matchRoute('/unknown')).toBeNull();
  });
});

describe('format helpers', () => {
  it('formats money from minor units', () => {
    expect(formatMoney({ amountMinor: 1450, currency: 'EUR' }, 'en')).toBe('€14.50');
    expect(formatMoney(null)).toBe('—');
  });

  it('parses decimal amounts', () => {
    expect(parseAmountToMinor('12,50')).toBe(1250);
    expect(parseAmountToMinor('7')).toBe(700);
    expect(parseAmountToMinor('1.234')).toBeNull();
    expect(parseAmountToMinor('abc')).toBeNull();
  });

  it('formats addresses and labels', () => {
    expect(
      formatAddress({
        line1: 'Ring 1',
        line2: null,
        postalCode: '1010',
        city: 'Wien',
        region: null,
        countryCode: 'AT',
      }),
    ).toBe('Ring 1, 1010 Wien, AT');
    expect(humanize('gluten-free')).toBe('Gluten free');
  });
});
