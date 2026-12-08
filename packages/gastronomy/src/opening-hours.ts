import { z } from 'zod';

export const WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;
export const weekdaySchema = z.enum(WEEKDAYS);
export type Weekday = z.infer<typeof weekdaySchema>;

const timeOfDaySchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM (24h)');

/**
 * A regular weekly opening period in the location's local time zone. A period
 * whose `closes` is earlier than `opens` ends after midnight (e.g. 18:00–02:00).
 */
export const openingPeriodSchema = z
  .object({ day: weekdaySchema, opens: timeOfDaySchema, closes: timeOfDaySchema })
  .refine((period) => period.opens !== period.closes, {
    error: 'A period must not open and close at the same time',
    path: ['closes'],
  });
export type OpeningPeriod = z.infer<typeof openingPeriodSchema>;

/** Regular weekly opening hours. Special/holiday hours are planned for a later release. */
export const openingHoursSchema = z.array(openingPeriodSchema).max(50);
export type OpeningHours = z.infer<typeof openingHoursSchema>;
