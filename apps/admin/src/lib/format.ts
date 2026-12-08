import type { DishDto, LocationDto } from '@orven/sdk';

/** Presentation-only helpers. Business rules live in the server packages. */
export function formatMoney(price: DishDto['basePrice'], locale = 'en'): string {
  if (!price) return '—';
  return new Intl.NumberFormat(locale, { style: 'currency', currency: price.currency }).format(
    price.amountMinor / 100,
  );
}

/** Parses a decimal input such as "12,50" or "12.5" into minor units. */
export function parseAmountToMinor(input: string): number | null {
  const normalized = input.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}

export function formatAddress(address: LocationDto['address']): string {
  return [
    address.line1,
    address.line2,
    `${address.postalCode} ${address.city}`,
    address.countryCode,
  ]
    .filter((part): part is string => Boolean(part))
    .join(', ');
}

export function formatDate(iso: string, locale = 'en'): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));
}

export function humanize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).replace(/-/g, ' ');
}
