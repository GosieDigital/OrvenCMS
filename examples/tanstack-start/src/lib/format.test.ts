import { describe, expect, it } from 'vitest';
import { formatBytes, formatDate, formatDateTime, formatRelative, initials } from './format';

describe('format', () => {
  it('formats absolute dates in UTC so server and client agree', () => {
    expect(formatDate('2026-12-11T23:30:00Z')).toBe('11 Dec 2026');
    expect(formatDateTime('2026-12-11T23:30:00Z')).toBe('11 Dec 2026, 23:30 UTC');
    expect(formatDate(null)).toBe('—');
  });

  it('formats byte sizes', () => {
    expect(formatBytes(157)).toBe('157 B');
    expect(formatBytes(2048)).toMatch(/^2(\.0)? KB$/);
  });

  it('formats relative times against a given now', () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    expect(formatRelative('2026-12-11T11:59:50Z', now)).toBe('just now');
    expect(formatRelative('2026-12-11T09:00:00Z', now)).toBe('3 hours ago');
    expect(formatRelative('2026-12-12T12:00:00Z', now)).toBe('tomorrow');
  });

  it('builds initials from at most two names', () => {
    expect(initials('Mara  Lindqvist')).toBe('ML');
    expect(initials('Inès Moreau Dubois')).toBe('IM');
  });
});
