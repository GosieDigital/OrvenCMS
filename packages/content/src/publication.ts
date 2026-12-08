import { InvalidStateError } from '@orven/core';
import { z } from 'zod';

/**
 * Publication workflow shared by all publishable content (generic entries and
 * domain records such as dishes).
 *
 *   draft ──publish──▶ published ──archive──▶ archived
 *     ▲                   │                      │
 *     └────unpublish──────┘◀────────restore──────┘ (restore returns to draft)
 */
export const PUBLICATION_STATUSES = ['draft', 'published', 'archived'] as const;
export const publicationStatusSchema = z.enum(PUBLICATION_STATUSES);
export type PublicationStatus = z.infer<typeof publicationStatusSchema>;

const ALLOWED_TRANSITIONS: Record<PublicationStatus, readonly PublicationStatus[]> = {
  draft: ['published', 'archived'],
  published: ['draft', 'archived'],
  archived: ['draft'],
};

export function canTransition(from: PublicationStatus, to: PublicationStatus): boolean {
  return from === to || ALLOWED_TRANSITIONS[from].includes(to);
}

/** Validates a status change and returns the timestamp fields to persist. */
export function transitionPublication(
  current: { status: PublicationStatus; publishedAt: Date | null },
  to: PublicationStatus,
  now: Date,
): { status: PublicationStatus; publishedAt: Date | null } {
  if (!canTransition(current.status, to)) {
    throw new InvalidStateError(`Cannot change status from "${current.status}" to "${to}"`, {
      details: { from: current.status, to },
    });
  }
  if (to === current.status) return current;
  return { status: to, publishedAt: to === 'published' ? now : current.publishedAt };
}
