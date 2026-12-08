import { z } from 'zod';

/**
 * Locale codes follow a pragmatic subset of BCP 47: language with optional
 * region, e.g. `de`, `en-GB`. Full localization (fallback chains, per-tenant
 * locale configuration) is planned for a later release.
 */
export const localeCodeSchema = z
  .string()
  .regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/, 'Expected a locale code such as "en" or "de-AT"');
export type LocaleCode = z.infer<typeof localeCodeSchema>;

/** A value translated into one or more locales. At least one locale is required. */
export function localizedSchema<TSchema extends z.ZodType>(valueSchema: TSchema) {
  return z
    .record(localeCodeSchema, valueSchema)
    .refine((value) => Object.keys(value).length > 0, 'At least one locale is required');
}

/** Picks the best available translation for a locale. */
export function resolveLocalized<T>(
  value: Readonly<Record<string, T>>,
  locale: string,
  fallbackLocale?: string,
): T | undefined {
  if (locale in value) return value[locale];
  const language = locale.split('-')[0];
  if (language !== undefined && language in value) return value[language];
  if (fallbackLocale !== undefined && fallbackLocale in value) return value[fallbackLocale];
  return undefined;
}
