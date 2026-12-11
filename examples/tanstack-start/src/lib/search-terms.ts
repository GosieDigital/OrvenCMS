/**
 * Splits a search query into the terms the server matches (whitespace separated, case
 * insensitive) and finds their ranges in a string. Used to highlight matches in result lists.
 *
 * TanStack Highlight is a syntax highlighter for code, so search-term highlighting is this small
 * utility instead (see docs/TANSTACK-INTEGRATIONS.md).
 */
export function searchTerms(query: string | undefined | null): string[] {
  if (!query) return [];
  const seen = new Set<string>();
  for (const raw of query.toLowerCase().split(/\s+/)) {
    const term = raw.trim();
    if (term.length > 0) seen.add(term);
  }
  // Longest first, so "harbour" wins over "har" when both match at the same place.
  return [...seen].sort((a, b) => b.length - a.length);
}

export interface TextSegment {
  text: string;
  match: boolean;
}

export function splitByTerms(text: string, terms: readonly string[]): TextSegment[] {
  if (terms.length === 0 || text.length === 0) return [{ text, match: false }];
  const lower = text.toLowerCase();
  const ranges: [number, number][] = [];
  for (const term of terms) {
    let from = 0;
    while (from <= lower.length - term.length) {
      const at = lower.indexOf(term, from);
      if (at === -1) break;
      ranges.push([at, at + term.length]);
      from = at + term.length;
    }
  }
  if (ranges.length === 0) return [{ text, match: false }];
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) segments.push({ text: text.slice(cursor, start), match: false });
    segments.push({ text: text.slice(start, end), match: true });
    cursor = end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments;
}
