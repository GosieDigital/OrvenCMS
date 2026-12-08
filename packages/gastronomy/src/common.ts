import { z } from 'zod';

export const idSchema = z.uuid();

export const nameSchema = z.string().trim().min(1).max(200);

export const slugSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Slugs contain lowercase letters, digits and single hyphens',
  );

/** ISO 4217 currency code, e.g. "EUR". */
export const currencySchema = z.string().regex(/^[A-Z]{3}$/, 'Expected an ISO 4217 currency code');

/** ISO 3166-1 alpha-2 country code, e.g. "DE". */
export const countryCodeSchema = z
  .string()
  .regex(/^[A-Z]{2}$/, 'Expected an ISO 3166-1 alpha-2 country code');

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    // Intl throws RangeError for unknown zones; that is exactly the "invalid" answer.
    return false;
  }
}

/** IANA time zone name, e.g. "Europe/Berlin". */
export const timeZoneSchema = z
  .string()
  .min(1)
  .refine(isValidTimeZone, 'Expected an IANA time zone such as "Europe/Berlin"');

/**
 * Monetary amounts are stored in minor units (cents) to avoid floating point
 * errors. `{ amountMinor: 1250, currency: "EUR" }` is €12.50.
 */
export const moneySchema = z.object({
  amountMinor: z.int().min(0).max(100_000_000),
  currency: currencySchema,
});
export type Money = z.infer<typeof moneySchema>;

export const timestampSchema = z.iso.datetime({ offset: true });

/** Derives a URL-safe slug from a human readable name. */
export function slugify(value: string): string {
  const slug = value
    .normalize('NFKD')
    .replace(/ß/g, 'ss')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '');
  return slug.length > 0 ? slug : 'item';
}

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: idSchema.optional(),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export interface Page<T> {
  items: T[];
  /** Pass as `cursor` to fetch the next page; `null` on the last page. */
  nextCursor: string | null;
}

export function pageSchema<TItem extends z.ZodType>(item: TItem) {
  return z.object({ data: z.array(item), nextCursor: idSchema.nullable() });
}
