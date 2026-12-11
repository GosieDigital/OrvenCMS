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

/** Suggests a URL slug from a title (the server validates and may reject it). */
export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/g, '');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDateTime(iso: string, locale = 'en'): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}
