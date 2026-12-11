import { describe, expect, it } from 'vitest';
import { searchTerms, splitByTerms } from './search-terms';

describe('searchTerms', () => {
  it('returns no terms for empty input', () => {
    expect(searchTerms('')).toEqual([]);
    expect(searchTerms(undefined)).toEqual([]);
    expect(searchTerms('   ')).toEqual([]);
  });

  it('lower-cases, de-duplicates and orders the longest term first', () => {
    expect(searchTerms('Har  harbour HAR')).toEqual(['harbour', 'har']);
  });
});

describe('splitByTerms', () => {
  const join = (segments: { text: string; match: boolean }[]) =>
    segments.map((s) => (s.match ? `[${s.text}]` : s.text)).join('');

  it('marks every case-insensitive occurrence', () => {
    expect(join(splitByTerms('Bread and more bread', ['bread']))).toBe('[Bread] and more [bread]');
  });

  it('merges overlapping matches into one segment', () => {
    expect(join(splitByTerms('harbour', searchTerms('harb bour')))).toBe('[harbour]');
  });

  it('keeps the original text when nothing matches', () => {
    expect(splitByTerms('Oysters', ['mussel'])).toEqual([{ text: 'Oysters', match: false }]);
  });

  it('reassembles to the original text', () => {
    const text = 'Cultured butter over open fire';
    const segments = splitByTerms(text, ['butter', 'fire', 'er']);
    expect(segments.map((s) => s.text).join('')).toBe(text);
  });
});
